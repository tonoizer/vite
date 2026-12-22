import * as fc from 'fast-check';
import { isIPv6 } from 'node:net';
import { describe, expect, it } from 'vitest';
import { rebaseImport, resolveHashPlaceholderFileName } from '../../utils/buildPaths';
import { isIdentifierReferenced } from '../../utils/bundleHelpers';
import { CodeRewriter, createSourceMap } from '../../utils/codeRewriter';
import { formatDevServerHostForOrigin } from '../../utils/devServerHost';
import {
  encodedNameStartsWith,
  getPackageName,
  packageNameDecode,
  packageNameEncode,
} from '../../utils/packageUtils';
import {
  ensureTrailingSlash,
  removeTrailingSlash,
  resolvePublicPath,
  stripQueryAndHash,
} from '../../utils/pathNormalization';
import { PromiseStore } from '../../utils/PromiseStore';
import { escapeRegExp } from '../../utils/regexEscape';
import {
  isValidJsIdentifier,
  serializeRuntimeOptions,
  toSafeJsLiteral,
} from '../../utils/serializeRuntimeOptions';
import { getSuffix } from '../../utils/VirtualModule';
import { parseModule } from './support/moduleOracle';
import { propertyParams } from './support/params';

const evaluate = (code: string) => new Function(`return (${code});`)();
// Strings with the characters generated code is sensitive to.
const hostileString = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 20 }),
  fc
    .array(
      fc.constantFrom(
        '<',
        '/',
        'script',
        '>',
        '\u2028',
        '\u2029',
        '\\',
        '"',
        "'",
        '`',
        '${',
        '}',
        '\n',
        '\r',
        '\0',
        'a',
        '$&',
        '-->'
      ),
      { maxLength: 12 }
    )
    .map((parts) => parts.join(''))
);

