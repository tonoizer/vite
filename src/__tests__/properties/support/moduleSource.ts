import * as fc from 'fast-check';
import type { ModuleLang } from './moduleOracle';

/**
 * Random ES/TS modules, assembled from statement templates that put
 * export-like and import-like text wherever it is not a declaration: strings,
 * comments, templates, regex literals, member names, types, namespaces, JSX.
 *
 * Templates carry placeholders, filled in once the module is assembled:
 *   `@N@` a fresh name, unique in the module    `@P@` the last fresh name again
 *   `@L@` one of the declared locals            `@S@` a module specifier
 *
 * Statements are joined with and without semicolons, so some modules are not
 * valid syntax. Callers discard those with the parser.
 *
 * NOT GENERATED, because the export or import scan is known to misread them.
 * Each is pinned as an open counterexample in a test file; when one is fixed,
 * generate it here:
 *   - an operator line that cannot continue the statement above it, as after an
 *     arrow function with a block body (`operand` has no arrows)
 *   - a line break after `x!`, or after a declaration with no initializer whose
 *     type ends in `void` (`uninitialized`) or whose name is `as` (`NAMES`)
 *   - `/` right after `>` (`binary`)
 *   - a line of JSX text that starts with an export declaration
 *   - an exported namespace that only holds types, and `export { T }` of a type
 *   - `import 'x'` with no semicolon before a line that starts with `(`
 *   - `import()` in a type or in a template interpolation
 */

const LOCALS = ['l0', 'l1', 'l2', 'l3'];

// Contextual keywords, and names that contain a keyword the scanners look for.
const NAMES = (
  'a _ $ Class default_ $export reexport exportX export_ µexport ' +
  'type from of async get module exports'
).split(' ');

const SPECIFIERS = [
  'pkg',
  '@scope/pkg/sub/path.js',
  './local',
  '/abs/file.mjs?query=1&b',
  'virtual:mod',
  'https://cdn.example.com/x@1.2.3/y.js',
  'ünïcode with space',
  'from',
  'import',
];

const OPERANDS = [
  '1',
  '1.5e3',
  '@L@',
  "'it\\'s, export const q = 1'",
  '"it\'s, export { q }"',
  '`t${@L@}u`',
  '`export const ${{ k: 1 }.k + `n${@L@}, x`} = 1, z`',
  '`{ export const q = 1`',
  '/ex,port[/]\\/ {/g',
  '/export const q = 1, r/',
  '[]',
  '{ export: @L@, default: 1, [@L@]: 2 }',
  '{ export() {}, get a() { return 1 } }',
  '(@L@, @L@)',
  '(@L@ ?? 1)',
  'function () { return 1, 2 }',
  'function* named(p, q) { yield p, q }',
  'class { export() {} static s = [1, 2] }',
  'class Named extends @L@ { get export() { return 1 } }',
  'class\n  Named\n  extends @L@ {}',
  '@L@.export',
  '@L@?.class',
  '@L@.else / @L@ / @L@',
  '@L@.export(1, 2)',
  '@L@\n  .export(1, 2)\n  .map((p) => p)',
  '@L@ < @L@',
  '@L@ > @L@',
  '@L@ << 2',
  '@L@ >>> 1',
  '@L@++',
  '@L@++ / @L@ / @L@',
  '--@L@',
  '!@L@',
  'typeof @L@',
  'new Map()',
  'new @L@.export(1, 2)',
  '@L@`tagged ${1}, export`',
  '@L@ in @L@',
  '@L@ instanceof Object',
  '1 /* , hidden = 2 */',
];

const TS_OPERANDS = [
  'new Map<string, Array<[number, string]>>()',
  '@L@ as unknown as Record<string, number>',
  '@L@ satisfies object',
  '@L@! / @L@ / @L@',
  '(@L@!, 1)',
  '@L@<string, (p: number) => void>(1)',
  '{ a: 1 } as { a: number, export?: string }',
  'function <T, U>(p: T, q: U) { return p }',
  'class<T, U> { export!: T }',
];

const JSX_OPERANDS = [
  '<div a="x, export const q = 1">{@L@}</div>',
  "<p>It's {@L@}, isn't it</p>",
  '<p>\n  Hello, world\n  (and more\n</p>',
  "<ul>{@L@ && <li>one, two</li>}{/* don't, export */}</ul>",
  '<><b>export const q = 1, r = 2</b></>',
  '<br />',
  '<Foo.Bar x={[1, 2]} y={{ a: 1 }}>text, more</Foo.Bar>',
];

