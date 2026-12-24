import AppIntents
import WidgetKit

/// Tick a task off from the widget (works from the lock screen).
struct TickTask: AppIntent {
  static let title: LocalizedStringResource = "Tick off"
  static let isDiscoverable = false

  @Parameter(title: "Task") var taskId: String

  init() {}
  init(taskId: String) { self.taskId = taskId }

  func perform() async throws -> some IntentResult {
    // Gone from the widget at once; the server is told next.
    if var g = Shared.cached {
      g.items.removeAll { $0.taskId == taskId }
      if g.next?.taskId == taskId { g.next = nil }
      Shared.cached = g
    }
    struct Body: Encodable { let done: Bool }
    try await Shared.net().fire("PATCH", "/api/tasks/\(taskId)", json: Body(done: true))
    return .result()
  }
}

/// Allow an agent's request once. Needs the phone unlocked (owner's call): allowing can change things.
struct AllowRequest: AppIntent {
  static let title: LocalizedStringResource = "Allow"
  static let isDiscoverable = false
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "Request") var id: String

  init() {}
  init(id: String) { self.id = id }

  func perform() async throws -> some IntentResult {
    try await decide(id, "once")
    return .result()
  }
}

/// Say no to an agent's request; fine from the lock screen.
struct DenyRequest: AppIntent {
  static let title: LocalizedStringResource = "No"
  static let isDiscoverable = false

  @Parameter(title: "Request") var id: String

  init() {}
  init(id: String) { self.id = id }

  func perform() async throws -> some IntentResult {
    try await decide(id, "no")
    return .result()
  }
}

private func decide(_ id: String, _ decision: String) async throws {
  if var g = Shared.cached, g.approval?.id == id {
    g.approval = nil
    g.needsYou = max(0, g.needsYou - 1)
    Shared.cached = g
  }
  struct Body: Encodable { let decision: String }
  try await Shared.net().fire("POST", "/api/approvals/\(id)", json: Body(decision: decision))
}
