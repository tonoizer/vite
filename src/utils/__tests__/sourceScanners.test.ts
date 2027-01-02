/**
 * Compares the scanners of module source with a real parser. Every export and import form is placed
 * after and before every context that can confuse a lexer, with and without semicolons. To cover new
 * syntax, add a line to one of the tables.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseSync } from 'vite';
import { afterAll, expect, it, vi } from 'vitest';
import { getSharedNamedExports } from '../../virtualModules/virtualShared_preBuild';
import { findModuleImportSources, getScannableModuleSource } from '../htmlEntryUtils';
import type { ShareItem } from '../normalizeModuleFederationOptions';

// Vite 5 to 7 have no parser for this, so `findModuleImportSources` falls back to a scanner.
vi.mock('../moduleRecord', () => ({ parseModuleRecord: () => undefined }));

type Lang = 'js' | 'ts' | 'tsx';
const LANGS: Lang[] = ['js', 'ts', 'tsx'];
const PHANTOM = 'export const phantom = 1';

const contexts = {
  js: [
    '',
    `// it's ${PHANTOM}`,
    `/* \` ${PHANTOM} */`,
    `'use strict'`,
    `const text = "/* ${PHANTOM}"`,
    `const text = \`\${\`'\`}\n${PHANTOM}\``,
    `const regex = /[/'"\`]${PHANTOM}/g`,
    `const ratio = a / b / c`,
    `const ratio = list[0] / 2 + (a) / 2`,
    `if (a) /${PHANTOM}/.test(a)`,
    `const f = () => { return /'${PHANTOM}/ }`,
    `const half = () => { return api.return / 2 }`,
    `const { export: phantom } = api`,
    `const reexport = 1; const $export = { export: 1, default: 2 }`,
    `api.export(a), api.export\nconst a1 = 1`,
    `class A { #export = 1; export() {} }`,
    `label: for (const a of b) {}`,
    `let x = 1, y = 2\nx++, y--`,
    `const module = { exports: {} }; module.exports = 1`,
    `import('./other.js')`,
  ],
  ts: [
    `namespace Inner { ${PHANTOM} }`,
    `declare module 'other' { ${PHANTOM} }`,
    `interface Shape { export?: 1; import: 2 }`,
    `const value = input as Map<string, Array<number>>`,
    `const compared = [a < b, c > (d)]`,
    `type Pick = <T, U>(value: T) => U`,
  ],
  tsx: [
    `function f() {} /${PHANTOM}/.test(a)`,
    `const A = <p>${PHANTOM}</p>`,
    `const A = <p>it's {a} /* here</p>`,
    `const A = <a href="'">http://example.com</a>`,
    `const A = <p title="\`" />`,
    `const A = () => (\n  <>\n    Hello, world = {[1, 2].map((i) => <b key={i}>{i}</b>)}\n  </>\n)`,
  ],
};

const exported = {
  js: [
    `export const a = 1`,
    `export let a = 1, b = [2, 3], c = f(4, 5)`,
    `export let a = 1\nx = 2, y = 3`,
    `export const a = { x, y }, b = class { x = 1 }`,
    `export const a = (x, y) => x, b = /,c=1/`,
    `export const { a, b: c, ...d } = api`,
    `export const [a, , b] = api`,
    `export function a() {}`,
    `export async function a() {}`,
    `export function* a() {}`,
    `export class a { static b = 1 }`,
    `const a = 1, b = 2; export { a, b as c, }`,
    `const a = 1; export { a as default }`,
    `const a = 1;export{a}`,
    `const $a = 1, µ = 2; export { $a, µ }`,
    `export /* ' */ const /* " */ a = 1`,
    `export default a`,
    `export default /${PHANTOM}/`,
    `export default function () {}`,
    `export default class {}`,
    `export {}`,
    `export * as a from './other.js'`,
    `export { a, default as b } from './other.js'`,
    `export { default } from './other.js'`,
    `export * from './other.js'`,
    `export*from'./other.js'`,
    `export * from './commonjs.cjs'`,
  ],
  ts: [
    `export type A = 1; export const a: A = 1`,
    `export interface A { a: 1, b: 2 }`,
    `type A = 1; const a = 1; export { type A, a }`,
    `export type { A } from './other.js'`,
    `export * from './compiled.js'`,
    `export enum a { b, c }`,
    `export const enum a { b }`,
    `export abstract class a<T, U> {}`,
    `export const a = new Map<string, number>(), b = 2`,
    `export const a = class<T, U> {}, b = 2`,
    `export const a = input as Map<string, number>\nlet b = 1`,
    `export const a = flag ? <T, U>(x: T) => x : null, b = 2`,
    `export function a<T, U>(b: T, c: U): void {}`,
    `export declare const a: number`,
    `export namespace a { export const b = 1 }`,
  ],
  tsx: [
    `export const a = <p>Hello, world</p>`,
    `export const a = () => <p title="a, b">{b}</p>, c = 1`,
    `export const a = <p />`,
  ],
};

