import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCodePositionMap } from '../../utils/codePositionMap';
import { findModuleImportDescriptors } from '../../utils/htmlEntryUtils';
import {
  getModuleImports,
  getSourceSpans,
  parseModule,
  type ModuleLang,
} from './support/moduleOracle';
import { importStatement, moduleSource } from './support/moduleSource';
import { propertyParams } from './support/params';

/**
 * `createCodePositionMap` is the lexer under every regex scanner in the plugin
 * (shared exports, import scanning, the SSR loader, remote named exports). Its
 * contract: comments, strings, regex literals and whole template literals are
 * never code, and nothing else is masked. The oracle is oxc.
 */

/**
 * A regex literal that starts a line after a statement with no semicolon. The
 * lexer reads `/` after an operand as division, which is right for `a⏎/b/g` and
 * wrong after a declaration (`function f() {}⏎/re/.test(x)`). See the open
 * counterexamples below.
 */
function startsLine(source: string, index: number): boolean {
  for (let previous = index - 1; previous >= 0; previous--) {
    if (source[previous] === '\n' || source[previous] === '\r') return true;
    if (!/\s/.test(source[previous])) return false;
  }
  return true;
}

function maskViolation(source: string, lang: ModuleLang): string | undefined {
  const parsed = parseModule(source, lang);
  if (!parsed) return 'not valid syntax';
  const spans = getSourceSpans(parsed);
  const isCode = createCodePositionMap(source);
  for (const [start, end] of spans.nonCode) {
    if (source[start] === '/' && source[start + 1] !== '/' && source[start + 1] !== '*') {
      if (startsLine(source, start)) continue;
    }
    for (let index = start; index < end; index++) {
      if (isCode[index] && !/\s/.test(source[index])) {
        return `read as code: ${JSON.stringify(source.slice(start, end))} at ${index}`;
      }
    }
  }
  for (const start of spans.identifierStarts) {
    if (!isCode[start]) return `masked identifier at ${start}: ${source.slice(start, start + 12)}`;
  }
  return undefined;
}

