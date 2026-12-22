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
  type SharedKeyLookup,
} from '../../utils/sharedKeyMatcher';
import { propertyParams } from './support/params';

vi.mock('../../utils/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/logger')>()),
  mfWarn: vi.fn(),
}));

const word = fc.stringMatching(/^[a-z][a-z0-9_.-]{0,8}$/);
const unscopedName = word.filter((name) => !/[@/\\]/.test(name));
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
      fc.property(fc.oneof(unscopedName, scopedName), urlEntry, word, (name, entry, alias) => {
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
    await fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (value) => {
        const remote = normalizeRemotes({ r: value }).r;
        const whole = remote.entry === value && remote.entryGlobalName === value;
        const split = `${remote.entryGlobalName}@${remote.entry}` === value;
        expect(whole || split, JSON.stringify(value)).toBe(true);
        if (!whole) expect(remote.entryGlobalName).not.toBe('');
      }),
      propertyParams(3000)
    );
  });
});

function normalizeShared(shared: unknown) {
  return normalizeModuleFederationOptions({ name: 'host', shared } as never).shared;
}

// Not installed, so versions come only from the configuration under test.
const packageName = fc
  .oneof(word, scopedName)
  .map((name) => `mf-prop-${name.replace('@', '')}`.replace(/\.+$/, ''));
const version = fc.tuple(fc.nat(30), fc.nat(30), fc.nat(30)).map((parts) => parts.join('.'));
const semverRange = fc.oneof(
  version,
  version.map((v) => `^${v}`),
  version.map((v) => `~${v}`),
  version.map((v) => `>=${v}`),
  fc.tuple(version, version).map(([a, b]) => `>=${a} <${b}`),
  fc.tuple(version, version).map(([a, b]) => `^${a} || ^${b}`),
  fc.tuple(version, version).map(([a, b]) => `${a} - ${b}`),
  fc.constantFrom('*', 'x', '1.x', '^18', '>=16.8.0 <20', '1.2.3-beta.1', '^1.2.3-rc.0+build.5')
);
// Valid in package.json, but not ranges the runtime's `satisfy()` understands (#1160).
const nonSemverRange = fc.oneof(
  version.map((v) => `workspace:^${v}`),
  fc.constantFrom(
    'workspace:*',
    'workspace:~',
    'catalog:',
    'catalog:react18',
    'link:../pkg',
    'file:../pkg',
    'portal:../pkg',
    'latest',
    'next',
    'user/repo',
    'github:user/repo#semver:^1.0.0',
    'git+https://github.com/user/repo.git',
    'https://example.com/pkg.tgz',
    '',
    '   '
  ),
  fc.tuple(word, version).map(([alias, v]) => `npm:${alias}@${v}`)
);

/** The shape `satisfy()` accepts: what `requiredVersion` must always be. */
const SATISFY_COMPARATOR =
  /^(?:[<>=~^]*v?(?:\d+|[xX*])(?:\.(?:\d+|[xX*]))*(?:-[\w.-]+)?(?:\+[\w.-]+)?|[<>=~^]+|[xX*]|-)$/;
const isSatisfyRange = (range: string) =>
  range.trim() !== '' &&
  range.split('||').every((alternative) => {
    const comparators = alternative.trim().split(/\s+/).filter(Boolean);
    return comparators.length > 0 && comparators.every((c) => SATISFY_COMPARATOR.test(c));
  });

