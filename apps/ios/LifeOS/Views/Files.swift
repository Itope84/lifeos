import QuickLook
import SwiftUI
import UIKit
import WebKit

// Files the agent makes (and the ones you attach): cards in chats, opening them, and the Files gallery.
// Documents open in Quick Look (with its share button), HTML artifacts full screen inside LifeOS.

/// "q4 report.pptx" → "PPTX · 36 KB".
func fileLine(_ a: Artifact) -> String {
  let ext = (a.name as NSString).pathExtension.uppercased()
  let size = ByteCountFormatter.string(fromByteCount: Int64(a.size), countStyle: .file)
  return ext.isEmpty ? size : "\(ext) · \(size)"
}

func fileIcon(_ kind: String) -> String {
  switch kind {
  case "document": "doc.text"
  case "slides": "rectangle.on.rectangle"
  case "sheet": "tablecells"
  case "page": "globe"
  case "image": "photo"
  case "audio": "waveform"
  case "video": "film"
  default: "doc"
  }
}

/// A link in a reply or page that means a file in a chat: relative ("artifacts/a.pdf"), or a full path through a
/// chat folder. Web addresses and the app's own pages aren't.
func chatFileLink(_ url: URL, chat: String?) -> (chat: String, path: String)? {
  guard url.scheme == nil || url.scheme == "file" else { return nil }
  var s = url.absoluteString
  if s.hasPrefix("file://") { s.removeFirst(7) }
  s = String(s.prefix { $0 != "#" && $0 != "?" })
  s = s.removingPercentEncoding ?? s
  if let r = s.range(of: "/chats/") {
    let rest = s[r.upperBound...].split(separator: "/", maxSplits: 1).map(String.init)
    return s.hasPrefix("/") && rest.count == 2 ? (rest[0], rest[1]) : nil
  }
  guard let chat, !s.isEmpty, !s.hasPrefix("/") else { return nil }
  return (chat, s)
}

extension Net {
  func fileInfo(_ chat: String, _ path: String) async throws -> Artifact {
    try await get("/api/chats/\(chat)/fileinfo", query: ["path": path])
  }

  /// The file on this phone, under its own name; fetched again only when it has changed.
  func download(_ a: Artifact) async throws -> URL {
    let version = "\(a.chatId)-\(a.path)-\(a.updatedAt)-\(a.size)"
      .data(using: .utf8)!.base64EncodedString()
      .replacingOccurrences(of: "/", with: "_")
    let dir = URL.cachesDirectory.appending(path: "files/\(version.suffix(120))")
    let file = dir.appending(path: a.name)
    if FileManager.default.fileExists(atPath: file.path) { return file }
    var r = request("GET", "/api/chats/\(a.chatId)/file/\(a.path)")
    r.cachePolicy = .reloadIgnoringLocalCacheData
    let data = try await send(r)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try data.write(to: file, options: .atomic)
    return file
  }

  /// A short-lived address for one file, safe to give a web view: it carries no sign-in token.
  func share(_ a: Artifact) async throws -> URL {
    struct Body: Encodable { let path: String }
    struct Link: Decodable { let url: String }
    let link: Link = try await call("POST", "/api/chats/\(a.chatId)/share", json: Body(path: a.path))
    let base = url("/").absoluteString
    guard let u = URL(string: String(base.dropLast(base.hasSuffix("/") ? 1 : 0)) + link.url) else {
      throw NetError(status: 0, message: "LifeOS sent a link this phone can't read.")
    }
    return u
  }
}

/// One screen's file opening: what's being fetched, shown in Quick Look or full screen, or why it couldn't be.
@MainActor @Observable
final class FileOpener {
  var preview: URL?
  var page: Artifact?
  var fetching: String?
  var error: String?
  var net: Net?

  func open(_ a: Artifact) {
    if a.kind == "page" { page = a; return }
    fetch(a) { url in
      // What Quick Look can't draw goes straight to the share sheet (Save to Files, other apps).
      if QLPreviewController.canPreview(url as NSURL) { self.preview = url } else { presentShare(url) }
    }
  }

  func open(chat: String, path: String) {
    guard let net else { return }
    Task {
      do { open(try await net.fileInfo(chat, path)) }
      catch { self.error = (error as? NetError)?.status == 404 ? "That file isn't there any more." : error.localizedDescription }
    }
  }

