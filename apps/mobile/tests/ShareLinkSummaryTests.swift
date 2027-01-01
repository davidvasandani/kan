import Foundation

@main
struct ShareLinkSummaryTests {
  static func main() {
    let search = ShareLinkSummary("https://www.google.com/search?rlz=abc&q=etrade+mcp&oq=other#result")
    precondition(search?.title == "etrade mcp")
    precondition(search?.host == "www.google.com")
    precondition(ShareLinkSummary("https://example.org/search?q=C%2B%2B+%26%20Swift")?.title == "C++ & Swift")
    precondition(ShareLinkSummary("https://example.org/?q=one%0Atwo%00three")?.title == "one two three")
    precondition(ShareLinkSummary("http://example.org/search?q=++")?.title == "example.org")
    precondition(ShareLinkSummary("https://example.org/?utm_source=test")?.title == "example.org")
    precondition(ShareLinkSummary("https://example.org/blog/caf%C3%A9-news_today/?q=ignore")?.title == "café news today")
    let long = String(repeating: "🌱", count: 110)
    precondition(ShareLinkSummary("https://example.org/search?q=\(long)")?.title.count == 100)
    for text in ["two\nlines", "https://example.org more", "file:///tmp", "https:///path", "hello"] {
      precondition(ShareLinkSummary(text) == nil)
    }
  }
}
