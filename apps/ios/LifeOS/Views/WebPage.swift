import SwiftUI
import WebKit

/// The web app's own pages inside the iPhone app, as Android does: a rich block (/embed) in a chat, and whole pages
/// (Ops, the Mac browser) with `#app=1`, which hides the web's own shell. The token and look go in the hash, never
/// to the server in a URL; the outside address's certificate challenge is answered with this phone's identity.
struct WebView: UIViewRepresentable {
  let url: URL
  var transparent = false
  var scrolls = true
  /// Messages the page posts (`webkit.messageHandlers.lifeos.postMessage({...})`).
  var onMessage: ([String: Any]) -> Void = { _ in }

  func makeCoordinator() -> Coordinator { Coordinator(onMessage) }

  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.userContentController.add(context.coordinator, name: "lifeos")
    config.allowsInlineMediaPlayback = true
    let view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = context.coordinator
    view.scrollView.isScrollEnabled = scrolls
    if transparent {
      view.isOpaque = false
      view.backgroundColor = .clear
      view.scrollView.backgroundColor = .clear
    }
    context.coordinator.loaded = url
    context.coordinator.view = view
    NotificationCenter.default.addObserver(
      context.coordinator, selector: #selector(Coordinator.blockChanged), name: .blockChanged, object: nil)
    view.load(URLRequest(url: url))
    return view
  }

  func updateUIView(_ view: WKWebView, context: Context) {
    context.coordinator.onMessage = onMessage
    if context.coordinator.loaded != url {
      context.coordinator.loaded = url
      view.load(URLRequest(url: url))
    }
  }

  static func dismantleUIView(_ view: WKWebView, coordinator _: Coordinator) {
    view.configuration.userContentController.removeScriptMessageHandler(forName: "lifeos")
  }

  final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var onMessage: ([String: Any]) -> Void
    var loaded: URL?
    weak var view: WKWebView?
    init(_ onMessage: @escaping ([String: Any]) -> Void) { self.onMessage = onMessage }

    /// Passes a live block's change on to the page, which fetches it if it's the one it shows.
    @objc func blockChanged(_ n: Notification) {
      guard loaded?.path() == "/embed", let change = n.object as? BlockChange,
            let d = try? JSONEncoder().encode(change), let json = String(data: d, encoding: .utf8) else { return }
      view?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('lifeos-block',{detail:\(json)}))") { _, _ in }
    }

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
      // Only LifeOS's own page: the sealed frame of a block an agent wrote can reach this too.
      guard message.frameInfo.isMainFrame else { return }
      if let body = message.body as? [String: Any] { onMessage(body) }
      else if let s = message.body as? String, let d = s.data(using: .utf8),
              let body = try? JSONSerialization.jsonObject(with: d) as? [String: Any] { onMessage(body) }
    }

    /// Links to other sites open in Safari; LifeOS's own pages stay here.
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
      guard let url = action.request.url, action.navigationType == .linkActivated,
            url.host() != loaded?.host() else { return .allow }
      await UIApplication.shared.open(url)
      return .cancel
    }

    func webView(_: WKWebView, respondTo challenge: URLAuthenticationChallenge) async
      -> (URLSession.AuthChallengeDisposition, URLCredential?) {
      guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodClientCertificate,
            let id = ClientCert.identity() else { return (.performDefaultHandling, nil) }
      return (.useCredential, URLCredential(identity: id, certificates: nil, persistence: .forSession))
    }
  }
}

extension Net {
  /// A web page of the app with the token and look in the hash (`app=1` hides the web's own shell).
  func page(_ path: String, dark: Bool, extra: [(String, String)] = [], app: Bool = true) -> URL {
    // A path may carry a query ("/browser?open=…"): it belongs in the URL query, not the fragment
    // (appending(path:) would encode the "?" into the path).
    let cut = path.firstIndex(of: "?")
    let clean = cut.map { String(path[..<$0]) } ?? path
    var hash = URLComponents()
    hash.queryItems = (app ? [URLQueryItem(name: "app", value: "1")] : [])
      + [
        URLQueryItem(name: "theme", value: dark ? "dark" : "light"),
        URLQueryItem(name: "style", value: dark ? "signals" : "original"),
        URLQueryItem(name: "t", value: token ?? ""),
      ] + extra.map { URLQueryItem(name: $0.0, value: $0.1) }
    var comps = URLComponents(url: url(clean), resolvingAgainstBaseURL: false)!
    if let cut { comps.percentEncodedQuery = String(path[path.index(after: cut)...]) }
    comps.percentEncodedFragment = hash.percentEncodedQuery
    return comps.url!
  }
}

