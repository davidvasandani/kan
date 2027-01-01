import Security
import SwiftUI
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    guard let context = extensionContext else { return }
    let host = UIHostingController(rootView: SharePreview(context: context))
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}

private struct SharePreview: View {
  let context: NSExtensionContext
  @State private var text = ""
  @State private var error: String?
  @State private var finished = false

  var body: some View {
    NavigationStack {
      Form {
        if !text.isEmpty {
          Section {
            if let summary = ShareLinkSummary(text) {
              DisclosureGroup {
                Text(text).font(.callout).textSelection(.enabled)
              } label: {
                VStack(alignment: .leading, spacing: 4) {
                  Text(summary.title).font(.headline)
                  if summary.host != summary.title {
                    Text(summary.host).font(.subheadline).foregroundStyle(.secondary)
                  }
                }
              }
              .accessibilityHint("Show or hide the full link")
            } else {
              Text(text)
            }
          } footer: {
            Text("Open Kan and go to Boards to finish creating your card. Anyone signed in to Kan on this device can review saved drafts.")
          }
        } else if error == nil {
          ProgressView("Loading…")
        }
        if let error { Text(error).foregroundStyle(.red) }
      }
      .navigationTitle("Save to Kan")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") {
            context.cancelRequest(withError: CocoaError(.userCancelled))
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save Draft", action: save).disabled(text.isEmpty || finished)
        }
      }
      .task { await load() }
    }
  }

  @MainActor private func load() async {
    let items = context.inputItems.compactMap { $0 as? NSExtensionItem }
    guard items.count == 1, let input = items.first, (input.attachments?.count ?? 0) <= 1 else {
      error = "Share one web link or text selection at a time."
      return
    }
    let value: String?
    if let provider = input.attachments?.first {
      value = await read(provider)
    } else {
      value = input.attributedContentText?.string
    }
    guard let value, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          !value.contains("\0") else {
      error = "Couldn’t read this share. Try a web link or plain text."
      return
    }
    guard value.utf16.count <= 10_000 else {
      error = "Select up to 10,000 characters to share."
      return
    }
    text = value
  }

  private func read(_ provider: NSItemProvider) async -> String? {
    if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      let item = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier)
      let url: URL?
      if let data = item as? Data {
        url = URL(dataRepresentation: data, relativeTo: nil)
      } else {
        url = item as? URL ?? (item as? String).flatMap(URL.init(string:))
      }
      guard let url, ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
            url.host?.isEmpty == false else {
        return nil
      }
      return url.absoluteString
    }

    // Ask for the registered plain representation. Reading arbitrary "public.text"
    // bytes as UTF-8 could expose the raw markup of an RTF or HTML selection.
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    if let type = types.first(where: { $0.conforms(to: .plainText) }) ?? types.first(where: { $0 == .text }) {
      let item = try? await provider.loadItem(forTypeIdentifier: type.identifier)
      if let attributed = item as? NSAttributedString { return attributed.string }
      if let data = item as? Data {
        let encoding: String.Encoding = type == .utf16PlainText ? .utf16LittleEndian
          : type == .utf16ExternalPlainText ? .utf16 : .utf8
        return String(data: data, encoding: encoding)
      }
      return item as? String
    }
    guard provider.canLoadObject(ofClass: NSAttributedString.self) else { return nil }
    return await withCheckedContinuation { continuation in
      provider.loadObject(ofClass: NSAttributedString.self) { object, _ in
        continuation.resume(returning: (object as? NSAttributedString)?.string)
      }
    }
  }

  private func save() {
    guard !finished, !text.isEmpty else { return }
    // The extension writes only to its own default keychain group.
    let item: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "kan.shared-draft",
      kSecAttrAccount: UUID().uuidString,
      kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecValueData: Data(text.utf8)
    ]
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
      error = "Couldn’t save this draft. Try again."
      return
    }
    finished = true
    context.completeRequest(returningItems: nil)
  }
}
