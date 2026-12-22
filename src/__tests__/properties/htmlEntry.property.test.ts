import * as fc from 'fast-check';
import { parse, serialize } from 'parse5';
import { describe, expect, it } from 'vitest';
import { injectEntryScript, rewriteEntryScripts } from '../../utils/htmlEntryUtils';
import { propertyParams } from './support/params';

/**
 * `rewriteEntryScripts` tokenizes HTML by hand so the host-init wrapper is
 * sequenced before every entry module script. Its contract: it rewrites the
 * `src` of exactly the scripts a browser would run as external module scripts
 * (outside `<template>`, comments, text elements and SVG/MathML), and changes
 * nothing else. The oracle is parse5, the WHATWG tree builder.
 */

type P5Node = {
  nodeName: string;
  tagName?: string;
  namespaceURI?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: P5Node[];
  content?: P5Node;
};

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const PROXY_PREFIX = '/@proxy/';
// Characters that must be escaped inside the rewritten attribute.
const proxy = (src: string) => `${PROXY_PREFIX}${src}?a=1&b="<2>"`;

/** External module scripts in document order, as the tree builder sees them. */
function entryScripts(root: P5Node, rewrite?: (src: string) => string): string[] {
  const sources: string[] = [];
  const visit = (node: P5Node) => {
    if (node.tagName === 'script' && node.namespaceURI === HTML_NAMESPACE) {
      const attr = (name: string) => node.attrs?.find((a) => a.name === name);
      const src = attr('src');
      const entrySrc = src?.value.trim();
      if (
        src &&
        entrySrc &&
        attr('type')?.value.toLowerCase() === 'module' &&
        !attr('vite-ignore') &&
        !entrySrc.includes('@vite/client')
      ) {
        sources.push(entrySrc);
        if (rewrite) src.value = rewrite(entrySrc);
      }
    }
    // `<template>` content is inert: parse5 keeps it under `content`, unvisited.
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(root);
  return sources;
}

/** Markup pieces; `@S@` becomes a unique script URL. */
const PIECES = [
  // Entry scripts in every attribute spelling.
  '<script type="module" src="@S@"></script>',
  "<script type='module' src='@S@'></script>",
  '<script type=module src=@S@></script>',
  '<SCRIPT TYPE="MODULE" SRC="@S@"></SCRIPT>',
  '<script\n  type="module"\n  crossorigin\n  src="@S@"\n></script>',
  '<script src="@S@" type="module" async data-x="a>b"></script>',
  '<script type="module" src="@S@?a=1&amp;b=2"></script>',
  '<script type="mod&#117;le" src="@S@"></script>',
  '<script type="module" src=" @S@ "></script>',
  '<script type="module" src="@S@" src="/duplicate.js"></script>',
  '<script type="module" type="text/plain" src="@S@"></script>',
  '<script type="module" src="@S@"/>x</script>',
  '<script type="module" src="@S@">import "/inline.js"</script>',
  '<script type="module" src="@S@"><!-- <script type="module" src="/escaped.js"></script> --></script>',
  '<script type="module"src="@S@"></script>',
  '<script/type="module"/src="@S@"></script>',
  '<script type = "module" src = "@S@"></script>',
  // Scripts that must be left alone.
  '<script type="module" src="@S@" vite-ignore></script>',
  '<script type="module" src="/@vite/client"></script>',
  '<script src="@S@"></script>',
  '<script type="text/javascript" src="@S@"></script>',
  '<script type="module" src=""></script>',
  '<script type="module">import "@S@"</script>',
  '<script type="module" data-src="@S@"></script>',
  '<script type="text/plain" type="module" src="@S@"></script>',
  // Places where `<script` is text or inert.
  '<!-- <script type="module" src="@S@"></script> -->',
  '<!--><script type="module" src="@S@"></script>',
  '<!---><script type="module" src="@S@"></script>',
  '<!-- a --!><script type="module" src="@S@"></script>',
  '<style><script type="module" src="@S@"></script></style>',
  '<textarea><script type="module" src="@S@"></script></textarea>',
  '<title><script type="module" src="@S@"></script></title>',
  '<noscript><script type="module" src="@S@"></script></noscript>',
  '<xmp><script type="module" src="@S@"></script></xmp>',
  '<iframe><script type="module" src="@S@"></script></iframe>',
  '<template><script type="module" src="@S@"></script></template>',
  '<template><template></template><script type="module" src="@S@"></script></template>',
  '<script>const s = "<script type=\\"module\\" src=\\"@S@\\">";</script>',
  '<script><!-- <script></script><script type="module" src="@S@"></script> --></script>',
  '<script><!-- <script> --> </script><script type="module" src="@S@"></script>',
  '<div title="<script type=module src=@S@>">',
  "<div title='<script type=module src=@S@>'>",
  // Foreign content.
  '<svg><script type="module" src="@S@"></script></svg>',
  '<svg><foreignObject><script type="module" src="@S@"></script></foreignObject></svg>',
  '<svg><title><script type="module" src="@S@"></script></title></svg>',
  '<svg><desc></desc><script type="module" src="@S@"></script></svg>',
  '<svg/><script type="module" src="@S@"></script>',
  '<svg><![CDATA[<script type="module" src="@S@"></script>]]></svg>',
  '<svg><g><p><script type="module" src="@S@"></script></p>',
  '<svg><style><script type="module" src="@S@"></script></style></svg>',
  '<math><mi><script type="module" src="@S@"></script></mi></math>',
  '<math><annotation-xml encoding="text/html"><script type="module" src="@S@"></script></annotation-xml></math>',
  '<math><script type="module" src="@S@"></script></math>',
  // Ordinary markup and text.
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '</head>',
  '<body class="a">',
  '</body>',
  '<div id="app">',
  '</div>',
  '<p>',
  '</p>',
  '</svg>',
  '</template>',
  '</script>',
  '<link rel="modulepreload" href="@S@">',
  '<meta charset="utf-8">',
  'text a < b && c > d',
  '&lt;script type="module" src="@S@"&gt;',
  '<!---->',
  '<br/>',
  '\n',
];

/** Endings that leave a construct open: the rest of the document is consumed. */
const UNTERMINATED = [
  '',
  '',
  '',
  '<script type="module" src="@S@"',
  '<script type="module" src="@S@',
  '<script type="module" src="@S@" a="></script>',
  '<!-- <script type="module" src="@S@"></script>',
  '<div a="',
  '<textarea><script type="module" src="@S@"></script>',
  '<script type="module" src="@S@">',
  '<plaintext><script type="module" src="@S@"></script>',
];

/** Fragments that rarely form whole tags. */
const SOUP = [
  ' ',
  '\n',
  '<div title=',
  '<script type=module src=/s.js>',
  '<script type="module" src="/s.js"',
  ...`< > / ! - = a & " ' <!-- --> <![CDATA[ ]]> <script </script <svg </svg>`.split(' '),
  ...'<template> </template> <title> </title> <p>'.split(' '),
];

const SRC_ATTRIBUTE = /src\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/iy;

const document = fc
  .tuple(
    fc.array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 10 }),
    fc.constantFrom(...UNTERMINATED)
  )
  .map(([pieces, ending]) => {
    let script = 0;
    return (pieces.join('') + ending).replace(/@S@/g, () => `/s${script++}.js`);
  });

