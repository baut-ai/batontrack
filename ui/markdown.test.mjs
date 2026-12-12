import assert from "node:assert/strict";
import { test } from "node:test";

import { renderInline, renderMarkdown } from "./markdown.js";

test("paragraphs, line breaks and headings shown as h4-h6", () => {
  assert.equal(renderMarkdown("one\ntwo\n\nthree"), "<p>one<br>two</p><p>three</p>");
  assert.equal(renderMarkdown("# Top\n## Mid\n#### Deep"), "<h4>Top</h4><h5>Mid</h5><h6>Deep</h6>");
});

test("bullet and numbered lists; a task-list line keeps its box as text", () => {
  assert.equal(renderMarkdown("- a\n* b"), "<ul><li>a</li><li>b</li></ul>");
  assert.equal(renderMarkdown("1. a\n2) b"), "<ol><li>a</li><li>b</li></ol>");
  assert.equal(renderMarkdown("- [ ] open\n- [x] done"), "<ul><li>[ ] open</li><li>[x] done</li></ul>");
});

test("fenced code is escaped and left as is", () => {
  assert.equal(renderMarkdown("```js\n<b>*x*</b>\n```"), "<pre><code>&lt;b&gt;*x*&lt;/b&gt;</code></pre>");
  assert.equal(renderMarkdown("```\nopen fence"), "<pre><code>open fence</code></pre>");
});

test("inline code, strong, emphasis", () => {
  assert.equal(renderInline("`a*b*` **s** *e* _u_"), "<code>a*b*</code> <strong>s</strong> <em>e</em> <em>u</em>");
  assert.equal(renderInline("snake_case_name and 2*3*4"), "snake_case_name and 2*3*4");
});

test("nested emphasis renders as markup, never as broken tags", () => {
  const html = renderInline("**bold *and em* inside**");
  assert.equal(html, "<strong>bold <em>and em</em> inside</strong>");
  const triple = renderInline("***x*** and *a **b* c**");
  // Tags close in the order they opened.
  const stack = [];
  for (const [, close, name] of triple.matchAll(/<(\/?)(strong|em)>/g)) {
    if (close) assert.equal(stack.pop(), name, triple);
    else stack.push(name);
  }
  assert.equal(stack.length, 0);
});

test("links: http, https and mailto only, each with rel", () => {
  assert.equal(
    renderMarkdown("[pr](https://example.com/pull/1)"),
    '<p><a href="https://example.com/pull/1" rel="noopener noreferrer nofollow">pr</a></p>',
  );
  assert.match(renderMarkdown("[me](mailto:a@b.c)"), /href="mailto:a@b\.c"/);
  assert.match(renderMarkdown("see https://x.dev/a_b_c."), /<a href="https:\/\/x\.dev\/a_b_c" rel="noopener noreferrer nofollow">https:\/\/x\.dev\/a_b_c<\/a>\.<\/p>/);
});

// Hostile input: none of it may come out as markup of its own.
const HOSTILE = [
  "<script>alert(1)</script>",
  '<img src=x onerror="alert(1)">',
  "[x](javascript:alert(1))",
  "[x](JaVaScRiPt:alert(1))",
  "[x](data:text/html;base64,PHNjcmlwdD4=)",
  "![pic](https://example.com/a.png)",
  '[x](https://a.b/" onmouseover="alert(1))',
  "https://a.b/<script>",
  "**<b>bold</b>**",
  "`<i>code</i>`",
  "\u0000 0 \u0000 forged hole",
  "<a href=\"https://x\">raw</a>",
  "# <h1>head</h1>",
  "- <li>item</li>",
];

test("hostile input never yields a tag the renderer did not make", () => {
  const allowed = /^<\/?(p|br|h4|h5|h6|ul|ol|li|pre|code|strong|em)>$|^<a href="(https?:\/\/|mailto:)[^"<>]*" rel="noopener noreferrer nofollow">$|^<\/a>$/;
  for (const input of HOSTILE) {
    const html = renderMarkdown(input);
    for (const tag of html.match(/<[^>]*>/g) || []) assert.match(tag, allowed, input + " -> " + html);
    assert.doesNotMatch(html, /<script|<img|href="(javascript|data):/i, input);
  }
});

test("a javascript link and an image stay readable text", () => {
  assert.equal(renderMarkdown("[x](javascript:alert(1))"), "<p>[x](javascript:alert(1))</p>");
  assert.equal(renderMarkdown("![pic](https://e.com/a.png)"), "<p>![pic](https://e.com/a.png)</p>");
});

test("an address never swallows a finished link, an image or code", () => {
  const cases = [
    "http://x/[a](http://y/autofocus/onfocus=alert(1)//)",
    "[t](http://x/`c`)",
    "[t](http://x/![i](j))",
    "https://x/`c`",
    "https://x/**b**",
  ];
  for (const text of cases) {
    const html = renderMarkdown(text);
    for (const [, href] of html.matchAll(/href="([^"]*)"/g)) {
      assert.doesNotMatch(href, /[<>\s]/, text);
    }
    // Every quote left once the renderer's own attributes are taken out is input's.
    const rest = html.replace(/<a href="[^"<>\s]*" rel="noopener noreferrer nofollow">/g, "");
    assert.doesNotMatch(rest, /"/, text);
  }
  assert.equal(
    renderMarkdown("http://x/[a](http://y/b)"),
    '<p><a href="http://x/" rel="noopener noreferrer nofollow">http://x/</a>' +
      '<a href="http://y/b" rel="noopener noreferrer nofollow">a</a></p>',
  );
});

test("empty and missing text render nothing", () => {
  assert.equal(renderMarkdown(""), "");
  assert.equal(renderMarkdown(null), "");
});
