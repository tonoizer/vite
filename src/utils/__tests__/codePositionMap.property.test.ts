/**
 * Property tests for the lexical scanner behind every regex-based source scan.
 *
 * Invariant: on any program Babel accepts, every comment, string literal and
 * regex literal is masked, and the first character of every identifier is code.
 * Template literals and JSX text may go either way (the scanner masks a whole
 * template, interpolations included, and JSX text is not code).
 *
 * Bugs this generalises: #856 (specifiers inside comments and strings), #1008
 * (nested templates), #1456 (regex after templates), #1365 (import-like text
 * in comments), #1165 (semicolonless JSX), #1189 and #1206 (scanner hardening),
 * and the ones found while writing these tests: an apostrophe, `//` or `/*` in
 * JSX text masking the code after it, `}else/re/` and `a.return / 2 / 3`.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCodePositionMap } from '../codePositionMap';
import {
  expression,
  jsxStatement,
  program,
  regexLiteral,
  statement,
  stringLiteral,
  typeScriptStatement,
} from './jsArbitraries';
import { getLexicalRanges, type ParseOptions, type SourceRange } from './jsOracle';
import { numRuns } from './propertyRuns';

const NUM_RUNS = numRuns(400);

function within(index: number, ranges: SourceRange[]): boolean {
  return ranges.some(({ start, end }) => index >= start && index < end);
}

/** Describes every disagreement with Babel, or returns [] when there is none. */
function lexicalMismatches(code: string, options?: ParseOptions): string[] {
  const truth = getLexicalRanges(code, options);
  if (!truth) return [];
  const positions = createCodePositionMap(code);
  const problems: string[] = [];
  for (const range of truth.masked) {
    if (within(range.start, truth.either)) continue;
    for (let index = range.start; index < range.end; index++) {
      if (positions[index]) {
        problems.push(`${range.kind} at ${range.start} not masked at ${index}`);
        break;
      }
    }
  }
  for (const range of truth.code) {
    if (within(range.start, truth.either)) continue;
    if (!positions[range.start]) problems.push(`${range.kind} at ${range.start} masked`);
  }
  return problems;
}

const describeMismatches = (code: string, options?: ParseOptions) => ({
  code,
  problems: lexicalMismatches(code, options),
});