describe('shared option normalization: properties', () => {
  it('reads a version string value as requiredVersion (#1655)', async () => {
    await fc.assert(
      fc.property(packageName, semverRange, (pkg, range) => {
        const item = normalizeShared({ [pkg]: range })[pkg];
        expect(item.name).toBe(pkg);
        expect(item.shareConfig.requiredVersion).toBe(range);
        expect(item.shareConfig.import).toBeUndefined();
      }),
      propertyParams(500)
    );
  });

  it('keeps `requiredVersion: false` (#900) and any usable range', async () => {
    await fc.assert(
      fc.property(
        packageName,
        fc.oneof(fc.constant(false as const), semverRange),
        (pkg, required) => {
          const item = normalizeShared({ [pkg]: { requiredVersion: required } })[pkg];
          expect(item.shareConfig.requiredVersion).toBe(required);
        }
      ),
      propertyParams(500)
    );
  });

  it('never hands the runtime a requiredVersion that is not a semver range (#1160)', async () => {
    const anyRequired = fc.oneof(semverRange, nonSemverRange, fc.string({ maxLength: 12 }));
    const config = fc.record(
      {
        requiredVersion: fc.oneof(anyRequired, fc.constant(false as const)),
        version: version,
        import: fc.constantFrom(false as const, undefined),
        singleton: fc.boolean(),
      },
      { requiredKeys: [] }
    );
    await fc.assert(
      fc.property(packageName, fc.oneof(config, anyRequired), (pkg, value) => {
        // A string equal to the key is the array-style shorthand, not a version.
        fc.pre(typeof value !== 'string' || value !== pkg);
        const shared = normalizeShared({ [pkg]: value });
        for (const item of Object.values(shared)) {
          const required = item.shareConfig.requiredVersion;
          if (required === false) {
            expect(typeof value === 'object' && value.requiredVersion).toBe(false);
          } else {
            expect(typeof required).toBe('string');
            expect(isSatisfyRange(required as string), JSON.stringify(required)).toBe(true);
          }
        }
      }),
      propertyParams(1500)
    );
  });

  it('infers the version from requiredVersion as a version requiredVersion accepts', async () => {
    await fc.assert(
      fc.property(
        packageName,
        version,
        fc.constantFrom('', '^', '~', '>=', '='),
        (pkg, v, operator) => {
          const item = normalizeShared({ [pkg]: { requiredVersion: `${operator}${v}` } })[pkg];
          expect(item.version).toBe(v);
        }
      ),
      propertyParams(500)
    );
  });

  it('normalizes a trailing-slash key to one entry (#837, #1148)', async () => {
    await fc.assert(
      fc.property(packageName, (pkg) => {
        const shared = normalizeShared([`${pkg}/`]);
        // An unknown package keeps its prefix; known ones collapse to the root.
        expect(Object.keys(shared)).toEqual([`${pkg}/`]);
      }),
      propertyParams(200)
    );
    for (const key of ['vue/', 'react-dom/', 'lit/']) {
      const keys = Object.keys(normalizeShared([key]));
      expect(keys).toContain(getCommonSharedSubpaths(key).length > 0 ? key.slice(0, -1) : key);
      expect(keys).not.toContain(getCommonSharedSubpaths(key).length > 0 ? key : key.slice(0, -1));
    }
    expect(Object.keys(normalizeShared(['react/']))).toEqual(['react/']);
  });

  it('accepts request and shareKey only when both or neither are prefixes', async () => {
    const maybePrefix = fc
      .tuple(packageName, fc.boolean())
      .map(([name, slash]) => (slash ? `${name}/` : name));
    await fc.assert(
      fc.property(
        maybePrefix,
        fc.option(maybePrefix),
        fc.option(maybePrefix),
        (key, request, shareKey) => {
          const value = {
            ...(request === null ? {} : { request }),
            ...(shareKey === null ? {} : { shareKey }),
          };
          const consistent = (request ?? key).endsWith('/') === (shareKey ?? key).endsWith('/');
          if (consistent) expect(() => normalizeShared({ [key]: value })).not.toThrow();
          else expect(() => normalizeShared({ [key]: value })).toThrow(/must both end with/);
        }
      ),
      propertyParams(500)
    );
  });
});

// Keys built from few segments so prefixes, subpaths and exact keys collide often.
const segment = fc.constantFrom(
  'react',
  'react-dom',
  'vue',
  'lodash',
  '@scope/ui',
  'a',
  'b',
  'client',
  'dist'
);
const sharePath = fc.array(segment, { minLength: 1, maxLength: 3 }).map((parts) => parts.join('/'));
const shareKeyArb = fc
  .tuple(sharePath, fc.boolean())
  .map(([path, prefix]) => (prefix ? `${path}/` : path));

const sharedLookup: fc.Arbitrary<SharedKeyLookup> = fc
  .uniqueArray(
    fc.tuple(
      shareKeyArb,
      fc.record(
        {
          import: fc.constantFrom(false as const, undefined),
          request: fc.option(shareKeyArb, { nil: undefined }),
          shareKey: fc.option(shareKeyArb, { nil: undefined }),
        },
        { requiredKeys: [] }
      )
    ),
    { selector: ([key]) => key, minLength: 1, maxLength: 6 }
  )
  .map((entries) =>
    Object.fromEntries(
      entries
        // What normalization rejects: a prefix request with a non-prefix share key or the reverse.
        .filter(
          ([key, config]) =>
            (config.request ?? key).endsWith('/') === (config.shareKey ?? key).endsWith('/')
        )
        .map(([key, shareConfig]) => [key, { name: key, shareConfig }])
    )
  );

function nestsUnderRequest(
  key: string,
  config: { request?: unknown; shareKey?: unknown } | undefined
) {
  const request = typeof config?.request === 'string' ? config.request : key;
  const shareKey = typeof config?.shareKey === 'string' ? config.shareKey : key;
  return request.endsWith('/') && shareKey !== request && shareKey.startsWith(request);
}