  func share(_ a: Artifact) { fetch(a, then: presentShare) }
  func save(_ a: Artifact) { fetch(a, then: presentSave) }

  private func fetch(_ a: Artifact, then: @escaping @MainActor (URL) -> Void) {
    guard let net, fetching == nil else { return }
    fetching = a.name
    Task {
      defer { fetching = nil }
      do { then(try await net.download(a)) } catch { self.error = error.localizedDescription }
    }
  }
}

@MainActor private func topController() -> UIViewController? {
  let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    .first { $0.activationState == .foregroundActive }
  var top = scene?.keyWindow?.rootViewController
  while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
  return top
}

/// The share sheet: Save to Files, PowerPoint and the rest, as the phone offers them.
@MainActor func presentShare(_ url: URL) {
  guard let top = topController() else { return }
  let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
  sheet.popoverPresentationController?.sourceView = top.view
  top.present(sheet, animated: true)
}

@MainActor func presentSave(_ url: URL) {
  topController()?.present(UIDocumentPickerViewController(forExporting: [url], asCopy: true), animated: true)
}

/// Puts file opening on a screen: its cards and links to chat files open from here.
private struct FileHost: ViewModifier {
  let chat: String?
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(\.openURL) private var openURL
  @State private var opener = FileOpener()

  func body(content: Content) -> some View {
    @Bindable var o = opener
    content
      .environment(opener)
      .environment(\.openURL, OpenURLAction { url in
        if let f = chatFileLink(url, chat: chat) {
          opener.open(chat: f.chat, path: f.path)
          return .handled
        }
        // The app's own pages ("[Sign in on the Mac browser](/browser?open=…)"): show them in the
        // app's own page, as the web's router does. Anything else goes to the browser. Only a bare path
        // counts: "https://site/page" has a path too, and must not be sent to LifeOS's server.
        if url.scheme == nil, url.host() == nil,
           let comps = URLComponents(string: url.absoluteString), comps.path.hasPrefix("/") {
          if comps.path == "/browser" {
            router.push(.macBrowser(open: comps.queryItems?.first(where: { $0.name == "open" })?.value))
            return .handled
          }
          let path = comps.percentEncodedPath + (comps.percentEncodedQuery.map { "?\($0)" } ?? "")
          let title =
            comps.path.hasPrefix("/ops") ? "Ops"
            : comps.path.split(separator: "/").last.map(String.init) ?? "Page"
          router.push(.web(title: title, path: path))
          return .handled
        }
        if url.scheme == "lifeos" { router.open(url); return .handled }
        return .systemAction
      })
      .onAppear { opener.net = store.net }
      .quickLookPreview($o.preview)
      .fullScreenCover(item: $o.page) { PageArtifact(file: $0) }
      .overlay(alignment: .top) {
        if let name = opener.fetching {
          HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            Text("Getting \(name)…").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink2).lineLimit(1)
          }
          .padding(.vertical, 8).padding(.horizontal, 14)
          .background(Palette.card, in: .capsule)
          .overlay(Capsule().stroke(Palette.border))
          .padding(.top, 60).padding(.horizontal, 20)
        }
      }
      .alert("Couldn't open it", isPresented: Binding(get: { opener.error != nil }, set: { if !$0 { opener.error = nil } })) {
        Button("OK", role: .cancel) {}
      } message: {
        Text(opener.error ?? "")
      }
  }
}

extension View {
  /// `chat` is whose folder relative links in this screen's text point into.
  func fileHost(_ chat: String?) -> some View { modifier(FileHost(chat: chat)) }
}

/// The ```file block an agent places in a reply or page.
struct FileCard: View {
  let source: String
  @Environment(Store.self) private var store
  @Environment(\.richChat) private var inChat
  @Environment(\.richHome) private var home
  private var chat: String? { inChat ?? home }
  @Environment(FileOpener.self) private var opener: FileOpener?
  @State private var file: Artifact?
  @State private var missing = false

  private func field(_ key: String) -> String? {
    for line in source.split(separator: "\n") {
      let t = line.trimmingCharacters(in: .whitespaces)
      if t.hasPrefix("\(key):") {
        let v = t.dropFirst(key.count + 1).trimmingCharacters(in: .whitespaces)
          .trimmingCharacters(in: .init(charactersIn: "\"'"))
        return v.isEmpty ? nil : v
      }
    }
    return nil
  }

