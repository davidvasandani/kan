import { ElementType, parseDocument } from "htmlparser2";
import MarkdownIt from "markdown-it";

import { normalizeDescription } from "@kan/shared/sanitize";

// Render for display only. The draft and the update payload stay in source form.
const markdown = new MarkdownIt({
  html: true,
  breaks: true,
  linkify: true,
}).disable("html_block");
// Mixed API descriptions can contain HTML links alongside Markdown lists.
// Reconstruct just the inline tags native Text supports, dropping attributes
// except for a validated link. Everything else stays literal text.
markdown.renderer.rules.html_inline = (tokens, index) => {
  const raw = tokens[index]?.content ?? "";
  const tag = /^<(\/?)(a|strong|b|em|i|s|del|code|br)(?=[\s/>])/i.exec(raw);
  if (!tag) return markdown.utils.escapeHtml(raw);
  if (!tag[1] && tag[2]?.toLowerCase() === "a") {
    const node = parseDocument(raw).children[0];
    const href = node?.type === ElementType.Tag ? node.attribs.href : undefined;
    return linkUrl(href)
      ? `<a href="${markdown.utils.escapeHtml(href)}">`
      : "<a>";
  }
  return `<${tag[1]}${tag[2]}>`;
};
// Native Text preserves the newline markdown-it normally emits after a break.
markdown.renderer.rules.softbreak = markdown.renderer.rules.hardbreak = () =>
  "<br>";

export function renderMarkdown(source: string) {
  const html = markdown.render(source);
  // A plain-text API note made up of lines like "[Status]: Done" parses
  // entirely as link reference definitions, leaving no visible content.
  if (html.trim() || !source.trim()) return html;
  return `<p>${markdown.utils.escapeHtml(source).replace(/\r?\n/g, "<br>")}</p>`;
}

export const webUrl = (url?: string): url is string =>
  !!url && /^https?:\/\/[^\s/]+/i.test(url);

export const linkUrl = (url?: string): url is string =>
  !!url && (/^(mailto|tel):\S+$/i.test(url) || webUrl(url));

type Node = ReturnType<typeof parseDocument>["children"][number];

// A linked image opens its enclosing destination. Keep the image URL for
// display and use the same destination when the image fails to load.
export function imagePreview(node: Node) {
  if (node.type !== ElementType.Tag) return;
  const linked = node.name === "a" && node.children.length === 1;
  const image = linked ? node.children[0] : node;
  if (image?.type !== ElementType.Tag || image.name !== "img") return;
  const { src, alt } = image.attribs;
  if (!webUrl(src)) return;
  const href = node.attribs.href;
  return {
    src,
    alt: alt || "Image",
    url: linked && linkUrl(href) ? href : src,
  };
}

const protectedTag =
  /<(?:pre|hr|img|iframe|video|audio|object|embed|svg)\b|<[^>]+(?:data-youtube|data-type\s*=\s*["']?mention)/i;

export function descriptionFormat(source: string) {
  if (!source.trim()) return "html";
  if (!/<[a-z][\w-]*(?:\s|\/?>)/i.test(source)) return "markdown";

  // Check actual HTML tokens, excluding literal examples in code. An
  // autolink would otherwise look like an unclosed element to htmlparser2.
  const tokens = markdown.parse(source, {});
  const inline = tokens.flatMap((token) => token.children ?? []);
  if (
    inline.some(
      (token) =>
        token.type === "html_inline" && protectedTag.test(token.content),
    )
  )
    return "protected";
  if (
    tokens.some(
      (token) => token.type === "fence" || token.type === "code_block",
    ) ||
    inline.some((token) => token.markup === "autolink")
  )
    return "markdown";

  const { children } = parseDocument(source);
  // Keep mixed prose in source mode so line breaks survive saving.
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
