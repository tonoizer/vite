import * as fc from 'fast-check';
import type { ModuleLang } from './moduleOracle';

/**
 * Random ES/TS module sources built from the syntax the shared named-export
 * scanner has been fixed for, one fragment per historical bug class: `export`
 * inside strings, comments, templates, regex literals, member names, object
 * and type literals, namespaces, JSX text; multi-declarators with generics,
 * relational operators, class and function expressions; semicolon-less code.
 *
 * Fragments carry two placeholders that `instantiate` replaces:
 *   `@N@` a fresh name (unique in the module), used for bindings and exports
 *   `@P@` the previous fresh name again (function overloads)
 *   `@L@` one of the pre-declared locals `l0`..`l3`
 */

const LOCALS = ['l0', 'l1', 'l2', 'l3'];

// Stems chosen to sit next to the scanner's keyword checks.
const NAME_STEMS = [
  'a',
  'b',
  'value',
  '$export',
  'reexport',
  'exportX',
  'export_',
  '_',
  '$',
  'µexport',
  'type',
  'as',
  'from',
  'of',
  'async',
  'get',
  'module',
  'exports',
  'default_',
  'Class',
  'fn',
];

const pick = <T>(...values: T[]) => fc.constantFrom(...values);

function expression(lang: ModuleLang): fc.Arbitrary<string> {
  const ts = lang === 'ts' || lang === 'tsx';
  const jsx = lang === 'tsx' || lang === 'jsx';

  const atoms: string[] = [
    '1',
    '0x1f',
    '1.5e3',
    '@L@',
    'null',
    "'s, export const q = 1'",
    '"it\'s, export { q }"',
    "'export'",
    '`t${@L@}u`',
    '`export const ${`n${@L@}, x`} = 1, z`',
    '`{ export const q = 1`',
    '/ex,port[/]\\/ {/g',
    '/export const q = 1, r/',
    '[1, 2]',
    '[]',
    '{}',
    '{ a: 1, export: 2 }',
    '{ export: @L@, default: 1, [@L@]: 2 }',
    '(@L@, @L@)',
    '() => {}',
    '(p, q) => p + q',
    'async (p, q) => [p, q]',
    'function () { return 1, 2 }',
    'function* named(p, q) { yield p, q }',
    'class { export() {} static s = [1, 2] }',
    'class Named extends @L@ { get export() { return 1 } }',
    '@L@.export',
    '@L@?.class',
    '@L@.else / 2',
    '@L@.export(1, 2)',
    '@L@ < @L@',
    '@L@ > @L@',
    '@L@ << 2',
    '@L@ >>> 1',
    '@L@++',
    '--@L@',
    '!@L@',
    'typeof @L@',
    'void 0',
    'new Map()',
    'new @L@.export(1, 2)',
    '@L@`tagged ${1}, export`',
    '@L@ ? 1 : 2',
    '@L@ in @L@',
    '@L@ instanceof Object',
  ];
  if (ts) {
    atoms.push(
      'new Map<string, number>()',
      'new Map<string, Array<[number, string]>>()',
      '@L@ as unknown as Record<string, number>',
      '@L@ satisfies object',
      '@L@!',
      '@L@<string, number>(1)',
      '(p: number, q: string): [number, string] => [p, q]',
      '{ a: 1 } as { a: number, export?: string }',
      'function <T, U>(p: T, q: U) { return p }',
      'class<T, U> { export!: T }'
    );
    if (lang === 'ts') {
      atoms.push('<T, U>(p: T, q: U) => p', '<T,>(p: T) => p');
    }
  }
  if (jsx) {
    atoms.push(
      '<div a="x, export const q = 1">{@L@}</div>',
      "<p>Don't</p>",
      "<p>It's {@L@}, isn't it</p>",
      '<><b>export const q = 1, r = 2</b></>',
      '<br />',
      '<Foo.Bar x={[1, 2]} y={{ a: 1 }}>text, more</Foo.Bar>'
    );
  }

  return fc.letrec<{ expr: string }>((tie) => ({
    expr: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      pick(...atoms),
      fc
        .tuple(
          tie('expr'),
          pick(' + ', ' - ', ' / ', ' * ', ' && ', ' ?? ', '\n  + ', ' === '),
          tie('expr')
        )
        .map(
          // An arrow function's block body ends its expression at a line break:
          // the next line would be a new statement (see the pinned counterexamples).
          // A `/` after closing type arguments (`x as Map<K, V> / 2`) reads as a regex start.
          ([left, operator, right]) => {
            if (left.endsWith('}')) operator = operator.replace('\n  ', ' ');
            if (left.endsWith('>') && operator === ' / ') operator = ' * ';
            return `${left}${operator}${right}`;
          }
        ),
      fc.tuple(tie('expr'), tie('expr')).map(([a, b]) => `@L@(${a}, ${b})`),
      fc.tuple(tie('expr'), tie('expr')).map(([a, b]) => `[${a}, ${b}]`),
      fc.tuple(tie('expr'), tie('expr')).map(([a, b]) => `{ k: ${a}, export: ${b} }`),
      tie('expr').map((a) => `(${a})`),
      fc.tuple(tie('expr'), tie('expr'), tie('expr')).map(([a, b, c]) => `${a} ? ${b} : ${c}`)
    ),
  })).expr;
}

