import { satisfy } from '@module-federation/runtime/core';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  normalizeModuleFederationOptions,
  normalizeRemotes,
} from '../../utils/normalizeModuleFederationOptions';
import { getCommonSharedSubpaths } from '../../utils/pathNormalization';
import {
  findSharedKey,
  getSharedRuntimeKey,
  matchesSharedSource,
} from '../../utils/sharedKeyMatcher';
import { propertyParams } from './support/params';

vi.mock('../../utils/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/logger')>()),
  mfWarn: vi.fn(),
}));

const word = fc.stringMatching(/^[a-z][a-z0-9_.-]{0,8}$/);
const scopedName = fc.tuple(word, word).map(([scope, name]) => `@${scope}/${name}`);
const urlEntry = fc.oneof(
  fc
    .tuple(word, word)
    .map(([host, file]) => `https://${host}.example.com/${file}/mf-manifest.json`),
  fc.tuple(word, word).map(([host, file]) => `http://localhost:5173/${host}/${file}.js`),
  // An `@` after the name/entry separator belongs to the entry (#1656).
  fc.tuple(word, word).map(([pkg, file]) => `https://unpkg.com/${pkg}@1.2.3/${file}.js`),
  fc.tuple(word, word).map(([user, host]) => `https://${user}@${host}.example.com/remoteEntry.js`),
  word.map((file) => `/static/${file}/remoteEntry.js`),
  word.map((file) => `./${file}/mf-manifest.json`)
);

describe('remote string normalization: properties', () => {
  it('splits `name@entry` at the separator, for scoped and unscoped names (#739)', async () => {
    await fc.assert(
      fc.property(fc.oneof(word, scopedName), urlEntry, word, (name, entry, alias) => {
        const remote = normalizeRemotes({ [alias]: `${name}@${entry}` })[alias];
        expect(remote.entryGlobalName).toBe(name);
        expect(remote.entry).toBe(entry);
        expect(remote.name).toBe(alias);
      }),
      propertyParams(1000)
    );
  });

  it('keeps a URL or path with no `name@` prefix whole, even when it contains `@` (#1656)', async () => {
    const pathWithAt = fc.oneof(
      urlEntry,
      fc.tuple(word, word).map(([scope, name]) => `packages/@${scope}/${name}/remoteEntry.js`),
      fc.tuple(word, word).map(([a, b]) => `..\\${a}@${b}\\remoteEntry.js`)
    );
    await fc.assert(
      fc.property(pathWithAt, word, (entry, alias) => {
        const remote = normalizeRemotes({ [alias]: entry })[alias];
        expect(remote.entry).toBe(entry);
        expect(remote.entryGlobalName).toBe(entry);
      }),
      propertyParams(1000)
    );
  });

  it('never drops or invents characters, whatever the string', async () => {
    const remoteLike = fc.string({ unit: fc.constantFrom(...'@@/\\:.ab'), maxLength: 10 });
    await fc.assert(
      fc.property(remoteLike, (value) => {
        const { entry, entryGlobalName } = normalizeRemotes({ r: value }).r;
        if (entry === value) expect(entryGlobalName).toBe(value);
        else {
          expect(`${entryGlobalName}@${entry}`).toBe(value);
          expect(entryGlobalName).not.toBe('');
        }
      }),
      propertyParams(1000)
    );
  });
});

const normalizeShared = (shared: unknown) =>
  normalizeModuleFederationOptions({ name: 'host', shared } as never).shared;

// Not installed, so versions come only from the configuration under test.
const packageName = fc
  .tuple(fc.constantFrom('mf-prop-', '@mf-prop/'), fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/))
  .map((parts) => parts.join(''));
const major = fc.integer({ min: 1, max: 30 });
const version = fc
  .tuple(major, fc.nat(30), fc.nat(30), fc.constantFrom('', '', '-rc.0'))
  .map(([x, y, z, suffix]) => `${x}.${y}.${z}${suffix}`);
/** A range and the version in it that normalization should infer. */
const rangeFromVersion = fc
  .tuple(
    version,
    fc.constantFrom<(v: string) => string>(
      (v) => v,
      (v) => `=${v}`,
      (v) => `^${v}`,
      (v) => `~${v}`,
      (v) => `>=${v}`,
      (v) => `>=${v} <99.0.0`,
      (v) => `${v} - 99.0.0`,
      (v) => `^${v} || ^99.0.0`
    )
  )
  .map(([v, toRange]) => ({ version: v, range: toRange(v) }));
