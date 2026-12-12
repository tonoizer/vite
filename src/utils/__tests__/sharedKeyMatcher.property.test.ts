/**
 * Property tests for shared-key matching.
 *
 * - The fast matcher (`findSharedKey`) and the per-key predicate
 *   (`matchesSharedSource`) agree: the key found matches, and a source some key
 *   matches is never left unmatched (#1215, SSR and wildcard alignment).
 * - Precedence: an exact request wins over common subpaths and prefixes, and the
 *   longest prefix wins among prefixes.
 * - Lookups are deterministic across repeated calls (#1214) and see changes after
 *   `invalidateSharedKeyMatcher` (#1111).
 * - Runtime keys of matched sources never end with `/` (#837), and a prefix share
 *   carries the concrete suffix to its runtime key.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  findSharedKey,
  getSharedRequest,
  getSharedRuntimeKey,
  invalidateSharedKeyMatcher,
  matchesSharedSource,
  type SharedKeyLookup,
} from '../sharedKeyMatcher';
import { numRuns } from './propertyRuns';

const NUM_RUNS = numRuns(500);

const packageBase = fc.constantFrom('react', 'react-dom', 'vue', 'lodash', '@scope/ui', 'solid-js');
const shareEntry = fc
  .record({
    base: packageBase,
    prefix: fc.boolean(),
    alias: fc.boolean(),
    shareKey: fc.option(fc.constantFrom('shared', 'shared/', 'react'), { nil: undefined }),
    importFalse: fc.boolean(),
  })
  .map(({ base, prefix, alias, shareKey, importFalse }) => {
    const request = prefix ? `${base}/` : base;
    // An alias of a prefix request is itself a prefix key.
    const key = alias ? (prefix ? 'alias/' : 'my-lib') : request;
    const shareConfig: Record<string, unknown> = {};
    if (alias) shareConfig.request = request;
    // A prefix share key ends with `/`, any other does not.
    if (shareKey) shareConfig.shareKey = `${shareKey.replace(/\/$/, '')}${prefix ? '/' : ''}`;
    if (importFalse) shareConfig.import = false;
    return [key, { name: key, shareConfig }] as const;
  });
const sharedConfig = fc
  .array(shareEntry, { minLength: 1, maxLength: 5 })
  .map((entries) => Object.fromEntries(entries) as SharedKeyLookup);

const source = fc.oneof(
  packageBase,
  packageBase.map((base) => `${base}/`),
  fc
    .tuple(packageBase, fc.constantFrom('jsx-runtime', 'client', 'debounce', 'a/b', 'web'))
    .map(([base, rest]) => `${base}/${rest}`),
  fc.constantFrom(
    'vue/dist/vue.esm-bundler.js',
    'react/jsx-dev-runtime',
    'react-dom/client',
    'solid-js/web',
    'my-lib',
    'alias',
    'unrelated',
    'reactive'
  )
);

const matchingKeys = (shared: SharedKeyLookup, request: string) =>
  Object.keys(shared).filter((key) => matchesSharedSource(request, key, shared[key]));

describe('shared key matcher properties', () => {
  it('finds a key that matches, whenever any key matches', () => {
    fc.assert(
      fc.property(sharedConfig, source, (shared, request) => {
        const found = findSharedKey(request, shared);
        const matching = matchingKeys(shared, request);
        expect({
          shared,
          request,
          found,
          matches: found === undefined || matching.includes(found),
        }).toEqual({
          shared,
          request,
          found,
          matches: true,
        });
        expect({ shared, request, unmatched: matching.length > 0 && found === undefined }).toEqual({
          shared,
          request,
          unmatched: false,
        });
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('prefers an exact request, then the longest prefix', () => {
    fc.assert(
      fc.property(sharedConfig, source, (shared, request) => {
        const found = findSharedKey(request, shared);
        if (found === undefined) return;
        const requests = Object.keys(shared).map((key) => getSharedRequest(key, shared[key]));
        if (requests.includes(request)) {
          expect(getSharedRequest(found, shared[found])).toBe(request);
          return;
        }
        const foundRequest = getSharedRequest(found, shared[found]);
        if (!foundRequest.endsWith('/')) return;
        const longestPrefix = Math.max(
          ...requests
            .filter((r) => r.endsWith('/') && (request === r.slice(0, -1) || request.startsWith(r)))
            .map((r) => r.length)
        );
        expect(foundRequest.length).toBe(longestPrefix);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('answers the same on every call and follows invalidated changes', () => {
    fc.assert(
      fc.property(
        sharedConfig,
        sharedConfig,
        fc.array(source, { minLength: 1, maxLength: 6 }),
        (shared, replacement, requests) => {
          const first = requests.map((request) => findSharedKey(request, shared));
          expect(requests.map((request) => findSharedKey(request, shared))).toEqual(first);

          for (const key of Object.keys(shared)) delete shared[key];
          Object.assign(shared, replacement);
          invalidateSharedKeyMatcher(shared);
          const fresh = { ...replacement };
          expect(requests.map((request) => findSharedKey(request, shared))).toEqual(
            requests.map((request) => findSharedKey(request, fresh))
          );
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });

  it('gives matched sources runtime keys without a trailing slash', () => {
    fc.assert(
      fc.property(sharedConfig, source, (shared, request) => {
        for (const key of matchingKeys(shared, request)) {
          const runtimeKey = getSharedRuntimeKey(request, shared[key]);
          expect({ key, request, runtimeKey, trailingSlash: runtimeKey.endsWith('/') }).toEqual({
            key,
            request,
            runtimeKey,
            trailingSlash: false,
          });
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('carries the concrete suffix of a prefix share into its runtime key', () => {
    fc.assert(
      fc.property(
        packageBase,
        fc.constantFrom('client', 'a/b', 'debounce'),
        fc.option(fc.constantFrom('shared/', 'x/y/'), { nil: undefined }),
        (base, rest, shareKey) => {
          const item = { name: `${base}/`, shareConfig: shareKey ? { shareKey } : {} };
          expect(getSharedRuntimeKey(`${base}/${rest}`, item)).toBe(
            `${shareKey ?? `${base}/`}${rest}`
          );
          expect(getSharedRuntimeKey(base, item)).toBe((shareKey ?? `${base}/`).slice(0, -1));
          expect(getSharedRuntimeKey(`${base}/`, item)).toBe((shareKey ?? `${base}/`).slice(0, -1));
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('shared key regressions found by the properties', () => {
  it('does not match common subpaths of an import:false share in either matcher', () => {
    const shared = { react: { name: 'react', shareConfig: { import: false } } };
    expect(findSharedKey('react/jsx-runtime', shared)).toBeUndefined();
    expect(matchesSharedSource('react/jsx-runtime', 'react', shared.react)).toBe(false);
    expect(findSharedKey('react', shared)).toBe('react');
  });

  it('gives a prefix request with a trailing slash the base runtime key', () => {
    expect(getSharedRuntimeKey('lodash/', { name: 'lodash/', shareConfig: {} })).toBe('lodash');
  });
});
