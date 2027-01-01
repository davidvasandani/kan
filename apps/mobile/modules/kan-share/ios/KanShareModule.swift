import ExpoModulesCore
import Security

public class KanShareModule: Module {
  private func query() throws -> [CFString: Any] {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "KanShareGroup") as? String,
          !group.isEmpty else { throw CocoaError(.fileReadNoPermission) }
    return [
      kSecClass: kSecClassGenericPassword,
      kSecAttrAccessGroup: group,
      kSecAttrService: "kan.shared-draft"
    ]
  }

  public func definition() -> ModuleDefinition {
    Name("KanShare")

    AsyncFunction("list") { () throws -> [[String: Any]] in
      var query = try self.query()
      query[kSecMatchLimit] = kSecMatchLimitAll
      query[kSecReturnAttributes] = true
      query[kSecReturnData] = true
      var result: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &result)
      if status == errSecItemNotFound { return [] }
      guard status == errSecSuccess, let rows = result as? [[CFString: Any]] else {
        throw CocoaError(.fileReadUnknown)
      }
      func created(_ row: [CFString: Any]) -> Date {
        row[kSecAttrCreationDate] as? Date ?? .distantPast
      }
      return rows.sorted { created($0) > created($1) }.compactMap { row in
        guard let id = row[kSecAttrAccount] as? String,
              let data = row[kSecValueData] as? Data,
              let text = String(data: data, encoding: .utf8) else { return nil }
        let posted = UserDefaults.standard.bool(forKey: "kan.posted.\(id)")
        var draft: [String: Any] = ["id": id, "text": text, "posted": posted]
        if let summary = ShareLinkSummary(text) {
          draft["title"] = summary.title
          draft["host"] = summary.host
        }
        return draft
      }
    }

    AsyncFunction("remove") { (id: String, posted: Bool) in
      // A device lock can prevent keychain deletion after the server accepts
      // the card. Keep only its local receipt so reopening cannot post it twice.
      let receipt = "kan.posted.\(id)"
      if posted { UserDefaults.standard.set(true, forKey: receipt) }
      var query = try self.query()
      query[kSecAttrAccount] = id
      let status = SecItemDelete(query as CFDictionary)
      guard status == errSecSuccess || status == errSecItemNotFound else {
        throw CocoaError(.fileWriteUnknown)
      }
      UserDefaults.standard.removeObject(forKey: receipt)
    }
  }
}