  var body: some View {
    let path = field("path") ?? ""
    let name = field("title") ?? file?.name ?? (path as NSString).lastPathComponent
    Button { if let file { opener?.open(file) } else if let chat { opener?.open(chat: chat, path: path) } } label: {
      CardBox(mute: missing) {
        HStack(spacing: 12) {
          Image(systemName: missing ? "questionmark.folder" : fileIcon(file?.kind ?? "other"))
            .font(.system(size: 20)).foregroundStyle(missing ? Palette.ink4 : Palette.accent)
            .frame(width: 40, height: 40)
            .background(Palette.tint, in: .rect(cornerRadius: 10))
          VStack(alignment: .leading, spacing: 3) {
            Text(name.isEmpty ? "File" : name).font(Fonts.medium(16)).foregroundStyle(Palette.ink).lineLimit(2)
              .multilineTextAlignment(.leading)
            Text(missing ? "This file is missing." : file.map(fileLine) ?? "…")
              .font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4)
          }
          Spacer(minLength: 0)
          if file != nil { Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.ink4) }
        }
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .disabled(missing || chat == nil)
    .contextMenu { if let file, let opener { FileActions(file: file, opener: opener) } }
    .accessibilityIdentifier("fileCard")
    // Looked up again when the agent finishes: it may have just rewritten the file.
    .task(id: "\(chat ?? "")/\(path)/\(chat.map { store.busy[$0] == true } ?? false)/\(store.listVersion)") {
      guard let chat, !path.isEmpty else { missing = true; return }
      do { file = try await store.net.fileInfo(chat, path); missing = false }
      catch { if (error as? NetError)?.status == 404 { file = nil; missing = true } }
    }
  }
}

private struct FileActions: View {
  let file: Artifact
  let opener: FileOpener
  var body: some View {
    Button { opener.open(file) } label: { Label("Open", systemImage: "arrow.up.forward.square") }
    Button { opener.share(file) } label: { Label("Share…", systemImage: "square.and.arrow.up") }
    Button { opener.save(file) } label: { Label("Save to Files", systemImage: "folder") }
  }
}

/// An HTML artifact, full screen: the agent's page in a sealed frame with no network and no sign-in.
private struct PageArtifact: View {
  let file: Artifact
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var url: URL?
  @State private var error: String?
  @State private var sharing = false

  var body: some View {
    VStack(spacing: 0) {
      TopBar(title: file.name) {
        HStack(spacing: 18) {
          Button {
            sharing = true
            Task {
              defer { sharing = false }
              do { presentShare(try await store.net.download(file)) } catch { self.error = error.localizedDescription }
            }
          } label: { Image(systemName: "square.and.arrow.up").font(.system(size: 17)).foregroundStyle(Palette.ink2) }
            .disabled(sharing)
            .accessibilityLabel("Share")
          Button { dismiss() } label: { Image(systemName: "xmark").font(.system(size: 18)).foregroundStyle(Palette.ink2) }
            .accessibilityLabel("Close")
        }
      }
      if let url {
        SealedWebView(url: url)
      } else {
        VStack(spacing: 10) {
          if let error { Dim(error).foregroundStyle(Palette.red) } else { ProgressView() }
        }
        .padding(22)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .background(Palette.canvas)
    .task {
      do { url = try await store.net.share(file) } catch { self.error = error.localizedDescription }
    }
  }
}

/// A web view that keeps nothing and goes nowhere: only the link it was given (and its frame).
private struct SealedWebView: UIViewRepresentable {
  let url: URL

  func makeCoordinator() -> Coordinator { Coordinator(url) }

  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.allowsInlineMediaPlayback = true
    let view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = context.coordinator
    view.accessibilityIdentifier = "pageArtifact"
    view.load(URLRequest(url: url))
    return view
  }

  func updateUIView(_: WKWebView, context _: Context) {}

  final class Coordinator: NSObject, WKNavigationDelegate {
    let url: URL
    init(_ url: URL) { self.url = url }

    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
      guard let to = action.request.url else { return .cancel }
      if to.scheme == "about" { return .allow }
      return to.host() == url.host() && to.port == url.port && to.path().hasPrefix("/a/") ? .allow : .cancel
    }

    func webView(_: WKWebView, respondTo challenge: URLAuthenticationChallenge) async
      -> (URLSession.AuthChallengeDisposition, URLCredential?) {
      guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodClientCertificate,
            let id = ClientCert.identity() else { return (.performDefaultHandling, nil) }
      return (.useCredential, URLCredential(identity: id, certificates: nil, persistence: .forSession))
    }
  }
}

