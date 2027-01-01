import assert from "node:assert/strict";
import test from "node:test";
import { parseDocument } from "htmlparser2";

import { shareDescription, shareTitle } from "../src/lib/share.ts";

test("a shared web URL stays clickable with its query intact", () => {
  const url = 'https://example.org/?a=1&b="test"#here';
  const link = parseDocument(shareDescription(url)).children[0].children[0];
  assert.deepEqual(link.attribs, { href: url });
  assert.equal(link.children[0].data, url);
});

test("shared markup and non-web schemes stay literal", () => {
  assert.equal(
    shareDescription("<img src=x>\r\n**test** & [link](file:///tmp)"),
    "<p>&lt;img src=x&gt;<br>**test** &amp; [link](file:///tmp)</p>",
  );
  for (const text of [
    "javascript:alert(1)",
    "file:///example",
    "https://example.org more",
  ]) {
    assert.equal(shareDescription(text), `<p>${text}</p>`);
  }
});

test("suggest a short single-line title without breaking surrogate pairs", () => {
  assert.equal(shareTitle("  First\nSecond"), "First");
  assert.equal(shareTitle("🌱".repeat(101)), "🌱".repeat(100));
});
