import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  getNamedExportsViaRegex,
  hasCommonJsExports,
} from '../../virtualModules/virtualShared_preBuild';
import { getModuleExports, parseModule, type ModuleLang } from './support/moduleOracle';
import { moduleSource } from './support/moduleSource';
import { propertyParams } from './support/params';

/**
 * The shared named-export scanner decides which bindings a share's live proxy
 * re-exports. Its contract, which every scanner fix so far has restored for
 * one more input shape:
 *
 *   SOUND     when the scan reports `complete`, the names are exactly the
 *             module's runtime named exports. A phantom name breaks the
 *             generated `export { … } from`; a missing one is `undefined` at
 *             the consumer.
 *   CLOSED    anything the scanner cannot read sets `complete: false`.
 *
 * The oracle is oxc, the parser Vite builds with.
 */

function scan(source: string) {
  const state = { complete: true };
  const names = getNamedExportsViaRegex(source, undefined, undefined, state);
  return { names: [...new Set(names)].sort(), complete: state.complete };
}

function oracle(source: string, lang: ModuleLang) {
  const parsed = parseModule(source, lang);
  if (!parsed) throw new Error(`Not valid ${lang}:\n${source}`);
  const exports = getModuleExports(parsed);
  return { ...exports, named: [...new Set(exports.named)].sort() };
}

describe('shared named-export scan: properties', () => {
  it('a complete scan returns exactly the runtime named exports', async () => {
    await fc.assert(
      fc.property(moduleSource(), ({ source, lang }) => {
        const parsed = parseModule(source, lang);
        fc.pre(parsed !== undefined);
        const expected = getModuleExports(parsed!);
        const actual = scan(source);
        if (!actual.complete) return;
        // Without a file path a star re-export cannot be followed.
        expect(expected.hasStarReExport, source).toBe(false);
        expect(actual.names, source).toEqual([...new Set(expected.named)].sort());
      }),
      propertyParams(4000)
    );
  });

  it('a module with a static import or export is never CommonJS', async () => {
    await fc.assert(
      fc.property(moduleSource(), ({ source, lang }) => {
        const parsed = parseModule(source, lang);
        fc.pre(parsed !== undefined);
        fc.pre(getModuleExports(parsed!).hasModuleSyntax);
        expect(hasCommonJsExports(source), source).toBe(false);
      }),
      propertyParams(2000)
    );
  });

  it('scanning is deterministic and does not depend on earlier scans', async () => {
    // Guards the module-level regexes (`g` flags carry `lastIndex` between calls).
    await fc.assert(
      fc.property(moduleSource(), moduleSource(), (first, second) => {
        const alone = scan(second.source);
        scan(first.source);
        expect(scan(second.source)).toEqual(alone);
      }),
      propertyParams(500)
    );
  });
});

/**
 * One source per scanner bug that has been fixed, taken from the fix commits.
 * Each must stay sound; `complete` records that the fix kept the fast path
 * rather than giving up on the file.
 */