function typeAnnotation(): fc.Arbitrary<string> {
  return pick(
    '',
    '',
    ': number',
    ': Map<string, number>',
    ': Record<string, [number, string]>',
    ': { a: number, export: string }',
    ': (p: number, q: string) => void',
    ': Array<Map<string, number>>',
    ': unique\n  symbol',
    ': readonly\n  string[]',
    ": 'a,b' | 'export'"
  );
}

function statements(lang: ModuleLang): fc.Arbitrary<string>[] {
  const ts = lang === 'ts' || lang === 'tsx';
  const jsx = lang === 'tsx' || lang === 'jsx';
  const expr = expression(lang);
  const annotation = ts ? typeAnnotation() : fc.constant('');

  const declarator = fc
    .tuple(annotation, fc.option(expr, { nil: undefined }))
    .map(([type, init]) => `@N@${type}${init === undefined ? '' : ` = ${init}`}`);
  const initializedDeclarator = fc
    .tuple(annotation, expr)
    .map(([type, init]) => `@N@${type} = ${init}`);
  const kind = pick('const', 'let', 'var');

  const pattern = pick(
    '{ @N@ }',
    '{ @N@, @N@ }',
    '{ k: @N@ }',
    '{ k: @N@, ...@N@ }',
    '{ @N@ = 1, j: @N@ = 2 }',
    '{ k: { @N@ } }',
    '{ k: [@N@, @N@] }',
    '{ @N@ = { a: 1, b: 2 } }',
    "{ 'k-j': @N@ }",
    '{ [@L@]: @N@ }',
    '{ @N@ = @L@(1, 2) }',
    '[@N@]',
    '[@N@, @N@]',
    '[, @N@]',
    '[@N@, ...@N@]',
    '[@N@ = 1]',
    '[[@N@], { @N@ }]',
    '[@N@ = [1, 2]]',
    '{}',
    '[]'
  );

  const noise: fc.Arbitrary<string>[] = [
    expr.map((e) => `const @N@ = ${e}`),
    expr.map((e) => `@L@ = ${e}`),
    expr.map((e) => `@L@.export = ${e}`),
    expr.map((e) => `(${e})`),
    expr.map((e) => `if (@L@) @L@ = ${e}`),
    expr.map((e) => `function @N@(p, q) { const export_ = 1; return ${e} }`),
    pick(
      '@L@ = 2, @L@ = 3',
      '++@L@, @L@',
      '@L@.export',
      '@L@.export\nconst @N@ = 1',
      '@L@ = @L@.export',
      '@L@.export = { a: 1, b: 2 }',
      '({ export: 1, default: 2 })',
      '@L@ = { export() {}, async export2() {} }',
      'class @N@ { export() {} static export = 1; #export = 2 }',
      '// export const hidden = 1, other = 2',
      '/* export { hidden }\n export const other = 1 */',
      '/** export default hidden */',
      "'export const hidden = 1'",
      '`export const hidden = ${@L@}, other = 1`',
      '`a ${`b ${`export const hidden = 1`}`} c`',
      '/export const hidden = 1, other/.test(@L@)',
      'if (@L@) /export let hidden/.test(@L@)',
      'if (@L@) {} else /export var hidden/.test(@L@)',
      'do /export const hidden = 1/.test(@L@); while (false)',
      '@L@ = [.../export const hidden = 1/[Symbol.split](@L@)]',
      '{ let export_ = 1 }',
      'label: for (;;) { break label }',
      'try { @L@() } catch { @L@ = 1 }',
      'for (const item of [1, 2]) @L@(item)',
      'import("m").then((m) => m.export)',
      'import.meta.url',
      "import d, { n as n2 } from 'm'",
      "import * as ns from 'm'",
      "import 'export const hidden = 1'",
      ''
    ),
  ];
  if (ts) {
    noise.push(
      pick(
        'interface @N@ { export: string; export2?: number }',
        'interface @N@ { export?: string, default(): void }',
        'type @N@ = { export: 1, a: Map<string, number> }',
        "type @N@ = 'export const hidden = 1'",
        'type @N@<T, U> = T extends U ? [T, U] : never',
        'namespace @N@ { export const hidden = 1, other = 2; export function f() {} }',
        'namespace @N@ { export namespace Inner { export let hidden } }',
        "declare module 'm' { export const hidden: number; export default hidden }",
        'declare global { interface Window { export: 1 } }',
        'declare const @N@: number',
        'enum @N@ { A, B = 2 }',
        'abstract class @N@ { abstract export(): void }',
        "import type { T } from 'm'"
      )
    );
  }
  if (jsx) {
    noise.push(
      pick(
        'const @N@ = <div>export const hidden = 1, {@L@}</div>',
        "const @N@ = <p>Don't export const hidden = 1</p>",
        "@L@ = <p>\n  it's fine\n  exported let hidden\n</p>",
        '@L@ = <a href="/export const hidden">x</a>'
      )
    );
  }

  const exports: fc.Arbitrary<string>[] = [
    fc
      .tuple(
        kind,
        fc.array(
          kind.chain((k) => (k === 'const' ? initializedDeclarator : declarator)),
          { minLength: 1, maxLength: 4 }
        )
      )
      .map(([k, list]) =>
        k === 'const'
          ? `export const ${list.map((d) => (d.includes(' = ') ? d : `${d} = 1`)).join(', ')}`
          : `export ${k} ${list.join(', ')}`
      ),
    fc
      .tuple(
        kind,
        fc.array(initializedDeclarator, { minLength: 1, maxLength: 3 }),
        pick(', ', ',\n  ', '\n  , ')
      )
      .map(([k, list, separator]) => `export ${k} ${list.join(separator)}`),
    fc.tuple(kind, pattern, expr).map(([k, p, e]) => `export ${k} ${p} = ${e}`),
    fc
      .tuple(kind, pattern, expr, initializedDeclarator)
      .map(([k, p, e, d]) => `export ${k} ${p} = ${e}, ${d}`),
    fc
      .tuple(kind, initializedDeclarator, pattern, expr)
      .map(([k, d, p, e]) => `export ${k} ${d}, ${p} = ${e}`),
    expr.map((e) => `export default ${e}`),
    pick(
      'export function @N@() {}',
      'export function @N@(p, q) { return p, q }',
      'export async function @N@() {}',
      'export function* @N@() {}',
      'export function *@N@() {}',
      'export async function* @N@() {}',
      'export async function *@N@() {}',
      'export function\n@N@() {}',
      'export class @N@ {}',
      'export class @N@ extends @L@ { export() {} }',
      'export class\n  @N@\n  extends @L@ {}',
      'export default function () {}',
      'export default function @N@() {}',
      'export default async function () {}',
      'export default class {}',
      'export default class @N@ {}',
      'export default @L@',
      'export default { export: 1, a: 2 }',
      'export default[1, 2]',
      'export default"x"',
      'export {}',
      'export { }',
      'export { @L@ as @N@ }',
      'export { @L@ as @N@, @L@ as @N@ }',
      'export { @L@ as @N@, }',
      'export {@L@ as @N@,@L@ as @N@}',
      'export {\n  @L@ as @N@,\n  // comment, with export\n  @L@ as @N@,\n}',
      'export { @L@ as /* c */ @N@ }',
      'export { @L@ as default }',
      "export { @L@ as 'string-name' }",
      "export { @L@ as @N@, @L@ as 'other name' }",
      "export { n as @N@ } from 'm'",
      "export { default } from 'm'",
      "export { default as @N@ } from 'm'",
      "export { default as default, n as @N@ } from 'm'",
      "export { 'string-name' as @N@ } from 'm'",
      "export {} from 'm'",
      "export * as @N@ from 'm'",
      'export * as @N@ from "m"',
      "export*as @N@ from'm'",
      "export * as 'string-name' from 'm'",
      "export * as default from 'm'",
      "export * from 'm'",
      "export*from'm'"
    ),
  ];
  if (ts) {
    exports.push(
      pick(
        'export type @N@ = { export: 1 }',
        'export type @N@<T, U> = [T, U]',
        'export interface @N@ { a: 1, export: 2 }',
        'export enum @N@ { A, B }',
        'export const enum @N@ { A, B }',
        'export declare const @N@: number',
        'export declare const @N@: number, @N@: string',
        'export declare function @N@(): void',
        'export declare class @N@ {}',
        'export declare namespace @N@ { const hidden: number }',
        'export namespace @N@ { export const hidden = 1 }',
        'export namespace @N@ { export const hidden = 1, other = 2; export function f() {} }',
        'export module @N@ { export const hidden = 1 }',
        'export abstract class @N@ {}',
        'export abstract class @N@<T, U> extends @L@ implements I, J {}',
        'export class @N@<T, U> {}',
        'export function @N@<T, U>(p: T, q: U): [T, U] { return [p, q] }',
        'export function @N@(): void\nexport function @P@(p?: number) {}',
        'export { @L@ as @N@, type T0 as @N@ }',
        'export { type T0 }',
        'export { type T0 as @N@, @L@ as @N@ }',
        'export { type as @N@ }',
        'export type { T0 }',
        'export type { T0 as @N@ }',
        "export type { T as @N@ } from 'm'",
        "export type * from 'm'",
        "export type * as @N@ from 'm'",
        "export { type T as @N@, n as @N@ } from 'm'",
        'export import @N@ = @L@.export',
        'export default interface @N@ {}',
        'export default abstract class @N@ {}',
        '@dec\nexport class @N@ {}',
        'export @dec class @N@ {}'
      )
    );
  }

  return [...noise, ...noise, ...exports, ...exports, ...exports];
}

