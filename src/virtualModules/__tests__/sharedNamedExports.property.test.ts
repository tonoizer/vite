/**
 * Property tests for the regex-based named-export scanner behind shared modules.
 *
 * Invariant: whenever the scanner claims a complete answer for a module, it is
 * exactly the module's runtime named exports as Babel sees them; when it cannot
 * tell, it returns `undefined` (fail closed) rather than a partial list.
 *
 * Bugs this generalises: #991 (trailing commas), #1010 (multi-declarator), #781
 * (enum and destructuring), #979 (TypeScript generics), #1201 (members named
 * export in object and type literals), #1086 (export member calls), #1538
 * (assignments to a member named export), #898, #1393 and #724 (star
 * re-exports), #1315 (commented exports), #1195 (scanner failure), #937
 * (re-exported default), #1165 (semicolonless JSX), and two found while writing
 * these tests: `x = obj.export` / `reexport` followed by a declaration on the
 * next line, JSX text that masked the rest of the file, `export` inside a
 * TypeScript namespace or `declare module` block read as a module export, and
 * semicolon-less declarations that ran into the next statement
 * (`export let a = 1⏎x = 2, y = 3` declares only `a`).
 */
import fc from 'fast-check';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { getDeclaredExportNames, type ParseOptions } from '../../utils/__tests__/jsOracle';
import { comment, expression, jsxExpression, separator } from '../../utils/__tests__/jsArbitraries';
import { numRuns } from '../../utils/__tests__/propertyRuns';
import type { ShareItem } from '../../utils/normalizeModuleFederationOptions';
import { getSharedNamedExports } from '../virtualShared_preBuild';

