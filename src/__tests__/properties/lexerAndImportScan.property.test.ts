import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createCodePositionMap } from '../../utils/codePositionMap';
import { findModuleImportDescriptors } from '../../utils/htmlEntryUtils';
import {
  getModuleImports,
  getSourceSpans,
  parseModule,
  type ModuleLang,
  type ParsedModule,
} from './support/moduleOracle';
import { moduleSource, moduleSourceWithImports } from './support/moduleSource';
import { propertyParams } from './support/params';

// Long `FC_RUNS` hunts and slow CI machines exceed the default timeout.
vi.setConfig({ testTimeout: 300_000 });

/**
 * `createCodePositionMap` is the lexer under every regex scanner in the plugin
 * (shared exports, import scanning, the SSR loader, remote named exports). Its
 * contract: comments, strings, regex literals and whole template literals are
 * never code, and nothing else is masked. The oracle is oxc.
 */

/**
 * Whether the regex literal at `start` follows a line break that ended the
 * previous statement (`function f() {}⏎/re/.test(x)`). The lexer reads that `/`
 * as division, which is right for `a⏎/b/g`. Pinned as an open counterexample below.
 */
function isRegexAfterUnterminatedLine(
  { comments }: ParsedModule,
  source: string,
  start: number
): boolean {
  let before = source.slice(0, start);
  for (const comment of comments) {
    if (comment.end <= start) {
      const blank = ' '.repeat(comment.end - comment.start);
      before = before.slice(0, comment.start) + blank + before.slice(comment.end);
    }
  }
  return /[^\s;]\s*[\r\n]\s*$/.test(before);
}

function maskViolation(source: string, lang: ModuleLang): string | undefined {
  const parsed = parseModule(source, lang);
  if (!parsed) return 'not valid syntax';
  const spans = getSourceSpans(parsed);
  const isCode = createCodePositionMap(source);
  for (const [start, end] of spans.nonCode) {
    if (/^\/[^/*]/.test(source.slice(start, start + 2))) {
      if (isRegexAfterUnterminatedLine(parsed, source, start)) continue;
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

  it('reports exactly the comments, in order', async () => {
    await fc.assert(
      fc.property(moduleSource(), ({ source, lang }) => {
        const parsed = parseModule(source, lang);
        fc.pre(parsed !== undefined);
        const comments: Array<[number, number]> = [];
        createCodePositionMap(source, (start, end) => comments.push([start, end]));
        expect(comments, source).toEqual(parsed!.comments.map(({ start, end }) => [start, end]));
      }),
      propertyParams(1000)
    );
  });

  it('terminates on arbitrary text', async () => {
    // Every scanner built on the map reads untrusted source files.
    const tokens = [...'`{}/*\'"\\\n<>a (', '${'];
    const text = fc.oneof(
      fc.string({ unit: 'binary', maxLength: 200 }),
      fc.array(fc.constantFrom(...tokens), { maxLength: 60 }).map((list) => list.join(''))
    );
    await fc.assert(
      fc.property(text, (source) => {
        expect(createCodePositionMap(source).length).toBe(source.length);
      }),
      propertyParams(5000)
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

describe('module import scan: properties', () => {
  it('finds exactly the imports the parser finds, with the same kind', async () => {
    await fc.assert(
      fc.property(moduleSourceWithImports(), ({ source, lang }) => {
        fc.pre(parseModule(source, lang) !== undefined);
        expect(scanImports(source), source).toEqual(parseImports(source, lang));
      }),
      propertyParams(4000)
    );
  });
});

/** One source per fixed scanner bug. Each was misread before its fix. */
const FIXED: Array<{ fix: string; lang: ModuleLang; source: string }> = [
  {
    fix: '#1186 a binding named type',
    lang: 'ts',
    source: "import { type as t } from 'yes';\nimport { type } from 'also';",
  },
  {
    fix: '#1189 members and longer names that look like an import',
    lang: 'js',
    source: "api.import('no');\n$import('no');\napi.require('no');\nimport('yes');",
  },
  {
    fix: '#1189 comments inside a clause',
    lang: 'js',
    source:
      "import d /* from 'no' */ from 'yes';\nimport {\n  a, // from 'no'\n  b,\n} from 'also';",
  },
  {
    fix: '#1189 a specifier that contains the other quote character',
    lang: 'js',
    source: 'import value from "./it\'s.js";',
  },
];

describe('module import scan: fixed bugs stay fixed', () => {
  it.each(FIXED)('$fix', ({ lang, source }) => {
    expect(scanImports(source)).toEqual(parseImports(source, lang));
  });
});

// `it.fails` turns red when a gap is closed: make it a regular case and drop the
// matching exclusion here or in `support/moduleSource.ts`.
describe('lexer and import scan: open counterexamples', () => {
  it.fails('a regex literal on the line after a block is masked', () => {
    const source = 'function f() {}\n/import "x"/.test(y)';
    expect(createCodePositionMap(source)[source.indexOf('import')]).toBe(0);
  });

  it.fails('a type-position import() is not a runtime import', () => {
    const source = "type Mod = typeof import('remote/types');";
    expect(scanImports(source)).toEqual(parseImports(source, 'ts'));
  });

  it.fails('an import() inside a template interpolation is found', () => {
    const source = "const text = `${(await import('pkg')).name}`;";
    expect(scanImports(source).dynamic).toEqual(['pkg']);
  });
});
