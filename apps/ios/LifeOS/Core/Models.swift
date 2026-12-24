import Foundation

// The server's types (packages/shared/src/index.ts). Kept in step with packages/api/lifeos.yaml.

struct Usage: Codable, Hashable, Sendable {
  var inputTokens: Int
  var outputTokens: Int
  var cacheReadTokens: Int?
  var cacheWriteTokens: Int?
  var costUsd: Double
  var turns: Int
}

struct ChatSummary: Codable, Identifiable, Hashable, Sendable {
  var usage: Usage
  struct CourseProgress: Codable, Hashable, Sendable { var done: Int; var total: Int }
  var id: String
  var title: String
  var kind: String
  var engine: String
  var model: String
  var trust: String
  var cwd: String?
  var status: String
  var outcome: String?
  var createdAt: String
  var updatedAt: String
  var lastReply: String?
  var shared: Bool?
  var busy: Bool?
  var waiting: Int?
  var course: CourseProgress?
  /// How full the model's context was after the last turn.
  var context: Context?
  struct Context: Codable, Hashable, Sendable { var tokens: Int; var limit: Int }
  /// Auto routing picks the model (nil: the person picked one).
  var auto: AutoRoute?
  struct AutoRoute: Codable, Hashable, Sendable { var decided: Bool; var tier: Int?; var kind: String?; var reason: String?; var label: AutoLabel? }
  /// The person's correction of Auto ("Auto model: wrong choice").
  struct AutoLabel: Codable, Hashable, Sendable { var tier: Int; var wait: Bool }
  /// The chat that proposed this one (New chat block), and the chats started from this one.
  var parent: ChatLink?
  var spawned: [ChatLink]?
  /// The view it was opened from.
  var view: ViewLink?
  struct ViewLink: Codable, Hashable, Sendable { var id: String; var name: String; var key: String? }
  struct ChatLink: Codable, Hashable, Sendable { var id: String; var title: String; var seen: String? }

  var isDone: Bool { status == "done" }
  /// The model as its chip shows it: "Auto · Opus 5.5" when Auto routing picked it.
  var modelLabel: String { (auto != nil ? "Auto · " : "") + short(model) }
  /// "62% full. " when known, for the Compact menu item.
  var fullness: String {
    guard let c = context, c.limit > 0 else { return "" }
    return "\(Int((Double(c.tokens) / Double(c.limit) * 100).rounded()))% full. "
  }
}

struct ToolInfo: Codable, Hashable, Sendable {
  var name: String
  var title: String
  var status: String
  var output: String?
}

struct ChatFile: Codable, Hashable, Sendable {
  var name: String
  var mime: String
  var path: String?
}

/// A file in a chat: what the agent made (artifacts/) or the person attached.
struct Artifact: Codable, Identifiable, Hashable, Sendable {
  var chatId: String
  var chatTitle: String
  var path: String
  var name: String
  var kind: String
  var mime: String
  var size: Int
  var updatedAt: String

  var id: String { "\(chatId)/\(path)" }
}

struct ChatItem: Codable, Identifiable, Hashable, Sendable {
  var id: String
  var role: String
  var text: String
  var at: String
  var engine: String?
  var model: String?
  var tool: ToolInfo?
  var files: [ChatFile]?
}

struct Approval: Codable, Identifiable, Hashable, Sendable {
  var id: String
  var chatId: String
  var chatTitle: String
  var action: String
  var tool: String
  var input: String
  var reason: String?
  var write: Bool
  var at: String
  /// An agent asking for a card or a sign-in: answered with a form, not Allow.
  var secret: SecretAsk?
}

struct SecretSummary: Codable, Identifiable, Hashable, Sendable {
  var id: String
  var kind: String
  var label: String
  var site: String?
  /// Personal details: which ones it holds (names only).
  var fields: [String]?
  var createdAt: String
  var lastUsed: String?
}

struct SecretAsk: Codable, Hashable, Sendable {
  var kind: String
  var site: String
  var reason: String
  var amount: String?
  /// Personal details: the ones the agent needs; all when nil.
  var fields: [String]?
  var saved: [SecretSummary]
}

struct Person: Codable, Hashable, Sendable {
  var id: String
  var name: String
  var admin: Bool
  var shell: Bool?
}

struct HomeItem: Codable, Hashable, Sendable {
  var text: String
  var detail: String?
  var time: String?
  var from: String?
  var due: String?
  var taskId: String?
  var chatId: String?
}

struct HomeBoard: Codable, Hashable, Sendable {
  var builtAt: String
  var headline: String
  var needsYou: [HomeItem]
  var today: [HomeItem]
  var pickUpNext: [HomeItem]
  var worthKnowing: [HomeItem]
}

struct NoteSummary: Codable, Identifiable, Hashable, Sendable {
  var id: String
  var scope: String
  var slug: String
  var title: String
  var summary: String
  var updatedAt: String
  /// A sub-note: the notebook it's in ("mine/garden"). Its own slug is "garden~tools".
  var parent: String?
  /// A private notebook that won't open from here; the summary says why.
  var locked: Bool?
}
/// A note as its notebook, or a sub-note of it, names it.
struct NoteBrief: Codable, Identifiable, Hashable, Sendable {
  var id: String
  var title: String
  var updatedAt: String
}

struct TaskItem: Codable, Identifiable, Hashable, Sendable {
  var id: String
  var text: String
  var kind: String
  var due: String?
  var done: Bool
  var chatId: String?
}

struct BlockChange: Codable, Sendable {
  var chatId: String
  var name: String
  var rev: Int
  var page: Bool
}
extension Notification.Name { static let blockChanged = Notification.Name("lifeos.blockChanged") }

/// One message on /api/events.
enum ServerEvent: Decodable, Sendable {
  case chatsChanged, homeChanged, notebooksChanged, viewsChanged
  case viewStep(viewId: String, step: String)
  /// A live block's record was saved, or (page) there's a new version of it.
  case blockChanged(BlockChange)
  case busy(chatId: String, busy: Bool)
  case item(chatId: String, item: ChatItem)
  case delta(chatId: String, itemId: String, text: String)
  case approval(Approval)
  case approvalDone(id: String, chatId: String)
  case other

  private enum K: String, CodingKey { case type, chatId, busy, item, itemId, text, approval, id, viewId, step }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: K.self)
    switch try c.decode(String.self, forKey: .type) {
    case "chats.changed": self = .chatsChanged
    case "home.changed": self = .homeChanged
    case "notebooks.changed": self = .notebooksChanged
    case "views.changed": self = .viewsChanged
    case "view.step": self = .viewStep(viewId: try c.decode(String.self, forKey: .viewId), step: try c.decode(String.self, forKey: .step))
    case "block.changed": self = .blockChanged(try BlockChange(from: decoder))
    case "chat.busy": self = .busy(chatId: try c.decode(String.self, forKey: .chatId), busy: try c.decode(Bool.self, forKey: .busy))
    case "chat.item": self = .item(chatId: try c.decode(String.self, forKey: .chatId), item: try c.decode(ChatItem.self, forKey: .item))
    case "chat.delta":
      self = .delta(
        chatId: try c.decode(String.self, forKey: .chatId), itemId: try c.decode(String.self, forKey: .itemId),
        text: try c.decode(String.self, forKey: .text))
    case "approval": self = .approval(try c.decode(Approval.self, forKey: .approval))
    case "approval.done": self = .approvalDone(id: try c.decode(String.self, forKey: .id), chatId: try c.decode(String.self, forKey: .chatId))
    default: self = .other
    }
  }
}