const semverRange = fc.oneof(
  rangeFromVersion.map(({ range }) => range),
  fc.constantFrom('*', 'x', '1.x', '^18', '>=16.8.0 <20', '^1.2.3-rc.0+build.5')
);
// Valid in package.json, but not ranges the runtime's `satisfy()` understands (#1160).
const nonSemverRange = fc.oneof(
  version.map((v) => `workspace:^${v}`),
  fc.tuple(word, version).map(([alias, v]) => `npm:${alias}@${v}`),
  fc.constantFrom(
    'workspace:*',
    'catalog:',
    'catalog:react18',
    'link:../pkg',
    'latest',
    'user/repo',
    'github:user/repo#semver:^1.0.0',
    'git+https://github.com/user/repo.git',
    'https://example.com/pkg.tgz',
    '',
    '   '
  )
);

describe('shared option normalization: properties', () => {
  it('keeps a semver range, as a string value (#1655) or as requiredVersion', async () => {
    await fc.assert(
      fc.property(packageName, semverRange, fc.boolean(), (pkg, range, asString) => {
        const value = asString ? range : { requiredVersion: range };
        const item = normalizeShared({ [pkg]: value })[pkg];
        expect(item.name).toBe(pkg);
        expect(item.shareConfig.requiredVersion).toBe(range);
      }),
      propertyParams(500)
    );
  });

  it('replaces any other requiredVersion by a range that accepts the share (#1160)', async () => {
    const config = fc.record(
      {
        requiredVersion: nonSemverRange,
        version,
        import: fc.constant(false),
        singleton: fc.boolean(),
      },
      { requiredKeys: ['requiredVersion'] }
    );
    await fc.assert(
      fc.property(packageName, fc.oneof(config, nonSemverRange), (pkg, value) => {
        const item = normalizeShared({ [pkg]: value })[pkg];
        const required = item.shareConfig.requiredVersion as string;
        expect(satisfy(item.version ?? '1.0.0', required), required).toBe(true);
      }),
      propertyParams(1000)
    );
  });

  it('infers a version that requiredVersion accepts', async () => {
    await fc.assert(
      fc.property(packageName, rangeFromVersion, (pkg, { version: expected, range }) => {
        const item = normalizeShared({ [pkg]: { requiredVersion: range } })[pkg];
        expect(item.version).toBe(expected);
        expect(satisfy(expected, range)).toBe(true);
      }),
      propertyParams(500)
    );
  });

  it.fails('open: the version inferred from an exclusive bound is outside the range', () => {
    const item = normalizeShared({ 'mf-prop': { requiredVersion: '<2.0.0' } })['mf-prop'];
    expect(satisfy(item.version!, '<2.0.0')).toBe(true);
  });

  it('accepts request and shareKey only when both or neither are prefixes', async () => {
    const maybePrefix = fc
      .tuple(packageName, fc.constantFrom('', '/'))
      .map((parts) => parts.join(''));
    const config = fc.record({ request: maybePrefix, shareKey: maybePrefix }, { requiredKeys: [] });
    await fc.assert(
      fc.property(maybePrefix, config, (key, value) => {
        const { request = key, shareKey = key } = value;
        const normalize = () => normalizeShared({ [key]: value });
        if (request.endsWith('/') === shareKey.endsWith('/')) {
          expect(normalize()[key].shareConfig).toMatchObject(value);
        } else expect(normalize).toThrow(/must both end with/);
      }),
      propertyParams(500)
    );
  });
});

// Few paths, so requests, prefixes and common subpaths (`react/jsx-runtime`) collide often.
const PATHS = ['react', 'react/client', 'react/jsx-runtime', 'react-dom', 'react-dom/client'];
const source = fc.constantFrom(...PATHS, 'react/client/deep', 'react-dom/server', 'preact');
const sharePath = fc.constantFrom(...PATHS);
const prefix = sharePath.map((path) => `${path}/`);

type ShareConfig = { import?: false; request?: string; shareKey?: string };
type Shared = Record<string, { name: string; shareConfig: ShareConfig }>;

const requestOf = (key: string, { shareConfig }: Shared[string]) => shareConfig.request ?? key;
const shareKeyOf = (key: string, { shareConfig }: Shared[string]) => shareConfig.shareKey ?? key;

