import SwiftUI
import UIKit

/// The Mac browser, native: the agents' Chrome on the Mac, live. Sign in to a site here once and agents use that
/// session from then on. A drag scrolls the Mac's page (a flick carries on), a tap clicks, the bar below types.
/// `open` opens that site in a new tab (agents link to `/browser?open=<url>` to ask for a sign-in).
struct MacBrowserScreen: View {
  let open: String?
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(\.scenePhase) private var phase
  @State private var m = MacBrowserModel()

  var body: some View {
    VStack(spacing: 0) {
      TopBar(title: "Mac browser", onBack: router.back) {
        Button { Task { await m.newTab() } } label: { Image(systemName: "plus").font(.system(size: 20)) }
          .foregroundStyle(Palette.ink2)
          .accessibilityLabel("New tab")
      }
      if let err = m.error {
        Text(err).font(Fonts.body(14)).foregroundStyle(Palette.red).padding(.horizontal, 22).padding(.vertical, 8)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      tabsStrip
      if m.target != nil {
        addressBar
        picture
        typeBar
      } else {
        Text(m.loading ? "Looking…" : "No tab open. Tap + to open one.")
          .font(Fonts.body(15)).foregroundStyle(Palette.ink3).padding(22)
        Spacer()
      }
    }
    .background(Palette.canvas)
    .toolbar(.hidden, for: .navigationBar)
    .task {
      m.net = store.net
      await m.start(open: open)
    }
    .task(id: m.target) {
      // Keep the tab strip fresh while the screen is up.
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(15))
        await m.loadTabs()
      }
    }
    .onChange(of: phase) { _, p in
      if p == .active { m.resume() } else { m.pause() }
    }
    .onDisappear { m.pause() }
  }

  private var tabsStrip: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(m.tabs) { t in
          Button { m.select(t.id) } label: {
            Text(t.title.isEmpty ? (t.url.isEmpty ? "New tab" : t.url) : t.title)
              .font(Fonts.ui(14)).lineLimit(1)
              .foregroundStyle(t.id == m.target ? Palette.ink : Palette.ink3)
              .padding(.vertical, 6).padding(.horizontal, 12)
              .frame(maxWidth: 200)
              .background(t.id == m.target ? Palette.select : Palette.tint, in: Capsule())
          }
        }
      }
      .padding(.horizontal, 14).padding(.vertical, 8)
    }
  }

  @FocusState private var addressFocused: Bool
  @State private var address = ""

  private var addressBar: some View {
    HStack(spacing: 12) {
      Button { m.input(.init(kind: "back")) } label: { Image(systemName: "chevron.left") }
        .accessibilityLabel("Back a page")
      Button { m.input(.init(kind: "forward")) } label: { Image(systemName: "chevron.right") }
        .accessibilityLabel("Forward a page")
      TextField("Address", text: $address)
        .font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink)
        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        .submitLabel(.go)
        .focused($addressFocused)
        .onSubmit { m.input(.init(kind: "go", url: address)) }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .background(Palette.tint, in: RoundedRectangle(cornerRadius: 10))
      Button { m.input(.init(kind: "reload")) } label: { Image(systemName: "arrow.clockwise") }
        .accessibilityLabel("Reload")
      Button { Task { await m.closeTab() } } label: { Image(systemName: "xmark") }
        .accessibilityLabel("Close tab")
    }
    .font(.system(size: 17, weight: .medium))
    .foregroundStyle(Palette.ink2)
    .padding(.horizontal, 14).padding(.vertical, 8)
    .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 1) }
    .onChange(of: m.url) { _, u in if !addressFocused { address = u } }
    .onChange(of: addressFocused) { _, f in if !f { address = m.url } }
  }

  private var picture: some View {
    GeometryReader { geo in
      ZStack {
        Color.white
        if let img = m.image {
          Image(uiImage: img).resizable().interpolation(.medium).scaledToFit()
            .frame(width: geo.size.width, height: geo.size.height)
        } else {
          Text(m.status ?? "Connecting to the Mac…").font(Fonts.body(15)).foregroundStyle(Palette.ink3)
            .padding(22).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        if m.image != nil, let s = m.status {
          Text(s).font(Fonts.body(14)).foregroundStyle(Palette.red)
            .padding(10).background(Palette.surface, in: RoundedRectangle(cornerRadius: 10))
            .padding(12).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        }
      }
      .contentShape(Rectangle())
      .gesture(touch(in: geo.size))
      .onAppear { m.setSize(geo.size) }
      .onChange(of: geo.size) { _, s in m.setSize(s) }
    }
    .clipped()
  }

  /// Where the picture sits inside the box (it's drawn to fit, so it may have bars).
  private func fitRect(_ box: CGSize) -> CGRect {
    guard let img = m.image, img.size.width > 0, img.size.height > 0 else { return CGRect(origin: .zero, size: box) }
    let s = min(box.width / img.size.width, box.height / img.size.height)
    let w = img.size.width * s, h = img.size.height * s
    return CGRect(x: (box.width - w) / 2, y: (box.height - h) / 2, width: w, height: h)
  }

  @State private var drag: (last: CGFloat, moved: Bool)?

  private func touch(in box: CGSize) -> some Gesture {
    DragGesture(minimumDistance: 0)
      .onChanged { g in
        let r = fitRect(box)
        // Picture points → page pixels (the page is laid out at the picture's size).
        let scale = r.height > 0 ? m.page.height / r.height : 1
        var d = drag ?? (last: g.startLocation.y, moved: false)
        if !d.moved, hypot(g.translation.width, g.translation.height) < 8 { drag = d; return }
        d.moved = true
        m.scroll(by: (d.last - g.location.y) * scale, at: frac(g.startLocation, r))
        d.last = g.location.y
        drag = d
      }
      .onEnded { g in
        let r = fitRect(box)
        let moved = drag?.moved ?? false
        drag = nil
        if moved {
          // A flick carries on as the phone would.
          let scale = r.height > 0 ? m.page.height / r.height : 1
          let fling = (g.location.y - g.predictedEndLocation.y) * scale
          m.endScroll(fling: abs(fling) > 60 ? fling : 0, at: frac(g.startLocation, r))
        } else {
          let p = frac(g.location, r)
          if (0...1).contains(p.x), (0...1).contains(p.y) { m.input(.init(kind: "tap", x: p.x, y: p.y)) }
        }
      }
  }

  private func frac(_ pt: CGPoint, _ r: CGRect) -> CGPoint {
    CGPoint(x: (pt.x - r.minX) / max(r.width, 1), y: (pt.y - r.minY) / max(r.height, 1))
  }

  @State private var typed = ""
  @State private var hide = true

  private var typeBar: some View {
    VStack(spacing: 8) {
      HStack(spacing: 8) {
        Group {
          if hide {
            SecureField("Tap a field above, then type here", text: $typed)
          } else {
            TextField("Tap a field above, then type here", text: $typed)
          }
        }
        .font(Fonts.ui(15, .regular)).foregroundStyle(Palette.ink)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
        .submitLabel(.send)
        .onSubmit(sendTyped)
        .padding(.horizontal, 10).padding(.vertical, 9)
        .background(Palette.tint, in: RoundedRectangle(cornerRadius: 10))
        key(systemImage: hide ? "eye" : "eye.slash", label: hide ? "Show what you type" : "Hide what you type") {
          hide.toggle()
        }
        key(text: "Type") {
          if !typed.isEmpty { m.input(.init(kind: "text", text: typed)) }
          typed = ""
        }
      }
      HStack(spacing: 8) {
        key(systemImage: "delete.left", label: "Backspace") { m.input(.init(kind: "key", key: "Backspace")) }
        key(text: "Tab") { m.input(.init(kind: "key", key: "Tab")) }
        key(text: "Enter") { m.input(.init(kind: "key", key: "Enter")) }
        Spacer()
        key(systemImage: "chevron.up", label: "Scroll up") { m.input(.init(kind: "scroll", dy: -500)) }
        key(systemImage: "chevron.down", label: "Scroll down") { m.input(.init(kind: "scroll", dy: 500)) }
      }
    }
    .padding(10)
    .overlay(alignment: .top) { Rectangle().fill(Palette.rule).frame(height: 1) }
  }

  private func sendTyped() {
    if typed.isEmpty { m.input(.init(kind: "key", key: "Enter")) } else { m.input(.init(kind: "text", text: typed)) }
    typed = ""
  }

  private func key(text: String? = nil, systemImage: String? = nil, label: String? = nil,
                   _ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Group {
        if let systemImage { Image(systemName: systemImage).font(.system(size: 16, weight: .medium)) }
        else { Text(text ?? "").font(Fonts.medium(14)) }
      }
      .foregroundStyle(Palette.ink2)
      .padding(.horizontal, 12).padding(.vertical, 9)
      .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10))
    }
    .accessibilityLabel(label ?? text ?? "")
  }
}