describe('code position map: properties', () => {
  it('masks exactly comments, strings, regex literals and templates', async () => {
    await fc.assert(
      fc.property(moduleSource(), ({ source, lang }) => {
        fc.pre(parseModule(source, lang) !== undefined);
        expect(maskViolation(source, lang), source).toBeUndefined();
      }),
      propertyParams(3000)
    );
  });

  it('has one entry per code unit and reports each comment once, in order', async () => {
    await fc.assert(
      fc.property(moduleSource(), ({ source }) => {
        const comments: Array<[number, number]> = [];
        const isCode = createCodePositionMap(source, (start, end) => comments.push([start, end]));
        expect(isCode.length).toBe(source.length);
        let previousEnd = 0;
        for (const [start, end] of comments) {
          expect(start).toBeGreaterThanOrEqual(previousEnd);
          expect(end).toBeGreaterThan(start);
          expect(/^\/[/*]/.test(source.slice(start, end))).toBe(true);
          for (let index = start; index < end; index++) expect(isCode[index]).toBe(0);
          previousEnd = end;
        }
      }),
      propertyParams(500)
    );
  });

  it('terminates on arbitrary text', async () => {
    // Every scanner built on the map reads untrusted source files.
    await fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (text) => {
        expect(createCodePositionMap(text).length).toBe(text.length);
      }),
      propertyParams(2000)
    );
    await fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom(
            '`',
            '${',
            '}',
            '{',
            '/',
            '*',
            "'",
            '"',
            '\\',
            '\n',
            '<',
            '>',
            'a',
            ' ',
            '('
          ),
          {
            maxLength: 60,
          }
        ),
        (tokens) => {
          const text = tokens.join('');
          expect(createCodePositionMap(text).length).toBe(text.length);
        }
      ),
      propertyParams(4000)
    );
  });
});

const unique = (values: string[]) => [...new Set(values)].sort();

function scanImports(source: string) {
  const descriptors = findModuleImportDescriptors(source);
  return {
    staticRuntime: unique(
      descriptors.filter((d) => d.kind === 'static' && !d.typeOnly).map((d) => d.source)
    ),
    staticTypeOnly: unique(descriptors.filter((d) => d.typeOnly).map((d) => d.source)),
    dynamic: unique(
      descriptors.filter((d) => d.kind === 'dynamic' && d.syntax === 'import').map((d) => d.source)
    ),
    required: unique(descriptors.filter((d) => d.syntax === 'require').map((d) => d.source)),
  };
}

function parseImports(source: string, lang: ModuleLang) {
  const parsed = parseModule(source, lang);
  if (!parsed) throw new Error(`Not valid ${lang}:\n${source}`);
  const imports = getModuleImports(parsed);
  return {
    staticRuntime: unique(imports.staticRuntime),
    staticTypeOnly: unique(imports.staticTypeOnly),
    dynamic: unique(imports.dynamic),
    required: unique(imports.required),
  };
}

const moduleWithImports = moduleSource().chain(({ lang, source }) =>
  fc
    .array(fc.tuple(importStatement(lang), fc.constantFrom(';\n', '\n', ';', ' ;\n\n')), {
      minLength: 1,
      maxLength: 5,
    })
    .map((imports) => ({
      lang,
      source: `${imports.map(([statement, end]) => statement + end).join('')}\n${source}`,
    }))
);

describe('module import scan: properties', () => {
  it('finds exactly the imports the parser finds, with the same kind', async () => {
    await fc.assert(
      fc.property(moduleWithImports, ({ source, lang }) => {
        fc.pre(parseModule(source, lang) !== undefined);
        expect(scanImports(source), source).toEqual(parseImports(source, lang));
      }),
      propertyParams(4000)
    );
  });
});

/** One source per fixed import-scan bug. */
const FIXED_IMPORTS: Array<{ fix: string; lang: ModuleLang; source: string }> = [
  {
    fix: '#856 specifiers inside comments and strings',
    lang: 'js',
    source:
      "// import 'remote/a'\nconst s = 'import x from \"remote/b\"';\nimport real from 'remote/c';",
  },
  {
    fix: '#1047 zero-whitespace side-effect imports',
    lang: 'js',
    source: 'import\'remote/a\';import"remote/b"',
  },
  {
    fix: '#1186 type-only imports',
    lang: 'ts',
    source:
      "import type { A } from 'remote/a';\nimport { type B } from 'remote/b';\nimport { type C, d } from 'remote/c';\nexport type { E } from 'remote/e';",
  },
  {
    fix: '#1189 member and longer-identifier lookalikes',
    lang: 'js',
    source: "api.import('no');\n$import('no');\napi.require('no');\nimport('yes');",
  },
  {
    fix: '#1206 comments inside a clause',
    lang: 'js',
    source:
      "import d /* from 'no' */ from 'yes';\nimport {\n  a, // from 'no'\n  b,\n} from 'also';",
  },
  {
    fix: '#1365 import-like text in templates and regex literals',
    lang: 'js',
    source: "const t = `import x from 'no'`;\nconst r = /import 'no'/;\nimport 'yes';",
  },
  {
    fix: 'a specifier containing the other quote character',
    lang: 'js',
    source: 'import value from "./it\'s.js";',
  },
  {
    fix: 'a binding literally named type',
    lang: 'ts',
    source: "import { type as t } from 'yes';\nimport { type } from 'also';",
  },
];

describe('module import scan: fixed bugs stay fixed', () => {
  it.each(FIXED_IMPORTS)('$fix', ({ lang, source }) => {
    expect(scanImports(source)).toEqual(parseImports(source, lang));
  });
});

describe('lexer and import scan: open counterexamples', () => {
  // `it.fails` turns red when one of these is fixed.
  it.fails('a regex literal starting a line after a block is masked', () => {
    const source = 'function f() {}\n/import "x"/.test(y)';
    expect(createCodePositionMap(source)[source.indexOf('import')]).toBe(0);
  });

  it.fails('a type-position import() is not a runtime import', () => {
    const source = "type Mod = typeof import('remote/types');\nlet value: import('pkg').Value;";
    expect(scanImports(source)).toEqual(parseImports(source, 'ts'));
  });

  it.fails('an import() inside a template interpolation is found', () => {
    const source = "const text = `${(await import('pkg')).name}`;";
    expect(scanImports(source)).toEqual(parseImports(source, 'js'));
    expect(scanImports(source).dynamic).toEqual(['pkg']);
  });
});
