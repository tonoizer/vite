import * as fc from 'fast-check';
import { SourceMap } from 'node:module';
import { describe, expect, it } from 'vitest';
import { CodeRewriter, createSourceMap } from '../../utils/codeRewriter';
import { propertyParams } from './support/params';

type Edit = { start: number; end: number; content: string };

const TOKENS = ['const ', 'a', 'b1', ' = ', 'foo(', ')', ';', '\n', '  ', '"s"', '$x', '.', '{'];
const codeText = fc
  .array(fc.constantFrom(...TOKENS), { maxLength: 30 })
  .map((tokens) => tokens.join(''));

/** Code with non-overlapping edits in source order, insertions and removals included. */
const editedCode = codeText.chain((code) =>
  fc
    .uniqueArray(fc.nat(code.length), { maxLength: 8 })
    .chain((points) => {
      points.sort((a, b) => a - b);
      const contents = fc.constantFrom('', 'X', 'long_name', 'a\nb', '\n');
      return fc.tuple(
        ...points.map((start, index) =>
          fc.record({
            start: fc.constant(start),
            end: fc.integer({ min: start, max: points[index + 1] ?? code.length }),
            content: contents,
          })
        )
      );
    })
    .map((edits) => ({ code, edits }))
);

const rewrite = (code: string, edits: Edit[]) => {
  const rewriter = new CodeRewriter(code);
  for (const { start, end, content } of edits) rewriter.overwrite(start, end, content);
  return rewriter;
};

/** The expected output, and for each of its characters the original offset it stands for. */
function applyEdits(code: string, edits: Edit[]) {
  let output = '';
  const origins: number[] = [];
  const copied: boolean[] = [];
  const copy = (from: number, to: number) => {
    for (let offset = from; offset < to; offset++) {
      output += code[offset];
      origins.push(offset);
      copied.push(true);
    }
  };
  let cursor = 0;
  for (const { start, end, content } of edits) {
    copy(cursor, start);
    output += content;
    for (let index = 0; index < content.length; index++) {
      origins.push(start);
      copied.push(false);
    }
    cursor = end;
  }
  copy(cursor, code.length);
  return { output, origins, copied };
}

describe('code rewriting and source maps: properties', () => {
  it('applies every edit at its original offsets, in any insertion order', async () => {
    await fc.assert(
      fc.property(editedCode, fc.boolean(), ({ code, edits }, reverse) => {
        const ordered = reverse ? [...edits].reverse() : edits;
        expect(rewrite(code, ordered).toString()).toBe(applyEdits(code, edits).output);
      }),
      propertyParams(2000)
    );
  });

  it('maps every output character to its origin (#1619, #1620)', async () => {
    await fc.assert(
      fc.property(editedCode, ({ code, edits }) => {
        const map = rewrite(code, edits).generateMap('file.js');
        expect(map.sourcesContent).toEqual([code]);
        const sourceMap = new SourceMap({ file: '', sourceRoot: '', ...map });
        const { output, origins, copied } = applyEdits(code, edits);

        let line = 0;
        let lineStart = 0;
        for (let offset = 0; offset < output.length; offset++) {
          if (output[offset] === '\n') {
            line++;
            lineStart = offset + 1;
            continue;
          }
          const column = offset - lineStart;
          const entry = sourceMap.findEntry(line, column);
          if (!('originalLine' in entry)) throw new Error(`No mapping for ${line}:${column}`);
          expect(entry.generatedLine).toBe(line);

          // A segment covers the characters after it: copied text advances with it,
          // edited text maps to the start of the edit.
          const before = code.slice(0, origins[offset]).split('\n');
          const advance = copied[offset] ? column - entry.generatedColumn : 0;
          expect([entry.originalLine, entry.originalColumn + advance]).toEqual([
            before.length - 1,
            before.at(-1)!.length,
          ]);
        }
      }),
      propertyParams(1500)
    );
  });

  it('createSourceMap is the map of a file without edits', async () => {
    await fc.assert(
      fc.property(codeText, (code) => {
        expect(createSourceMap(code, 'file.js')).toEqual(rewrite(code, []).generateMap('file.js'));
      }),
      propertyParams(200)
    );
  });

  it('rejects overlapping and out-of-range edits instead of corrupting output', async () => {
    const range = fc.tuple(fc.integer({ min: -2, max: 14 }), fc.integer({ min: -2, max: 14 }));
    const code = 'const a = 1;';
    await fc.assert(
      fc.property(range, range, (first, second) => {
        const rewriter = new CodeRewriter(code);
        for (const [start, end] of [first, second]) {
          if (start < 0 || end < start || end > code.length) {
            expect(() => rewriter.overwrite(start, end, 'x')).toThrow(/Invalid overwrite range/);
            return;
          }
          rewriter.overwrite(start, end, 'x');
        }
        if (first[0] < second[1] && second[0] < first[1]) {
          expect(() => rewriter.toString()).toThrow(/Overlapping/);
          expect(() => rewriter.generateMap()).toThrow(/Overlapping/);
        } else expect(() => rewriter.toString()).not.toThrow();
      }),
      propertyParams(1000)
    );
  });
});
