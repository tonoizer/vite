import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { PromiseStore } from '../../utils/PromiseStore';
import { propertyParams } from './support/params';

it('PromiseStore: a get resolves to the latest value, or to the next one when there is none', async () => {
  const operation = fc.record({
    kind: fc.constantFrom('get', 'set'),
    id: fc.constantFrom('a', 'b'),
  });
  await fc.assert(
    fc.asyncProperty(fc.array(operation, { maxLength: 12 }), async (operations) => {
      const store = new PromiseStore<number>();
      const reads: Array<{ read: Promise<number>; expected: number }> = [];
      operations.forEach(({ kind, id }, index) => {
        if (kind === 'set') {
          store.set(id, Promise.resolve(index));
          return;
        }
        const isSet = (other: (typeof operations)[number]) =>
          other.kind === 'set' && other.id === id;
        const latest = operations.slice(0, index).map(isSet).lastIndexOf(true);
        const next = operations.findIndex((other, at) => at > index && isSet(other));
        const read = store.get(id);
        // Without any `set` the promise stays pending.
        if (latest !== -1 || next !== -1)
          reads.push({ read, expected: latest === -1 ? next : latest });
      });
      for (const { read, expected } of reads) expect(await read).toBe(expected);
    }),
    propertyParams(500)
  );
});