// MARK: - Model

struct MacTab: Codable, Identifiable, Hashable {
  let id: String
  let title: String
  let url: String
}

/// What the screen sends to the Mac's page.
struct MacInput: Encodable {
  var target: String?
  let kind: String
  var x: Double?
  var y: Double?
  var dy: Double?
  var text: String?
  var key: String?
  var url: String?

  init(kind: String, x: CGFloat? = nil, y: CGFloat? = nil, dy: CGFloat? = nil, text: String? = nil,
       key: String? = nil, url: String? = nil) {
    self.kind = kind
    self.x = x.map(Double.init)
    self.y = y.map(Double.init)
    self.dy = dy.map(Double.init)
    self.text = text
    self.key = key
    self.url = url
  }
}

@MainActor @Observable
final class MacBrowserModel {
  var net: Net?
  var tabs: [MacTab] = []
  var target: String?
  var image: UIImage?
  var url = ""
  var status: String?
  var error: String?
  var loading = true
  /// The Mac page's size in CSS pixels (it's laid out at the picture box's size while watched).
  var page = CGSize(width: 390, height: 600)

  private var box: CGSize?
  private var stream: MacStream?
  private var paused = false

  func start(open: String?) async {
    if let open, !open.isEmpty {
      if let t = try? await net?.call("POST", "/api/mac/open", json: ["url": open], as: MacTab.self) {
        target = t.id
      }
    }
    await loadTabs()
    if target == nil { target = tabs.first(where: { $0.url != "about:blank" })?.id ?? tabs.first?.id }
    connect()
  }