const ARROWS = [
  '() => {}',
  '(p, q) => p + q',
  'async ({ p, q } = {}, ...r) => [p, q]',
  '(p) => {\n  if (p) return /[,}]/\n  return p, 1\n}',
];

const TS_ARROWS = [
  '(p: number, q: string): [number, string] => [p, q]',
  '<T extends object, U>(p: T, q: U) => p',
  '<T extends object>(p: T) => p',
];

const TYPE_ANNOTATIONS = [
  ': number',
  ': Map<string, number>',
  ': Record<string, [number, string]>',
  ': { a: number, export: string }',
  ': (p: number, q: string) => void',
  ': Array<Map<string, number>>',
  ': unique\n  symbol',
  ': readonly\n  string[]',
  ": 'a,b' | 'export'",
];

// The scanner reads these and reports the names.
const FLAT_PATTERNS = [
  '{ @N@ }',
  '{ @N@, k: @N@, }',
  '{ k: @N@, ...@N@ }',
  '{ @N@ = 1, j: @N@ = 2 }',
  '[@N@, @N@]',
  '[, @N@]',
  '[@N@ = 1, ...@N@]',
  '{}',
  '[]',
];

// The scanner may give up on these, but must not misread them.
const NESTED_PATTERNS = [
  '{ k: { @N@ } }',
  '{ k: [@N@, @N@] }',
  '{ @N@ = { a: 1, b: 2 } }',
  "{ 'k-j': @N@ }",
  '{ [@L@]: @N@ }',
  '{ @N@ = @L@(1, 2) }',
  '[[@N@], { @N@ }]',
  '[@N@ = [1, 2]]',
];

const EXPORTS = [
  'export function @N@() {}',
  'export function @N@(p, q) { return p, q }',
  'export async function @N@() {}',
  'export function* @N@() {}',
  'export function *@N@() {}',
  'export async function* @N@() {}',
  'export function\n@N@() {}',
  'export class @N@ {}',
  'export class\n  @N@\n  extends @L@ { export() {} }',
  'export default function () {}',
  'export default async function @N@() {}',
  'export default class {}',
  'export default class @N@ {}',
  'export default[1, 2]',
  'export default"x"',
  'export {}',
  'export { @L@ as @N@ }',
  'export {@L@ as @N@,@L@ as @N@,}',
  'export {\n  @L@ as @N@,\n  // comment, with export\n  @L@ as @N@,\n}',
  'export { @L@ as /* c */ @N@ }',
  'export { @L@ as as, @L@ as @N@ }',
  'export const as = 1, @N@ = 2',
  'export { @L@ as default, @L@ as @N@ }',
  "export { @L@ as @N@, @L@ as '@N@ string' }",
  "export { n as @N@ } from 'm'",
  "export { default } from 'm'",
  "export { default as @N@ } from 'm'",
  "export { default as default, n as @N@ } from 'm'",
  "export { 'string-name' as @N@ } from 'm'",
  "export {} from 'm'",
  "export * as @N@ from 'm'",
  "export*as @N@ from'm'",
  "export * as '@N@ string' from 'm'",
  "export * as default from 'm'",
  "export * from 'm'",
];

const TS_EXPORTS = [
  'export let @N@!: number, @N@: string',
  'export type @N@ = { export: 1 }',
  "export type @N@<T, U> =\n  | [T, U]\n  | 'a, b'",
  'export interface @N@ { a: 1, export: 2 }',
  'export enum @N@ { A, B }',
  'export const enum @N@ { A, B }',
  'export declare const @N@: number, @N@: string',
  'export declare function @N@(): void',
  'export declare class @N@ {}',
  'export declare namespace @N@ { const hidden: number }',
  'export namespace @N@ { export const hidden = 1, other = 2; export function f() {} }',
  'export module @N@.Inner { export const hidden = 1 }',
  'export abstract class @N@<T, U> extends @L@ implements I, J {}',
  'export class @N@<T, U> {}',
  'export function @N@<T, U>(p: T, q: U): [T, U] { return [p, q] }',
  'export function @N@(): void\nexport function @P@(p?: number) {}',
  'export { @L@ as @N@, type T0 as @N@ }',
  'export { type T0 }',
  'export { type as @N@ }',
  'export type { T0 as @N@ }',
  "export type * from 'm'",
  "export type * as @N@ from 'm'",
  "export { type T as @N@, n as @N@ } from 'm'",
  'export import @N@ = @L@.export',
  'export default interface @N@ {}',
  'export default abstract class @N@ {}',
  '@dec\nexport class @N@ {}',
  '@dec export class @N@ {}',
  'export @dec class @N@ {}',
];

