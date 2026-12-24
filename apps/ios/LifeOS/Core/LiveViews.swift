import Foundation
import Observation
import SwiftUI
import UIKit

// Views: small live screens the agent makes, each for one job (packages/shared, apps/server/src/views).

/// Any ViewJSON, for the parts only the view itself understands (its recipe, answers and record).
enum ViewJSON: Codable, Hashable, Sendable {
  case null, bool(Bool), number(Double), string(String), array([ViewJSON]), object([String: ViewJSON])

  init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() { self = .null }
    else if let b = try? c.decode(Bool.self) { self = .bool(b) }
    else if let n = try? c.decode(Double.self) { self = .number(n) }
    else if let s = try? c.decode(String.self) { self = .string(s) }
    else if let a = try? c.decode([ViewJSON].self) { self = .array(a) }
    else { self = .object(try c.decode([String: ViewJSON].self)) }
  }

  func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .null: try c.encodeNil()
    case let .bool(b): try c.encode(b)
    // Whole numbers stay whole: 60, not 60.0.
    case let .number(n): if n.rounded() == n, abs(n) < 9e15 { try c.encode(Int64(n)) } else { try c.encode(n) }
    case let .string(s): try c.encode(s)
    case let .array(a): try c.encode(a)
    case let .object(o): try c.encode(o)
    }
  }

  /// What a page posts.
  init(_ any: Any?) {
    switch any {
    case let n as NSNumber:
      self = CFGetTypeID(n) == CFBooleanGetTypeID() ? .bool(n.boolValue) : .number(n.doubleValue)
    case let s as String: self = .string(s)
    case let a as [Any]: self = .array(a.map { ViewJSON($0) })
    case let o as [String: Any]: self = .object(o.mapValues { ViewJSON($0) })
    default: self = .null
    }
  }

  subscript(_ k: String) -> ViewJSON? { if case let .object(o) = self { o[k] } else { nil } }
  var object: [String: ViewJSON]? { if case let .object(o) = self { o } else { nil } }
  var array: [ViewJSON]? { if case let .array(a) = self { a } else { nil } }
  var string: String? { if case let .string(s) = self { s } else { nil } }
  var number: Double? { if case let .number(n) = self { n } else { nil } }
  var bool: Bool? { if case let .bool(b) = self { b } else { nil } }
  /// As text, for a link's address.
  var text: String {
    switch self {
    case let .string(s): s
    case let .number(n): n.rounded() == n ? String(Int64(n)) : String(n)
    case let .bool(b): b ? "true" : "false"
    default: ""
    }
  }
  /// As a script can take it.
  var js: String { (try? JSONEncoder().encode(self)).flatMap { String(data: $0, encoding: .utf8) } ?? "null" }
}

/// How a view looks in the gallery: one of the person's, or one ready to add.
struct ViewLook: Codable, Identifiable, Hashable, Sendable {
  var id: String
  var name: String
  var job: String
  var icon: String
  var glyph: Int
  var tint: String
  var `private`: Bool
  // The person's own.
  var version: Int?
  var ready: Bool?
  var building: Bool?
  var step: String?
  var isNew: Bool?
  var updatedAt: String?
  var chatId: String?
  var starter: String?
  var stopped: String?
  // Ready to add: apps to connect first.
  var needs: [String]?

  var color: Color { Color(hex: tint) }
}

struct ViewGallery: Codable, Sendable {
  var views: [ViewLook]
  var starters: [ViewLook]
}

struct ViewAbility: Codable, Hashable, Identifiable, Sendable {
  var id: String
  var app: String
  var label: String
  var level: String
}

struct ViewPage: Codable, Sendable {
  struct Can: Codable, Sendable { var reads: [ViewAbility]; var actions: [ViewAbility] }
  var recipe: ViewJSON
  var doc: String
  var hash: String
  var can: Can
  // A version waiting to be kept.
  var note: String?
  var changes: [String]?
}

struct ViewPref: Codable, Hashable, Identifiable, Sendable {
  var key: String
  var value: ViewJSON
  var text: String
  var id: String { key }
}

struct ViewDetail: Codable, Sendable {
  var view: ViewLook
  var current: ViewPage?
  var draft: ViewPage?
  var rev: Int
  var state: ViewJSON
  var prefs: [ViewPref]
  var canUndo: Bool
  var said: String?
  /// The chats its items have, by the item's key (nil on a page kept from before there were any).
  var chats: ViewJSON?
}

/// One of a view's chats.
struct ViewThread: Codable, Identifiable, Hashable, Sendable {
  var id: String
  var title: String
  var last: String?
  var updatedAt: String
  var busy: Bool
}
struct ViewChats: Codable, Sendable {
  var chats: [ViewThread]
  /// The one that makes and changes the view.
  var main: ViewThread?
  /// The notebook they share; nothing is in it yet without `updatedAt`.
  var note: Note
  struct Note: Codable, Sendable { var id: String; var title: String; var notes: Int; var updatedAt: String? }
}
/// What came of a button that opens a chat (or of opening one).
struct ViewChatStart: Codable, Sendable {
  var status: String
  var message: String?
  var chatId: String?
  var title: String?
  /// Left in the chat's box to change first.
  var draft: String?
}