describe('generated-code literals: properties', () => {
  it('toSafeJsLiteral evaluates back to the value and cannot end a script or a line', async () => {
    await fc.assert(
      fc.property(fc.oneof(hostileString, fc.jsonValue()), (value) => {
        const literal = toSafeJsLiteral(value);
        expect(literal).not.toMatch(/[<\u2028\u2029]/);
        expect(evaluate(literal)).toEqual(JSON.parse(JSON.stringify(value)));
      }),
      propertyParams(3000)
    );
  });

  // -0 serializes as `0`: see the open counterexample.
  const numbers = fc.double().filter((value) => !Object.is(value, -0));
  const leaf = fc.oneof(
    hostileString,
    numbers,
    fc.boolean(),
    fc.constant(null),
    fc.constant(undefined),
    fc.date({ noInvalidDate: true }),
    fc
      .tuple(
        fc.constantFrom('a+', '[/]', '\\d{2}', '<\\/script>', '\u2028'),
        fc.constantFrom('', 'g', 'giu')
      )
      .map(([source, flags]) => new RegExp(source, flags))
  );
  // `__proto__` as an own key is an open counterexample below.
  const key = hostileString.filter((name) => name !== '__proto__');
  const runtimeValue = fc.letrec<{ value: unknown }>((tie) => ({
    value: fc.oneof(
      { depthSize: 'small' },
      leaf,
      fc.array(tie('value'), { maxLength: 4 }),
      fc.dictionary(key, tie('value'), { maxKeys: 4 }),
      fc.array(fc.tuple(leaf, tie('value')), { maxLength: 3 }).map((entries) => new Map(entries)),
      fc.array(leaf, { maxLength: 3 }).map((items) => new Set(items))
    ),
  })).value;

  it('serializeRuntimeOptions evaluates back to a deep-equal value (#901, #1212)', async () => {
    await fc.assert(
      fc.property(fc.dictionary(key, runtimeValue, { maxKeys: 5 }), (options) => {
        const code = serializeRuntimeOptions(options);
        expect(code).not.toMatch(/[<\u2028\u2029]/);
        expect(evaluate(code)).toEqual(options);
      }),
      propertyParams(2000)
    );
  });

  it('serializeRuntimeOptions repeats a value used twice and marks only real cycles (#901)', async () => {
    await fc.assert(
      fc.property(fc.dictionary(key, runtimeValue, { minKeys: 1, maxKeys: 3 }), (shared) => {
        const options: Record<string, unknown> = {
          first: shared,
          second: [shared, { again: shared }],
        };
        expect(evaluate(serializeRuntimeOptions(options))).toEqual(options);
        const cyclic: Record<string, unknown> = { shared };
        cyclic.self = cyclic;
        expect(evaluate(serializeRuntimeOptions({ cyclic }))).toEqual({
          cyclic: { shared, self: '__circular__' },
        });
        // A cycle through the root object still terminates.
        expect(() => evaluate(serializeRuntimeOptions(cyclic))).not.toThrow();
      }),
      propertyParams(500)
    );
  });

  it('serializeRuntimeOptions always emits loadable code for functions (#1212)', async () => {
    const functions = fc.constantFrom<unknown>(
      function named(a: number) {
        return a;
      },
      function () {
        return 1;
      },
      (a: number) => a,
      async () => 1,
      async function* generator() {
        yield 1;
      },
      {
        method() {
          return 1;
        },
      }.method,
      {
        async method() {
          return 1;
        },
      }.method,
      {
        *method() {
          yield 1;
        },
      }.method,
      {
        default() {
          return 1;
        },
      }.default,
      {
        get value() {
          return 1;
        },
      },
      Object.getOwnPropertyDescriptor(
        {
          get value() {
            return 1;
          },
        },
        'value'
      )!.get,
      {
        ['computed' + 1]() {
          return 1;
        },
      }.computed1,
      class A {
        static s = 1;
      },
      JSON.parse,
      Math.max,
      function () {}.bind(null),
      Symbol('description')
    );
    await fc.assert(
      fc.property(fc.dictionary(key, functions, { minKeys: 1, maxKeys: 4 }), (options) => {
        const result = evaluate(serializeRuntimeOptions(options));
        expect(Object.keys(result).sort()).toEqual(Object.keys(options).sort());
      }),
      propertyParams(500)
    );
  });

  it.fails('open: an own `__proto__` key becomes the prototype, not a property', () => {
    const options = JSON.parse('{"__proto__": {"polluted": true}}');
    const result = evaluate(serializeRuntimeOptions(options));
    expect(Object.hasOwn(result, '__proto__')).toBe(true);
  });

  it.fails('open: negative zero loses its sign', () => {
    expect(Object.is(evaluate(serializeRuntimeOptions({ value: -0 })).value, -0)).toBe(true);
  });

  it('isValidJsIdentifier agrees with the parser on what can be an export name', async () => {
    const candidate = fc.oneof(
      fc.string({ unit: 'binary', maxLength: 6 }),
      fc.stringMatching(/^[$_a-zA-Z0-9\u00b5\u200c\u200dé-]{1,8}$/),
      fc.constantFrom(
        'class',
        'default',
        'a b',
        'a-b',
        '1a',
        '',
        '𝒳',
        'a\u200d',
        '\u200da',
        'ℂ',
        '#a',
        'a.b'
      )
    );
    await fc.assert(
      fc.property(candidate, (name) => {
        const parsed = parseModule(`const local = 1;\nexport { local as ${name} };`, 'js');
        const exported = (parsed?.program.body[1] as any)?.specifiers?.[0]?.exported;
        const isIdentifierName =
          parsed !== undefined && exported?.type === 'Identifier' && exported.name === name;
        expect(isValidJsIdentifier(name), JSON.stringify(name)).toBe(isIdentifierName);
      }),
      propertyParams(3000)
    );
  });
});