// Request and share key are both prefixes or neither: normalization rejects a mix.
const sharedItem = fc.constantFrom(sharePath, prefix).chain((name) =>
  fc.record({
    name,
    shareConfig: fc.oneof(
      fc.constantFrom<ShareConfig>({}, { import: false }),
      fc.record<ShareConfig>({ request: name, shareKey: name }, { requiredKeys: [] })
    ),
  })
);
const sharedLookup: fc.Arbitrary<Shared> = fc
  .array(sharedItem, { minLength: 1, maxLength: 5, size: 'max' })
  .map((items) => Object.fromEntries(items.map((item) => [item.name, item])));

describe('shared key matching: properties', () => {
  it('finds the exact request, else a common subpath, else the longest prefix (#1320)', async () => {
    await fc.assert(
      fc.property(sharedLookup, source, (shared, id) => {
        const matching = Object.keys(shared).filter((key) =>
          matchesSharedSource(id, key, shared[key])
        );
        const request = (key: string) => requestOf(key, shared[key]);
        const exact = matching.filter((key) => request(key) === id);
        // `import: false` covers only the configured key, not the package's common subpaths.
        const subpaths = matching.filter(
          (key) =>
            getCommonSharedSubpaths(key).includes(id) &&
            Object.keys(shared[key].shareConfig).length === 0
        );
        const prefixes = matching.filter((key) => request(key).endsWith('/'));
        const longest = Math.max(...prefixes.map((key) => request(key).length));
        const expected = [
          exact,
          subpaths,
          prefixes.filter((key) => request(key).length === longest),
        ].find((keys) => keys.length > 0);

        const found = findSharedKey(id, shared);
        if (expected) expect(expected).toContain(found);
        else expect(found).toBeUndefined();
      }),
      propertyParams(3000)
    );
  });

  it.fails('open: which of `react` and `react/` covers a common subpath depends on their order', () => {
    const root = { name: 'react', shareConfig: {} };
    const prefixed = { name: 'react/', shareConfig: {} };
    expect(findSharedKey('react/jsx-runtime', { react: root, 'react/': prefixed })).toBe(
      findSharedKey('react/jsx-runtime', { 'react/': prefixed, react: root })
    );
  });

  it('a lookup does not depend on earlier lookups (#1111, #1214)', async () => {
    await fc.assert(
      fc.property(
        sharedLookup,
        fc.array(source, { maxLength: 6 }),
        source,
        (shared, warmup, id) => {
          const fresh = findSharedKey(id, structuredClone(shared));
          for (const earlier of [...warmup, id]) findSharedKey(earlier, shared);
          expect(findSharedKey(id, shared)).toBe(fresh);
        }
      ),
      propertyParams(1000)
    );
  });

  it('a runtime key is concrete: never a prefix, and stable when resolved again', async () => {
    await fc.assert(
      fc.property(sharedLookup, source, (shared, id) => {
        const key = findSharedKey(id, shared);
        if (key === undefined) return;
        const item = shared[key];
        const request = requestOf(key, item);
        const shareKey = shareKeyOf(key, item);
        // A share key nested under its own request prefix is an open counterexample below.
        fc.pre(!request.endsWith('/') || shareKey === request || !shareKey.startsWith(request));
        const runtimeKey = getSharedRuntimeKey(id, item);
        expect(runtimeKey.endsWith('/'), `${id} via ${key} -> ${runtimeKey}`).toBe(false);
        expect(getSharedRuntimeKey(runtimeKey, item)).toBe(runtimeKey);
      }),
      propertyParams(2000)
    );
  });

  it('a prefix share replaces the request prefix by the share key', async () => {
    const config = fc.record({ request: prefix, shareKey: prefix }, { requiredKeys: [] });
    await fc.assert(
      fc.property(prefix, config, source, (name, shareConfig, rest) => {
        const { request = name, shareKey = name } = shareConfig;
        expect(getSharedRuntimeKey(request + rest, { name, shareConfig })).toBe(shareKey + rest);
      }),
      propertyParams(1000)
    );
  });

  it.fails('open: a share key nested under its request prefix grows each time it is resolved', () => {
    const item = { name: 'lib/', shareConfig: { shareKey: 'lib/v2/' } };
    const runtimeKey = getSharedRuntimeKey('lib/button', item);
    expect(getSharedRuntimeKey(runtimeKey, item)).toBe(runtimeKey);
  });
});
