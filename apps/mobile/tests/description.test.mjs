import assert from "node:assert/strict";
import test from "node:test";
import { parseDocument } from "htmlparser2";

import {
  descriptionFormat,
  formatSelection,
  hasDescription,
  imagePreview,
  linkUrl,
  renderMarkdown,
  webUrl,
  wouldClearMarkdown,
} from "../src/lib/description.ts";

test("escaped URL labels and extensionless image URLs render once", () => {
  const source =
    "First line\nSecond line\n\n[https://example.org/a\\#part](https://example.org/a#part)\n\n![photo.png](https://example.org/files/123)";
  assert.equal(descriptionFormat(source), "markdown");
  assert.equal(
    renderMarkdown(source),
    '<p>First line<br>Second line</p>\n<p><a href="https://example.org/a#part">https://example.org/a#part</a></p>\n<p><img src="https://example.org/files/123" alt="photo.png"></p>\n',
  );
});

test("Markdown is presentation only and escapes raw markup", () => {
  const html = renderMarkdown(
    "# Plan\n\n- **one**\n- *two*\n\n> see https://example.org\n\n`code` <script>bad()</script>",
  );
  for (const tag of [
    "h1",
    "li",
    "strong",
    "em",
    "blockquote",
    "code",
    "a href",
  ])
    assert.ok(html.includes("<" + tag));
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(renderMarkdown("[click](javascript:alert(1))"), /href=/);
});

test("safe destinations for native links and images", () => {
  for (const url of [
    undefined,
    "",
    "javascript:bad",
    "file:///path",
    "data:text/html,bad",
    "custom:foo",
    "//example.org",
  ]) {
    assert.equal(linkUrl(url), false);
    assert.equal(webUrl(url), false);
  }
  assert.ok(webUrl("https://example.org"));
  assert.ok(linkUrl("mailto:user@example.org"));
  assert.equal(webUrl("mailto:user@example.org"), false);
});

test("editor choice avoids flattening web content and Markdown", () => {
  for (const source of [
    "",
    "<p></p>",
    '<a href="https://example.org">Guide</a>',
    "<p><strong>Hi</strong></p>",
    "<ul><li><p>One</p></li></ul>",
  ])
    assert.equal(descriptionFormat(source), "html");
  for (const source of [
    "Plain text",
    'Read <a href="https://example.org">the guide</a>',
    'Read <a href="https://example.org">Guide</a>\nNext step',
    "First<br>Second",
    "Use <code> here",
    "<strong>Note</strong> **important**",
    "<https://example.org>",
    "# Title",
    "    <p>example</p>",
    "\n\t<hr>",
    "An example: `<hr>`",
    "```html\n<pre>example</pre>\n```",
  ])
    assert.equal(descriptionFormat(source), "markdown");
  for (const source of [
    "<p><span data-type='mention'>@me</span></p>",
    "<div data-youtube></div>",
    "<pre>code</pre>",
    'Hello <span data-type="mention" data-id="abc">@Sam</span>',
    "A rule<hr>and more",
    "<hr>",
    '<p><img src="https://example.org"></p>',
  ]) {
    assert.equal(descriptionFormat(source), "protected");
    assert.ok(hasDescription(source));
  }
  assert.equal(hasDescription("<p></p>"), false);
  assert.ok(hasDescription("<https://example.org>"));
  assert.ok(wouldClearMarkdown("<https://example.org>"));
  assert.equal(wouldClearMarkdown(""), false);
  assert.equal(
    wouldClearMarkdown('<img src="https://example.org/photo.png">'),
    false,
  );
});

test("formatting maintains native selection offsets including emoji", () => {
  assert.deepEqual(formatSelection("📌 plan!", { start: 3, end: 7 }, "bold"), {
    text: "📌 **plan**!",
    start: 5,
    end: 9,
  });
  assert.deepEqual(formatSelection("a", { start: 1, end: 1 }, "italic"), {
    text: "a**",
    start: 2,
    end: 2,
  });
  assert.deepEqual(formatSelection("a\nb", { start: 0, end: 3 }, "list"), {
    text: "- a\n- b",
    start: 2,
    end: 7,
  });
  for (const action of ["link", "image"]) {
    const { text, start, end } = formatSelection(
      "read this",
      { start: 5, end: 9 },
      action,
    );
    assert.equal(
      text,
      action === "image" ? "read ![this](https://)" : "read [this](https://)",
    );
    assert.equal(text.slice(start, end), "https://");
  }
});

test("block formatting stops at the trailing selected newline", () => {
  for (const [action, prefix] of [
    ["list", "- "],
    ["quote", "> "],
    ["heading", "## "],
  ]) {
    const { text, start, end } = formatSelection(
      "one\ntwo",
      { start: 0, end: 4 },
      action,
    );
    assert.equal(text, prefix + "one\ntwo");
    assert.equal(text.slice(start, end), "one\n");
  }
});

test("mixed paragraphs preserve image previews and linked image targets", () => {
  const src = "https://example.org/diagram.png";
  const href = "https://example.org/report";
  const source =
    "Preview:\n![Diagram](" +
    src +
    ") and [![Report](" +
    src +
    ")](" +
    href +
    ")";
  const paragraph = parseDocument(renderMarkdown(source)).children[0];
  assert.deepEqual(paragraph.children.map(imagePreview).filter(Boolean), [
    { src, url: src, alt: "Diagram" },
    { src, url: href, alt: "Report" },
  ]);
});

test("mixed HTML and Markdown preserve links, line breaks and lists without unsafe attributes", () => {
  const source =
    'Read <a href="https://example.org/guide" onclick="bad()">Guide</a>\n1. Open **settings**';
  assert.equal(descriptionFormat(source), "markdown");
  const html = renderMarkdown(source);
  assert.ok(html.includes('<a href="https://example.org/guide">Guide</a>'));
  assert.ok(html.includes("<ol>"));
  assert.ok(html.includes("<strong>settings</strong>"));
  assert.ok(renderMarkdown("First<br>Second").includes("First<br>Second"));
  assert.doesNotMatch(html, /onclick/);
  assert.doesNotMatch(
    renderMarkdown('<a href="javascript:bad()">unsafe</a>'),
    /href=/,
  );
});

test("autolinks before inline HTML or fenced examples stay editable", () => {
  for (const rest of [
    'Read <a href="https://example.org">Guide</a>\n1. Open settings',
    "```html\n<p>example</p>\n```",
  ]) {
    const source = "<https://example.org/start>\n\n" + rest;
    assert.equal(descriptionFormat(source), "markdown");
    assert.ok(
      renderMarkdown(source).includes('<a href="https://example.org/start">'),
    );
  }
});

test("plain text resembling link definitions remains visible", () => {
  assert.equal(
    renderMarkdown("[Status]: Done\n[Owner]: Alex"),
    "<p>[Status]: Done<br>[Owner]: Alex</p>",
  );
  assert.equal(
    renderMarkdown("[URL]: <https://example.org>"),
    "<p>[URL]: &lt;https://example.org&gt;</p>",
  );
  assert.ok(
    renderMarkdown("[link][url]\n\n[url]: https://example.org").includes(
      '<a href="https://example.org">link</a>',
    ),
  );
});