const imported: Partial<typeof exported> = {
  js: [
    `import a from 'a'`,
    `import'a'`,
    `import{a}from'a'`,
    `import * as a from "a"`,
    `import a, { b as c } from 'a'; import 'b'`,
    `import /* ' */ { a } /* from 'c' */ from 'a'`,
    `import {\n  a, // it's a\n  b,\n} from 'a'`,
    `import { type } from 'a'; import { from } from 'b'`,
    `export * from 'a'; export { b } from 'b'`,
    `const a = await import('a')`,
    `const a = () => import(/* webpackChunkName: "b" */ 'a')`,
    `import json from 'a' with { type: 'json' }`,
  ],
  ts: [
    `import type { A } from 'a'; import { type B } from 'b'; import { type C, c } from 'c'`,
    `import type A from 'a'; export type { B } from 'b'`,
  ],
};

/** The exports of the modules that `exported` re-exports with a star. */
const starExports: Record<string, string[]> = {
  './other.js': ['star'],
  './compiled.js': ['typed'],
  './commonjs.cjs': [],
};
const files = {
  'other.js': 'export const star = 1; export default 1;',
  'compiled.ts': 'export const typed = 1;',
  'commonjs.cjs': '',
};

/** JSX text cannot always be told from code. Then the whole module has to be forwarded. */
const UNKNOWN = Symbol();

function parseModule(code: string, lang: Lang) {
  const { errors, module } = parseSync(`file.${lang}`, code, { lang });
  return errors.length ? undefined : module;
}

function parseExports(code: string, lang: Lang) {
  return parseModule(code, lang)
    ?.staticExports.flatMap(({ entries }) => entries)
    .filter(({ isType }) => !isType)
    .flatMap(
      ({ exportName, moduleRequest }) =>
        exportName.name ?? starExports[moduleRequest?.value ?? ''] ?? []
    )
    .filter((name) => name !== 'default');
}

function parseImports(code: string, lang: Lang) {
  const module = parseModule(code, lang);
  if (!module) return undefined;
  const isRuntime = ({ entries }: { entries: { isType: boolean }[] }) =>
    !entries.length || entries.some(({ isType }) => !isType);
  return [
    ...module.staticImports.filter(isRuntime).map(({ moduleRequest }) => moduleRequest.value),
    ...module.staticExports
      .filter(isRuntime)
      .flatMap(({ entries }) => entries[0]?.moduleRequest?.value ?? []),
    ...module.dynamicImports.map(({ moduleRequest: { start, end } }) =>
      code.slice(start + 1, end - 1)
    ),
  ];
}

const directory = mkdtempSync(path.join(tmpdir(), 'mf-scanners-'));
for (const [name, code] of Object.entries(files)) writeFileSync(path.join(directory, name), code);
afterAll(() => rmSync(directory, { recursive: true }));

let fileCount = 0;
function scanExports(code: string, lang: Lang) {
  const file = path.join(directory, `${fileCount++}.${lang}`);
  writeFileSync(file, code);
  const names = getSharedNamedExports('shared', { shareConfig: { import: file } } as ShareItem);
  return names ?? (lang === 'tsx' ? UNKNOWN : ['unknown']);
}

function scanImports(code: string) {
  const component = `<script setup lang="ts" generic="T extends A<B>">${code}</script><template />`;
  return findModuleImportSources(getScannableModuleSource('file.vue', component));
}

const scanners = {
  exports: { statements: exported, parse: parseExports, scan: scanExports },
  imports: { statements: imported, parse: parseImports, scan: scanImports },
};

it.each([
  ['exports', 'js'],
  ['exports', 'ts'],
  ['exports', 'tsx'],
  ['imports', 'js'],
  ['imports', 'ts'],
] as const)('finds the %s that a parser finds in %s', (kind, lang) => {
  const { statements, parse, scan } = scanners[kind];
  const langs = LANGS.slice(0, LANGS.indexOf(lang) + 1);
  const wrong = [];
  for (const context of langs.flatMap((name) => contexts[name])) {
    for (const statement of langs.flatMap((name) => statements[name] ?? [])) {
      for (const end of [';\n', '\n']) {
        for (const code of [context + end + statement, statement + end + context]) {
          const expected = parse(code, lang);
          const actual = scan(code, lang);
          if (!expected || actual === UNKNOWN) continue;
          const [found, parsed] = [actual, expected].map((names) => new Set(names as string[]));
          const isEqual =
            found.size === parsed.size && [...parsed].every((name) => found.has(name));
          if (!isEqual) wrong.push({ code, found, parsed });
        }
      }
    }
  }
  expect(wrong).toEqual([]);
});