const NON_EXPORTS = [
  '@L@ = 2, @L@ = 3',
  '++@L@, @L@',
  '@L@.export\nconst @N@ = 1',
  '@L@.export = { a: 1, b: 2 }',
  '({ export: 1, default: 2 })',
  '@L@ = { export() {}, async export2() {} }',
  'class @N@ { export() {} static export = 1; #export = 2 }',
  '// export const hidden = 1, other = 2\n',
  '/* export { hidden }\n export const other = 1 */',
  "'export const hidden = 1'",
  '`export const hidden = ${@L@}, other = 1`',
  '`a ${`b ${`export const hidden = 1`}`} c`',
  '/export const hidden = 1, other/.test(@L@)',
  'if (@L@) /export let hidden/.test(@L@)',
  'if (@L@) {} else /export var hidden/.test(@L@)',
  'do /export const hidden = 1/.test(@L@); while (false)',
  '@L@ = [...await /export const hidden = 1/[Symbol.split](@L@)]',
  'function @N@(p, q) { const export_ = 1; return p, q }',
  '{ let export_ = 1 }',
  'label: for (const item of [1, 2]) { break label }',
  'try { @L@() } catch { @L@ = 1 }',
  'import("m").then((m) => m.export)',
  'import.meta.url',
  "import d, { n as n2 } from 'm'",
  "import 'export const hidden = 1';",
  'exports.@N@ = module.exports',
  'function @N@(module, exports) { module.exports = exports }',
  '',
];

const TS_NON_EXPORTS = [
  'interface @N@ { export?: string, default(): void }',
  "type @N@ = 'export const hidden = 1'",
  'type @N@<T, U> = T extends U ? [T, U] : never',
  'namespace @N@ { export namespace Inner { export let hidden } }',
  "declare module 'm' { export const hidden: number; export default hidden }",
  'declare global { interface Window { export: 1 } }',
  'declare const @N@: number',
  'enum @N@ { A, B = 2 }',
  'abstract class @N@ { abstract export(): void }',
  "import type { T } from 'm'",
];

const JSX_NON_EXPORTS = [
  "const @N@ = <p>Don't export const hidden = 1, {@L@}</p>",
  "@L@ = <p>\n  it's fine\n  exported let hidden\n</p>",
  '@L@ = <a href="/export const hidden">x</a>',
];

const IMPORTS = [
  "import '@S@'",
  'import"@S@"',
  "import d from '@S@'",
  'import d from"@S@"',
  "import * as ns from '@S@'",
  "import*as ns from'@S@'",
  "import { n } from '@S@'",
  "import{n,n as m}from'@S@'",
  "import d, { n } from '@S@'",
  "import d, * as ns from '@S@'",
  "import {\n  n,\n  // comment from 'no'\n  m,\n} from '@S@'",
  "import {} from '@S@'",
  "import d /* from 'no' */ from '@S@'",
  "import d from '@S@' with { type: 'json' }",
  "export * from '@S@'",
  "export*from'@S@'",
  "export * as @N@ from '@S@'",
  "export { default } from '@S@'",
  "export { default as @N@, n as @N@ } from '@S@'",
  "export {} from '@S@'",
  "const m = await import('@S@')",
  '@L@ = () => import("@S@")',
  "import('@S@').then((m) => m.default)",
  "import(\n  /* webpackChunkName: 'no' */ '@S@'\n)",
  "@L@ = require('@S@')",
  "@L@ = [import('@S@'), import('@S@', { with: { type: 'json' } })]",
];

