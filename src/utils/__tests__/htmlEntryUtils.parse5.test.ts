import { type DefaultTreeAdapterTypes, html, parse, serialize } from 'parse5';
import { expect, it } from 'vitest';
import { rewriteEntryScripts } from '../htmlEntryUtils';

const ENTRY = '<script type="module" src="/a.js"></script>';
const PIECES = [
  ENTRY,
  '<SCRIPT\nTYPE=module data-src="/b.js" SRC=\' /a.js \' src="/b.js"/>x</SCRIPT>',
  '<script/type="mod&#117;le"src="/a.js?a=1&amp;b=2"async data-a="a>b"></script>',
  '<script type="module" src="/a.js" vite-ignore></script>',
  '<script type="text/plain" type="module" src="/a.js"></script>',
  '<script src="/a.js"></script>',
  `<script><!-- <script></script>${ENTRY}--></script>`,
  `<script><!-- <script> --></script>${ENTRY}`,
  ...['!-->', '!--->', '!-- a --!>'].map((comment) => `<${comment}${ENTRY}`),
  ...['style', 'textarea', 'title', 'noscript', 'xmp', 'iframe', 'template'].map(
    (tag) => `<${tag}>${ENTRY}</${tag}>`
  ),
  `<template><template></template>${ENTRY}</template>`,
  `<div title='${ENTRY}'>`,
  `<!-- ${ENTRY} -->`,
  `<svg>${ENTRY}</svg>`,
  `<svg><foreignObject>${ENTRY}</foreignObject>${ENTRY}</svg>`,
  `<svg><style>${ENTRY}</style></svg>`,
  `<svg><![CDATA[${ENTRY}]]></svg>`,
  `<svg><g><p>${ENTRY}`,
  `<svg/>${ENTRY}`,
  `<math><mi>${ENTRY}</mi>${ENTRY}</math>`,
  '<svg>',
  '</svg>',
  '<div>',
  '</div>',
  '</p>',
  '<!-- ',
  '<div a="',
  '<plaintext>',
];

const proxy = (src: string) => `/proxy?src=${src}&"<`;

/** Rewrites entry scripts in the parsed tree. `<template>` content is not among the child nodes. */
function rewriteTree(node: DefaultTreeAdapterTypes.Node) {
  if ('tagName' in node && node.tagName === 'script' && node.namespaceURI === html.NS.HTML) {
    const attr = (name: string) => node.attrs.find((candidate) => candidate.name === name);
    const src = attr('src');
    if (src && attr('type')?.value === 'module' && !attr('vite-ignore')) {
      src.value = proxy(src.value.trim());
    }
  }
  if ('childNodes' in node) node.childNodes.forEach(rewriteTree);
}

it('rewrites the entry scripts parse5 finds in every pair of HTML pieces', () => {
  for (const first of PIECES) {
    for (const second of PIECES) {
      const source = `${first}${second}${ENTRY}`;
      const expected = parse(source);
      rewriteTree(expected);
      expect(serialize(parse(rewriteEntryScripts(source, proxy))), source).toBe(
        serialize(expected)
      );
    }
  }
});
