import { ElementType, parseDocument } from "htmlparser2";
import MarkdownIt from "markdown-it";

import { normalizeDescription } from "@kan/shared/sanitize";

// Render for display only. The draft and the update payload stay in source form.
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true });
// Native Text preserves the newline markdown-it normally emits after a break.
markdown.renderer.rules.softbreak = markdown.renderer.rules.hardbreak = () =>
  "<br>";

export const renderMarkdown = (source: string) => markdown.render(source);

export const webUrl = (url?: string): url is string =>
  !!url && /^https?:\/\/[^\s/]+/i.test(url);

export const linkUrl = (url?: string): url is string =>
  !!url && (/^(mailto|tel):\S+$/i.test(url) || webUrl(url));

// Inspect HTML tokens only to identify mixed content. Code samples and
// fenced blocks containing these tags must stay in the Markdown editor.
const scanner = new MarkdownIt({ html: true });
const protectedTag =
  /<(?:pre|hr|img|iframe|video|audio|object|embed|svg)\b|<[^>]+(?:data-youtube|data-type\s*=\s*["']?mention)/i;

function hasProtectedMarkup(source: string) {
  if (!protectedTag.test(source)) return false;
  return scanner
    .parse(source, {})
    .some(
      (token) =>
        (token.type === "html_block" && protectedTag.test(token.content)) ||
        token.children?.some(
          (child) =>
            child.type === "html_inline" && protectedTag.test(child.content),
        ),
    );
}

// Web serializes whole blocks of HTML. A Markdown autolink like <https://…>
// or a code sample in the middle of a description isn't an HTML document.
export function descriptionFormat(source: string) {
  if (!source.trim()) return "html";
  // A tab or four leading spaces introduce a Markdown code block.
  if (/^(?:[ \t]*\r?\n)*(?: {4}| {0,3}\t)/.test(source)) return "markdown";
  if (hasProtectedMarkup(source)) return "protected";
  if (!/^\s*<[a-z][\w-]*(?:\s|\/?>)/i.test(source)) return "markdown";
  // Also accept a standalone HTML fragment (e.g. an API-provided link),
  // but keep Markdown outside the tags in the source editor.
  const { children } = parseDocument(source);
  if (
    children.some((node) => node.type === ElementType.Text && node.data.trim())
  )
    return "markdown";

  // TenTap silently drops unsupported nodes on save.
  if (
    /<(?!\/?(?:p|h[1-6]|strong|b|em|i|s|del|code|blockquote|ul|ol|li|br|a)(?:\s|\/?>))[a-z]/i.test(
      source,
    )
  )
    return "protected";
  return "html";
}

export function hasDescription(source: string) {
  return (
    normalizeDescription(source) !== null ||
    descriptionFormat(source) === "markdown" ||
    /<hr\b/i.test(source)
  );
}

// The server strips tags when testing emptiness. Don't let an autolink-only
// edit be acknowledged as a successful clear.
export const wouldClearMarkdown = (source: string) =>
  !!source.trim() && normalizeDescription(source) === null;

export type MarkdownAction =
  "bold" | "italic" | "code" | "heading" | "list" | "quote" | "link" | "image";

export function formatSelection(
  source: string,
  { start, end }: { start: number; end: number },
  action: MarkdownAction,
) {
  let from = start;
  const to = end;
  let replacement: string;
  if (action === "list" || action === "heading" || action === "quote") {
    const prefix = { list: "- ", heading: "## ", quote: "> " }[action];
    from = source.slice(0, start).lastIndexOf("\n") + 1;
    // A selection through a line break doesn't include the following line.
    const lines = source.slice(from, end);
    replacement = prefix + lines.replace(/\n(?!$)/g, "\n" + prefix);
    start += prefix.length;
    end = from + replacement.length;
  } else if (action === "link" || action === "image") {
    const label =
      source.slice(start, end) || (action === "link" ? "Link" : "Image");
    const beforeUrl = (action === "image" ? "!" : "") + "[" + label + "](";
    replacement = beforeUrl + "https://)";
    start += beforeUrl.length;
    end = start + "https://".length;
  } else {
    const mark = { bold: "**", italic: "*", code: "`" }[action];
    replacement = mark + source.slice(start, end) + mark;
    start += mark.length;
    end += mark.length;
  }
  return {
    text: source.slice(0, from) + replacement + source.slice(to),
    start,
    end,
  };
}
