// Keep shared markup literal in both editors. Only link an entire web URL.
export function shareDescription(text: string) {
  const escaped = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replace(/\r\n?|\n/g, "<br>");
  if (/^https?:\/\/[^\s/]+\S*$/i.test(text)) {
    return `<p><a href="${escaped}">${escaped}</a></p>`;
  }
  return `<p>${escaped}</p>`;
}

export function shareTitle(text: string) {
  return Array.from(text.trim().split(/[\r\n]/, 1)[0] ?? "")
    .slice(0, 100)
    .join("");
}