describe('regex helpers: properties', () => {
  it('escapeRegExp makes any string match only itself', async () => {
    await fc.assert(
      fc.property(hostileString, hostileString, (value, other) => {
        const pattern = new RegExp(`^${escapeRegExp(value)}$`);
        expect(pattern.test(value)).toBe(true);
        if (other !== value) expect(pattern.test(other)).toBe(false);
        expect(() => new RegExp(escapeRegExp(value), 'u')).not.toThrow();
      }),
      propertyParams(3000)
    );
  });

  // Minified bindings, including the `$`-prefixed ones `\b` cannot match (#1091).
  const identifier = fc.stringMatching(/^[$_a-zA-Z][$_a-zA-Z0-9]{0,3}$/);
  it('isIdentifierReferenced finds a whole identifier and never part of a longer one', async () => {
    const separator = fc.constantFrom(
      ' ',
      '(',
      ')',
      ',',
      ';',
      '.',
      '=',
      '\n',
      '{',
      '}',
      '[',
      '+',
      '"'
    );
    await fc.assert(
      fc.property(
        identifier,
        fc.array(fc.tuple(identifier, separator), { maxLength: 8 }),
        (name, tokens) => {
          const code = tokens.map(([token, end]) => token + end).join('');
          expect(isIdentifierReferenced(name, code)).toBe(tokens.some(([token]) => token === name));
        }
      ),
      propertyParams(3000)
    );
  });
});

describe('package name encoding: properties', () => {
  // npm names: lowercase, digits, `-`, `.`, `_`, with an optional scope and subpath.
  const part = fc
    .stringMatching(/^[a-z0-9][a-z0-9._-]{0,10}$/)
    .filter((name) => !name.includes('_mf_'));
  const specifier = fc
    .tuple(fc.option(part, { nil: undefined }), part, fc.array(part, { maxLength: 12 }))
    .map(([scope, name, subpath]) => [scope ? `@${scope}/${name}` : name, ...subpath].join('/'));

  it('decode(encode(name)) is the name, hashed or not (#1302)', async () => {
    await fc.assert(
      fc.property(specifier, (name) => {
        const encoded = packageNameEncode(name);
        expect(encoded).toMatch(/^[\w$]+$/);
        expect(encoded.length).toBeLessThanOrEqual(Math.max(name.length * 6, 1));
        expect(packageNameDecode(encoded)).toBe(name);
      }),
      propertyParams(2000)
    );
  });

  it('encoding is injective and bounded in length (#1302)', async () => {
    await fc.assert(
      fc.property(specifier, specifier, (first, second) => {
        fc.pre(first !== second);
        expect(packageNameEncode(first)).not.toBe(packageNameEncode(second));
        // One path segment, well under the 255-byte file name limit.
        expect(packageNameEncode(first).length).toBeLessThanOrEqual(200);
      }),
      propertyParams(2000)
    );
  });

  // A hashed name keeps 74 readable characters; a longer name cannot be recognized in it.
  const READABLE_PREFIX = 74;

  it('encodedNameStartsWith recognizes `name + separator`, hashed or not', async () => {
    await fc.assert(
      fc.property(specifier, fc.array(part, { minLength: 1, maxLength: 10 }), (name, rest) => {
        fc.pre(packageNameEncode(name).length < READABLE_PREFIX);
        const encoded = packageNameEncode(`${name}/${rest.join('/')}`);
        expect(encodedNameStartsWith(encoded, name, '/')).toBe(true);
      }),
      propertyParams(2000)
    );
  });

  it('encodedNameStartsWith never accepts a specifier outside `name + separator`', async () => {
    // Names long enough that the hashed form cuts into, or just after, the name.
    const longName = fc
      .tuple(part, fc.integer({ min: 0, max: 80 }))
      .map(([name, padding]) => name + 'a'.repeat(padding));
    const sibling = fc.constantFrom('_', 'x', '-', '.', '_mf', '/');
    await fc.assert(
      fc.property(
        longName,
        sibling,
        fc.array(part, { minLength: 1, maxLength: 12 }),
        (name, extra, rest) => {
          const other = `${name}${extra}${rest.join('/')}`;
          fc.pre(!other.startsWith(`${name}/`));
          // When the readable prefix ends inside the separator, only part of it is
          // compared (deliberately: see the open counterexample below).
          const encodedName = packageNameEncode(name);
          fc.pre(
            encodedName.length + '_mf_1_'.length <= READABLE_PREFIX ||
              encodedName.length >= READABLE_PREFIX
          );
          expect(encodedNameStartsWith(packageNameEncode(other), name, '/'), other).toBe(false);
        }
      ),
      propertyParams(4000)
    );
  });

  it.fails('open: a hashed sibling name passes when the readable prefix ends inside the separator', () => {
    // 73 encoded characters: one character of the separator is left to compare.
    const name = 'a'.repeat(73);
    const sibling = `${name}_other/${'sub/'.repeat(6)}path`;
    expect(encodedNameStartsWith(packageNameEncode(sibling), name, '/')).toBe(false);
  });

  it('getPackageName is the scope and name, and is idempotent', async () => {
    await fc.assert(
      fc.property(specifier, (name) => {
        const pkg = getPackageName(name);
        expect(name === pkg || name.startsWith(`${pkg}/`)).toBe(true);
        expect(pkg.split('/').length).toBe(pkg.startsWith('@') ? 2 : 1);
        expect(getPackageName(pkg)).toBe(pkg);
      }),
      propertyParams(1000)
    );
  });

  it.fails('open: a name containing an encoding token does not round-trip', () => {
    // `_` is legal in npm names, so `_mf_2_` can occur literally.
    expect(packageNameDecode(packageNameEncode('pkg_mf_2_name'))).toBe('pkg_mf_2_name');
  });
});