describe('createCodePositionMap properties', () => {
  it('returns one 0/1 flag per UTF-16 code unit for any input', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (code) => {
        const positions = createCodePositionMap(code);
        expect(positions.length).toBe(code.length);
        expect(positions.every((flag) => flag === 0 || flag === 1)).toBe(true);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('agrees with Babel on plain JavaScript', () => {
    fc.assert(
      fc.property(program(statement), (code) => {
        expect(describeMismatches(code)).toEqual({ code, problems: [] });
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('agrees with Babel on JSX, including quotes in JSX text', () => {
    fc.assert(
      fc.property(program(fc.oneof(statement, jsxStatement)), (code) => {
        expect(describeMismatches(code, { jsx: true })).toEqual({ code, problems: [] });
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('agrees with Babel on TypeScript, where `<` is often not JSX', () => {
    fc.assert(
      fc.property(program(fc.oneof(statement, typeScriptStatement)), (code) => {
        expect(describeMismatches(code, { typescript: true })).toEqual({ code, problems: [] });
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('agrees with Babel on TSX', () => {
    const tsxStatement = typeScriptStatement.filter((statement) => !statement.includes('<any>'));
    fc.assert(
      fc.property(program(fc.oneof(statement, jsxStatement, tsxStatement)), (code) => {
        expect(describeMismatches(code, { typescript: true, jsx: true })).toEqual({
          code,
          problems: [],
        });
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('agrees with Babel on minified code (no optional whitespace)', () => {
    const minified = fc
      .array(
        fc.oneof(
          expression.map((value) => `x=${value}`),
          fc.constantFrom(
            'if(a)/re/.test(b)',
            'if(a)b;else/re/.test(b)',
            'do/re/.test(b);while(0)',
            'return/re/',
            'typeof/re/',
            'a.return/2/3',
            'x=a/2/3',
            'x="a"+/b/.source'
          )
        ),
        { minLength: 1, maxLength: 8 }
      )
      .map((parts) => `function m(){${parts.join(';')}}`);
    fc.assert(
      fc.property(minified, (code) => {
        expect(describeMismatches(code)).toEqual({ code, problems: [] });
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('reports exactly the comments Babel sees through onComment', () => {
    fc.assert(
      fc.property(program(fc.oneof(statement, jsxStatement)), (code) => {
        const truth = getLexicalRanges(code, { jsx: true });
        if (!truth) return;
        const expected = truth.masked
          .filter((range) => range.kind.startsWith('Comment') && !within(range.start, truth.either))
          .map(({ start, end }) => `${start}-${end}`)
          .sort();
        const reported: string[] = [];
        createCodePositionMap(code, (start, end) => {
          if (!within(start, truth.either)) reported.push(`${start}-${end}`);
        });
        expect({ code, reported: reported.sort() }).toEqual({ code, reported: expected });
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('never lets a literal swallow the code after it', () => {
    // Whatever literal or JSX precedes it, a following declaration stays code.
    const lead = fc.oneof(stringLiteral, regexLiteral, jsxStatement, statement);
    fc.assert(
      fc.property(lead, fc.constantFrom('\n', ';', ';\n', '\r\n'), (before, separator) => {
        const code = `x = 0;${before}${separator}export const tail = 1`;
        if (!getLexicalRanges(code, { jsx: true })) return;
        expect({ code, flag: createCodePositionMap(code)[code.lastIndexOf('export')] }).toEqual({
          code,
          flag: 1,
        });
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('createCodePositionMap regressions found by the properties', () => {
  it.each([
    ['apostrophe in JSX text', `const A = () => <p>Don't</p>\nexport const B = 1`],
    ['backtick in JSX text', 'const A = () => <p>use `x`</p>\nexport const B = 1'],
    ['regex after else', 'if(a)b;else/^m(?:[ions]|text)$/.test(c);export const B=1'],
    ['regex after do', 'do/x/.test(a);while(0);export const B=1'],
    ['division after a member named return', 'x = a.return / b / c; export const B = 1'],
    ['JSX attribute string over lines', 'x = <a\n  href="x\ny">t</a>\nexport const B = 1'],
    ['CRLF line continuation', 'x = "a\\\r\nb"\r\nexport const B = 1'],
    ['URL in JSX text', 'x = <a>https://x.y</a>; export const B = 1'],
    ['comment opener in JSX text', 'x = <p>use /* to open</p>\nexport const B = 1'],
    ['backslash ending a JSX attribute', 'x = <a title="C:\\">t</a>; export const B = 1'],
    ['shift before a regex', 'x=1<<f;y=/[<]/;export const B=1'],
    ['string right after default', `export default"it's";export const B=1`],
    [
      'quoted method names after get, set, async and static',
      `x={get"a'"(){},set"b'"(v){},async"c'"(){}};class K{static"d'"(){}}export const B=1`,
    ],
  ])('%s', (_name, code) => {
    expect(lexicalMismatches(code, { jsx: true })).toEqual([]);
    expect(createCodePositionMap(code)[code.lastIndexOf('export')]).toBe(1);
  });

  it.each([
    ['generic arrow', 'const g = <T,>(v: T) => "x"; export const B = 1'],
    ['type assertion', 'const n = <any>a; // export const fake = 1\nexport const B = 1'],
  ])('keeps TypeScript %s as code', (_name, code) => {
    expect(lexicalMismatches(code, { typescript: true })).toEqual([]);
    expect(createCodePositionMap(code)[code.lastIndexOf('export')]).toBe(1);
  });

  it('masks JSX text, so text that reads like code is never code', () => {
    const code = 'x = <p>import a from "b"; export const C = 1</p>';
    const positions = createCodePositionMap(code);
    expect(positions[code.indexOf('import')]).toBe(0);
    expect(positions[code.indexOf('export')]).toBe(0);
  });
});