const NUM_RUNS = numRuns(300);
const root = mkdtempSync(path.join(tmpdir(), 'mf-named-exports-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let moduleCount = 0;
/** Writes each file into a fresh directory (the scanner caches by path). */
function writeModules(files: Record<string, string>): string {
  const dir = path.join(root, String(moduleCount++));
  mkdirSync(dir);
  for (const [name, code] of Object.entries(files)) writeFileSync(path.join(dir, name), code);
  return dir;
}

function scan(entry: string): string[] | undefined {
  const shareItem = { shareConfig: { import: entry } } as unknown as ShareItem;
  return getSharedNamedExports('property-test-package', shareItem);
}

const name = fc.constantFrom('a', 'b', 'Foo', '$x', '_y', 'αβ', 'value', 'export1', 'of');
const exportedAlias = fc.oneof(name, fc.constantFrom('type', 'as', 'from', 'default', 'delete'));

const exportStatement: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(fc.constantFrom('const', 'let', 'var'), name, expression)
    .map(([kind, id, value]) => `export ${kind} ${id} = ${value}`),
  fc
    .tuple(name, expression, name, expression)
    .map(([id, value, id2, value2]) => `export let ${id} = ${value}, ${id2}_2 = ${value2}`),
  name.map((id) => `export function ${id}() { return 1 }`),
  name.map((id) => `export async function* ${id}() {}`),
  name.map((id) => `export class ${id} { m() { return 1 } }`),
  fc
    .tuple(name, exportedAlias)
    .map(([id, alias]) => `const ${id}_l = 1; export { ${id}_l as ${alias}, }`),
  fc
    .tuple(name, name)
    .map(([id, id2]) => `export const { ${id}, k: ${id2}_k = 1, ...${id}_r } = obj`),
  fc.tuple(name, name).map(([id, id2]) => `export const [${id}, , ...${id2}_r] = arr`),
  name.map((id) => `export default function ${id}() {}`),
  fc.constantFrom(
    'export default 1',
    'export {}',
    'const q = { export: 1 }',
    'obj.export = 2',
    'foo.export(3)',
    'x = obj.export',
    'const reexport = 1',
    'x = a\nreexport'
  ),
  expression.map((value) => `x = ${value}`)
);

const typeScriptExportStatement = fc.oneof(
  exportStatement,
  name.map((id) => `export type ${id}_T = { export: 1 }`),
  name.map((id) => `export interface ${id}_I { export(): void }`),
  name.map((id) => `export declare const ${id}_d: number`),
  name.map((id) => `export enum ${id}_E { A = 1 << 2 }`),
  name.map((id) => `export const enum ${id}_C { A }`),
  name.map((id) => `export abstract class ${id}_A<T extends object> {}`),
  name.map((id) => `export namespace ${id}_N { export const inner = 1 }`),
  name.map((id) => `export function ${id}_g<T>(v: T): Array<T> { return [v] }`),
  name.map((id) => `export const ${id}_t: Map<string, number> = new Map()`),
  fc.tuple(name, name).map(([id, id2]) => `const ${id}_v = 1; export { type ${id2}_x, ${id}_v }`),
  name.map((id) => `export type { ${id}_only }`)
);

const jsxExportStatement = fc.oneof(
  exportStatement,
  fc.tuple(name, jsxExpression).map(([id, jsx]) => `export const ${id}_c = () => ${jsx}`),
  jsxExpression.map((jsx) => `x = ${jsx}`)
);

function moduleSource(statements: fc.Arbitrary<string>) {
  return fc
    .array(fc.tuple(comment, statements, separator), { minLength: 1, maxLength: 6 })
    .map((parts) => parts.map(([lead, body, end]) => lead + body + end).join(''));
}

/** null when the program is invalid (duplicate exports and the like). */
function checkAgainstBabel(code: string, file: string, options: ParseOptions) {
  const truth = getDeclaredExportNames(code, options);
  if (!truth) return null;
  const found = scan(path.join(writeModules({ [file]: code }), file));
  if (found === undefined) return { code, verdict: 'unknown' as const };
  return {
    code,
    missing: [...truth].filter((exported) => !found.includes(exported)),
    extra: found.filter((exported) => !truth.has(exported)),
  };
}

describe('getSharedNamedExports properties', () => {
  it.each([
    ['JavaScript', exportStatement, 'mod.js', {}],
    ['JSX', jsxExportStatement, 'mod.jsx', { jsx: true }],
    ['TypeScript', typeScriptExportStatement, 'mod.ts', { typescript: true }],
  ] as const)(
    'matches Babel exactly whenever it answers (%s)',
    (_name, statements, file, options) => {
      let answered = 0;
      fc.assert(
        fc.property(moduleSource(statements), (code) => {
          const result = checkAgainstBabel(code, file, options);
          if (!result || 'verdict' in result) return;
          answered++;
          expect(result).toEqual({ code, missing: [], extra: [] });
        }),
        { numRuns: NUM_RUNS }
      );
      // Failing closed every time would satisfy the property vacuously.
      expect(answered).toBeGreaterThan(NUM_RUNS / 2);
    }
  );

  it('includes the names a star re-export brings in, minus default', () => {
    fc.assert(
      fc.property(
        moduleSource(exportStatement),
        moduleSource(exportStatement),
        // Minified and commented forms too (#1305, #1315).
        fc.constantFrom(
          "export * from './dep.js'",
          'export*from"./dep.js"',
          'export/* a */*/* b */from/* c */"./dep.js";'
        ),
        (main, dep, starExport) => {
          const entry = `${main}\n${starExport}\n`;
          const ownNames = getDeclaredExportNames(entry);
          const depNames = getDeclaredExportNames(dep);
          if (!ownNames || !depNames) return;
          const found = scan(path.join(writeModules({ 'mod.js': entry, 'dep.js': dep }), 'mod.js'));
          if (found === undefined) return;
          const expected = new Set([...ownNames, ...depNames]);
          expect({ entry, dep, found: [...found].sort() }).toEqual({
            entry,
            dep,
            found: [...expected].sort(),
          });
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });

  it('treats comments as whitespace, even between tokens', () => {
    fc.assert(
      fc.property(
        fc.array(exportStatement, { minLength: 1, maxLength: 5 }),
        fc.constantFrom('/* c */', '/*export const fake = 1*/', '// export { fake }\n', '/** } */'),
        (statements, noise) => {
          // Every space becomes a comment: `export/* c */const/* c */a/* c */=/* c */1`.
          // (That can change the program: `a / 2` becomes `a/* c *///* c */2`, a
          // line comment, so the oracle is Babel on the commented program.)
          const commented = statements
            .map((statement) => statement.replace(/ /g, noise))
            .join(';\n');
          const result = checkAgainstBabel(commented, 'mod.js', {});
          if (!result || 'verdict' in result) return;
          expect(result).toEqual({ code: commented, missing: [], extra: [] });
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('getSharedNamedExports regressions found by the properties', () => {
  it.each([
    [
      'member named export before a declaration',
      'x = obj.export\nconst Da = 1\nexport { Da as b }',
    ],
    ['identifier ending in export', 'x = a\nreexport\nconst Foo = 1\nexport { Foo }'],
    ['apostrophe in JSX text', "export const A = () => <p>Don't</p>\nexport const B = 1"],
    ['URL in JSX text', 'export const A = () => <a>https://x.y</a>; export const B = 1'],
    ['assignments on the next line (ASI)', 'export let a = 1\nx = 2, y = 3'],
    ['a call sequence on the next line (ASI)', 'export const a = 1\nfoo(), b = 2'],
    ['a declarator continued on the next line', 'export const a = b\n  .c, d = 1'],
    ['a multi-line JSX initializer', 'export const A = <p>\n  Hello\n</p>, B = 1'],
  ])('%s', (_name, code) => {
    expect(checkAgainstBabel(code, 'mod.jsx', { jsx: true })).toMatchObject({
      missing: [],
      extra: [],
    });
  });

  it.each([
    ['namespace members', 'export namespace N { export const inner = 1 }\nexport const a = 1'],
    [
      'module augmentation',
      "declare module 'vue' { export function helper(): void }\nexport const a = 1",
    ],
  ])('ignores exports nested in TypeScript blocks: %s', (_name, code) => {
    expect(checkAgainstBabel(code, 'mod.ts', { typescript: true })).toMatchObject({
      missing: [],
      extra: [],
    });
  });
});
