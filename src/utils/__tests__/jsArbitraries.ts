/**
 * Program generators for the source-scanner property tests.
 *
 * Fragments are chosen from the shapes that broke the scanners before: regex vs
 * division after keywords, members and closing brackets; quotes inside JSX text;
 * nested templates; comment markers inside strings; minified code without
 * whitespace; semicolonless statements.
 */
import fc from 'fast-check';

export const identifier = fc.constantFrom('a', 'b', 'Foo', '$x', '_y', 'αβ', 'value', 'export1');
/** Names that are also keywords or contextual words somewhere. */
export const awkwardName = fc.constantFrom(
  'type',
  'as',
  'from',
  'of',
  'default',
  'delete',
  'async'
);

export const stringLiteral = fc.constantFrom(
  `"export const fake = 1"`,
  `'it\\'s'`,
  `"a'b"`,
  `'a"b'`,
  `"\\\\"`,
  `'\\\\'`,
  `"// not a comment"`,
  `'/* not a comment */'`,
  `"}"`,
  `'{'`,
  '"`"',
  `"line\\\ncontinued"`,
  `"crlf\\\r\ncontinued"`
);

export const regexLiteral = fc.constantFrom(
  '/re[/]x/g',
  '/\\//',
  `/a"b/`,
  `/a'b/`,
  '/`/',
  '/=x/',
  '/}/',
  '/[*]/'
);

export const templateLiteral = fc.constantFrom(
  '`plain`',
  '`a${b}c`',
  '`a${`b${a}`}d`',
  '`${ {a: 1}.a }`',
  "`${ '}' }`",
  '`${ "`" }`',
  '`${ /}/.source }`',
  '`export ${1} const`'
);

/** An expression, as source text, that is valid on its own after `=` or `return`. */
export const expression: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    '1',
    'a / b / 2',
    'a.return / b / a',
    '(a) / 2 / 3',
    '[1][0] / 2 / 3',
    'a++ / 2',
    'typeof /re/',
    'a < b',
    'a > b',
    'f(1, 2)',
    '{ a: 1, export: 2 }',
    '[1, 2]',
    '() => {}',
    'function () { return /x/ }',
    'class {}',
    'a ? b : /c/',
    'a.export',
    'a?.b',
    'void /x/',
    // A spread keeps the keyword after it (#1595).
    '[...typeof /re/]',
    '{ ...void /re/ }'
  ),
  stringLiteral,
  regexLiteral,
  templateLiteral
);

export const comment = fc.constantFrom(
  '',
  '// export const hidden = 1\n',
  "// it's\n",
  '/* export const hidden2 = 1 */',
  '/** "it\'s" `x` */',
  '/*/ tricky */'
);

/** JSX expressions; quotes and markers in JSX text are text, not literals. */
export const jsxExpression = fc.constantFrom(
  `<div className="a">Don't {a}</div>`,
  `<p title="it's">x</p>`,
  '<a href="http://x.y">y</a>',
  `<>\n  <b>it's "fine" \`ok\` {a}</b>\n</>`,
  '<i>{/* c */}</i>',
  '<i>a /* b */ c</i>',
  '<i>a // b</i>',
  '<a\n  href="x\ny">t</a>',
  `<b>{'}'}</b>`,
  '<a href="https://x.y">https://x.y</a>',
  '<span> // </span>',
  '<p>use /* to open</p>',
  '<a title="C:\\">t</a>',
  '<Foo.Bar {...a} b={() => /re/} c />',
  '<ns:tag a="1">{`t${a}`}</ns:tag>',
  '<div>{a ? <b>yes</b> : <i>no</i>}</div>'
);

export const statement: fc.Arbitrary<string> = fc.oneof(
  fc.tuple(identifier, expression).map(([name, value]) => `x_${name} = ${value}`),
  expression.map((value) => `f(${value})`),
  fc.constantFrom(
    'if (a) /re/.test(b)',
    'if (a) b; else /re/.test(b)',
    'do /re/.test(b); while (0)',
    'function g() { return /re/ }',
    'a.return\n/re/g',
    'obj.export = 2',
    'foo.export(3)',
    'const q = { export: 1 }',
    'for (const k of [1]) /re/.test(k)',
    'while (0) /re/.test(b)',
    // A string may follow these words directly (minified quoted method names).
    `x = { get"a'b"() { return 1 }, async'c'() {} }`,
    "class K { static'k'() {} }"
  )
);

export const jsxStatement = jsxExpression.map((jsx) => `x = ${jsx}`);

export const separator = fc.constantFrom('\n', ';\n', ';', '\r\n', ';\n\n');

export function program(
  statements: fc.Arbitrary<string>,
  { maxLength = 6 }: { maxLength?: number } = {}
): fc.Arbitrary<string> {
  return fc
    .array(fc.tuple(comment, statements, separator), { minLength: 1, maxLength })
    .map((parts) => parts.map(([lead, body, end]) => lead + body + end).join(''));
}

/** TypeScript-only statements: generics, assertions and `<`/`>` that are not JSX. */
export const typeScriptStatement = fc.constantFrom(
  'const g = <T,>(v: T) => v',
  'const h = <T extends object>(v: T): T => v',
  'const n = <any>a',
  'let m: Map<string, Array<number>> = new Map()',
  'x = a! / 2 / 3',
  'type T1 = { export: 1 }',
  'f<number>(1)',
  'x = a < b && c > d',
  'enum E { A = 1 << 2 }',
  'x = 1 << 2 >> 1',
  'if (a < b) /re/.test(b)',
  'function k<T>(v: T): T { return v }'
);