const TS_IMPORTS = [
  "import type T from '@S@'",
  "import type { T } from '@S@'",
  "import type * as T from '@S@'",
  "import { type T, type U as V } from '@S@'",
  "import { type T, n } from '@S@'",
  "import { type as n } from '@S@'",
  "import d, { type T } from '@S@'",
  "export type { T as @N@ } from '@S@'",
  "export type * from '@S@'",
  "export { type T as @N@ } from '@S@'",
  "export { type T as @N@, n as @N@ } from '@S@'",
  "import n = require('@S@')",
];

const NON_IMPORTS = [
  "@L@.import('no')",
  "@L@.require('no')",
  "require.resolve('no')",
  "@L@ = { import: 'no', require: 'no' }",
  "$import('no')",
  "import_('no')",
  "// import 'no'\n",
  "/* import d from 'no' */",
  '\'import d from "no"\'',
  '`import d from "no"`',
  "@L@ = /import 'no'/.test(@L@)",
  'import(@L@)',
  "@L@ = 'from'",
];

const pick = (values: string[]) => fc.constantFrom(...values);
const isTs = (lang: ModuleLang) => lang === 'ts' || lang === 'tsx';
const isJsx = (lang: ModuleLang) => lang === 'jsx' || lang === 'tsx';

function expression(lang: ModuleLang): fc.Arbitrary<string> {
  const atom = pick([
    ...OPERANDS,
    ...(isTs(lang) ? TS_OPERANDS : []),
    ...(isJsx(lang) ? JSX_OPERANDS : []),
  ]);
  const arrow = pick([...ARROWS, ...(isTs(lang) ? TS_ARROWS : [])]);
  const operator = pick([' + ', ' - ', ' / ', ' * ', ' && ', ' === ', '\n  + ', '\n  && ']);

  return fc.letrec<{ operand: string; binary: string; conditional: string; expr: string }>(
    (tie) => ({
      operand: fc.oneof(
        { depthSize: 'small', withCrossShrink: true },
        { weight: 4, arbitrary: atom },
        fc.tuple(tie('expr'), tie('expr')).map(([a, b]) => `@L@(${a}, ${b})`),
        fc.tuple(tie('expr'), tie('expr')).map(([a, b]) => `[${a}, ${b}]`),
        fc.tuple(tie('expr'), tie('expr')).map(([a, b]) => `{ k: ${a}, export: ${b} }`),
        tie('expr').map((a) => `(${a})`)
      ),
      binary: fc
        .tuple(tie('operand'), operator, tie('operand'))
        .map(([a, op, b]) => `${a}${a.endsWith('>') && op === ' / ' ? ' * ' : op}${b}`),
      conditional: fc
        .tuple(tie('operand'), pick([' ', '\n  ']), tie('expr'), tie('expr'))
        .map(([test, space, a, b]) => `${test}${space}? ${a}${space}: ${b}`),
      expr: fc.oneof(
        { depthSize: 'small', withCrossShrink: true },
        { weight: 5, arbitrary: tie('operand') },
        { weight: 1, arbitrary: arrow },
        { weight: 2, arbitrary: tie('binary') },
        { weight: 1, arbitrary: tie('conditional') }
      ),
    })
  ).expr;
}

function variableExport(lang: ModuleLang, expr: fc.Arbitrary<string>): fc.Arbitrary<string> {
  const name = (isTs(lang) ? pick(['', '', '', ...TYPE_ANNOTATIONS]) : fc.constant('')).map(
    (annotation) => `@N@${annotation}`
  );
  const uninitialized = name.map((target) => target.replace(/void$/, 'void[]'));
  const pattern = pick([...FLAT_PATTERNS, ...FLAT_PATTERNS, ...NESTED_PATTERNS]);
  const initialized = (target: fc.Arbitrary<string>) =>
    fc.tuple(target, expr).map(([left, init]) => `${left} = ${init}`);

  // The scanner gives up on a pattern after the first declarator, so those are rare.
  const first = fc.oneof(
    { weight: 3, arbitrary: initialized(name) },
    { weight: 1, arbitrary: initialized(pattern) }
  );
  const later = fc.oneof(
    { weight: 12, arbitrary: initialized(name) },
    { weight: 1, arbitrary: initialized(pattern) }
  );
  const separator = pick([', ', ',\n  ', '\n  , ', ' /* , hidden = 1 */, // c\n  ']);
  const list = (head: fc.Arbitrary<string>, tail: fc.Arbitrary<string>) =>
    fc
      .tuple(
        head,
        fc.array(
          fc.tuple(separator, tail).map(([sep, d]) => sep + d),
          { maxLength: 3 }
        )
      )
      .map(([d, rest]) => d + rest.join(''));

  return fc.oneof(
    list(first, later).map((declarators) => `export const ${declarators}`),
    fc
      .tuple(
        pick(['let', 'var']),
        list(fc.oneof(first, uninitialized), fc.oneof(later, uninitialized))
      )
      .map(([kind, declarators]) => `export ${kind} ${declarators}`)
  );
}

