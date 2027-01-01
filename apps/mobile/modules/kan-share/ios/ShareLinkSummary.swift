import Foundation

/// Display only. Always save and open the original link.
struct ShareLinkSummary {
  let title: String
  let host: String

  init?(_ text: String) {
    guard !text.contains(where: \.isWhitespace),
          var parts = URLComponents(string: text),
          let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
          let host = parts.url?.host(), !host.isEmpty else { return nil }
    self.host = host

    let segment = parts.percentEncodedPath.split(separator: "/").last
    let slug = segment?.removingPercentEncoding ?? ""
    let subject: String
    if slug.lowercased() == "search" || segment == nil {
      // Form encoding uses + for space. Preserve encoded plus signs as in C%2B%2B.
      parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
      subject = parts.queryItems?.first(where: { $0.name == "q" })?.value ?? ""
    } else {
      subject = slug.replacingOccurrences(of: "-", with: " ")
        .replacingOccurrences(of: "_", with: " ")
    }

    let words = subject.components(separatedBy: .whitespacesAndNewlines.union(.controlCharacters))
      .filter { !$0.isEmpty }.joined(separator: " ")
    let suggestion = words.isEmpty ? host : words
    title = String(suggestion.prefix(100))
  }
}