describe('shared key matching: properties', () => {
  it('the indexed lookup only returns a key whose share matches the source', async () => {
    await fc.assert(
      fc.property(sharedLookup, sharePath, (shared, source) => {
        const key = findSharedKey(source, shared);
        if (key === undefined) return;
        expect(Object.hasOwn(shared, key)).toBe(true);
        expect(matchesSharedSource(source, key, shared[key])).toBe(true);
      }),
      propertyParams(3000)
    );
  });

  it('the indexed lookup finds a key whenever some share matches the source', async () => {
    await fc.assert(
      fc.property(sharedLookup, sharePath, (shared, source) => {
        const matching = Object.keys(shared).filter(
          (key) =>
            matchesSharedSource(source, key, shared[key]) &&
            // `import: false` covers only its configured key, not the package's common subpaths.
            (shared[key]?.shareConfig?.import !== false ||
              !getCommonSharedSubpaths(key).includes(source))
        );
        if (matching.length > 0) expect(findSharedKey(source, shared)).toBeDefined();
      }),
      propertyParams(3000)
    );
  });

  it('prefers an exact key, then the longest prefix (#1320)', async () => {
    await fc.assert(
      fc.property(sharedLookup, sharePath, (shared, source) => {
        const requestOf = (key: string) =>
          (shared[key]?.shareConfig?.request as string | undefined) ?? key;
        const key = findSharedKey(source, shared);
        const exact = Object.keys(shared).filter((candidate) => requestOf(candidate) === source);
        if (exact.length > 0) {
          expect(exact).toContain(key);
          return;
        }
        if (key === undefined || !requestOf(key).endsWith('/')) return;
        for (const other of Object.keys(shared)) {
          const request = requestOf(other);
          if (!request.endsWith('/')) continue;
          if (source === request.slice(0, -1) || source.startsWith(request)) {
            expect(requestOf(key).length).toBeGreaterThanOrEqual(request.length);
          }
        }
      }),
      propertyParams(3000)
    );
  });

  it('a lookup does not depend on earlier lookups (#1111, #1214)', async () => {
    await fc.assert(
      fc.property(
        sharedLookup,
        fc.array(sharePath, { maxLength: 6 }),
        sharePath,
        (shared, warmup, source) => {
          const fresh = findSharedKey(source, structuredClone(shared));
          for (const earlier of warmup) findSharedKey(earlier, shared);
          expect(findSharedKey(source, shared)).toBe(fresh);
          expect(findSharedKey(source, shared)).toBe(fresh);
        }
      ),
      propertyParams(1500)
    );
  });

  it('a runtime key is concrete: never a prefix, and stable when resolved again', async () => {
    await fc.assert(
      fc.property(sharedLookup, sharePath, (shared, source) => {
        const key = findSharedKey(source, shared);
        if (key === undefined) return;
        const config = shared[key]?.shareConfig;
        // A share key nested under its own request prefix is ambiguous: see the open counterexample.
        fc.pre(!nestsUnderRequest(key, config));
        const runtimeKey = getSharedRuntimeKey(source, shared[key]);
        expect(runtimeKey.endsWith('/'), `${source} via ${key} -> ${runtimeKey}`).toBe(false);
        expect(getSharedRuntimeKey(runtimeKey, shared[key])).toBe(runtimeKey);
      }),
      propertyParams(3000)
    );
  });

  it('distinct sources under one prefix share get distinct runtime keys', async () => {
    const prefix = sharePath.map((path) => `${path}/`);
    await fc.assert(
      fc.property(
        prefix,
        fc.option(prefix, { nil: undefined }),
        fc.option(prefix, { nil: undefined }),
        sharePath,
        sharePath,
        (key, request, shareKey, first, second) => {
          fc.pre(first !== second);
          const item = { name: key, shareConfig: { request, shareKey } };
          const base = request ?? key;
          expect(getSharedRuntimeKey(base + first, item)).not.toBe(
            getSharedRuntimeKey(base + second, item)
          );
          expect(getSharedRuntimeKey(base + first, item)).toBe((shareKey ?? key) + first);
        }
      ),
      propertyParams(2000)
    );
  });

  // `it.fails` turns red when this is fixed (for example by rejecting the config).
  it.fails('open: a share key nested under its request prefix resolves differently each time', () => {
    const item = {
      name: 'react',
      shareConfig: { request: 'react-dom/', shareKey: 'react-dom/react/' },
    };
    const runtimeKey = getSharedRuntimeKey('react-dom/react', item);
    expect(getSharedRuntimeKey(runtimeKey, item)).toBe(runtimeKey);
  });
});
