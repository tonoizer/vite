/**
 * Property tests for runtime-plugin option serialization.
 *
 * Invariants:
 * - The output always parses as one JavaScript expression (never throws).
 * - Evaluating it rebuilds the options: same primitives (by Object.is, so -0 and
 *   NaN too), strings, dates (invalid ones included), regexps, maps, sets,
 *   arrays and own keys (`__proto__` included).
 * - Repeated, non-circular references are serialized every time (#901); only a
 *   reference to an object on the current path becomes "__circular__".
 * - Functions keep their behaviour in every shorthand shape, or become
 *   `undefined` when they cannot be rebuilt (#1212).
 * - Without functions, the output contains no `<`, U+2028 or U+2029, so it can
 *   be inlined into a `<script>` and kept on one line.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { serializeRuntimeOptions, toSafeJsLiteral } from '../serializeRuntimeOptions';
import { numRuns } from './propertyRuns';

const NUM_RUNS = numRuns(400);

function evaluate(code: string): any {
  return new Function(`return (${code});`)();
}

const awkwardString = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 12 }),
  fc.constantFrom('</script>', 'a\u2028b\u2029c', '__proto__', 'constructor', '\ud800', '"\'`\\')
);

const key = fc.oneof(
  fc.string({ maxLength: 6 }),
  fc.constantFrom('__proto__', 'constructor', 'toString', '0', '01', '-1', 'a-b', '</script>')
);

const primitive = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.boolean(),
  fc.double(),
  fc.constantFrom(-0, NaN, Infinity, -Infinity, Number.MIN_VALUE),
  awkwardString
);

/** Values serialized without loss (no functions, symbols or bigint). */
const value = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    primitive,
    fc.date(),
    fc.constantFrom(/a+b/giu, /[/\\]/, new RegExp('</script>', 'y')),
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(key, tie('value'), { maxKeys: 4, noNullPrototype: true }),
    fc
      .array(fc.tuple(tie('value'), tie('value')), { maxLength: 3 })
      .map((entries) => new Map(entries)),
    fc.array(primitive, { maxLength: 4 }).map((items) => new Set(items))
  ),
})).value;

/** Deep equality with Object.is for primitives and own-key comparison for objects. */
function sameValue(actual: unknown, expected: unknown): boolean {
  if (Object.is(actual, expected)) return true;
  if (expected instanceof Date) {
    return actual instanceof Date && Object.is(actual.getTime(), expected.getTime());
  }
  if (expected instanceof RegExp) {
    return (
      actual instanceof RegExp &&
      actual.source === expected.source &&
      actual.flags === expected.flags
    );
  }
  if (expected instanceof Map) {
    if (!(actual instanceof Map) || actual.size !== expected.size) return false;
    const actualEntries = [...actual];
    return [...expected].every(
      ([k, v], index) =>
        sameValue(actualEntries[index][0], k) && sameValue(actualEntries[index][1], v)
    );
  }
  if (expected instanceof Set) {
    if (!(actual instanceof Set) || actual.size !== expected.size) return false;
    const actualItems = [...actual];
    return [...expected].every((item, index) => sameValue(actualItems[index], item));
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => sameValue(actual[index], item))
    );
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
    const expectedKeys = Object.keys(expected);
    const actualKeys = Object.keys(actual);
    return (
      Object.getPrototypeOf(actual) === Object.prototype &&
      actualKeys.length === expectedKeys.length &&
      expectedKeys.every(
        (k) =>
          Object.hasOwn(actual, k) &&
          sameValue(
            (actual as Record<string, unknown>)[k],
            (expected as Record<string, unknown>)[k]
          )
      )
    );
  }
  return false;
}