export type GeneratedModule = { source: string; lang: ModuleLang };

function instantiate(template: string, nameStems: string[], localPicks: number[]): string {
  let nameIndex = 0;
  let localIndex = 0;
  const used = new Set<string>();
  let previous = '';
  return template
    .replace(/@N@|@P@/g, (placeholder) => {
      if (placeholder === '@P@') return previous;
      const stem = nameStems[nameIndex % nameStems.length];
      let name = stem;
      // Bare reserved-adjacent stems are used once; later uses get an index.
      if (used.has(name) || nameIndex >= nameStems.length) name = `${stem}${nameIndex}`;
      while (used.has(name)) name = `${name}_`;
      used.add(name);
      nameIndex++;
      previous = name;
      return name;
    })
    .replace(/@L@/g, () => LOCALS[localPicks[localIndex++ % localPicks.length] % LOCALS.length]);
}

export function moduleSource(
  langs: ModuleLang[] = ['js', 'ts', 'tsx', 'jsx']
): fc.Arbitrary<GeneratedModule> {
  return fc.constantFrom(...langs).chain((lang) => {
    const ts = lang === 'ts' || lang === 'tsx';
    const separator = pick(
      ';\n',
      ';\n',
      '\n',
      '\n',
      ';',
      '\n\n',
      ' ; /* export */ ',
      '\r\n',
      ' // export const hidden = 1\n'
    );
    return fc
      .record({
        body: fc.array(fc.tuple(fc.oneof(...statements(lang)), separator), {
          minLength: 1,
          maxLength: 7,
        }),
        nameStems: fc.shuffledSubarray(NAME_STEMS, { minLength: 4 }),
        localPicks: fc.array(fc.nat(3), { minLength: 1, maxLength: 8 }),
      })
      .map(({ body, nameStems, localPicks }) => {
        const prelude = `var ${LOCALS.join(', ')};${ts ? ' type T0 = number;' : ''}\n`;
        const template = body.map(([statement, end]) => statement + end).join('');
        return { lang, source: prelude + instantiate(template, nameStems, localPicks) };
      });
  });
}

