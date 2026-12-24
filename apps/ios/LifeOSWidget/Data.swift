import Foundation
import WidgetKit

/// GET /api/widget: Home at a glance.
struct Glance: Codable, Sendable {
  struct Item: Codable, Sendable, Hashable {
    var text: String
    var detail: String?
    var time: String?
    var due: String?
    var taskId: String?
    var chatId: String?
  }
  struct Approval: Codable, Sendable {
    var id: String
    var action: String
    var chatTitle: String
    var input: String
  }
  var headline: String
  var builtAt: String?
  var next: Item?
  var needsYou: Int
  var approval: Approval?
  var items: [Item]

  static let sample = Glance(
    headline: "A calm day: one thing needs you.", builtAt: nil,
    next: Item(text: "Call with the bank", time: "14:30"), needsYou: 1,
    approval: nil,
    items: [Item(text: "Reply to the landlord"), Item(text: "Book the boiler service"), Item(text: "Read chapter 3")])
  static let empty = Glance(headline: "", builtAt: nil, next: nil, needsYou: 0, approval: nil, items: [])
}

/// The widgets reach the server the way the app does: its address and token (shared keychain group) and, away from
/// home, its client certificate for the outside address.
enum Shared {
  nonisolated(unsafe) static let defaults = UserDefaults(suiteName: "group.com.example.lifeos") ?? .standard
  private static let cacheKey = "widget.glance"

  static func net() async -> Net {
    let server = URL(string: defaults.string(forKey: "server") ?? "http://localhost:8860")!
    let outside = ClientCert.installed ? defaults.string(forKey: "outside").flatMap(URL.init(string:)) : nil
    let net = Net(server: server, token: Keychain.get("token"), outside: outside)
    await net.probe()
    return net
  }

  static var signedIn: Bool { Keychain.get("token") != nil }

  /// The last answer, shown when the server can't be reached (and changed at once by a tick).
  static var cached: Glance? {
    get { defaults.data(forKey: cacheKey).flatMap { try? JSONDecoder().decode(Glance.self, from: $0) } }
    set { defaults.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: cacheKey) }
  }

  static func fetch() async -> (Glance, fresh: Bool) {
    if let g: Glance = try? await net().get("/api/widget") {
      cached = g
      return (g, true)
    }
    return (cached ?? .empty, false)
  }
}

struct GlanceEntry: TimelineEntry {
  let date: Date
  let glance: Glance
  var signedIn = true
  /// False when this is the last saved answer because the server didn't answer.
  var fresh = true
}

struct GlanceProvider: TimelineProvider {
  func placeholder(in _: Context) -> GlanceEntry { GlanceEntry(date: .now, glance: .sample) }

  func getSnapshot(in context: Context, completion: @escaping @Sendable (GlanceEntry) -> Void) {
    if context.isPreview { return completion(placeholder(in: context)) }
    Task { completion(await entry()) }
  }

  func getTimeline(in _: Context, completion: @escaping @Sendable (Timeline<GlanceEntry>) -> Void) {
    Task {
      let e = await entry()
      // About every 30 minutes; the app also refreshes the widgets as it comes and goes, and ticks refresh at once.
      completion(Timeline(entries: [e], policy: .after(.now.addingTimeInterval(30 * 60))))
    }
  }

  private func entry() async -> GlanceEntry {
    guard Shared.signedIn else { return GlanceEntry(date: .now, glance: .empty, signedIn: false) }
    let (g, fresh) = await Shared.fetch()
    return GlanceEntry(date: .now, glance: g, fresh: fresh)
  }
}
