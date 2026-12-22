import * as fc from 'fast-check';
import { isIPv6 } from 'node:net';
import { describe, expect, it } from 'vitest';
import { rebaseImport, resolveHashPlaceholderFileName } from '../../utils/buildPaths';
import { formatDevServerHostForOrigin } from '../../utils/devServerHost';
import {
  encodedNameStartsWith,
  getPackageName,
  packageNameDecode,
  packageNameEncode,
} from '../../utils/packageUtils';
import { propertyParams } from './support/params';

describe('package name encoding: properties', () => {
  // `_mf_` can occur in a name: see the open counterexample.
  const part = fc
    .stringMatching(/^[a-z0-9][a-z0-9._-]{0,10}$/)
    .filter((name) => !name.includes('_mf_'));
  const packageName = fc
    .tuple(fc.option(part), part)
    .map(([scope, name]) => (scope === null ? name : `@${scope}/${name}`));
  // Long enough that most encoded names are hashed.
  const subpath = fc
    .array(part, { maxLength: 12, size: 'max' })
    .map((parts) => parts.map((name) => `/${name}`).join(''));
  const specifier = fc.tuple(packageName, subpath).map((parts) => parts.join(''));

  it('decodes to the name and fits a path segment, hashed or not (#1302)', async () => {
    await fc.assert(
      fc.property(specifier, (name) => {
        const encoded = packageNameEncode(name);
        expect(encoded).toMatch(/^\w{1,90}$/);
        expect(packageNameDecode(encoded)).toBe(name);
      }),
      propertyParams(2000)
    );
  });

  it('gives names that differ only at the end distinct encodings (#1302)', async () => {
    await fc.assert(
      fc.property(specifier, part, part, (name, first, second) => {
        fc.pre(first !== second);
        expect(packageNameEncode(`${name}/${first}`)).not.toBe(
          packageNameEncode(`${name}/${second}`)
        );
      }),
      propertyParams(2000)
    );
  });

  it('getPackageName drops the subpath and nothing else', async () => {
    await fc.assert(
      fc.property(packageName, subpath, (name, rest) => {
        expect(getPackageName(name + rest)).toBe(name);
      }),
      propertyParams(500)
    );
  });

  // An encoded name longer than 90 characters is cut to its first 74 and a hash.
  const READABLE_PREFIX = 74;
  const plainLength = (name: string) => name.replace(/[@/.-]/g, '_mf_0_').length;

  it('encodedNameStartsWith accepts exactly the names under `name + separator`', async () => {
    // Lengths around the readable prefix, where the cut falls into the name or the separator.
    const name = fc
      .tuple(packageName, fc.integer({ min: 0, max: 80 }))
      .map(([base, padding]) => base + 'a'.repeat(padding));
    const separator = fc.constantFrom('/', '/', '_', 'x', '-', '.', '_mf');
    await fc.assert(
      fc.property(name, separator, subpath, (owner, extra, rest) => {
        const other = `${owner}${extra}rest${rest}`;
        const length = plainLength(owner);
        // A separator cut by the readable prefix is an open counterexample below.
        const cut = plainLength(other) > 90;
        fc.pre(!cut || length + '_mf_1_'.length <= READABLE_PREFIX || length >= READABLE_PREFIX);
        expect(encodedNameStartsWith(packageNameEncode(other), owner, '/'), other).toBe(
          extra === '/' && (!cut || length < READABLE_PREFIX)
        );
      }),
      propertyParams(3000)
    );
  });

  it.fails('open: a hashed sibling name passes when the readable prefix ends inside the separator', () => {
    const owner = 'a'.repeat(READABLE_PREFIX - 1);
    const sibling = `${owner}_${'b'.repeat(20)}`;
    expect(encodedNameStartsWith(packageNameEncode(sibling), owner, '/')).toBe(false);
  });

  it.fails('open: `_` is legal in npm names, so a literal `_mf_2_` decodes to `-`', () => {
    expect(packageNameDecode(packageNameEncode('a_mf_2_b'))).toBe('a_mf_2_b');
  });
});

describe('path helpers: properties', () => {
  it('formatDevServerHostForOrigin yields a host a URL accepts and keeps (#1213)', async () => {
    const host = fc.oneof(fc.ipV4(), fc.ipV6(), fc.domain(), fc.constantFrom('localhost', '::1'));
    await fc.assert(
      fc.property(host, (value) => {
        const expected = isIPv6(value) ? `[${value}]` : value;
        const { hostname, port } = new URL(`http://${formatDevServerHostForOrigin(value)}:5173/`);
        expect(port).toBe('5173');
        if (value === '0.0.0.0' || value === '::') expect(hostname).toBe('localhost');
        else expect(hostname).toBe(new URL(`http://${expected}/`).hostname);
      }),
      propertyParams(500)
    );
  });

  it('resolveHashPlaceholderFileName drops placeholders and keeps an extension (#1123)', async () => {
    const directory = fc.constantFrom('', 'assets/', 'v1.2/', 'dist\\');
    const placeholders = fc
      .array(fc.constantFrom('[hash]', '-[hash]', '.[hash:8]', '_[hash]'), {
        minLength: 1,
        maxLength: 2,
      })
      .map((parts) => parts.join(''));
    const extension = fc.constantFrom('', '.js', '.mjs');
    await fc.assert(
      fc.property(directory, placeholders, extension, (dir, hash, ext) => {
        expect(resolveHashPlaceholderFileName(`${dir}entry${hash}${ext}`)).toBe(
          `${dir}entry${ext || '.js'}`
        );
      }),
      propertyParams(300)
    );
  });

  it.fails('open: `[hash].js` resolves to the dotfile `.js.js`', () => {
    expect(resolveHashPlaceholderFileName('assets/[hash].js')).not.toBe('assets/.js.js');
  });

  it('rebaseImport keeps the target when the importer moves into the directory (#786)', async () => {
    const path = fc
      .array(fc.constantFrom('static', 'js', 'jsx', 'main.tsx'), { minLength: 1, maxLength: 3 })
      .map((segments) => segments.join('/'));
    await fc.assert(
      fc.property(
        path,
        path,
        fc.constantFrom('/', './', ''),
        fc.constantFrom('', '/'),
        (directory, target, prefix, slash) => {
          const rebased = rebaseImport(prefix + target, slash + directory + slash);
          expect(rebased).toMatch(/^\.\.?\//);
          const resolved = new URL(rebased, `http://host/${directory}/`).pathname;
          expect(resolved.replace(/\/$/, '')).toBe(`/${target}`);
        }
      ),
      propertyParams(1000)
    );
  });
});
