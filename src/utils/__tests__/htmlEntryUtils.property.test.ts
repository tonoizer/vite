/**
 * Property tests for the HTML entry and module-import utilities.
 *
 * - findModuleImportDescriptors reports exactly the static, re-export and
 *   literal dynamic imports Babel sees, with the right type-only flag (#856,
 *   #1189, #1365, #1550).
 * - rewriteEntryScripts proxies exactly the external module scripts of a page:
 *   not classic scripts, not vite-ignore scripts (#1151), not `@vite/client`,
 *   not commented-out tags, and always the real `src` attribute.
 * - injectEntryScript adds the init script exactly once, right after the first
 *   `<head>` tag whatever its attributes or case, never into `<header>` (#1211).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  findModuleImportDescriptors,
  injectEntryScript,
  rewriteEntryScripts,
} from '../htmlEntryUtils';
import { getImportFacts } from './jsOracle';
import { numRuns } from './propertyRuns';

const NUM_RUNS = numRuns(400);

describe('findModuleImportDescriptors properties', () => {
  const specifier = fc.constantFrom('a', './b.js', '@s/p', 'it.js', '../x/y', 'remote/App');
  const importStatement = fc.oneof(
    ...[
      (s: string) => `import '${s}'`,
      (s: string) => `import x from "${s}"`,
      (s: string) => `import x, { y as z } from '${s}'`,
      (s: string) => `import * as ns from '${s}'`,
      (s: string) => `import type { T } from '${s}'`,
      (s: string) => `import { type T } from '${s}'`,
      (s: string) => `import { type } from '${s}'`,
      (s: string) => `import type from '${s}'`,
      (s: string) => `export * from '${s}'`,
      (s: string) => `export { a as b } from '${s}'`,
      (s: string) => `export type { T } from '${s}'`,
      (s: string) => `export * as q from '${s}'`,
      (s: string) => `const m = import('${s}')`,
      (s: string) => `const m = import(/* webpackChunkName: "x" */ '${s}')`,
      (s: string) => `import x from '${s}' with { type: 'json' }`,
      (s: string) => `import{a}from'${s}'`,
    ].map((template) => specifier.map(template))
  );
  const noise = fc.constantFrom(
    '',
    `const s = 'import x from "nope"'`,
    '// import "nope2"',
    'const r = /import "x"/',
    'const t = `import("nope3")`',
    'obj.import("nope4")',
    "const C = () => <p>Don't import('nope5')</p>",
    'if (a) /import("nope6")/.test(b)',
    '/** @type {import("nope7")} */'
  );

  it('matches Babel on imports mixed with import-like text', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(noise, importStatement), { minLength: 1, maxLength: 5 }),
        (parts) => {
          const code = parts.map(([before, statement]) => `${before}\n${statement}\n`).join('');
          const truth = getImportFacts(code, { typescript: true, jsx: true });
          if (!truth) return;
          const expected = truth.map(({ source, typeOnly }) => `${source}|${typeOnly}`).sort();
          const found = findModuleImportDescriptors(code)
            .map(({ source, typeOnly }) => `${source}|${typeOnly}`)
            .sort();
          expect({ code, found }).toEqual({ code, found: expected });
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});

type ScriptModel = {
  type: 'module' | 'MODULE' | 'text/javascript' | undefined;
  src: string | undefined;
  decoy: '' | 'data-src="/decoy.js"' | 'data-type="module"';
  viteIgnore: boolean;
  quote: '"' | "'" | '';
  equals: '=' | ' = ';
  commented: boolean;
};

const scriptModel: fc.Arbitrary<ScriptModel> = fc.record({
  type: fc.constantFrom('module', 'MODULE', 'text/javascript', undefined),
  src: fc.constantFrom('/src/main.ts', '/@vite/client', './entry.js?v=1', undefined),
  decoy: fc.constantFrom('', 'data-src="/decoy.js"', 'data-type="module"'),
  viteIgnore: fc.boolean(),
  quote: fc.constantFrom('"', "'", ''),
  equals: fc.constantFrom('=', ' = '),
  commented: fc.boolean(),
});

/** Renders the tag with its attributes rotated by `rotation`, so any may come first. */
function renderScript(model: ScriptModel, rotation: number): string {
  const attribute = (name: string, value: string) =>
    `${name}${model.equals}${model.quote}${value}${model.quote}`;
  const attributes = [
    model.type && attribute('type', model.type),
    model.src && attribute('src', model.src),
    model.decoy,
    model.viteIgnore && 'vite-ignore',
  ].filter((attribute): attribute is string => !!attribute);
  const shift = attributes.length ? rotation % attributes.length : 0;
  const rotated = [...attributes.slice(shift), ...attributes.slice(0, shift)];
  const tag = `<script${rotated.map((attribute) => ` ${attribute}`).join('')}></script>`;
  return model.commented ? `<!-- ${tag} -->` : tag;
}

function shouldRewrite(model: ScriptModel): boolean {
  return (
    !model.commented &&
    (model.type === 'module' || model.type === 'MODULE') &&
    model.src !== undefined &&
    !model.src.includes('@vite/client') &&
    !model.viteIgnore
  );
}

describe('rewriteEntryScripts properties', () => {
  it('proxies exactly the external module scripts, through their src', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(scriptModel, fc.nat(3)), { maxLength: 4 }), (scripts) => {
        const html = `<html><head></head><body>${scripts
          .map(([model, rotation]) => renderScript(model, rotation))
          .join('\n')}</body></html>`;
        const proxied: string[] = [];
        const result = rewriteEntryScripts(html, (src) => {
          proxied.push(src);
          return `/proxy?entry=${encodeURIComponent(src)}`;
        });
        const expected = scripts
          .filter(([model]) => shouldRewrite(model))
          .map(([model]) => model.src);
        expect({ html, proxied }).toEqual({ html, proxied: expected });
        if (expected.length === 0) expect(result).toBe(html);
        const decoys = scripts.filter(([model]) => model.decoy === 'data-src="/decoy.js"');
        expect(result.split('data-src="/decoy.js"').length - 1).toBe(decoys.length);
        for (const src of expected) {
          expect(result).toContain(`src="/proxy?entry=${encodeURIComponent(src!)}"`);
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('is idempotent once every entry points at the proxy', () => {
    fc.assert(
      fc.property(fc.array(scriptModel, { maxLength: 4 }), (models) => {
        const html = models.map((model) => renderScript(model, 0)).join('');
        const proxy = (src: string) => (src.startsWith('/proxy') ? src : `/proxy${src}`);
        const once = rewriteEntryScripts(html, proxy);
        expect(rewriteEntryScripts(once, proxy)).toBe(once);
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('injectEntryScript properties', () => {
  const headTag = fc.constantFrom('<head>', '<HEAD>', '<head lang="en">', '<Head data-x>');
  const decoy = fc.constantFrom('', '<header>', '<!-- -->', '<headline>');

  it('inserts the script once, right after the first head tag', () => {
    fc.assert(
      fc.property(decoy, headTag, decoy, (before, head, after) => {
        const html = `<html>${before}${head}${after}</head><body><header></header></body></html>`;
        const result = injectEntryScript(html, '/init.js');
        const script = '<script type="module" src="/init.js"></script>';
        expect(result.split(script).length - 1).toBe(1);
        expect(result).toBe(html.replace(head, `${head}${script}`));
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('normalises Windows separators in the script path', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'b', '__mf__virtual', 'x.js'), {
          minLength: 1,
          maxLength: 4,
        }),
        (segments) => {
          const result = injectEntryScript('<head></head>', `\\${segments.join('\\')}`);
          expect(result).toContain(`src="/${segments.join('/')}"`);
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('rewriteEntryScripts regressions found by the properties', () => {
  const proxy = (src: string) => `/proxy(${src})`;
  it.each([
    ['a classic script with data-type', '<script data-type="module" src="/a.js"></script>', []],
    [
      'data-src before src',
      '<script type="module" data-src="/lazy.js" src="/a.js"></script>',
      ['/a.js'],
    ],
    ['unquoted attributes', '<script type=module src=/a.js?v=1></script>', ['/a.js?v=1']],
    ['spaces around =', '<script type = "module" src = "/a.js"></script>', ['/a.js']],
    ['a commented-out tag', '<!-- <script type="module" src="/old.js"></script> -->', []],
  ])('%s', (_name, html, expected) => {
    const proxied: string[] = [];
    rewriteEntryScripts(html, (src) => {
      proxied.push(src);
      return proxy(src);
    });
    expect(proxied).toEqual(expected);
  });
});
