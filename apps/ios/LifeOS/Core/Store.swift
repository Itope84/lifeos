import Foundation
import Observation

/// The live state the screens read: what /api/events pushes (items, streamed text, busy flags, approvals) plus the
/// lists fetched when they change. Mirrors apps/app/src/lib/live.ts.
@MainActor @Observable
final class Store {
  let session: Session
  var connected = false
  var chats: [ChatSummary] = []
  /// Settings › Dictation: dictated words are tidied by the helper model (else the box shows a Tidy button).
  var dictationTidy = true
  var items: [String: [ChatItem]] = [:]
  /// chatId → itemId → text so far.
  var streaming: [String: [String: String]] = [:]
  var busy: [String: Bool] = [:]
  var approvals: [Approval] = []
  var listVersion = 0
  var homeVersion = 0
  var notebooksVersion = 0
  /// Views (LiveViews.swift): the gallery, what's being done to each while it's made, and when anything changed.
  var gallery: ViewGallery?
  var viewSteps: [String: [String]] = [:]
  var viewsVersion = 0
  var viewPictures = 0
  var error: String?

  /// Whether the app is in front: the stream is closed in the background so the server notifies instead.
  var active = true {
    didSet { if active != oldValue { restart() } }
  }

  private var loop: Task<Void, Never>?

  init(session: Session) { self.session = session }

  var net: Net { session.net }

  /// Keep one event stream open while in front; refresh after each reconnect.
  func run() async {
    restart()
    await refreshChats()
    await refreshViews()
  }

  private func restart() {
    loop?.cancel()
    connected = false
    guard active else { return }
    loop = Task { [weak self] in
      var wait: UInt64 = 1
      while !Task.isCancelled {
        guard let self else { return }
        do {
          let stream = self.net.events("/api/events")
          self.connected = true
          wait = 1
          await self.resync()
          for try await data in stream {
            if let e = try? Net.decoder.decode(ServerEvent.self, from: data) { self.apply(e) }
          }
        } catch let e as NetError where e.signedOut {
          self.session.signOut()
          return
        } catch {}
        self.connected = false
        try? await Task.sleep(nanoseconds: wait * 1_000_000_000)
        wait = min(wait * 2, 15)
      }
    }
  }

  /// After a (re)connect: anything missed while away.
  private func resync() async {
    listVersion += 1
    homeVersion += 1
    notebooksVersion += 1
    viewsVersion += 1
    await refreshViews()
    if let list: [Approval] = try? await net.get("/api/approvals") { approvals = list }
    if let me: Me = try? await net.get("/api/me") { dictationTidy = me.settings.dictationTidy ?? true }
  }

  func apply(_ e: ServerEvent) {
    switch e {
    case .chatsChanged:
      listVersion += 1
      Task { await refreshChats() }
    case .homeChanged: homeVersion += 1
    case .notebooksChanged: notebooksVersion += 1
    case .viewsChanged:
      viewsVersion += 1
      Task { await refreshViews() }
    case let .viewStep(id, step):
      // It goes round (draw, try, look, draw again): each step shows once, the latest last.
      viewSteps[id, default: []].removeAll { $0 == step }
      viewSteps[id, default: []].append(step)
    case let .blockChanged(change):
      // The blocks on screen are web pages with no live link of their own: they're told (WebPage.swift).
      NotificationCenter.default.post(name: .blockChanged, object: change)
    case let .busy(chatId, isBusy):
      busy[chatId] = isBusy
      if !isBusy { streaming[chatId] = [:] }
      if let i = chats.firstIndex(where: { $0.id == chatId }) { chats[i].busy = isBusy }
    case let .item(chatId, item):
      streaming[chatId]?[item.id] = nil
      var list = items[chatId] ?? []
      if let i = list.firstIndex(where: { $0.id == item.id }) { list[i] = item } else { list.append(item) }
      items[chatId] = list
    case let .delta(chatId, itemId, text):
      streaming[chatId, default: [:]][itemId, default: ""] += text
    case let .approval(a):
      approvals.removeAll { $0.id == a.id }
      approvals.append(a)
    case let .approvalDone(id, _):
      approvals.removeAll { $0.id == id }
    case .other: break
    }
  }

  func refreshChats() async {
    do {
      chats = try await net.get("/api/chats")
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  struct ChatDetail: Decodable {
    var chat: ChatSummary
    var items: [ChatItem]
    var busy: Bool
    var approvals: [Approval]
  }

  func loadChat(_ id: String) async throws -> ChatSummary {
    let d: ChatDetail = try await net.get("/api/chats/\(id)")
    items[id] = d.items
    busy[id] = d.busy
    approvals.removeAll { $0.chatId == id }
    approvals += d.approvals
    return d.chat
  }

  func send(_ chatId: String, text: String, files: [String]) async throws {
    struct Body: Encodable { let text: String; let files: [String] }
    try await net.fire("POST", "/api/chats/\(chatId)/messages", json: Body(text: text, files: files))
  }

  func stop(_ chatId: String) async {
    try? await net.fire("POST", "/api/chats/\(chatId)/stop")
  }

  func decide(_ approval: Approval, _ decision: String) async throws {
    struct Body: Encodable { let decision: String }
    try await net.fire("POST", "/api/approvals/\(approval.id)", json: Body(decision: decision))
    approvals.removeAll { $0.id == approval.id }
  }

  func newChat(
    text: String, kind: String? = nil, files: [String] = [], cwd: String? = nil, engine: String? = nil, model: String? = nil,
    auto: Bool? = nil
  ) async throws -> String {
    struct Body: Encodable {
      let text: String; let kind: String?; let files: [String]; let cwd: String?; let engine: String?; let model: String?
      let auto: Bool?
    }
    struct Made: Decodable { let id: String }
    let made: Made = try await net.call("POST", "/api/chats", json: Body(text: text, kind: kind, files: files, cwd: cwd, engine: engine, model: model, auto: auto))
    await refreshChats()
    return made.id
  }
}
