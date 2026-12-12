/**
 * Property tests for small helpers the generated runtime code depends on.
 *
 * - normalizeRemotes splits `name@entry` at the first `@` after an optional
 *   package scope, whatever the entry URL contains (#593).
 * - VirtualModule import ids are deterministic (#1167), bounded in length so
 *   chunk file names stay short (#1302), and lead back to their module from any
 *   of the forms Vite passes around (`\0` prefix, `/@id/__x00__`, queries).
 * - normalizeVirtualModuleId is idempotent.
 * - readResponseTextBounded returns the body exactly when it fits the byte limit,
 *   however it is chunked and whatever Content-Length claims (#945).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readResponseTextBounded, SsrFetchBodyTooLargeError } from '../fetchWithTimeout';
import { normalizeRemotes } from '../normalizeModuleFederationOptions';
import VirtualModule, { normalizeVirtualModuleId, toViteEncodedId } from '../VirtualModule';
import { numRuns } from './propertyRuns';

const NUM_RUNS = numRuns(300);

const namePart = fc.stringMatching(/^[a-z][a-z0-9_-]{0,12}$/);
const packageName = fc.oneof(
  namePart,
  fc.tuple(namePart, namePart).map(([scope, name]) => `@${scope}/${name}`)
);

describe('normalizeRemotes properties', () => {
  it('splits name@entry at the first @ after the scope', () => {
    const entry = fc.oneof(
      fc.webUrl({ withQueryParameters: true, withFragments: true }),
      fc.webUrl().map((url) => url.replace('://', '://user@')),
      fc.constantFrom('http://localhost:5001/remoteEntry.js', 'https://x.y/@scope/pkg@1/entry.js')
    );
    fc.assert(
      fc.property(packageName, entry, (globalName, url) => {
        const { remote } = normalizeRemotes({ remote: `${globalName}@${url}` });
        expect(remote).toMatchObject({ entryGlobalName: globalName, entry: url, name: 'remote' });
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('VirtualModule id properties', () => {
  const subpath = fc.array(fc.stringMatching(/^[a-zA-Z0-9._-]{1,16}$/), { maxLength: 6 });
  const moduleName = fc
    .tuple(packageName, subpath)
    .map(([name, parts]) => [name, ...parts].join('/'))
    .filter((name) => !name.includes('_mf_'));
  const scope = fc.constantFrom('__mfe_internal__host', '__mfe_internal__remote-app', 'a.b@c/d');
  const tag = fc.constantFrom('__mf_v__', '__loadShare__', '__prebuild__');

  it('leads back to the module from every id form Vite uses', () => {
    fc.assert(
      fc.property(moduleName, scope, tag, (name, scopeName, moduleTag) => {
        const module = new VirtualModule(name, moduleTag, '', scopeName);
        const importId = module.getImportId();
        expect(module.getImportId()).toBe(importId);
        expect(new VirtualModule(name, moduleTag, '', scopeName).getImportId()).toBe(importId);
        for (const id of [
          importId,
          `\0${importId}`,
          toViteEncodedId(importId),
          `${importId}?v=1`,
        ]) {
          expect(normalizeVirtualModuleId(id)).toBe(importId);
          expect(VirtualModule.findName(moduleTag, id)).toBe(name);
          expect(VirtualModule.findById(id)?.name).toBe(name);
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('keeps ids short enough for file names, however long the specifier', () => {
    fc.assert(
      fc.property(moduleName, fc.nat(6), scope, (name, repeat, scopeName) => {
        const long = `${name}${'/deeply-nested-segment'.repeat(repeat * 4)}`;
        const importId = new VirtualModule(long, '__mf_v__', '', scopeName).getImportId();
        expect(importId.length).toBeLessThan(255);
        expect(VirtualModule.findName('__mf_v__', importId)).toBe(long);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('normalizes ids idempotently', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (id) => {
        const normalized = normalizeVirtualModuleId(id);
        expect(normalizeVirtualModuleId(normalized)).toBe(normalized);
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('readResponseTextBounded properties', () => {
  function chunkedResponse(body: string, cuts: number[], contentLength?: number): Response {
    const bytes = new TextEncoder().encode(body);
    const points = [...new Set(cuts.map((cut) => cut % (bytes.length + 1)))].sort((a, b) => a - b);
    const chunks = [0, ...points, bytes.length]
      .slice(1)
      .map((end, index, ends) => bytes.slice(index === 0 ? 0 : ends[index - 1], end));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const headers =
      contentLength === undefined ? undefined : { 'content-length': String(contentLength) };
    return new Response(stream, { headers });
  }

  it('returns the body exactly when its UTF-8 size fits the limit', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ unit: 'grapheme', maxLength: 40 }),
        fc.array(fc.nat(200), { maxLength: 4 }),
        fc.nat(120),
        fc.constantFrom('absent', 'honest', 'understated'),
        async (body, cuts, maxBytes, header) => {
          fc.pre(maxBytes > 0);
          const size = new TextEncoder().encode(body).length;
          const declared = header === 'absent' ? undefined : header === 'honest' ? size : 0;
          const reading = readResponseTextBounded(
            chunkedResponse(body, cuts, declared),
            maxBytes,
            'u'
          );
          if (size <= maxBytes) {
            await expect(reading).resolves.toBe(body);
          } else {
            await expect(reading).rejects.toBeInstanceOf(SsrFetchBodyTooLargeError);
          }
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});