describe('serializeRuntimeOptions properties', () => {
  it('round-trips every lossless value through eval', () => {
    fc.assert(
      fc.property(fc.dictionary(key, value, { maxKeys: 4, noNullPrototype: true }), (options) => {
        const code = serializeRuntimeOptions(options);
        expect({ code, same: sameValue(evaluate(code), options) }).toEqual({ code, same: true });
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('never emits <, U+2028 or U+2029 for values without functions', () => {
    fc.assert(
      fc.property(fc.dictionary(key, value, { maxKeys: 4, noNullPrototype: true }), (options) => {
        expect(serializeRuntimeOptions(options)).not.toMatch(/[<\u2028\u2029]/);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('serializes repeated references every time and marks only true cycles', () => {
    fc.assert(
      fc.property(value, fc.nat(3), (shared, copies) => {
        const options: Record<string, unknown> = {};
        for (let index = 0; index <= copies; index++) options[`k${index}`] = shared;
        const cyclic: Record<string, unknown> = { shared };
        cyclic.self = cyclic;
        options.cyclic = cyclic;
        const rebuilt = evaluate(serializeRuntimeOptions(options));
        for (let index = 0; index <= copies; index++) {
          expect(sameValue(rebuilt[`k${index}`], shared)).toBe(true);
        }
        expect(rebuilt.cyclic.self).toBe('__circular__');
        expect(sameValue(rebuilt.cyclic.shared, shared)).toBe(true);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('keeps symbol descriptions and stringifies bigints', () => {
    fc.assert(
      fc.property(fc.option(awkwardString, { nil: undefined }), fc.bigInt(), (description, big) => {
        const rebuilt = evaluate(serializeRuntimeOptions({ symbol: Symbol(description), big }));
        expect(typeof rebuilt.symbol).toBe('symbol');
        expect(rebuilt.symbol.description).toBe(description);
        expect(rebuilt.big).toBe(String(big));
      }),
      { numRuns: NUM_RUNS }
    );
  });

  // Every way a function can be written, each returning its marker.
  const methodName = fc.constantFrom(
    'run',
    'async',
    'get',
    'set',
    'static',
    'class',
    'function',
    'default',
    'new',
    "'a-b'",
    '"x y"',
    '42',
    '$_',
    'ünï'
  );
  const functionShape = fc.oneof(
    methodName.map((name) => ({ source: `({ ${name}() { return MARK } })`, kind: 'method' })),
    methodName.map((name) => ({ source: `({ async ${name}() { return MARK } })`, kind: 'async' })),
    methodName.map((name) => ({ source: `({ *${name}() { yield MARK } })`, kind: 'generator' })),
    methodName.map((name) => ({
      source: `({ async *${name}() { yield MARK } })`,
      kind: 'asyncGenerator',
    })),
    methodName.map((name) => ({ source: `({ get ${name}() { return MARK } })`, kind: 'accessor' })),
    fc.constantFrom(
      { source: '({ f: function () { return MARK } })', kind: 'method' },
      { source: '({ f: function named() { return MARK } })', kind: 'method' },
      { source: '({ f: () => MARK })', kind: 'method' },
      { source: '({ f: async () => MARK })', kind: 'async' },
      { source: '({ f: x => MARK })', kind: 'method' },
      { source: '({ f: async x => MARK })', kind: 'async' },
      { source: '({ f: function* () { yield MARK } })', kind: 'generator' },
      { source: '({ f: class { static m() { return MARK } } })', kind: 'class' },
      { source: '({ f: (function () { return MARK }).bind(null) })', kind: 'native' },
      { source: '({ f: Math.max })', kind: 'native' },
      { source: '({ ["comp" + "uted"]() { return MARK } })', kind: 'computed' }
    )
  );

  async function callRebuilt(fn: any, kind: string): Promise<unknown> {
    if (kind === 'generator') return fn().next().value;
    if (kind === 'asyncGenerator') return (await fn().next()).value;
    if (kind === 'class') return fn.m();
    return await fn();
  }

  it('rebuilds functions in every shape, or drops them to undefined', async () => {
    await fc.assert(
      fc.asyncProperty(functionShape, fc.integer(), async ({ source, kind }, mark) => {
        const holder = evaluate(source.replace('MARK', String(mark)));
        const [property] = Object.getOwnPropertyNames(holder);
        const descriptor = Object.getOwnPropertyDescriptor(holder, property)!;
        const fn = descriptor.get ?? descriptor.value;
        const code = serializeRuntimeOptions({ fn });
        const rebuilt = evaluate(code).fn;
        if (kind === 'accessor' || kind === 'native' || kind === 'computed') {
          expect({ code, rebuilt }).toEqual({ code, rebuilt: undefined });
        } else {
          expect({ code, result: await callRebuilt(rebuilt, kind) }).toEqual({
            code,
            result: mark,
          });
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('toSafeJsLiteral properties', () => {
  it('evaluates back to JSON.parse(JSON.stringify(value)) and never contains <', () => {
    fc.assert(
      fc.property(fc.jsonValue(), awkwardString, (json, text) => {
        for (const input of [json, text, { text }]) {
          const literal = toSafeJsLiteral(input);
          expect(literal).not.toMatch(/[<\u2028\u2029]/);
          expect(evaluate(literal)).toEqual(JSON.parse(JSON.stringify(input)));
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('serialization regressions found by the properties', () => {
  it('does not throw on an invalid Date', () => {
    expect(Number.isNaN(evaluate(serializeRuntimeOptions({ d: new Date(NaN) })).d.getTime())).toBe(
      true
    );
  });

  it.each([
    ['serializeRuntimeOptions', (v: unknown) => serializeRuntimeOptions({ v })],
    ['toSafeJsLiteral', (v: unknown) => `{v: ${toSafeJsLiteral(v)}}`],
  ])('keeps an own __proto__ key as data (%s)', (_name, serialize) => {
    const value = JSON.parse('{"__proto__": {"polluted": true}, "a": 1}');
    const rebuilt = evaluate(serialize(value)).v;
    expect(Object.getPrototypeOf(rebuilt)).toBe(Object.prototype);
    expect(Object.hasOwn(rebuilt, '__proto__')).toBe(true);
    expect(rebuilt.polluted).toBeUndefined();
  });

  it('keeps -0', () => {
    expect(Object.is(evaluate(serializeRuntimeOptions({ z: -0 })).z, -0)).toBe(true);
  });

  it.each(['async', 'class', "'a-b'"])('rebuilds a method named %s', (name) => {
    const holder = evaluate(`({ ${name}() { return 7 } })`);
    const fn = Object.values(holder)[0];
    expect(evaluate(serializeRuntimeOptions({ fn })).fn()).toBe(7);
  });
});