struct ViewRead: Codable, Sendable {
  var state: String
  var at: String
  var data: ViewJSON?
  var message: String?
}

struct ViewResult: Codable, Sendable {
  struct Sheet: Codable, Hashable, Sendable { var title: String; var app: String; var rows: [[String]] }
  var status: String
  var message: String
  var data: ViewJSON?
  var token: String?
  var sheet: Sheet?
}

extension Color {
  init(hex: String) {
    let n = UInt32(hex.trimmingCharacters(in: .init(charactersIn: "#")), radix: 16) ?? 0x8f8d88
    self.init(red: Double((n >> 16) & 0xff) / 255, green: Double((n >> 8) & 0xff) / 255, blue: Double(n & 0xff) / 255)
  }
}

/// An icon by its character in the Phosphor font, the set views draw from.
struct Phosphor: View {
  let glyph: Int
  var size: CGFloat = 24
  var body: some View {
    Text(String(UnicodeScalar(UInt32(glyph)).map(Character.init) ?? " "))
      .font(.custom("Phosphor-Fill", fixedSize: size))
      .accessibilityHidden(true)
  }
}

/// What the phone keeps of each view so it opens at once, with or without a signal: its page, the answers the recipe
/// says may be shown when old, its record, and its picture for the gallery. Gone on sign-out.
enum ViewCache {
  static let root: URL = {
    let u = URL.applicationSupportDirectory.appending(path: "views")
    try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
    var v = URLResourceValues()
    v.isExcludedFromBackup = true
    var m = u
    try? m.setResourceValues(v)
    return u
  }()

  static func file(_ id: String, _ name: String) -> URL {
    let dir = root.appending(path: id)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir.appending(path: name)
  }

  static func read<T: Decodable>(_ id: String, _ name: String, as: T.Type = T.self) -> T? {
    (try? Data(contentsOf: file(id, name))).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
  }

  static func write(_ id: String, _ name: String, _ v: some Encodable) {
    guard let d = try? JSONEncoder().encode(v) else { return }
    try? d.write(to: file(id, name), options: [.atomic, .completeFileProtectionUnlessOpen])
  }

  static func picture(_ id: String, dark: Bool) -> UIImage? {
    UIImage(contentsOfFile: file(id, dark ? "dark.jpg" : "light.jpg").path)
      ?? UIImage(contentsOfFile: file(id, dark ? "light.jpg" : "dark.jpg").path)
  }

  static func setPicture(_ id: String, dark: Bool, _ img: UIImage) {
    try? img.jpegData(compressionQuality: 0.8)?
      .write(to: file(id, dark ? "dark.jpg" : "light.jpg"), options: [.atomic, .completeFileProtectionUnlessOpen])
  }

  static func forget(_ id: String) { try? FileManager.default.removeItem(at: root.appending(path: id)) }
  static func clear() {
    for u in (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [] {
      try? FileManager.default.removeItem(at: u)
    }
  }
}

extension Store {
  func refreshViews() async {
    if gallery == nil { gallery = ViewCache.read("_", "gallery.json") }
    guard let g: ViewGallery = try? await net.get("/api/views") else { return }
    gallery = g
    ViewCache.write("_", "gallery.json", g)
    let mine = Set(g.views.map(\.id))
    for v in g.views where v.building != true { viewSteps[v.id] = nil }
    // Long-press the app's icon: the views used most.
    UIApplication.shared.shortcutItems = g.views.filter { ($0.version ?? 0) > 0 }.prefix(4).map {
      UIApplicationShortcutItem(type: "view", localizedTitle: $0.name, localizedSubtitle: nil,
                                icon: UIApplicationShortcutIcon(systemImageName: "square.on.square"),
                                userInfo: ["id": $0.id as NSString])
    }
    for u in (try? FileManager.default.contentsOfDirectory(at: ViewCache.root, includingPropertiesForKeys: nil)) ?? []
    where u.lastPathComponent != "_" && !mine.contains(u.lastPathComponent) { try? FileManager.default.removeItem(at: u) }
  }

  func makeView(_ ask: String, files: [String]) async throws -> ViewLook {
    struct Body: Encodable { let ask: String; let files: [String] }
    let v: ViewLook = try await net.call("POST", "/api/views", json: Body(ask: ask, files: files))
    await refreshViews()
    return v
  }

  func addStarter(_ id: String) async throws -> ViewLook {
    let v: ViewLook = try await net.call("POST", "/api/views/starters/\(id)", json: Empty())
    await refreshViews()
    return v
  }
}