describe('path helpers: properties', () => {
  const pathLike = fc
    .array(fc.constantFrom('a', 'b.c', 'node_modules', '..', '.', '@s', 'x-y'), { maxLength: 5 })
    .map((parts) => parts.join('/'));

  it('removeTrailingSlash and ensureTrailingSlash are idempotent inverses at the last slash', async () => {
    await fc.assert(
      fc.property(
        fc.tuple(pathLike, fc.constantFrom('', '/')).map(([path, end]) => path + end),
        (value) => {
          const without = removeTrailingSlash(value);
          const withSlash = ensureTrailingSlash(value);
          expect(withSlash.endsWith('/')).toBe(true);
          expect(ensureTrailingSlash(withSlash)).toBe(withSlash);
          expect(removeTrailingSlash(withSlash)).toBe(without);
          expect(ensureTrailingSlash(without)).toBe(withSlash);
        }
      ),
      propertyParams(1000)
    );
  });

  it('stripQueryAndHash removes everything from the first `?` or `#` and is idempotent', async () => {
    await fc.assert(
      fc.property(
        pathLike,
        fc.array(fc.constantFrom('?a=1', '#h', '&b', '?', '#'), { maxLength: 3 }),
        (path, suffixes) => {
          const id = path + suffixes.join('');
          const stripped = stripQueryAndHash(id);
          expect(stripped).toBe(id.split(/[?#]/)[0]);
          expect(stripped).not.toMatch(/[?#]/);
          expect(stripQueryAndHash(stripped)).toBe(stripped);
        }
      ),
      propertyParams(1000)
    );
  });

  it('resolvePublicPath is the explicit path, `auto`, or the base with one trailing slash (#893, #1020)', async () => {
    const base = fc.constantFrom(
      undefined,
      '',
      '/',
      './',
      '/app',
      '/app/',
      'https://cdn.example.com/x',
      'https://cdn.example.com/x/'
    );
    const publicPath = fc.constantFrom(undefined, 'auto', '/explicit/', 'https://cdn.example.com/');
    await fc.assert(
      fc.property(publicPath, base, base, (configured, viteBase, originalBase) => {
        const result = resolvePublicPath(
          { publicPath: configured } as never,
          viteBase ?? '',
          originalBase
        );
        if (configured && configured !== 'auto') expect(result).toBe(configured);
        else if (!originalBase || !viteBase || viteBase === './') expect(result).toBe('auto');
        else {
          expect(result.endsWith('/')).toBe(true);
          expect(result.endsWith('//')).toBe(false);
          expect(removeTrailingSlash(result)).toBe(removeTrailingSlash(viteBase));
        }
      }),
      propertyParams(300)
    );
  });

  it('formatDevServerHostForOrigin always yields a host a URL accepts (#1213)', async () => {
    const host = fc.oneof(
      fc.ipV4(),
      fc.ipV6(),
      fc.domain(),
      fc.constantFrom<unknown>('0.0.0.0', '::', '::1', 'localhost', '[::1]', true, undefined, false)
    );
    await fc.assert(
      fc.property(host, (value) => {
        const formatted = formatDevServerHostForOrigin(value);
        const url = new URL(`http://${formatted}:5173/remoteEntry.js`);
        expect(url.port).toBe('5173');
        expect(url.pathname).toBe('/remoteEntry.js');
        if (typeof value === 'string' && isIPv6(value) && value !== '::') {
          expect(formatted).toBe(`[${value}]`);
        }
      }),
      propertyParams(1000)
    );
  });

  it('resolveHashPlaceholderFileName leaves no placeholder and always a file extension (#1123)', async () => {
    const piece = fc.constantFrom(
      'remoteEntry',
      'mf',
      'assets/',
      'v1.2/',
      '-',
      '.',
      '_',
      '[hash]',
      '[hash:8]',
      '.js',
      '.mjs',
      'entry'
    );
    await fc.assert(
      fc.property(
        fc.array(piece, { minLength: 1, maxLength: 6 }).map((p) => p.join('')),
        (fileName) => {
          const resolved = resolveHashPlaceholderFileName(fileName);
          if (!fileName.includes('[hash')) {
            expect(resolved).toBe(fileName);
            return;
          }
          expect(resolved).not.toContain('[hash');
          // A name that is nothing but a placeholder is an open counterexample below.
          fc.pre(!/(?:^|\/)\.[^/]*$/.test(resolved));
          const baseName = resolved.slice(resolved.lastIndexOf('/') + 1);
          expect(baseName.lastIndexOf('.')).toBeGreaterThan(0);
          expect(resolveHashPlaceholderFileName(resolved)).toBe(resolved);
        }
      ),
      propertyParams(2000)
    );
  });

  it.fails('open: a file name that is only a hash placeholder resolves to a dotfile', () => {
    expect(resolveHashPlaceholderFileName('assets/[hash].js')).not.toBe('assets/.js.js');
  });

  it('getSuffix is always a non-empty extension starting with a dot', async () => {
    await fc.assert(
      fc.property(
        fc
          .tuple(pathLike, fc.constantFrom('', '.js', '.vue', '.', '/.hidden', '/a.b.ts'))
          .map(([p, e]) => p + e),
        (name) => {
          const suffix = getSuffix(name);
          expect(suffix).toMatch(/^\.[^./]+$/);
        }
      ),
      propertyParams(1000)
    );
  });

  it('rebaseImport keeps the target when the importer moves into the directory (#786)', async () => {
    const segment = fc.constantFrom('static', 'js', 'assets', 'src', 'main.tsx', 'hostInit.js');
    const dir = fc.array(segment, { minLength: 1, maxLength: 3 }).map((parts) => parts.join('/'));
    const file = fc.array(segment, { minLength: 1, maxLength: 3 }).map((parts) => parts.join('/'));
    await fc.assert(
      fc.property(
        dir,
        file,
        fc.constantFrom('/', './'),
        fc.constantFrom('', '/'),
        (directory, target, prefix, slash) => {
          const rebased = rebaseImport(prefix + target, slash + directory + slash);
          // Resolve the rebased import from inside the directory: it must reach the same file.
          const fromRoot = new URL(target, 'http://host/').href;
          const fromDirectory = new URL(rebased, `http://host/${directory}/`).href;
          expect(fromDirectory.replace(/\/$/, '')).toBe(fromRoot.replace(/\/$/, ''));
        }
      ),
      propertyParams(2000)
    );
    await fc.assert(
      fc.property(
        dir,
        fc.constantFrom(
          'https://cdn.example.com/a.js',
          '//cdn.example.com/a.js',
          'data:text/javascript,1'
        ),
        (directory, url) => {
          expect(rebaseImport(url, directory)).toBe(url);
        }
      ),
      propertyParams(100)
    );
  });
});

/** Decodes a source map `mappings` string into [generatedLine, generatedColumn, originalLine, originalColumn]. */
function decodeMappings(mappings: string): Array<[number, number, number, number]> {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const segments: Array<[number, number, number, number]> = [];
  let source = 0;
  let originalLine = 0;
  let originalColumn = 0;
  mappings.split(';').forEach((line, generatedLine) => {
    let generatedColumn = 0;
    for (const segment of line.split(',').filter(Boolean)) {
      const values: number[] = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = chars.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) {
          shift += 5;
          continue;
        }
        values.push(value & 1 ? -(value >> 1) : value >> 1);
        value = 0;
        shift = 0;
      }
      expect(values.length).toBe(4);
      generatedColumn += values[0];
      source += values[1];
      originalLine += values[2];
      originalColumn += values[3];
      expect(source).toBe(0);
      segments.push([generatedLine, generatedColumn, originalLine, originalColumn]);
    }
  });
  return segments;
}

describe('code rewriting and source maps: properties', () => {
  const codeText = fc
    .array(
      fc.constantFrom(
        'const ',
        'a',
        'b1',
        ' = ',
        'foo(',
        ')',
        ';',
        '\n',
        '  ',
        '"s"',
        '$x',
        '.',
        '{',
        '}'
      ),
      { maxLength: 30 }
    )
    .map((parts) => parts.join(''));
  // Non-overlapping replacements, as cut points in the original.
  const edits = (length: number) =>
    fc
      .uniqueArray(fc.nat(length), { maxLength: 8 })
      .map((points) => points.sort((a, b) => a - b))
      .chain((points) => {
        const ranges: Array<[number, number]> = [];
        for (let index = 0; index + 1 < points.length; index += 2)
          ranges.push([points[index], points[index + 1]]);
        return fc.tuple(
          ...ranges.map((range) =>
            fc.tuple(fc.constant(range), fc.constantFrom('', 'X', 'long_name', 'a\nb', '\n'))
          )
        );
      });
  const rewrite = codeText.chain((code) => edits(code.length).map((list) => ({ code, list })));

  it('toString applies every replacement at its original offsets, in any insertion order', async () => {
    await fc.assert(
      fc.property(rewrite, fc.boolean(), ({ code, list }, reverse) => {
        const rewriter = new CodeRewriter(code);
        for (const [[start, end], content] of reverse ? [...list].reverse() : list) {
          rewriter.overwrite(start, end, content);
        }
        let expected = '';
        let cursor = 0;
        for (const [[start, end], content] of list) {
          expected += code.slice(cursor, start) + content;
          cursor = end;
        }
        expect(rewriter.toString()).toBe(expected + code.slice(cursor));
      }),
      propertyParams(2000)
    );
  });

  it('every mapping segment points at the original text it was copied from (#1619, #1620)', async () => {
    await fc.assert(
      fc.property(rewrite, ({ code, list }) => {
        const rewriter = new CodeRewriter(code);
        for (const [[start, end], content] of list) rewriter.overwrite(start, end, content);
        const generated = rewriter.toString();
        const map = rewriter.generateMap('file.js');
        expect(map.sourcesContent).toEqual([code]);

        const generatedLines = generated.split('\n');
        const originalLines = code.split('\n');
        const segments = decodeMappings(map.mappings);
        // One `;` per generated line break.
        expect(map.mappings.split(';').length).toBe(generatedLines.length);

        // Rebuild, per generated offset, whether it was copied and from where.
        const copiedFrom: Array<number | undefined> = [];
        let cursor = 0;
        for (const [[start, end], content] of list) {
          for (let offset = cursor; offset < start; offset++) copiedFrom.push(offset);
          for (let index = 0; index < content.length; index++) copiedFrom.push(undefined);
          cursor = end;
        }
        for (let offset = cursor; offset < code.length; offset++) copiedFrom.push(offset);

        const lineStart = (lines: string[], line: number) =>
          lines.slice(0, line).reduce((total, text) => total + text.length + 1, 0);
        let previous: [number, number] = [-1, -1];
        for (const [generatedLine, generatedColumn, originalLine, originalColumn] of segments) {
          // Segments are ordered and inside both texts.
          expect(generatedLine > previous[0] || generatedColumn > previous[1]).toBe(true);
          previous = [generatedLine, generatedColumn];
          expect(generatedColumn).toBeLessThan(generatedLines[generatedLine].length);
          expect(originalLine).toBeLessThan(originalLines.length);
          expect(originalColumn).toBeLessThanOrEqual(originalLines[originalLine].length);

          const generatedOffset = lineStart(generatedLines, generatedLine) + generatedColumn;
          const originalOffset = lineStart(originalLines, originalLine) + originalColumn;
          const source = copiedFrom[generatedOffset];
          // Copied text maps to exactly where it came from.
          if (source !== undefined) expect(originalOffset).toBe(source);
        }
      }),
      propertyParams(2000)
    );
  });

  it('an unedited file maps every token to itself', async () => {
    await fc.assert(
      fc.property(codeText, (code) => {
        for (const [generatedLine, generatedColumn, originalLine, originalColumn] of decodeMappings(
          createSourceMap(code).mappings
        )) {
          expect([originalLine, originalColumn]).toEqual([generatedLine, generatedColumn]);
        }
        expect(new CodeRewriter(code).generateMap().mappings).toBe(createSourceMap(code).mappings);
      }),
      propertyParams(1000)
    );
  });

  it('rejects overlapping and out-of-range replacements instead of corrupting output', async () => {
    await fc.assert(
      fc.property(
        codeText,
        fc.integer({ min: -3, max: 40 }),
        fc.integer({ min: -3, max: 40 }),
        (code, start, end) => {
          const rewriter = new CodeRewriter(code);
          const valid = start >= 0 && end >= start && end <= code.length;
          if (!valid) {
            expect(() => rewriter.overwrite(start, end, 'x')).toThrow();
            return;
          }
          rewriter.overwrite(start, end, 'x');
          if (end > start) {
            rewriter.overwrite(start, end, 'y');
            expect(() => rewriter.toString()).toThrow(/Overlapping/);
          }
        }
      ),
      propertyParams(1000)
    );
  });
});

describe('PromiseStore: properties', () => {
  it('every get resolves to the value set for its id, in any order of get and set', async () => {
    const operation = fc.tuple(fc.constantFrom('get', 'set'), fc.constantFrom('a', 'b', 'c'));
    await fc.assert(
      fc.asyncProperty(fc.array(operation, { maxLength: 12 }), async (operations) => {
        const store = new PromiseStore<string>();
        const reads: Array<[string, Promise<string>]> = [];
        const firstSet = new Map<string, string>();
        operations.forEach(([kind, id], index) => {
          if (kind === 'get') reads.push([id, store.get(id)]);
          else {
            const value = `${id}${index}`;
            if (!firstSet.has(id)) firstSet.set(id, value);
            store.set(id, Promise.resolve(value));
          }
        });
        for (const [id, read] of reads) {
          if (!firstSet.has(id)) continue;
          const value = await read;
          expect(value.startsWith(id)).toBe(true);
        }
      }),
      propertyParams(500)
    );
  });
});
