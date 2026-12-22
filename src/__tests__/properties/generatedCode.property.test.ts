import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isIdentifierReferenced } from '../../utils/bundleHelpers';
import { escapeRegExp } from '../../utils/regexEscape';
import {
  isValidJsIdentifier,
  serializeRuntimeOptions,
  toSafeJsLiteral,
} from '../../utils/serializeRuntimeOptions';
import { parseModule } from './support/moduleOracle';
import { propertyParams } from './support/params';

const evaluate = (code: string) => new Function(`return (${code});`)();

const HOSTILE = [
  '\u2028',
  '\u2029',
  '\n',
  '\r',
  '\0',
  ...'< > / script \\ " \' ` ${ } a -->'.split(' '),
];
const hostileString = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 20 }),
  fc.array(fc.constantFrom(...HOSTILE), { maxLength: 12 }).map((parts) => parts.join(''))
);

describe('generated-code literals: properties', () => {
  // `__proto__` as an own key is an open counterexample below.
  const key = hostileString.filter((name) => name !== '__proto__');
  const jsonValue = fc.jsonValue().filter((value) => !JSON.stringify(value).includes('__proto__'));

  it('toSafeJsLiteral evaluates back to the value and cannot end a script or a line', async () => {
    await fc.assert(
      fc.property(fc.oneof(hostileString, jsonValue), (value) => {
        const literal = toSafeJsLiteral(value);
        expect(literal).not.toMatch(/[<\u2028\u2029]/);
        expect(evaluate(literal)).toEqual(JSON.parse(JSON.stringify(value)));
      }),
      propertyParams(2000)
    );
  });

  const leaf = fc.oneof(
    hostileString,
    // As in JSON, -0 serializes as `0`.
    fc.double().map((value) => (value === 0 ? 0 : value)),
    fc.constantFrom(true, false, null, undefined),
    fc.date({ noInvalidDate: true }),
    fc
      .tuple(
        fc.constantFrom('a+', '[/]', '\\d{2}', '<\\/script>', '\u2028'),
        fc.constantFrom('', 'g', 'giu')
      )
      .map(([source, flags]) => new RegExp(source, flags))
  );
  const record = <T>(value: fc.Arbitrary<T>, maxKeys: number) =>
    fc.dictionary(key, value, { maxKeys, noNullPrototype: true });
  const runtimeValue = fc.letrec<{ value: unknown }>((tie) => ({
    value: fc.oneof(
      { depthSize: 'small' },
      leaf,
      fc.array(tie('value'), { maxLength: 4 }),
      record(tie('value'), 4),
      fc.array(fc.tuple(leaf, tie('value')), { maxLength: 3 }).map((entries) => new Map(entries)),
      fc.array(leaf, { maxLength: 3 }).map((items) => new Set(items))
    ),
  })).value;

  it('serializeRuntimeOptions evaluates back to an equal value (#901, #1212)', async () => {
    await fc.assert(
      fc.property(record(runtimeValue, 5), (options) => {
        const code = serializeRuntimeOptions(options);
        expect(code).not.toMatch(/[<\u2028\u2029]/);
        expect(evaluate(code)).toStrictEqual(options);
      }),
      propertyParams(2000)
    );
  });

  it('serializeRuntimeOptions repeats a value used twice and marks only real cycles (#901)', async () => {
    await fc.assert(
      fc.property(record(runtimeValue, 3), (shared) => {
        const cyclic: Record<string, unknown> = { shared, again: [shared, { shared }] };
        cyclic.self = cyclic;
        expect(evaluate(serializeRuntimeOptions({ cyclic }))).toStrictEqual({
          cyclic: { shared, again: [shared, { shared }], self: '__circular__' },
        });
      }),
      propertyParams(500)
    );
  });

  const callMethod = async (name: string, prefix: string) => {
    const { [name]: method } = evaluate(`{ ${prefix}${name}() { return 1; } }`);
    const { callback } = evaluate(serializeRuntimeOptions({ callback: method }));
    const result = await callback();
    return prefix.includes('*') ? (await result.next()).value : result;
  };

  it('serializeRuntimeOptions keeps a method callable, whatever its name (#1212)', async () => {
    const name = fc.oneof(
      fc.stringMatching(/^[$_a-zé][$_a-z0-9é]{0,4}$/),
      fc.constantFrom('default', 'function', 'get', 'set', 'static', 'delete', 'constructor')
    );
    await fc.assert(
      fc.asyncProperty(
        name,
        fc.constantFrom('', '*', 'async ', 'async *'),
        async (method, prefix) => {
          expect(await callMethod(method, prefix)).toBe(1);
        }
      ),
      propertyParams(500)
    );
  });

  it.fails.each(['class', 'async'])('open: a method named `%s` is dropped', async (name) => {
    expect(await callMethod(name, '')).toBe(1);
  });

  it.fails('open: an own `__proto__` key becomes the prototype, not a property', () => {
    const options = JSON.parse('{"__proto__": {"a": 1}}');
    expect(Object.keys(evaluate(serializeRuntimeOptions(options)))).toEqual(['__proto__']);
  });
});

describe('identifiers and regex helpers: properties', () => {
  it('isValidJsIdentifier agrees with the parser on what can be an unquoted export name', async () => {
    const candidate = fc.oneof(
      fc.string({ unit: 'binary', maxLength: 3 }),
      fc.stringMatching(/^[$_a-zA-Z0-9\u00b5\u200c\u200dé𝒳℘·-]{0,6}$/u),
      fc.constantFrom('class', 'default', 'a b', '#a', 'a.b')
    );
    await fc.assert(
      fc.property(candidate, (name) => {
        const parsed = parseModule(`const local = 1;\nexport { local as ${name} };`, 'js');
        const exported = parsed?.program.body[1]?.specifiers?.[0]?.exported;
        const isIdentifier = exported?.type === 'Identifier' && exported.name === name;
        expect(isValidJsIdentifier(name), JSON.stringify(name)).toBe(isIdentifier);
      }),
      propertyParams(3000)
    );
  });

  it('escapeRegExp makes a string match only itself', async () => {
    // Short strings of metacharacters: unescaped, most match something else in the set.
    const value = fc.string({
      unit: fc.constantFrom(...'.*+?^${}()|[]\\-/ab1&'),
      maxLength: 4,
    });
    await fc.assert(
      fc.property(value, value, (first, second) => {
        for (const flags of ['', 'u']) {
          const pattern = new RegExp(`^${escapeRegExp(first)}$`, flags);
          expect(pattern.test(first)).toBe(true);
          expect(pattern.test(second)).toBe(first === second);
        }
      }),
      propertyParams(3000)
    );
  });

  it('isIdentifierReferenced finds a whole identifier and never part of a longer one (#1091)', async () => {
    // Few characters, so names repeat and contain each other; `$` is not a `\b` character.
    const identifier = fc.stringMatching(/^[$_a][$_a1]{0,2}$/);
    const separator = fc.constantFrom(...' (),;.={[+"\n');
    await fc.assert(
      fc.property(
        identifier,
        fc.array(fc.tuple(identifier, separator), { maxLength: 8 }),
        (name, tokens) => {
          const code = tokens.flat().join('');
          expect(isIdentifierReferenced(name, code)).toBe(tokens.some(([token]) => token === name));
        }
      ),
      propertyParams(2000)
    );
  });
});