function statement(lang: ModuleLang): fc.Arbitrary<string> {
  const expr = expression(lang);
  const wrapper = pick([
    'const @N@ = EXPR',
    '@L@ = EXPR, @L@ = 1',
    '(EXPR)',
    'if (@L@) @L@.export = EXPR',
    'function @N@() { return EXPR }',
    'export default EXPR',
  ]);
  return fc.oneof(
    { weight: 3, arbitrary: variableExport(lang, expr) },
    { weight: 4, arbitrary: pick([...EXPORTS, ...(isTs(lang) ? TS_EXPORTS : [])]) },
    {
      weight: 2,
      arbitrary: fc.tuple(wrapper, expr).map(([w, e]) => w.replace('EXPR', () => e)),
    },
    {
      weight: 3,
      arbitrary: pick([
        ...NON_EXPORTS,
        ...(isTs(lang) ? TS_NON_EXPORTS : []),
        ...(isJsx(lang) ? JSX_NON_EXPORTS : []),
      ]),
    }
  );
}

const STATEMENT_ENDS = [
  ';\n',
  '\n',
  ';',
  '\r\n',
  ' ; /* export */ ',
  ' // export const hidden = 1\n',
];

// A module can only have one default export.
const DEFAULT_EXPORT = /^export (?:default\b|\{ default \}|.* as default\b)/;

export type GeneratedModule = { source: string; lang: ModuleLang };

function fillPlaceholders(
  template: string,
  names: string[],
  locals: string[],
  specifiers: string[]
): string {
  const used = { N: 0, L: 0, S: 0 };
  let lastName = '';
  return template.replace(/@([NPLS])@/g, (_, kind: 'N' | 'P' | 'L' | 'S') => {
    if (kind === 'P') return lastName;
    const index = used[kind]++;
    if (kind === 'L') return locals[index % locals.length];
    if (kind === 'S') return specifiers[index % specifiers.length];
    lastName = names[index % names.length] + (index < names.length ? '' : index);
    return lastName;
  });
}

function moduleOf(
  statementOf: (lang: ModuleLang) => fc.Arbitrary<string>
): fc.Arbitrary<GeneratedModule> {
  return fc.constantFrom<ModuleLang[]>('js', 'ts', 'tsx', 'jsx').chain((lang) =>
    fc
      .record({
        body: fc.array(fc.tuple(statementOf(lang), pick(STATEMENT_ENDS)), {
          minLength: 1,
          maxLength: 7,
        }),
        names: fc.shuffledSubarray(NAMES, { minLength: 4 }),
        locals: fc.array(pick(LOCALS), { minLength: 1, maxLength: 8 }),
        specifiers: fc.array(pick(SPECIFIERS), { minLength: 1, maxLength: 6 }),
      })
      .map(({ body, names, locals, specifiers }) => {
        const firstDefault = body.findIndex(([text]) => DEFAULT_EXPORT.test(text));
        const template = body
          .filter(([text], index) => index === firstDefault || !DEFAULT_EXPORT.test(text))
          .map(([text, end]) => text + end)
          .join('');
        const prelude = `var ${LOCALS.join(', ')};${isTs(lang) ? ' type T0 = number;' : ''}\n`;
        return { lang, source: prelude + fillPlaceholders(template, names, locals, specifiers) };
      })
  );
}

/** Modules of every export form, among statements that only look like exports. */
export const moduleSource = () => moduleOf(statement);

/** Modules of every import form, among statements that only look like imports or are exports. */
export const moduleSourceWithImports = () =>
  moduleOf((lang) =>
    fc.oneof(
      { weight: 3, arbitrary: pick([...IMPORTS, ...(isTs(lang) ? TS_IMPORTS : [])]) },
      { weight: 1, arbitrary: pick(NON_IMPORTS) },
      { weight: 2, arbitrary: statement(lang) }
    )
  );
