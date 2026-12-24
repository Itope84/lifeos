import Observation
import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass
import WebKit

/// Runs one view: the sealed page on one side, LifeOS on the other. The page names a read or an action from its
/// recipe; this asks the server, shows confirmations in LifeOS's own sheet, and hands the answer back. The page
/// itself can reach nothing: no network, no other page, no frames.
@MainActor @Observable
final class ViewHost: NSObject {
  let id: String
  private let store: Store
  private var net: Net { store.net }

  var detail: ViewDetail?
  /// Trying the waiting version (nothing it does is sent).
  var trying = false
  var error: String?
  /// The page has drawn itself at least once.
  var drawn = false
  var canvas: Color?

  struct Notice: Equatable { var text: String; var bad = false; var undo: Undo?; var at = Date() }
  struct Undo: Equatable { var id: String; var inputs: ViewJSON }
  var notice: Notice?
  /// Something to agree to first; answered once, and closing the sheet is a no.
  @MainActor final class Confirm: Identifiable {
    let sheet: ViewResult.Sheet
    private var then: ((Bool) -> Void)?
    init(_ sheet: ViewResult.Sheet, then: @escaping (Bool) -> Void) { self.sheet = sheet; self.then = then }
    func answer(_ yes: Bool) { then?(yes); then = nil }
  }
  var confirm: Confirm?
  struct Suggestion: Equatable { var key: String; var value: ViewJSON; var text: String }
  var suggestion: Suggestion?
  struct Broken: Equatable { var message: String; var at: String }
  var broken: Broken?
  struct Pointed: Equatable { var label: String; var path: String }
  var pointed: Pointed?
  struct Outgoing: Identifiable { let id = UUID(); let url: URL }
  var outgoing: Outgoing?
  /// Its chats and notebook, over it: one of them, or (nil) the list.
  struct Chats: Identifiable { let id = UUID(); var start: Route? }
  var chats: Chats?
  @ObservationIgnored private var opening = false
  /// Reads that couldn't be refreshed: what's on screen is from then.
  var oldest: Date?

  @ObservationIgnored let web: WKWebView
  @ObservationIgnored private var data: [String: ViewRead] = [:]
  /// Answers for the version not being looked at, so Before and After switch without loading again.
  @ObservationIgnored private var aside: [String: [String: ViewRead]] = [:]
  /// Its record while trying a change: never saved.
  @ObservationIgnored private var trial: ViewJSON?
  @ObservationIgnored private var tried: [String: Date] = [:]
  @ObservationIgnored private var running = Set<String>()
  @ObservationIgnored private var state: ViewJSON = .object([:])
  @ObservationIgnored private var rev = 0
  @ObservationIgnored private var saving: Task<Void, Never>?
  @ObservationIgnored private var unsaved = false
  @ObservationIgnored private var ready = false
  @ObservationIgnored private var insets: (CGFloat, CGFloat) = (100, 34)
  @ObservationIgnored private var touched = Date.distantPast
  @ObservationIgnored private var typing = false
  @ObservationIgnored private var loaded = ""
  @ObservationIgnored private var visible = false
  @ObservationIgnored private var pulse: Task<Void, Never>?
  @ObservationIgnored private var photo: Task<Void, Never>?
  /// The view's words for what was set and not yet saved, for its chat.
  @ObservationIgnored private var words: [String: ViewJSON] = [:]
  @ObservationIgnored private let light = UIImpactFeedbackGenerator(style: .light)
  @ObservationIgnored private let tick = UISelectionFeedbackGenerator()
  @ObservationIgnored private let done = UINotificationFeedbackGenerator()

  var page: ViewPage? { trying ? detail?.draft : detail?.current }

