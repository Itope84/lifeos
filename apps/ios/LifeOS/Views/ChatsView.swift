import SwiftUI

/// Every chat, newest first: start one, filter Active / Done / All.
struct ChatsView: View {
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var filter = "active"
  @State private var me: Me?
  @State private var repo: String?
  @State private var picking = false
  /// Engine and model for the next chat; nil until picked, so the settings default applies.
  @State private var pick: (engine: String, model: String)?
  /// Auto routing for the next chat: nil until picked, so the setting applies.
  @State private var autoPick: Bool?
  @State private var pickingModel = false
  @State private var deleting: ChatSummary?
  @State private var actionError: String?
  @State private var updating = false

  var body: some View {
    let list = store.chats
      .filter { $0.kind == "chat" && (filter == "all" || $0.status == filter) }
      .sorted { $0.updatedAt > $1.updatedAt }
    VStack(spacing: 0) {
      TopBar(title: "Chats", sub: "\(list.count) \(filter == "all" ? "" : filter)") { SearchButton(place: .chats) }
      List {
        VStack(alignment: .leading, spacing: 28) {
          controls
        }
        .padding(.vertical, 20)
        .listRowSeparator(.hidden)
        .listRowBackground(Palette.canvas)
        .listRowInsets(EdgeInsets(top: 0, leading: 22, bottom: 0, trailing: 22))
        ForEach(list) { chat in
          Button { router.push(.chat(chat.id)) } label: {
            ChatRow(chat: chat, waiting: store.approvals.filter { $0.chatId == chat.id }.count)
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("chatRow")
          .listRowSeparator(.hidden)
          .listRowBackground(Palette.canvas)
          .listRowInsets(EdgeInsets(top: 0, leading: 22, bottom: 0, trailing: 22))
          .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button { deleting = chat } label: {
              Label("Delete", systemImage: "trash")
            }
            .tint(.red)
            .disabled(updating)
            if chat.status == "active" {
              Button { change(chat) } label: {
                Label("Mark done", systemImage: "checkmark")
              }
              .tint(Palette.accent)
              .disabled(updating)
            }
          }
        }
        if list.isEmpty || store.error != nil || actionError != nil {
          VStack(alignment: .leading) {
            if list.isEmpty { Dim("Nothing here yet.") }
            if let e = actionError ?? store.error { Dim(e).foregroundStyle(Palette.red) }
          }
          .listRowSeparator(.hidden)
          .listRowBackground(Palette.canvas)
        }
      }
      .listStyle(.plain)
      .scrollContentBackground(.hidden)
      .scrollIndicators(.hidden)
      .scrollDismissesKeyboard(.interactively)
      .contentMargins(.bottom, 80, for: .scrollContent)
      .refreshable { await store.refreshChats() }
    }
    .background(Palette.canvas)
    .toolbar(.hidden, for: .navigationBar)
    .alert("Delete chat?", isPresented: Binding(
      get: { deleting != nil },
      set: { if !$0 { deleting = nil } }
    ), presenting: deleting) { chat in
      Button("Cancel", role: .cancel) {}
      Button("Delete", role: .destructive) { change(chat, delete: true) }
    } message: { chat in
      Text("“\(chat.title)” and its files will be deleted.")
    }
    .destinations()
    .panelChat(nil)
    .task { me = try? await store.net.get("/api/me") }
    .sheet(isPresented: $picking) { RepoPicker { repo = $0; picking = false } }
    .sheet(isPresented: $pickingModel) {
      if let next = nextModel {
        ModelSheet(engine: next.engine, model: next.model, note: "Used for the chat you start next.", autoOn: auto, onAuto: {
          autoPick = true
          pick = nil
          pickingModel = false
        }) { engine, model in
          pick = (engine, model)
          autoPick = false
          pickingModel = false
        }
      }
    }
  }

  @ViewBuilder private var controls: some View {
    Composer(placeholder: repo.map { "What should we do in \($0)?" } ?? "Start a chat", sendLabel: "Start", draft: "chats") { text, files in
      let id = try await store.newChat(
        text: text, files: files, cwd: repo, engine: auto ? nil : pick?.engine, model: auto ? nil : pick?.model,
        auto: auto ? true : nil)
      repo = nil
      pick = nil
      autoPick = nil
      router.push(.chat(id))
    }
    if let next = nextModel {
      Button { pickingModel = true } label: {
        Text("Model: \(auto ? "Auto" : short(next.model)) · change").font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.accent)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("newChatModel")
    }
    if me?.person.shell == true {
      Button { if repo != nil { repo = nil } else { picking = true } } label: {
        Text(repo.map { "In ~/repos/\($0) · change" } ?? "+ Chat in a repo").font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.accent)
      }
      .buttonStyle(.plain)
    }
    Segments(options: [("active", "Active"), ("done", "Done"), ("all", "All")], value: $filter)
  }

  private func change(_ chat: ChatSummary, delete: Bool = false) {
    guard !updating else { return }
    updating = true
    actionError = nil
    Task {
      defer { updating = false }
      do {
        if delete {
          try await store.net.fire("DELETE", "/api/chats/\(chat.id)")
        } else {
          try await store.net.fire("POST", "/api/chats/\(chat.id)/done", json: ["wrapUp": false])
        }
        await store.refreshChats()
      } catch {
        actionError = error.localizedDescription
      }
    }
  }

  /// Whether the next chat starts on Auto: as picked here, else the setting.
  private var auto: Bool { autoPick ?? (me?.settings.auto ?? false) }

  /// What the next chat will use: the one picked here, else the default engine's default model.
  private var nextModel: (engine: String, model: String)? {
    if let pick { return pick }
    guard let s = me?.settings, let m = s.defaults[s.defaultEngine] else { return nil }
    return (s.defaultEngine, m)
  }
}

struct ChatRow: View {
  let chat: ChatSummary
  var waiting = 0

  var body: some View {
    let w = max(waiting, chat.waiting ?? 0)
    ListRow(
      title: chat.title, at: chat.updatedAt,
      detail: w > 0 ? "Needs you: \(w) to approve" : chat.busy == true ? "Working…" : (chat.lastReply ?? ""),
      dot: w > 0 ? Palette.amber : chat.busy == true ? Palette.accent : nil)
  }
}

private struct RepoPicker: View {
  let pick: (String) -> Void
  @Environment(Store.self) private var store
  @State private var repos: [String]?
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if let repos {
          ForEach(repos, id: \.self) { r in
            Button { pick(r) } label: { ListRow(title: r) }.buttonStyle(.plain)
          }
        } else {
          Dim("Loading…")
        }
      }
      .padding(20)
    }
    .background(Palette.surface)
    .presentationDetents([.medium, .large])
    .task { repos = try? await store.net.get("/api/repos") }
  }
}