/**
 * Import-shaped statements for the import scanner: every clause form in both
 * spacings, type-only forms, dynamic imports and `require`, plus text that only
 * looks like an import (members, longer identifiers, comments, strings).
 * `@S@` is replaced by a fresh module specifier.
 */
export function importStatement(lang: ModuleLang): fc.Arbitrary<string> {
  const ts = lang === 'ts' || lang === 'tsx';
  const forms = [
    "import '@S@'",
    'import"@S@"',
    "import d0 from '@S@'",
    'import d1 from"@S@"',
    "import * as ns0 from '@S@'",
    "import*as ns1 from'@S@'",
    "import { n0 } from '@S@'",
    "import {n1,n2 as n3} from '@S@'",
    "import{n4}from'@S@'",
    "import d2, { n5 } from '@S@'",
    "import d3, * as ns2 from '@S@'",
    "import {\n  n6,\n  // comment from 'no'\n  n7,\n} from '@S@'",
    "import { default as d4 } from '@S@'",
    "import {} from '@S@'",
    "import d5 /* from 'no' */ from '@S@'",
    "export * from '@S@'",
    "export*from'@S@'",
    "export * as ns3 from '@S@'",
    "export { x0 } from '@S@'",
    "export { default } from '@S@'",
    "export { default as x1, x2 as x3 } from '@S@'",
    "export {} from '@S@'",
    "const m0 = await import('@S@')",
    '@L@ = () => import("@S@")',
    "import('@S@').then((m) => m.default)",
    "import(\n  /* webpackChunkName: 'no' */ '@S@'\n)",
    "@L@ = require('@S@')",
    "@L@ = [import('@S@'), import('@S@')]",
    // Not imports.
    "@L@.import('no-member')",
    "@L@.require('no-member')",
    "@L@ = { import: 'no-key', require: 'no-key' }",
    "$import('no-identifier')",
    "import_('no-identifier')",
    "// import 'no-comment'",
    "/* import d from 'no-comment' */",
    '\'import d from "no-string"\'',
    '`import d from "no-template"`',
    "@L@ = /import 'no-regex'/.test(@L@)",
    'import(@L@)',
    'import.meta.url',
    "@L@ = 'from'",
  ];
  if (ts) {
    forms.push(
      "import type T1 from '@S@'",
      "import type { T2 } from '@S@'",
      "import type * as T3 from '@S@'",
      "import { type T4 } from '@S@'",
      "import { type T5, type T6 as T7 } from '@S@'",
      "import { type T8, n8 } from '@S@'",
      "import { type as n9 } from '@S@'",
      "import d6, { type T9 } from '@S@'",
      "export type { T10 } from '@S@'",
      "export type * from '@S@'",
      "export { type T11 } from '@S@'",
      "export { type T12, x4 } from '@S@'",
      "import x5 = require('@S@')"
    );
  }
  const specifier = pick(
    'pkg',
    '@scope/pkg',
    '@scope/pkg/sub/path.js',
    './local',
    '../up/file.ts',
    '/abs/file.mjs',
    'pkg?query=1&b',
    './file.css?inline',
    'virtual:mod',
    'node:fs',
    'https://cdn.example.com/x@1.2.3/y.js',
    'with space',
    'from',
    'import',
    'a-b_c.d~e',
    'ünïcode'
  );
  return fc
    .tuple(pick(...forms), fc.array(specifier, { minLength: 2, maxLength: 2 }), fc.nat(3))
    .map(([form, specifiers, local]) => {
      let index = 0;
      return form
        .replace(/@S@/g, () => specifiers[index++ % specifiers.length])
        .replace(/@L@/g, LOCALS[local]);
    });
}
