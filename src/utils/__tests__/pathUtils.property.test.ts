/**
 * Property tests for path, URL and id helpers, with the WHATWG URL parser and
 * node:path as oracles.
 *
 * - rebaseImport: a rebased import resolves from the moved bootstrap file to the
 *   same URL the original resolved to from the HTML root (#786).
 * - isAbsoluteUrl / decodeViteId / stripViteFsPrefix / stripQueryAndHash /
 *   trailing-slash helpers: classification and round trips (#1167, #1534).
 * - resolveHashPlaceholderFileName: no placeholder survives, an extension does,
 *   and it is idempotent (#1157, #1123, #834).
 * - toRelativeImport resolves back to its target.
 * - formatDevServerHostForOrigin always yields a valid URL host (#1213).
 * - escapeRegExp matches its input literally and nothing else.
 * - resolvePublicPath: an explicit path wins, else `auto` or a slash-ended base
 *   (#893).
 */
import fc from 'fast-check';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeViteId,
  isAbsoluteUrl,
  rebaseImport,
  resolveHashPlaceholderFileName,
} from '../buildPaths';
import { formatDevServerHostForOrigin } from '../devServerHost';
import type { NormalizedModuleFederationOptions } from '../normalizeModuleFederationOptions';
import {
  ensureTrailingSlash,
  removeTrailingSlash,
  resolvePublicPath,
  stripQueryAndHash,
  stripViteFsPrefix,
  toRelativeImport,
} from '../pathNormalization';
import { escapeRegExp } from '../regexEscape';
import { numRuns } from './propertyRuns';

const NUM_RUNS = numRuns(500);

const segment = fc.stringMatching(/^[a-z0-9_-]{1,6}$/);
const segments = fc.array(segment, { minLength: 1, maxLength: 3 });