/// The chat a rich block's "ask" goes to.
private struct RichChatKey: EnvironmentKey { static let defaultValue: String? = nil }
extension EnvironmentValues {
  var richChat: String? {
    get { self[RichChatKey.self] }
    set { self[RichChatKey.self] = newValue }
  }
}

/// The notebook ("mine" or "shared") whose folder a note's relative pictures and links point into.
private struct RichNoteKey: EnvironmentKey { static let defaultValue: String? = nil }
extension EnvironmentValues {
  var richNote: String? {
    get { self[RichNoteKey.self] }
    set { self[RichNoteKey.self] = newValue }
  }
}

/// Whose folder a note's live blocks and files come from (`note~mine~garden`), asked for as a chat's are. Apart from
/// `richChat`, since a note has nobody to send a message to.
private struct RichHomeKey: EnvironmentKey { static let defaultValue: String? = nil }
extension EnvironmentValues {
  var richHome: String? {
    get { self[RichHomeKey.self] }
    set { self[RichHomeKey.self] = newValue }
  }
}

/// Cards, custom blocks, diagrams: drawn by the web app's own renderer (/embed), sized to what it draws.
struct RichBlock: View {
  let lang: String
  let source: String
  @Environment(Store.self) private var store
  @Environment(\.colorScheme) private var scheme
  @Environment(\.richChat) private var chat
  @Environment(\.richHome) private var home
  @Environment(Router.self) private var router
  @Environment(\.pageEdit) private var edit
  @Environment(Panel.self) private var panel
  @State private var height: CGFloat = 80

  var body: some View {
    let fence = "```\(lang)\n\(source)\n```"
    let md = Data(fence.utf8).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
    // On a page you can work on, the block knows its page, so an input saves itself into it.
    let url = store.net.page("/embed", dark: scheme == .dark,
                             extra: ((chat ?? home).map { [("chat", $0)] } ?? [])
                               + (edit.map { e in e.note.map { [("note", $0)] } ?? [("page", e.page)] } ?? [])
                               + [("md", md)],
                             app: false)
    WebView(url: url, transparent: true, scrolls: false) { msg in
      if let h = msg["height"] as? Double { height = max(20, h) }
      if let h = msg["height"] as? Int { height = max(20, CGFloat(h)) }
      if let ask = msg["ask"] as? String, !ask.isEmpty, let chat {
        Task { try? await store.send(chat, text: ask, files: []) }
      }
      if let open = msg["open"] as? String, let u = URL(string: open) { if u.scheme == "lifeos" { router.open(u) } else { UIApplication.shared.open(u) } }
      if msg["saved"] != nil { edit?.reload() }
      if let kind = msg["haptic"] as? String { Buzz.play(kind) }
      // A card button sent a message into this page's chat: show the chat, where the answer comes.
      if msg["said"] != nil, let chat, panel.chat == chat { panel.open = true }
    }
    .frame(height: height)
    .frame(maxWidth: .infinity)
  }
}

/// The taps a live block asks for.
@MainActor enum Buzz {
  private static let light = UIImpactFeedbackGenerator(style: .light)
  private static let medium = UIImpactFeedbackGenerator(style: .medium)
  private static let rigid = UIImpactFeedbackGenerator(style: .rigid)
  private static let tick = UISelectionFeedbackGenerator()
  private static let done = UINotificationFeedbackGenerator()

  static func play(_ kind: String) {
    switch kind {
    case "medium": medium.impactOccurred()
    case "rigid": rigid.impactOccurred()
    case "tick": tick.selectionChanged()
    case "success": done.notificationOccurred(.success)
    default: light.impactOccurred()
    }
  }
}

/// A whole web page under the app's own top bar (Ops, the Mac browser).
struct WebPageScreen: View {
  let title: String
  let path: String
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    VStack(spacing: 0) {
      TopBar(title: title, onBack: router.back)
      WebView(url: store.net.page(path, dark: scheme == .dark))
    }
    .background(Palette.canvas)
    .toolbar(.hidden, for: .navigationBar)
  }
}