const FIXED: Array<{ fix: string; lang: ModuleLang; source: string; complete?: false }> = [
  {
    fix: '#781 enum and destructuring',
    lang: 'ts',
    source:
      'export enum E { A }\nexport const { a, b: c, ...rest } = obj;\nexport const [first, ...others] = arr;',
  },
  {
    fix: '#991 trailing comma in export list',
    lang: 'js',
    source: 'const a = 1, b = 2;\nexport {\n  a,\n  b,\n};',
  },
  {
    fix: '#979 TypeScript generic exports',
    lang: 'ts',
    source: 'export const cache = new Map<string, number>(), other = 1;',
  },
  {
    fix: '#1008 nested template literals',
    lang: 'js',
    source: 'const t = `a ${`b ${`export const hidden = 1`}`} c`;\nexport const real = 1;',
  },
  {
    fix: '#1010 multi-declarator exports',
    lang: 'js',
    source: 'export const a = 1, b = fn(1, 2), c = [1, 2];',
  },
  {
    fix: '#1086 export member method calls',
    lang: 'js',
    source: 'api.export(1);\nexport const a = 1;',
  },
  {
    fix: '#1091 $-prefixed minified names',
    lang: 'js',
    source: 'const $export = 1, $ = 2;\nexport { $export as a, $ as $ };',
  },
  {
    fix: '#1165 semicolon-less JSX',
    lang: 'jsx',
    source:
      'export const Badge = () => (\n  <span>ok</span>\n)\n\nexport const Inline = <span>\n  first line\n  second line\n</span>, later = 3',
  },
  {
    fix: '#1199 type arguments end at a line break',
    lang: 'ts',
    source: 'export const a = x as Map<string, number>\nexport const b = 1',
  },
  {
    fix: '#1201 members named export in object and type literals',
    lang: 'ts',
    source: 'const o = { export: 1 };\ninterface I { export?: string }\nexport const a = 1;',
  },
  {
    fix: '#1315 commented exports',
    lang: 'js',
    source: '// export const hidden = 1\n/* export { hidden } */\nexport const a = 1;',
  },
  {
    fix: '#1456 regex literals after nested templates',
    lang: 'js',
    source: 'const re = /export const hidden = 1, other/;\nexport const a = `${`}`}`, b = 2;',
  },
  {
    fix: '#1538 assignment to a member named export',
    lang: 'js',
    source: 'api.export = { a: 1, b: 2 };\nexport const a = 1;',
  },
  {
    fix: '#1593 regex after else and do',
    lang: 'js',
    source:
      'if (x) {} else /export let hidden/.test(x);\ndo /export const hidden = 1/.test(x); while (false);\nexport const a = 1;',
  },
  {
    fix: '#1595 spread keywords as regex prefixes',
    lang: 'js',
    source:
      'async function f() { return [...await /export const hidden = 1/[Symbol.split](x)]; }\nexport const a = 1;',
  },
  {
    fix: '#1643 apostrophes in JSX text',
    lang: 'jsx',
    source: "export const A = <p>Don't</p>, b = 2;\nexport const c = 3;",
  },
  {
    fix: '#1652 export inside identifiers',
    lang: 'js',
    source: 'const reexport = 1, exportX = 2, µexport = 3;\nexport const a = reexport;',
  },
  {
    fix: '#1658 only top-level export keywords',
    lang: 'ts',
    source:
      'namespace N { export const hidden = 1 }\ndeclare module "m" { export const other: number }\nexport const a = 1;',
  },
  {
    fix: '#1661 bare default re-exports',
    lang: 'js',
    source: "export { default } from 'm';\nexport { default as a } from 'm';",
  },
  {
    fix: '#1664 statement boundaries without semicolons',
    lang: 'js',
    source:
      'let x, y\nexport const a = 1\nx = 2, y = 3\nexport const b = a\n++x, y\nexport const total = a\n  + b, other = 2',
  },
  {
    fix: '#1664 multiline class and function headers',
    lang: 'ts',
    source:
      'class Base {}\ninterface Store {}\nexport const Repo = class Repo\n    extends Base\n    implements Store {},\n  repoName = 1;\nexport const sym: unique\n  symbol = Symbol(), symName = 2;',
  },
  // Found by the properties above and fixed with them.
  {
    fix: 'JSX text with a comma',
    lang: 'tsx',
    source: 'export const title = <h1>Hello, world</h1>;\nexport const b = 1;',
  },
  {
    fix: 'multiline JSX text with a comma',
    lang: 'tsx',
    source: 'export const a = <p>\n  Hello, world\n  and more\n</p>\nexport const b = 2',
  },
  {
    fix: 'JSX text with brackets',
    lang: 'tsx',
    source:
      'export const a = (\n  <ul>\n    <li>one, two</li>\n    <li>(three</li>\n  </ul>\n), b = 1',
  },
  {
    fix: 'statement boundaries in a file with JSX',
    lang: 'jsx',
    source: 'let x, y\nexport const a = 1\nx = 2, y = 3\nconst z = <br />',
  },
  {
    fix: 'generic class expression',
    lang: 'ts',
    source:
      'export const Store = class Store<K, V> {};\nexport const Sub = class<K, V> extends Store<K, V> {}, z = 1;',
  },
  {
    fix: 'generic arrow in a conditional',
    lang: 'ts',
    source: 'export const f = c ? <T, U>(p: T, q: U) => p : 1, b = 1;',
  },
  {
    fix: 'regex after export default',
    lang: 'js',
    source: 'export default /export const hidden = 1, other/;',
  },
  {
    fix: 'constrained type parameters in a file with JSX',
    lang: 'tsx',
    source: 'export const f = <T extends object>(p: T) => p, g = 1;\nconst y = <br />;',
  },
  // Sound only because the scan gives up: text the lexer cannot classify.
  {
    fix: 'regex statement after a block',
    lang: 'js',
    source: 'function f() {}\n/export const hidden = 1, other/.test(x)',
    complete: false,
  },
  {
    fix: 'JSX text with an export on the tag line',
    lang: 'jsx',
    source: "const a = <p>Don't export const hidden = 1</p>;",
    complete: false,
  },
  {
    fix: 'type arguments before a binary operator',
    lang: 'ts',
    source: 'export const a = x as Record<string, number> + 1, b = 1;',
    complete: false,
  },
  {
    fix: 'decorator on the export line',
    lang: 'ts',
    source: '@dec export class A {}',
    complete: false,
  },
];

describe('shared named-export scan: fixed bugs stay fixed', () => {
  it.each(FIXED)('$fix', ({ lang, source, complete = true }) => {
    const actual = scan(source);
    expect(actual.complete).toBe(complete);
    if (actual.complete) expect(actual.names).toEqual(oracle(source, lang).named);
  });
});

/**
 * Counterexamples to SOUND that are still open: the scan reports `complete`
 * with the wrong names. `it.fails` turns red when one is fixed, so it can be
 * moved to the list above. The generator in `support/moduleSource.ts` avoids
 * exactly these shapes.
 */
const OPEN: Array<{ gap: string; lang: ModuleLang; source: string }> = [
  {
    gap: 'JSX text on its own line that reads as an export declaration',
    lang: 'jsx',
    source: 'const a = <p>\n  export let hidden\n</p>;',
  },
  {
    gap: 'operator line after an arrow function block body starts a new statement',
    lang: 'js',
    source: 'let x, y\nexport const f = () => {}\n+x, y = 3',
  },
  {
    gap: 'division after closing type arguments is lexed as a regex literal',
    lang: 'ts',
    source: 'export const a = { k: x as Map<K, V> / 1 }, b = f(1, 1 / 1);',
  },
];

describe('shared named-export scan: open counterexamples', () => {
  it.fails.each(OPEN)('$gap', ({ lang, source }) => {
    const actual = scan(source);
    expect(actual.complete && actual.names).toEqual(oracle(source, lang).named);
  });
});