describe('rebaseImport properties', () => {
  // An output directory as entryFileNames may spell it.
  const outputDir = fc
    .tuple(
      fc.array(
        fc.oneof({ weight: 4, arbitrary: segment }, { weight: 1, arbitrary: fc.constant('.') }),
        {
          minLength: 1,
          maxLength: 3,
        }
      ),
      fc.constantFrom('', '/'),
      fc.constantFrom('', './')
    )
    .map(([parts, trailing, leading]) => `${leading}${parts.join('/')}${trailing}`);

  it('resolves to the same URL from the moved bootstrap file', () => {
    fc.assert(
      fc.property(
        outputDir,
        segments,
        fc.constantFrom('/', './', '', '../'),
        fc.boolean(),
        (dir, parts, lead, underDir) => {
          const normalizedDir = dir
            .split('/')
            .filter((p) => p && p !== '.')
            .join('/');
          fc.pre(normalizedDir !== '');
          const target = underDir ? `${normalizedDir}/${parts.join('/')}` : parts.join('/');
          // A file cannot share its path with the output directory.
          fc.pre(target !== normalizedDir);
          const original = `${lead}${target}`;
          // Relative imports also hold for a page served below the origin root.
          const pageRoot = lead === '/' ? 'https://host/' : 'https://host/app/';
          const fromRoot = new URL(original, `${pageRoot}index.html`).href;
          const rebased = rebaseImport(original, dir);
          const fromBootstrap = new URL(rebased, `${pageRoot}${normalizedDir}/hostInit.js`).href;
          expect({ dir, original, rebased, fromBootstrap }).toEqual({
            dir,
            original,
            rebased,
            fromBootstrap: fromRoot,
          });
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });

  it('leaves absolute URLs alone', () => {
    fc.assert(
      fc.property(outputDir, fc.webUrl(), (dir, url) => {
        expect(rebaseImport(url, dir)).toBe(url);
        expect(rebaseImport(url.replace(/^https?:/, ''), dir)).toBe(url.replace(/^https?:/, ''));
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('URL and id classification properties', () => {
  it('treats scheme URLs and protocol-relative URLs as absolute, paths never', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('https', 'http', 'data', 'blob', 'file', 'virtual'),
        segments,
        fc.constantFrom('a', 'C', 'z'),
        fc.constantFrom('/', './', '../', ''),
        (scheme, parts, drive, lead) => {
          const rest = parts.join('/');
          expect(isAbsoluteUrl(`${scheme}:${rest}`)).toBe(true);
          expect(isAbsoluteUrl(`//${rest}`)).toBe(true);
          expect(isAbsoluteUrl(`${lead}${rest}`)).toBe(false);
          expect(isAbsoluteUrl(`${drive}:\\${parts.join('\\')}`)).toBe(false);
          expect(isAbsoluteUrl(`${drive}:/${rest}`)).toBe(false);
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });

  it("decodes Vite's /@id/ wrapping of ids, virtual ids included", () => {
    // Vite's wrapId for ids whose only null byte, if any, comes first.
    const wrapId = (id: string) => `/@id/${id.replace('\0', '__x00__')}`;
    fc.assert(
      fc.property(fc.boolean(), fc.string({ minLength: 1, maxLength: 20 }), (virtual, rest) => {
        fc.pre(!rest.includes('\0') && !rest.includes('__x00__') && !rest.startsWith('/@id/'));
        const id = virtual ? `\0${rest}` : rest;
        expect(decodeViteId(wrapId(id))).toBe(id);
        if (!virtual && !rest.startsWith('/@id/')) expect(decodeViteId(rest)).toBe(rest);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('strips /@fs/ back to the POSIX or Windows file path', () => {
    fc.assert(
      fc.property(segments, fc.constantFrom('', 'C:', 'd:'), (parts, drive) => {
        const file = drive ? `${drive}/${parts.join('/')}` : `/${parts.join('/')}`;
        expect(stripViteFsPrefix(`/@fs${drive ? '/' : ''}${file}`)).toBe(file);
        expect(stripViteFsPrefix(file)).toBe(file);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('strips query and hash to a clean, idempotent prefix', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), (id) => {
        const stripped = stripQueryAndHash(id);
        expect(id.startsWith(stripped)).toBe(true);
        expect(stripped).not.toMatch(/[?#]/);
        expect(stripQueryAndHash(stripped)).toBe(stripped);
        const rest = id.slice(stripped.length);
        expect(rest === '' || rest[0] === '?' || rest[0] === '#').toBe(true);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('adds and removes one trailing slash, idempotently', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (value) => {
        const ensured = ensureTrailingSlash(value);
        expect(ensured.endsWith('/')).toBe(true);
        expect(ensureTrailingSlash(ensured)).toBe(ensured);
        expect(removeTrailingSlash(ensured)).toBe(removeTrailingSlash(value));
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('resolveHashPlaceholderFileName properties', () => {
  const placeholder = fc.constantFrom('[hash]', '[hash:8]', '[hash:12]');
  const fileName = fc
    .tuple(
      fc.array(segment, { maxLength: 2 }),
      // A stem of only separators (`-[hash]`, `[hash].js`) has no sensible name.
      fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,5}$/),
      fc.constantFrom('', '-', '.', '_'),
      placeholder,
      fc.constantFrom('', '.js', '.mjs', '.cjs')
    )
    .map(([dirs, stem, separator, hash, extension]) => ({
      fileName: [...dirs, `${stem}${separator}${hash}${extension}`].join('/'),
      // One separator before the placeholder goes with it.
      expected: [
        ...dirs,
        `${`${stem}${separator}`.replace(/[._-]$/, '')}${extension || '.js'}`,
      ].join('/'),
    }));

  it('drops the placeholder with its separator and keeps a loadable extension', () => {
    fc.assert(
      fc.property(fileName, ({ fileName, expected }) => {
        const resolved = resolveHashPlaceholderFileName(fileName);
        expect(resolved).toBe(expected);
        expect(resolveHashPlaceholderFileName(resolved)).toBe(resolved);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('leaves names without a placeholder unchanged, dotted directories included', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z0-9.]{1,6}$/), { minLength: 1, maxLength: 3 }),
        (parts) => {
          const name = parts.join('/');
          expect(resolveHashPlaceholderFileName(name)).toBe(name);
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('toRelativeImport properties', () => {
  it('resolves from the importing file back to the target', () => {
    fc.assert(
      fc.property(segments, segments, (from, to) => {
        const fromFile = `/root/${from.join('/')}.js`;
        const targetFile = `/root/${to.join('/')}.mjs`;
        const specifier = toRelativeImport(fromFile, targetFile);
        expect(specifier.startsWith('.')).toBe(true);
        expect(path.posix.resolve(path.posix.dirname(fromFile), specifier)).toBe(targetFile);
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('formatDevServerHostForOrigin properties', () => {
  it('always yields a host that forms a valid origin', () => {
    const host = fc.oneof(
      fc.ipV4(),
      fc.ipV6(),
      fc.ipV6().map((address) => `[${address}]`),
      fc.domain(),
      fc.constantFrom('0.0.0.0', '::', '', 'localhost', true, undefined, 5173)
    );
    fc.assert(
      fc.property(host, (value) => {
        const formatted = formatDevServerHostForOrigin(value);
        const url = new URL(`http://${formatted}:5173/`);
        expect(url.port).toBe('5173');
        if (typeof value !== 'string' || ['0.0.0.0', '::', ''].includes(value)) {
          expect(formatted).toBe('localhost');
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('escapeRegExp properties', () => {
  it('matches its input literally and nothing else, with and without the u flag', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 16 }), fc.string({ maxLength: 16 }), (value, other) => {
        for (const flags of ['', 'u']) {
          const pattern = new RegExp(`^${escapeRegExp(value)}$`, flags);
          expect(pattern.test(value)).toBe(true);
          expect(pattern.test(other)).toBe(other === value);
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('resolvePublicPath properties', () => {
  it('uses an explicit publicPath, else auto or the base with a trailing slash', () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom('auto', '/cdn/', 'https://cdn.example.com/app/'), {
          nil: undefined,
        }),
        fc.constantFrom('', '/', './', '/app', '/app/', 'https://cdn.example.com/x'),
        fc.option(fc.constantFrom('/', './', '/app'), { nil: undefined }),
        (publicPath, viteBase, originalBase) => {
          const options = { publicPath } as NormalizedModuleFederationOptions;
          const resolved = resolvePublicPath(options, viteBase, originalBase);
          if (publicPath && publicPath !== 'auto') expect(resolved).toBe(publicPath);
          else if (!originalBase || !viteBase || viteBase === './') expect(resolved).toBe('auto');
          else expect(resolved).toBe(ensureTrailingSlash(viteBase));
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});