/// The gallery: everything agents have made across your chats (or one chat's files, including what you attached).
struct FilesView: View {
  /// nil: every chat.
  let chat: String?
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router

  var body: some View {
    FilesList(chat: chat)
      .fileHost(chat)
      .panelChat(nil)
  }
}

private struct FilesList: View {
  let chat: String?
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(FileOpener.self) private var opener
  @State private var files: [Artifact]?
  @State private var error: String?
  @State private var q = ""
  @State private var filter = "all"
  @State private var deleting: Artifact?

  private static let filters = [("all", "All"), ("document", "Documents"), ("slides", "Slides"), ("sheet", "Sheets"),
                                ("page", "Pages"), ("image", "Images"), ("other", "Other")]

  private var shown: [Artifact] {
    let term = q.trimmingCharacters(in: .whitespaces)
    let named = Set(Self.filters.map(\.0)).subtracting(["all", "other"])
    return (files ?? []).filter {
      (filter == "all" || (filter == "other" ? !named.contains($0.kind) : $0.kind == filter))
        && (term.isEmpty || $0.name.localizedCaseInsensitiveContains(term))
    }
  }

  var body: some View {
    Screen {
      TopBar(title: "Files", sub: files.map { "\($0.count)" }, onBack: router.back) {
        if router.overView != nil { CloseOver() }
      }
    } content: {
      HStack(spacing: 10) {
        Image(systemName: "magnifyingglass").foregroundStyle(Palette.ink3)
        TextField("Search by name", text: $q).font(Fonts.ui(16, .regular)).autocorrectionDisabled()
      }
      .padding(.horizontal, 14).frame(height: 44)
      .background(Palette.tint, in: .rect(cornerRadius: 12))
      ScrollView(.horizontal, showsIndicators: false) { Segments(options: Self.filters, value: $filter) }
      LazyVStack(spacing: 0) {
        ForEach(shown) { f in row(f) }
        if files == nil && error == nil { ProgressView().padding(.top, 20) }
        if files != nil && shown.isEmpty {
          Dim(files?.isEmpty == true
            ? chat == nil ? "Nothing yet. Files your chats make show up here." : "This chat has no files yet."
            : "Nothing matches.")
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        if let error { Dim(error).foregroundStyle(Palette.red).frame(maxWidth: .infinity, alignment: .leading) }
      }
    }
    .task(id: store.listVersion) { await load() }
    .refreshable { await load() }
    .confirmationDialog("Delete \(deleting?.name ?? "this file")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                        titleVisibility: .visible, presenting: deleting) { f in
      Button("Delete", role: .destructive) { delete(f) }
    } message: { _ in
      Text("Its card in the chat will say the file is missing.")
    }
  }

  private func row(_ f: Artifact) -> some View {
    let from = chat == nil ? f.chatTitle : f.path.hasPrefix("attachments/") ? "You attached this" : "Made here"
    return Button { opener.open(f) } label: {
      HStack(spacing: 12) {
        Image(systemName: fileIcon(f.kind)).font(.system(size: 18)).foregroundStyle(Palette.accent).frame(width: 26)
        ListRow(title: f.name, at: f.updatedAt, detail: "\(fileLine(f)) · \(from)")
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("fileRow")
    .contextMenu {
      FileActions(file: f, opener: opener)
      if chat == nil {
        Button { router.push(.chat(f.chatId)) } label: { Label("Go to chat", systemImage: "bubble.left") }
      }
      if f.path.hasPrefix("artifacts/") {
        Button(role: .destructive) { deleting = f } label: { Label("Delete", systemImage: "trash") }
      }
    }
  }

  private func load() async {
    do {
      files = try await store.net.get("/api/artifacts", query: chat.map { ["chat": $0] } ?? [:])
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func delete(_ f: Artifact) {
    Task {
      do {
        _ = try await store.net.send(store.net.request("DELETE", "/api/artifacts", query: ["chat": f.chatId, "path": f.path]))
      } catch { self.error = error.localizedDescription }
      await load()
    }
  }
}
