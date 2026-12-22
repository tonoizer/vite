import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  getNamedExportsViaRegex,
  hasCommonJsExports,
} from '../../virtualModules/virtualShared_preBuild';
import { getModuleExports, parseModule, type ModuleLang } from './support/moduleOracle';
import { moduleSource } from './support/moduleSource';
import { propertyParams } from './support/params';

// Long `FC_RUNS` hunts and slow CI machines exceed the default timeout.
vi.setConfig({ testTimeout: 300_000 });

/**
 * The shared named-export scanner decides which bindings a share's live proxy
 * re-exports. Its contract:
 *
 *   SOUND     when the scan reports `complete`, the names are exactly the
 *             module's runtime named exports. A phantom name breaks the
 *             generated `export { … } from`; a missing one is `undefined` at
 *             the consumer.
 *   CLOSED    anything the scanner cannot read sets `complete: false`.
 *
 * The oracle is oxc, the parser Vite builds with.
 */

const sortedUnique = (names: string[]) => [...new Set(names)].sort();

function scan(source: string) {
  const state = { complete: true };
  const names = getNamedExportsViaRegex(source, undefined, undefined, state);
  return { names: sortedUnique(names), complete: state.complete };
}

function oracle(source: string, lang: ModuleLang) {
  const parsed = parseModule(source, lang);
  if (!parsed) throw new Error(`Not valid ${lang}:\n${source}`);
  const exports = getModuleExports(parsed);
  return { ...exports, named: sortedUnique(exports.named) };
}

const validModule = moduleSource().filter(
  ({ source, lang }) => parseModule(source, lang) !== undefined
);

describe('shared named-export scan: properties', () => {
  it('a complete scan returns exactly the runtime named exports', async () => {
    let modules = 0;
    let completeScans = 0;
    await fc.assert(
      fc.property(validModule, ({ source, lang }) => {
        const actual = scan(source);
        modules++;
        if (!actual.complete) return;
        completeScans++;
        const expected = oracle(source, lang);
        // Without a file path a star re-export cannot be followed.
        expect(expected.hasStarReExport, source).toBe(false);
        expect(actual.names, source).toEqual(expected.named);
      }),
      propertyParams(5000)
    );
    // A scan that always gives up would satisfy the property without testing it.
    expect(completeScans / modules).toBeGreaterThan(1 / 3);
  });

  it('a module with a static import or export is never CommonJS', async () => {
    await fc.assert(
      fc.property(validModule, ({ source, lang }) => {
        fc.pre(oracle(source, lang).hasModuleSyntax);
        expect(hasCommonJsExports(source), source).toBe(false);
      }),
      propertyParams(2000)
    );
  });

  it.each([
    ['module.exports = { export: 1, import: 2 };', true],
    ["import('m').then((m) => { exports.a = m; });", true],
    ['wrapper.exports = 1;', false],
    ['const text = "module.exports = 1";', false],
  ])('%s is CommonJS: %s', (source, expected) => {
    expect(hasCommonJsExports(source)).toBe(expected);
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
 * One source per fixed scanner bug. Before its fix, each was read with wrong
 * names or needlessly reported incomplete. `complete: false` marks the shapes
 * where giving up is the fix.
 */
const FIXED: Array<{ fix: string; lang: ModuleLang; source: string; complete?: false }> = [
  {
    fix: '#781 enum and destructuring',
    lang: 'ts',
    source:
      'export enum E { A }\nexport const { a, b: c, ...rest } = obj;\nexport const [first, ...others] = arr;',
  },
  {
    fix: '#937 default re-exports',
    lang: 'js',
    source: "export { default } from 'm';\nexport { default as a } from 'm';",
  },
  {
    fix: '#991 trailing comma in export list',
    lang: 'js',
    source: 'const a = 1, b = 2;\nexport {\n  a,\n  b,\n};',
  },
  {
    fix: '#979 TypeScript generic exports',
    lang: 'ts',
    source: 'export const cache = new Map<string, (a: number) => void>();',
  },
  {
    fix: '#1008 nested template literals',
    lang: 'js',
    source: 'export const html = `${`<div>`}${body}${`</div>`}`;',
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
    fix: '#1206 comments after a member named export',
    lang: 'ts',
    source:
      'const o = { export /* c */: 1 };\ninterface I { export /* c */?: string }\nexport const a = 1;',
  },
  {
    fix: '#1315 comments between export tokens',
    lang: 'js',
    source: 'export/* c */const/* c */a = 1;\nexport// c\nconst// c\nb = 2;',
  },
  {
    fix: '#1456 quotes and regex literals in nested templates',
    lang: 'js',
    source:
      'const text = `${`\'`}`;\nexport const a = `${(() => { if (x) /"/.test(y); })()}`, b = 2;',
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
      'const list = [...await /export const hidden = 1/[Symbol.split](x)];\nexport const a = 1;',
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
    fix: '#1664 statement boundaries without semicolons',
    lang: 'js',
    source:
      'let x, y\nexport const a = 1\nx = 2, y = 3\nexport const b = a\n++x, y\nexport const total = a\n  + b, other = 2',
  },
  // Found by the properties above.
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
    fix: 'generic arrows in a file with JSX',
    lang: 'tsx',
    source:
      'export const f = c ? <T, U>(p: T, q: U) => p : 1, g = <T extends object>(p: T) => p, b = <br />;',
  },
  {
    fix: 'regex after export default',
    lang: 'js',
    source: 'export default /export const hidden = 1, other/;',
  },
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
    fix: 'a line of JSX text that reads as an export declaration',
    lang: 'jsx',
    source: 'const a = <p>\n  export let hidden\n</p>;',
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

/** Valid modules the scan reports as `complete` with the wrong names. */
const OPEN: Array<{ gap: string; source: string; names: string[] }> = [
  {
    gap: 'an operator line after an arrow function block body starts a new statement',
    source: 'let x, y\nexport const f = () => {}\n+x, y = 3',
    names: ['f'],
  },
  {
    gap: 'a line break after a non-null assertion ends the declaration',
    source: 'let x, y\nexport const a = x!\nx = 2, y = 3',
    names: ['a'],
  },
  {
    gap: 'a line break after a type ending in void ends the declaration',
    source: 'let x, y\nexport let a: () => void\nx = 2, y = 3',
    names: ['a'],
  },
  {
    gap: 'a line break after a binding named as ends the declaration',
    source: 'let x, y\nexport let as\nx = 2, y = 3',
    names: ['as'],
  },
  {
    gap: 'a division after closing type arguments is not a regex literal',
    source: 'export const a = { k: x as Map<K, V> / 1 }, b = f(1, 1 / 1);',
    names: ['a', 'b'],
  },
  {
    gap: 'a type in an export list has no runtime export',
    source: 'interface Props {}\nexport { Props };',
    names: [],
  },
  {
    gap: 'a namespace that only holds types has no runtime export',
    source: 'export namespace N { export interface Props {} }',
    names: [],
  },
];

// `it.fails` turns red when a gap is closed: move the source to `FIXED` and drop
// the matching exclusion in `support/moduleSource.ts`.
describe('shared named-export scan: open counterexamples', () => {
  it.fails.each(OPEN)('$gap', ({ source, names }) => {
    const actual = scan(source);
    // An incomplete scan would also close the gap.
    if (actual.complete) expect(actual.names).toEqual(names);
  });

  it.fails('a side-effect import before a line that starts with ( is ESM', () => {
    expect(hasCommonJsExports("import 'x'\n(module.exports)")).toBe(false);
  });
});