describe('entry script rewriting: properties', () => {
  it('rewrites exactly the external module scripts the HTML parser finds', async () => {
    await fc.assert(
      fc.property(document, (html) => {
        const seen: string[] = [];
        const rewritten = rewriteEntryScripts(html, (entrySrc) => {
          seen.push(entrySrc);
          return proxy(entrySrc);
        });

        const expectedTree = parse(html) as unknown as P5Node;
        const expected = entryScripts(expectedTree, proxy);
        expect(seen, html).toEqual(expected);
        // Nothing but those `src` values changed, and each is correctly escaped.
        expect(serialize(parse(rewritten)), html).toBe(serialize(expectedTree as never));
      }),
      propertyParams(4000)
    );
  });

  it('keeps every byte outside the rewritten attributes, whatever the text', async () => {
    const soup = fc
      .array(fc.constantFrom(...SOUP), { maxLength: 30 })
      .map((tokens) => tokens.join(''));
    await fc.assert(
      fc.property(fc.oneof(document, soup), (html) => {
        const rewritten = rewriteEntryScripts(html, () => '@@');
        const [first, ...rest] = rewritten.split('src="@@"');
        expect(html.startsWith(first)).toBe(true);
        let position = first.length;
        for (const text of rest) {
          SRC_ATTRIBUTE.lastIndex = position;
          expect(SRC_ATTRIBUTE.test(html), html).toBe(true);
          position = SRC_ATTRIBUTE.lastIndex;
          expect(html.startsWith(text, position), html).toBe(true);
          position += text.length;
        }
        expect(position).toBe(html.length);
      }),
      propertyParams(4000)
    );
  });

  // In both, the parser keeps the integration point open, so the script runs.
  it.fails.each([
    ['</title> of a nested HTML title', '<svg><title><title></title>'],
    ['</foreignObject> ignored inside an open <div>', '<svg><foreignObject><div></foreignObject>'],
  ])('open: misses a script after a %s', (_, before) => {
    const html = `${before}<script type="module" src="/s.js"></script>`;
    const expected = entryScripts(parse(html) as unknown as P5Node);
    const seen: string[] = [];
    rewriteEntryScripts(html, (entrySrc) => {
      seen.push(entrySrc);
      return entrySrc;
    });
    expect(seen).toEqual(expected);
  });
});

describe('entry script injection: properties', () => {
  const INIT = '/__mf__virtual/hostInit.js';
  const ADDED = `<script type="module" src="${INIT}"></script>`;

  it('makes the init script the first entry script of a document with a head tag', async () => {
    const beforeHead = fc.constantFrom(
      '',
      '<!doctype html>',
      '<!DOCTYPE html>\n<html lang="en">\n',
      '<!-- header --><html>'
    );
    const head = fc.constantFrom('<head>', '<HEAD>', '<head\n  lang="en">', "<head data-a='\"'>");
    await fc.assert(
      fc.property(beforeHead, head, document, (before, headTag, rest) => {
        const injected = injectEntryScript(before + headTag + rest, INIT);
        expect(injected).toBe(before + headTag + ADDED + rest);
        expect(entryScripts(parse(injected) as unknown as P5Node)[0]).toBe(INIT);
      }),
      propertyParams(500)
    );
  });

  it.fails.each([
    ['inside a comment that mentions `<head>`', '<!-- <head> --><html><head></head></html>'],
    ['inside an attribute value containing `>`', '<head data-a="a>b"></head>'],
  ])('open: the init script is injected %s, where it never runs', (_, html) => {
    const injected = parse(injectEntryScript(html, INIT)) as unknown as P5Node;
    expect(entryScripts(injected)).toEqual([INIT]);
  });
});