  func loadTabs() async {
    guard let net else { return }
    do {
      tabs = try await net.get("/api/mac/tabs")
      error = nil
      if let t = target, !tabs.contains(where: { $0.id == t }) {
        target = tabs.first?.id
        connect()
      }
    } catch {
      self.error = error.localizedDescription
    }
    loading = false
  }

  func select(_ id: String) {
    guard id != target else { return }
    target = id
    url = tabs.first(where: { $0.id == id })?.url ?? ""
    connect()
  }

  func newTab() async {
    guard let t = try? await net?.call("POST", "/api/mac/open", json: ["url": "about:blank"], as: MacTab.self)
    else { return }
    target = t.id
    url = ""
    await loadTabs()
    connect()
  }

  func closeTab() async {
    guard let t = target else { return }
    stop()
    try? await net?.fire("POST", "/api/mac/close", json: ["target": t])
    target = nil
    await loadTabs()
    target = tabs.first?.id
    connect()
  }

  func setSize(_ s: CGSize) {
    guard s.width > 50, s.height > 50 else { return }
    // The keyboard shrinks the box for a moment; keep the page's layout, the picture just draws smaller.
    if box == nil {
      box = s
      connect()
    }
  }

  func pause() {
    paused = true
    stop()
  }

  func resume() {
    guard paused else { return }
    paused = false
    connect()
  }

  private func stop() {
    stream?.cancel()
    stream = nil
  }

  private func connect() {
    stop()
    guard !paused, let net, let target, let box else { return }
    image = nil
    status = nil
    page = box
    let s = MacStream(net: net, target: target, size: box)
    s.onFrame = { [weak self] img, w, h in
      guard let self, self.target == target else { return }
      self.image = img
      if w > 0, h > 0 { self.page = CGSize(width: w, height: h) }
      self.status = nil
    }
    s.onNav = { [weak self] u in self?.url = u }
    s.onEnd = { [weak self] msg in
      guard let self, self.target == target else { return }
      self.status = msg
      if msg == nil {
        // Dropped (the network changed): try again shortly while the screen is up.
        Task { [weak self] in
          try? await Task.sleep(for: .seconds(2))
          guard let self, !self.paused, self.target == target, self.stream === s else { return }
          self.connect()
        }
      }
    }
    stream = s
    s.start()
  }

  func input(_ i: MacInput) {
    guard let net, let target else { return }
    var body = i
    body.target = target
    Task {
      do { try await net.fire("POST", "/api/mac/input", json: body) } catch { status = error.localizedDescription }
    }
  }

  // Drags: scrolls are gathered and sent at most every 30 ms, so a drag is a steady stream, not a flood.
  private var owed: CGFloat = 0
  private var at = CGPoint(x: 0.5, y: 0.5)
  private var flushing = false

  func scroll(by dy: CGFloat, at p: CGPoint) {
    owed += dy
    at = p
    guard !flushing else { return }
    flushing = true
    Task {
      try? await Task.sleep(for: .milliseconds(30))
      flushOwed()
      flushing = false
    }
  }

  func endScroll(fling: CGFloat, at p: CGPoint) {
    at = p
    owed += max(-3000, min(3000, fling))
    flushOwed()
  }

  private func flushOwed() {
    let dy = owed.rounded()
    owed = 0
    guard dy != 0 else { return }
    let x = min(max(at.x, 0), 1), y = min(max(at.y, 0), 1)
    input(.init(kind: "scroll", x: x, y: y, dy: dy))
  }
}

