import SwiftUI

/// A ```newchat block: "title: …", optional "on: Claude|ChatGPT", then "brief:" and the brief on the lines after.
struct NewChatProposal: Codable, Hashable, Sendable {
  var title: String
  var brief: String
  var on: String?

  init(source: String) {
    let lines = source.components(separatedBy: "\n")
    let isBrief = { (l: String) in l.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("brief:") }
    let at = lines.firstIndex(where: isBrief)
    let head = at.map { Array(lines[..<$0]) } ?? lines
    func get(_ key: String) -> String? {
      for l in head {
        let t = l.trimmingCharacters(in: .whitespaces)
        if t.lowercased().hasPrefix("\(key):") {
          let v = t.dropFirst(key.count + 1).trimmingCharacters(in: .whitespaces).trimmingCharacters(in: .init(charactersIn: "\"'"))
          if !v.isEmpty { return v }
        }
      }
      return nil
    }
    title = get("title") ?? "New chat"
    on = get("on")
    if let at {
      let first = lines[at].trimmingCharacters(in: .whitespaces).dropFirst("brief:".count).trimmingCharacters(in: .whitespaces)
      brief = ([first] + lines[(at + 1)...]).joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    } else {
      brief = ""
    }
  }
}

/// The agent proposes a side chat; Start opens it with the brief as its first message.
struct NewChatCard: View {
  let source: String
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(\.richChat) private var chat
  @State private var started: String?
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    let p = NewChatProposal(source: source)
    CardBox {
      HStack(spacing: 12) {
        Image(systemName: "arrow.triangle.branch").font(.system(size: 20)).foregroundStyle(Palette.accent)
          .frame(width: 40, height: 40)
          .background(Palette.tint, in: .rect(cornerRadius: 10))
        VStack(alignment: .leading, spacing: 3) {
          Text("New chat\(p.on.map { " · \($0)" } ?? "")").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4)
          Text(p.title).font(Fonts.medium(16)).foregroundStyle(Palette.ink).lineLimit(2)
        }
        Spacer(minLength: 0)
      }
      if !p.brief.isEmpty {
        Text(p.brief).font(Fonts.body(14)).foregroundStyle(Palette.ink3).lineLimit(4).padding(.top, 6)
      }
      if let error { Text(error).font(Fonts.ui(13, .regular)).foregroundStyle(Palette.red).padding(.top, 4) }
      HStack {
        if let started {
          Button("Open chat") { router.push(.chat(started)) }
            .font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.accent)
            .padding(.horizontal, 16).padding(.vertical, 8)
            .overlay(Capsule().stroke(Palette.accent))
        } else {
          Button(busy ? "Starting…" : "Start") { Task { await start(p) } }
            .font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.onAccent)
            .padding(.horizontal, 16).padding(.vertical, 8)
            .background(Palette.accent, in: Capsule())
            .disabled(busy || chat == nil)
        }
        Spacer()
      }
      .padding(.top, 6)
    }
    .accessibilityIdentifier("newChatCard")
    .task(id: "\(chat ?? "")/\(p.title)/\(store.listVersion)") {
      guard let chat else { return }
      let d: Store.ChatDetail? = try? await store.net.get("/api/chats/\(chat)")
      started = d?.chat.spawned?.first { $0.title == p.title }?.id
    }
  }

  private func start(_ p: NewChatProposal) async {
    guard let chat else { return }
    busy = true
    error = nil
    defer { busy = false }
    do {
      let c: ChatSummary = try await store.net.call("POST", "/api/chats/\(chat)/spawn", json: p)
      started = c.id
      router.push(.chat(c.id))
    } catch {
      self.error = error.localizedDescription
    }
  }
}