  init(id: String, store: Store) {
    self.id = id
    self.store = store
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.dataDetectorTypes = []
    config.allowsInlineMediaPlayback = true
    let images = ViewImages()
    config.setURLSchemeHandler(images, forURLScheme: "lifeos-img")
    web = WKWebView(frame: .zero, configuration: config)
    super.init()
    images.host = self
    config.userContentController.add(Mailbox(self), name: "view")
    web.navigationDelegate = self
    web.uiDelegate = self
    web.isOpaque = false
    web.backgroundColor = .clear
    web.scrollView.backgroundColor = .clear
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.scrollView.alwaysBounceVertical = false
    web.scrollView.showsVerticalScrollIndicator = false
    web.scrollView.keyboardDismissMode = .interactive
    web.allowsLinkPreview = false
    web.accessibilityIdentifier = "viewPage"
    #if DEBUG
    web.isInspectable = true
    #endif
    let watch = TouchWatch()
    watch.onTouch = { [weak self] in self?.touched = Date() }
    web.addGestureRecognizer(watch)
    NotificationCenter.default.addObserver(self, selector: #selector(keyboardUp), name: UIResponder.keyboardWillShowNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(keyboardDown), name: UIResponder.keyboardDidHideNotification, object: nil)
  }

  @objc private func keyboardUp() { typing = true }
  @objc private func keyboardDown() { typing = false }

  // MARK: Opening

  func open() async {
    visible = true
    if detail == nil, let kept: ViewDetail = ViewCache.read(id, "page.json") { show(kept, cached: true) }
    await load(opened: true)
    startPulse()
  }

  /// Fetches the view again: after opening, and when the server says views changed.
  func load(opened: Bool = false) async {
    do {
      let d: ViewDetail = try await net.get("/api/views/\(id)", query: opened ? ["opened": "1"] : [:])
      error = nil
      show(d, cached: false)
      var keep = d
      keep.draft = nil
      if d.current != nil { ViewCache.write(id, "page.json", keep) }
    } catch {
      if (error as? NetError)?.status == 404 { ViewCache.forget(id); detail = nil }
      if detail == nil { self.error = error.localizedDescription }
    }
  }

  private func show(_ d: ViewDetail, cached: Bool) {
    let first = detail == nil
    detail = d
    // A first version has nothing before it: show it as something to try. A change waits to be asked for.
    if d.current == nil, d.draft != nil { trying = true }
    if d.draft == nil { trying = false }
    if first {
      if let mine: Kept = ViewCache.read(id, "state.json"), mine.rev >= d.rev {
        state = mine.state
        rev = mine.rev
        unsaved = mine.unsaved
        if unsaved { save() }
      } else { state = d.state; rev = d.rev }
    } else if !cached, !unsaved, d.rev > rev { state = d.state; rev = d.rev }
    present()
  }

  /// Puts the page for what's being looked at in the web view, if it isn't there already.
  func present() {
    guard let p = page else { return }
    let key = "\(trying):\(p.hash)"
    guard key != loaded else { push(all: true); return }
    if !loaded.isEmpty { aside[loaded] = data }
    data = aside[key] ?? (trying ? [:] : ViewCache.read(id, "data.json") ?? [:])
    trial = nil
    loaded = key
    ready = false
    oldest = nil
    broken = nil
    tried = [:]
    Task {
      if let rules = await Seal.rules() { web.configuration.userContentController.add(rules) }
      web.loadHTMLString(p.doc, baseURL: nil)
    }
  }

  func close() {
    visible = false
    pulse?.cancel()
    UIApplication.shared.isIdleTimerDisabled = false
    confirm?.answer(false)
    if unsaved { Task { await push(state: true) } }
  }

  /// Back in front, or away.
  func active(_ on: Bool) {
    visible = on
    if on, ready { Task { await refresh(nil) }; startPulse() } else { pulse?.cancel() }
  }

  func setInsets(top: CGFloat, bottom: CGFloat) {
    guard insets != (top, bottom) else { return }
    insets = (top, bottom)
    if ready { tell(["type": .string("insets"), "top": .number(top), "bottom": .number(bottom)]) }
  }

  func point(_ on: Bool) {
    if !on { pointed = nil }
    tell(["type": .string("point"), "on": .bool(on)])
  }

  // MARK: Talking to the page

  private func tell(_ m: [String: ViewJSON]) {
    web.evaluateJavaScript("window.__view && window.__view(\(ViewJSON.object(m).js))") { _, _ in }
  }

  private func push(all: Bool = false, only: [String]? = nil, gone: [String] = []) {
    guard ready, let reads = page?.recipe["reads"]?.object else { return }
    var d: [String: ViewJSON] = [:], s: [String: ViewJSON] = [:]
    for k in only ?? Array(reads.keys) where reads[k] != nil && reads[k]?["ask"]?.bool != true {
      guard let r = data[k] else { s[k] = .object(["state": .string("loading")]); continue }
      if let v = r.data { d[k] = v }
      s[k] = .object(["state": .string(r.state), "at": .string(r.at), "message": r.message.map { .string($0) } ?? .null])
    }
    var m: [String: ViewJSON] = ["type": .string("update"), "data": .object(d), "status": .object(s), "gone": .array(gone.map { .string($0) })]
    if all {
      m["state"] = trying ? trial ?? state : state
      m["prefs"] = .object(Dictionary(uniqueKeysWithValues: (detail?.prefs ?? []).map { ($0.key, $0.value) }))
      m["chats"] = detail?.chats ?? .object([:])
      m["mode"] = .string(trying ? "practice" : "live")
    }
    tell(m)
  }

  fileprivate func got(_ body: [String: Any]) {
    let m = ViewJSON(body)
    switch m["type"]?.string {
    case "ready":
      ready = true
      tell(["type": .string("insets"), "top": .number(insets.0), "bottom": .number(insets.1)])
      push(all: true)
      Task {
        await refresh(nil)
        try? await Task.sleep(for: .milliseconds(60))
        await readCanvas()
        withAnimation(.easeOut(duration: 0.25)) { drawn = true }
      }
    case "act": act(m)
    case "read":
      let call = m["call"]?.string ?? "", name = m["id"]?.string ?? ""
      Task {
        let r = await ask([name], inputs: m["inputs"])[name] ?? ViewRead(state: "failed", at: "", message: "Can't reach LifeOS.")
        reply(call, .object(["state": .string(r.state), "data": r.data ?? .null, "message": r.message.map { .string($0) } ?? .null]))
      }
    case "refresh": Task { await refresh(m["ids"]?.array?.compactMap(\.string)) }
    case "save": if let s = m["state"] {
        if trying { trial = s } else {
          for k in m["keys"]?.array?.compactMap(\.string) ?? [] { words[k] = m["words"]?[k] }
          state = s
          unsaved = true
          save()
        }
      }
    case "suggest":
      if trying { return }
      if let k = m["key"]?.string, let t = m["text"]?.string, detail?.prefs.first(where: { $0.key == k })?.value != m["value"] {
        suggestion = Suggestion(key: k, value: m["value"] ?? .null, text: t)
      }
    case "open": follow(m)
    case "chat": chat(m)
    case "haptic": buzz(m["kind"]?.string ?? "light")
    case "awake": UIApplication.shared.isIdleTimerDisabled = visible && m["on"]?.bool == true
    case "broke":
      broken = Broken(message: m["message"]?.string ?? "", at: m["where"]?.string ?? "")
    case "pointed":
      if let p = m["path"]?.string { pointed = Pointed(label: m["label"]?.string ?? "this", path: p); tick.selectionChanged() }
    default: break
    }
  }

  private func reply(_ call: String, _ result: ViewJSON) {
    tell(["type": .string("result"), "call": .string(call), "result": result])
  }

  private func buzz(_ kind: String) {
    if visible { Buzz.play(kind) }
  }

  /// Things only a person may start need a finger on the screen (or the keyboard up) moments before.
  private var byHand: Bool {
    typing || UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning || Date().timeIntervalSince(touched) < 8
  }

  // MARK: Reading

  private struct Ask: Encodable { var reads: [String]?; var inputs: ViewJSON?; var draft: Bool }
  private struct Answers: Decodable { var reads: [String: ViewRead] }

  private func ask(_ names: [String]?, inputs: ViewJSON? = nil) async -> [String: ViewRead] {
    do {
      let a: Answers = try await net.call("POST", "/api/views/\(id)/data", json: Ask(reads: names, inputs: inputs, draft: trying))
      return a.reads
    } catch {
      let at = Date().ISO8601Format()
      return Dictionary(uniqueKeysWithValues: (names ?? []).map { ($0, ViewRead(state: "failed", at: at, message: error.localizedDescription)) })
    }
  }

  func refresh(_ names: [String]?) async {
    guard let reads = page?.recipe["reads"]?.object else { return }
    let mine = (names ?? Array(reads.keys)).filter { reads[$0] != nil && reads[$0]?["ask"]?.bool != true && !running.contains($0) }
    guard !mine.isEmpty else { return }
    let now = Date(), version = loaded
    for k in mine { tried[k] = now }
    running.formUnion(mine)
    // One request each, so a slow app doesn't hold up a quick one.
    await withTaskGroup(of: (String, ViewRead?).self) { g in
      for k in mine { g.addTask { (k, await self.ask([k])[k]) } }
      for await (k, r) in g {
        running.remove(k)
        guard version == loaded, let r else { continue }
        take(k, r, last: reads[k]?["onFail"]?.string == "last")
      }
    }
    settle(reads)
  }

  private func take(_ k: String, _ r: ViewRead, last: Bool) {
    if r.state == "ok" {
      data[k] = r
      push(only: [k])
    } else if last, r.state == "failed", var old = data[k], old.data != nil {
      // Still worth showing, as long as it says how old it is.
      old.state = "failed"
      old.message = r.message
      data[k] = old
      push(only: [k])
    } else {
      data[k] = r
      push(only: [k], gone: [k])
    }
  }

  private func settle(_ reads: [String: ViewJSON]) {
    let stale = data.filter { reads[$0.key] != nil && $0.value.state == "failed" && $0.value.data != nil }
    oldest = stale.compactMap { Self.date($0.value.at) }.min()
    guard !trying else { return }
    // Only answers the recipe says may be shown old are kept on the phone.
    ViewCache.write(id, "data.json", data.filter { reads[$0.key]?["onFail"]?.string == "last" && $0.value.data != nil })
    if data.contains(where: { $0.value.state == "ok" }) { takePhoto() }
  }

  static func date(_ s: String) -> Date? {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
  }

  /// Each read's own pace, while the view is in front.
  private func startPulse() {
    pulse?.cancel()
    pulse = Task {
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(2))
        guard !Task.isCancelled, visible, ready, let reads = page?.recipe["reads"]?.object else { continue }
        let now = Date()
        let due = reads.filter { k, r in
          guard let every = r["every"]?.number else { return false }
          return now.timeIntervalSince(tried[k] ?? .distantPast) >= max(15, every)
        }.map(\.key)
        if !due.isEmpty { Task { await refresh(due) } }
      }
    }
  }

  // MARK: Doing

  private struct Act: Encodable { var action: String; var inputs: ViewJSON; var call: String; var token: String?; var draft: Bool }

  private func act(_ m: ViewJSON) {
    let call = m["call"]?.string ?? UUID().uuidString, name = m["id"]?.string ?? ""
    guard byHand else {
      reply(call, .object(["status": .string("refused"), "message": .string("Only a tap can do that.")]))
      return
    }
    let undo = m["undo"]?["id"]?.string.map { Undo(id: $0, inputs: m["undo"]?["inputs"] ?? .object([:])) }
    Task { reply(call, await perform(name, m["inputs"] ?? .object([:]), call: call, undo: undo)) }
  }

  func undo(_ u: Undo) {
    notice = nil
    light.impactOccurred()
    Task {
      let r = await perform(u.id, u.inputs, call: UUID().uuidString, undo: nil)
      if r["status"]?.string == "done" { say("Undone") }
    }
  }

  private func perform(_ name: String, _ inputs: ViewJSON, call: String, undo: Undo?) async -> ViewJSON {
    var a = Act(action: name, inputs: inputs, call: call, draft: trying)
    var r = await send(a)
    if r.status == "confirm", let sheet = r.sheet, let token = r.token {
      let yes = await withCheckedContinuation { c in confirm = Confirm(sheet) { c.resume(returning: $0) } }
      confirm = nil
      if yes { a.token = token; r = await send(a) } else { r = ViewResult(status: "refused", message: "Not done") }
      if !yes { return result(r) }
    }
    switch r.status {
    case "done":
      say(r.message, undo: undo)
      let then = page?.recipe["actions"]?[name]?["then"]?.array?.compactMap(\.string) ?? []
      if !then.isEmpty {
        // Lights and the like take a moment to report back.
        Task { try? await Task.sleep(for: .milliseconds(700)); await refresh(then) }
      }
    case "waiting", "practice": say(r.message)
    default: say(r.message, bad: true); done.notificationOccurred(.error)
    }
    return result(r)
  }

  private func result(_ r: ViewResult) -> ViewJSON {
    .object(["status": .string(r.status), "message": .string(r.message), "data": r.data ?? .null])
  }

  private func send(_ a: Act) async -> ViewResult {
    do { return try await net.call("POST", "/api/views/\(id)/act", json: a) }
    catch { return ViewResult(status: "failed", message: error.localizedDescription) }
  }

  func say(_ text: String, bad: Bool = false, undo: Undo? = nil) {
    let n = Notice(text: text, bad: bad, undo: undo)
    withAnimation(.snappy(duration: 0.28)) { notice = n }
    UIAccessibility.post(notification: .announcement, argument: text)
    Task {
      try? await Task.sleep(for: .seconds(undo != nil ? 5 : bad ? 5 : 2.4))
      if notice?.at == n.at { withAnimation(.snappy(duration: 0.3)) { notice = nil } }
    }
  }

  private func follow(_ m: ViewJSON) {
    guard byHand, let link = page?.recipe["links"]?[m["id"]?.string ?? ""]?["url"]?.string else { return }
    let given = m["inputs"]?.object ?? [:]
    if link.hasPrefix("$") {
      // An address out of the app's own data: shown first, since the view chose it.
      if let u = URL(string: given[String(link.dropFirst())]?.text ?? ""), u.scheme == "https" { outgoing = Outgoing(url: u) }
      return
    }
    var s = link
    for (k, v) in given {
      s = s.replacingOccurrences(of: "$\(k)", with: v.text.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")
    }
    guard let u = URL(string: s) else { return }
    // A note or a chat of LifeOS's own opens over the view.
    let parts = u.pathComponents.filter { $0 != "/" }
    if u.scheme == "lifeos", chats == nil, u.host() == "note", let r = Router.note(parts.joined(separator: "/")) {
      chats = Chats(start: r)
    } else if u.scheme == "lifeos", chats == nil, u.host() == "chat", let c = parts.first {
      chats = Chats(start: .chat(c))
    } else {
      UIApplication.shared.open(u)
    }
  }

  // MARK: Its own record

  private struct Kept: Codable { var rev: Int; var state: ViewJSON; var unsaved: Bool }
  private struct StateBody: Codable { var rev: Int; var state: ViewJSON; var words: ViewJSON? }

  private func save() {
    ViewCache.write(id, "state.json", Kept(rev: rev, state: state, unsaved: true))
    saving?.cancel()
    saving = Task {
      try? await Task.sleep(for: .milliseconds(500))
      guard !Task.isCancelled else { return }
      await push(state: true)
    }
  }

  private func push(state _: Bool) async {
    let sent = state, said = words
    do {
      let body = try Net.encoder.encode(StateBody(rev: rev, state: sent, words: said.isEmpty ? nil : .object(said)))
      let d = try await net.send(net.request("PUT", "/api/views/\(id)/state", body: body))
      rev = (try? JSONDecoder().decode(StateBody.self, from: d))?.rev ?? rev + 1
      if state == sent { unsaved = false; words = [:] }
      ViewCache.write(id, "state.json", Kept(rev: rev, state: state, unsaved: unsaved))
    } catch let e as NetError where e.status == 409 {
      // Changed on another device since: take theirs.
      if let d: ViewDetail = try? await net.get("/api/views/\(id)") {
        state = d.state
        rev = d.rev
        unsaved = false
        push(all: true)
      }
    } catch {}
  }

  // MARK: Changing it

  func answer(_ s: Suggestion, yes: Bool) {
    withAnimation(.snappy) { suggestion = nil }
    guard yes else { return }
    Task {
      struct Body: Encodable { let value: ViewJSON; let text: String }
      do {
        try await net.fire("PUT", "/api/views/\(id)/prefs/\(s.key)", json: Body(value: s.value, text: s.text))
        detail?.prefs.removeAll { $0.key == s.key }
        detail?.prefs.append(ViewPref(key: s.key, value: s.value, text: s.text))
        push(all: true)
        say("I'll remember that")
      } catch { say(error.localizedDescription, bad: true) }
    }
  }

  func forget(_ p: ViewPref) async {
    try? await net.fire("DELETE", "/api/views/\(id)/prefs/\(p.key)")
    detail?.prefs.removeAll { $0.key == p.key }
    push(all: true)
  }

  // MARK: Its chats

  /// A button in it: LifeOS finds or starts the chat, and shows it over the view.
  private func chat(_ m: ViewJSON) {
    let call = m["call"]?.string ?? ""
    func answer(_ status: String, _ message: String) { reply(call, .object(["status": .string(status), "message": .string(message)])) }
    guard byHand else { return answer("refused", "Only a tap can do that.") }
    // A second tap while the first is on its way would start two.
    guard !opening, chats == nil else { return answer("refused", "Already opening") }
    opening = true
    light.impactOccurred()
    Task {
      defer { opening = false }
      struct Body: Encodable { let start: String; let inputs: ViewJSON; let draft: Bool }
      do {
        let r: ViewChatStart = try await net.call(
          "POST", "/api/views/\(id)/chats", json: Body(start: m["id"]?.string ?? "", inputs: m["inputs"] ?? .object([:]), draft: trying))
        if r.status == "open", let c = r.chatId {
          // Words to change first, unless something is already typed there.
          let box = "chat:\(c)", token = store.session.token
          if let d = r.draft, Drafts.get(box, token: token).isEmpty { Drafts.put(box, token: token, d) }
          chats = Chats(start: .chat(c))
        } else { say(r.message ?? "") }
        answer(r.status == "open" ? "done" : r.status, r.message ?? "")
      } catch {
        say(error.localizedDescription, bad: true)
        answer("failed", error.localizedDescription)
      }
    }
  }

  /// What it says now, so a chat about it knows what the person is looking at.
  private func screen() async -> String {
    (try? await web.evaluateJavaScript("document.getElementById('app')?.innerText.slice(0, 1500) ?? ''") as? String) ?? ""
  }

  /// Starts a chat about the view with these words.
  func say(_ text: String, files: [String]) async throws -> ViewChatStart {
    struct Body: Encodable { let text: String; let files: [String]; let screen: String }
    return try await net.call("POST", "/api/views/\(id)/chats", json: Body(text: text, files: files, screen: await screen()))
  }

  /// One of its chats is being opened: it's told what's on the screen now.
  func saw(_ chat: String) async {
    struct Body: Encodable { let chat: String; let screen: String }
    try? await net.fire("POST", "/api/views/\(id)/chats", json: Body(chat: chat, screen: await screen()))
  }

  func change(_ text: String, files: [String] = []) async throws {
    struct Body: Encodable { let text: String; let files: [String]; let pointed: P? }
    struct P: Encodable { let label: String; let path: String }
    let v: ViewLook = try await net.call(
      "POST", "/api/views/\(id)/change",
      json: Body(text: text, files: files, pointed: pointed.map { P(label: $0.label, path: $0.path) }))
    pointed = nil
    broken = nil
    detail?.view = v
  }

  /// keep, drop or undo.
  func settle(_ verb: String) async throws {
    try await net.fire("POST", "/api/views/\(id)/\(verb)")
    trying = false
    await load()
    await store.refreshViews()
  }

  func remove() async throws {
    try await net.fire("DELETE", "/api/views/\(id)")
    ViewCache.forget(id)
    await store.refreshViews()
  }

  // MARK: How it looks

  private func readCanvas() async {
    let js = "getComputedStyle(document.body).backgroundColor"
    guard let s = try? await web.evaluateJavaScript(js) as? String else { return }
    // "rgb(1, 2, 3)", or "oklab(…)"/"color(srgb r g b)" for a mixed colour: a canvas turns any of them into bytes.
    if let c = try? await web.evaluateJavaScript(
      "(() => { const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.fillStyle = \(ViewJSON.string(s).js); x.fillRect(0,0,1,1); return [...x.getImageData(0,0,1,1).data].join(','); })()"
    ) as? String {
      let n = c.split(separator: ",").compactMap { Double($0) }
      if n.count == 4 { canvas = Color(red: n[0] / 255, green: n[1] / 255, blue: n[2] / 255) }
    }
  }

  func lookChanged() { Task { try? await Task.sleep(for: .milliseconds(120)); await readCanvas(); takePhoto() } }

  /// Its picture for the gallery: the screen as it was last seen.
  private func takePhoto() {
    photo?.cancel()
    photo = Task {
      try? await Task.sleep(for: .milliseconds(1200))
      guard !Task.isCancelled, visible, !trying, web.window != nil, web.bounds.height > 300 else { return }
      let c = WKSnapshotConfiguration()
      c.afterScreenUpdates = false
      // From just under the top bar: the part of the screen that says what it is.
      let w = web.bounds.width
      c.rect = CGRect(x: 0, y: insets.0 - 6, width: w, height: min(w * 1.25, web.bounds.height - insets.0))
      c.snapshotWidth = 200
      guard let img = try? await web.takeSnapshot(configuration: c) else { return }
      ViewCache.setPicture(id, dark: web.traitCollection.userInterfaceStyle == .dark, img)
      store.viewPictures += 1
    }
  }

  fileprivate func picture(_ url: URL) async throws -> Data {
    let c = URLComponents(url: url, resolvingAgainstBaseURL: false)
    var q = Dictionary((c?.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
    if trying { q["draft"] = "1" }
    return try await net.send(net.request("GET", "/api/views/\(id)/img/\(url.lastPathComponent)", query: q))
  }
}

extension ViewHost: WKNavigationDelegate, WKUIDelegate {
  /// The page never goes anywhere, nor opens another.
  func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    action.navigationType == .other && action.targetFrame?.isMainFrame == true && action.request.url?.absoluteString == "about:blank"
      ? .allow : .cancel
  }

  func webView(_: WKWebView, createWebViewWith _: WKWebViewConfiguration, for _: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? { nil }

  func webView(_: WKWebView, decideMediaCapturePermissionsFor _: WKSecurityOrigin, initiatedBy _: WKFrameInfo, type _: WKMediaCaptureType) async -> WKPermissionDecision { .deny }

  func webViewWebContentProcessDidTerminate(_: WKWebView) {
    loaded = ""
    present()
  }
}

/// Keeps the page's messages from holding the host alive.
private final class Mailbox: NSObject, WKScriptMessageHandler {
  weak var host: ViewHost?
  init(_ host: ViewHost) { self.host = host }
  func userContentController(_: WKUserContentController, didReceive m: WKScriptMessage) {
    if m.frameInfo.isMainFrame, let body = m.body as? [String: Any] { host?.got(body) }
  }
}

/// Pictures the recipe names (film posters), fetched by the app: the page only knows their names.
private final class ViewImages: NSObject, WKURLSchemeHandler {
  weak var host: ViewHost?
  private var tasks: [ObjectIdentifier: Task<Void, Never>] = [:]

  func webView(_: WKWebView, start task: any WKURLSchemeTask) {
    let key = ObjectIdentifier(task)
    tasks[key] = Task {
      do {
        guard let url = task.request.url, let host else { throw URLError(.badURL) }
        let data = try await host.picture(url)
        guard tasks[key] != nil else { return }
        task.didReceive(URLResponse(url: url, mimeType: "image/jpeg", expectedContentLength: data.count, textEncodingName: nil))
        task.didReceive(data)
        task.didFinish()
      } catch {
        guard tasks[key] != nil else { return }
        task.didFailWithError(error)
      }
      tasks[key] = nil
    }
  }

  func webView(_: WKWebView, stop task: any WKURLSchemeTask) {
    tasks.removeValue(forKey: ObjectIdentifier(task))?.cancel()
  }
}

/// A second lock on the page, under its own content policy: WebKit refuses every address.
@MainActor private enum Seal {
  private static var made: WKContentRuleList?
  static func rules() async -> WKContentRuleList? {
    if let made { return made }
    let json = "[" + ["https?", "wss?", "ftp"].map { #"{"trigger":{"url-filter":"^\#($0)://.*"},"action":{"type":"block"}}"# }.joined(separator: ",") + "]"
    made = try? await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "views", encodedContentRuleList: json)
    return made
  }
}

/// Notes when a finger was last on the page, without getting in its way.
private final class TouchWatch: UIGestureRecognizer, UIGestureRecognizerDelegate {
  var onTouch: () -> Void = {}
  init() {
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesEnded = false
    delegate = self
  }
  override func touchesBegan(_: Set<UITouch>, with _: UIEvent) { onTouch() }
  override func touchesMoved(_: Set<UITouch>, with _: UIEvent) { onTouch() }
  override func touchesEnded(_: Set<UITouch>, with _: UIEvent) { onTouch(); state = .failed }
  override func touchesCancelled(_: Set<UITouch>, with _: UIEvent) { state = .failed }
  func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }
}