// MARK: - Stream

/// The tab's live picture from `/api/mac/stream` (server-sent events). Read in chunks and split on blank lines:
/// a frame is a 100–300 KB line, which the shared line-by-line reader handles too slowly. Frames are decoded off the
/// main thread; the picture only changes once a new one is ready, so it never blanks.
final class MacStream: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  var onFrame: @MainActor (UIImage, CGFloat, CGFloat) -> Void = { _, _, _ in }
  var onNav: @MainActor (String) -> Void = { _ in }
  /// nil: the connection dropped; a message: the tab is gone or the server said no.
  var onEnd: @MainActor (String?) -> Void = { _ in }

  private let request: URLRequest
  private var session: URLSession?
  private var buffer = Data()
  private var ended = false
  private let queue: OperationQueue = {
    let q = OperationQueue()
    q.maxConcurrentOperationCount = 1
    q.qualityOfService = .userInitiated
    return q
  }()

  init(net: Net, target: String, size: CGSize) {
    var r = net.request("GET", "/api/mac/stream", query: [
      "target": target, "w": String(Int(size.width.rounded())), "h": String(Int(size.height.rounded())),
    ])
    r.timeoutInterval = .infinity
    r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    request = r
  }

  func start() {
    let c = URLSessionConfiguration.default
    c.timeoutIntervalForRequest = .infinity
    c.timeoutIntervalForResource = .infinity
    let s = URLSession(configuration: c, delegate: self, delegateQueue: queue)
    session = s
    s.dataTask(with: request).resume()
  }

  func cancel() {
    ended = true
    session?.invalidateAndCancel()
    session = nil
  }

  func urlSession(_: URLSession, dataTask _: URLSessionDataTask, didReceive response: URLResponse) async
    -> URLSession.ResponseDisposition {
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    if status == 200 { return .allow }
    let msg = status == 403 ? "The Mac browser is off for you (Settings › Browsers)." : "LifeOS answered \(status)."
    finish(msg)
    return .cancel
  }

  func urlSession(_: URLSession, dataTask _: URLSessionDataTask, didReceive data: Data) {
    buffer.append(data)
    let sep = Data("\n\n".utf8)
    while let r = buffer.range(of: sep) {
      let chunk = buffer.subdata(in: buffer.startIndex..<r.lowerBound)
      buffer.removeSubrange(buffer.startIndex..<r.upperBound)
      handle(chunk)
    }
  }

  func urlSession(_: URLSession, task _: URLSessionTask, didCompleteWithError _: Error?) {
    finish(nil)
  }

  private func handle(_ chunk: Data) {
    guard let text = String(data: chunk, encoding: .utf8) else { return }
    var event = "", data = ""
    for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
      if line.hasPrefix("event:") { event = line.dropFirst(6).trimmingCharacters(in: .whitespaces) }
      else if line.hasPrefix("data:") { data += line.dropFirst(5).drop(while: { $0 == " " }) }
    }
    guard event != "ping", !data.isEmpty,
          let m = try? JSONSerialization.jsonObject(with: Data(data.utf8)) as? [String: Any],
          let type = m["type"] as? String else { return }
    switch type {
    case "frame":
      guard let b64 = m["data"] as? String, let bytes = Data(base64Encoded: b64),
            let img = UIImage(data: bytes)?.preparingForDisplay() else { return }
      let w = CGFloat((m["w"] as? NSNumber)?.doubleValue ?? 0)
      let h = CGFloat((m["h"] as? NSNumber)?.doubleValue ?? 0)
      Task { @MainActor in self.onFrame(img, w, h) }
    case "nav":
      if let u = m["url"] as? String { Task { @MainActor in self.onNav(u) } }
    case "gone": finish("This tab was closed.")
    case "error": finish((m["error"] as? String) ?? "Lost the tab.")
    default: break
    }
  }

  private func finish(_ msg: String?) {
    guard !ended else { return }
    ended = true
    session?.invalidateAndCancel()
    Task { @MainActor in self.onEnd(msg) }
  }

  // The outside address asks for this phone's client certificate.
  func urlSession(_: URLSession, didReceive challenge: URLAuthenticationChallenge) async
    -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    answer(challenge)
  }

  func urlSession(_: URLSession, task _: URLSessionTask, didReceive challenge: URLAuthenticationChallenge) async
    -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    answer(challenge)
  }

  private func answer(_ challenge: URLAuthenticationChallenge) -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodClientCertificate,
          let id = ClientCert.identity()
    else { return (.performDefaultHandling, nil) }
    return (.useCredential, URLCredential(identity: id, certificates: nil, persistence: .forSession))
  }
}
