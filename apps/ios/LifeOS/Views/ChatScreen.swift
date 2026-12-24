import SwiftUI

/// A chat. With a page (a Learn lesson, a chat's brief) the page is the screen and the conversation sits behind
/// the Chat button; without one, the conversation is the screen. `chatId == nil` starts a new chat.
struct ChatScreen: View {
  let chatId: String?
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var page: PageData?
  @State private var loaded = false

  var body: some View {
    // One steady container: on a bare Group the work below would start over each time what's inside it changes.
    VStack(spacing: 0) {
      if let chatId, let page, !page.pages.isEmpty {
        LessonView(chatId: chatId, first: page)
      } else if chatId == nil || loaded {
        Conversation(chatId: chatId, title: nil, empty: nil, onClose: nil)
          .panelChat(nil)
      } else {
        // Asking whether it has a page can take a while away from home: never a bare screen with no way back.
        TopBar(title: store.chats.first { $0.id == chatId }?.title ?? "", onBack: router.back) {}
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
          .panelChat(nil)
      }
    }
    .background(Palette.canvas)
    .toolbar(.hidden, for: .navigationBar)
    .task(id: chatId.map { "\($0)-\(store.busy[$0] == true)" }) {
      guard let chatId else { return }
      if let p: PageData = try? await store.net.get("/api/chats/\(chatId)/page") { page = p }
      loaded = true
    }
  }
}

/// The transcript and the reply box, for a chat screen or the agent panel.
struct Conversation: View {
  let chatId: String?
  /// nil: the chat's own title, with tokens and cost beside it.
  let title: String?
  let empty: String?
  let onClose: (() -> Void)?
  /// A passage to ask about, put in the reply box ("Ask in chat" on a page).
  var quote: String?
  var onQuoteUsed: (() -> Void)?
  /// Over a view (see ViewChatsSheet), on its narrower bar.
  var over = false

  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var id: String?
  @State private var chat: ChatSummary?
  @State private var error: String?
  @State private var picking = false
  @State private var labelling = false

  var body: some View {
    let cid = id ?? chatId
    let items = cid.flatMap { store.items[$0] } ?? []
    let streaming = cid.flatMap { store.streaming[$0] } ?? [:]
    let approvals = store.approvals.filter { $0.chatId == cid }
    let busy = cid.flatMap { store.busy[$0] } ?? false
    let hear = heard(items, busy: busy)

    VStack(spacing: 0) {
      if let title {
        TopBar(title: title, sub: chat.map { $0.modelLabel }) {
          if let onClose {
            Button(action: onClose) { Image(systemName: "xmark").font(.system(size: 18)).foregroundStyle(Palette.ink3) }
              .accessibilityLabel("Close")
          }
        }
      } else {
        // Over a view the chat's name takes the room; its model is in the menu.
        TopBar(title: chat.map { over && $0.kind == "view" ? "Changes to this view" : $0.title } ?? (cid == nil ? "New chat" : ""),
               sub: over ? nil : chat.map(cost), onBack: router.back, backLabel: over ? "All chats" : "Back") {
          if let chat, let cid { menu(chat, cid) }
          if over { CloseOver() }
        }
      }
      if chat?.status == "done" {
        HStack(spacing: 10) {
          Image(systemName: "checkmark.circle").foregroundStyle(Palette.ink3)
          Text("Done\(chat?.outcome.map { " · \($0)" } ?? "")").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink3).lineLimit(2)
          Spacer()
          Button("Reopen") { Task { try? await store.net.fire("POST", "/api/chats/\(cid ?? "")/reopen"); await load() } }
            .font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.accent)
        }
        .padding(.horizontal, 22).padding(.vertical, 10)
        .background(Palette.tint)
      }
      if let parent = chat?.parent {
        Button { router.push(.chat(parent.id)) } label: {
          HStack(spacing: 10) {
            Image(systemName: "arrow.triangle.branch").foregroundStyle(Palette.ink3)
            Text("From \(parent.title)").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink3).lineLimit(1)
            Spacer()
            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.ink4)
          }
          .padding(.horizontal, 22).padding(.vertical, 10)
          .background(Palette.tint)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Started from \(parent.title)")
      }
      if title == nil, !over, let view = chat?.view { FromView(view: view) }
      ScrollViewReader { proxy in
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 18) {
            if let error { Dim(error).foregroundStyle(Palette.red) }
            if items.isEmpty && streaming.isEmpty, let empty {
              Text(empty).font(Fonts.body(16)).lineSpacing(5).foregroundStyle(Palette.ink3)
            }
            ForEach(group(items), id: \.id) { g in
              switch g {
              case let .one(item): ItemView(item: item, chatId: cid ?? "", title: chat?.title ?? "Reply", hear: hear.contains(item.id))
              case let .tools(list): ToolRun(tools: list)
              }
            }
            ForEach(streaming.sorted { $0.key < $1.key }, id: \.key) { _, text in MarkdownView(text: text) }
            ForEach(approvals) { ApprovalCard(approval: $0) }
            if busy && streaming.isEmpty {
              HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Working…").font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink4)
              }
            }
            Color.clear.frame(height: 1).id("end")
          }
          .padding(.horizontal, 22).padding(.vertical, 20)
        }
        .defaultScrollAnchor(.bottom)
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: items.count) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
        .onChange(of: streaming.values.map(\.count).reduce(0, +)) { proxy.scrollTo("end", anchor: .bottom) }
      }
      Composer(placeholder: "Reply", busy: busy, draft: "chat:\(cid ?? "new")", onSend: send,
               onStop: cid.map { c in { Task { await store.stop(c) } } }, quote: quote, onQuoteUsed: onQuoteUsed,
               chatId: cid)
        .padding(.horizontal, 12).padding(.top, 6).padding(.bottom, 8)
    }
    .background(title == nil && !over ? Palette.canvas : Palette.side)
    .environment(\.richChat, cid)
    .fileHost(cid)
    .toolbar(.hidden, for: .navigationBar)
    .task(id: "\(cid ?? "")-\(store.listVersion)") { await load() }
    .sheet(isPresented: $labelling) {
      if let auto = chat?.auto, let cid {
        AutoLabelSheet(auto: auto) { tier, wait in
          labelling = false
          Task {
            do { try await store.net.fire("POST", "/api/chats/\(cid)/auto-label", json: ChatSummary.AutoLabel(tier: tier, wait: wait)) }
            catch { self.error = error.localizedDescription }
            await load()
          }
        }
      }
    }
    .sheet(isPresented: $picking) {
      if let chat, let cid {
        ModelSheet(engine: chat.engine, model: chat.model, auto: chat.auto, onAuto: {
          picking = false
          Task {
            try? await store.net.fire("PATCH", "/api/chats/\(cid)", json: ["auto": true])
            await load()
          }
        }) { engine, model in
          picking = false
          Task {
            try? await store.net.fire("PATCH", "/api/chats/\(cid)", json: ["engine": engine, "model": model])
            await load()
          }
        }
      }
    }
  }

  private func menu(_ chat: ChatSummary, _ cid: String) -> some View {
    Menu {
      Button { picking = true } label: { Label("Model: \(chat.modelLabel)", systemImage: "cpu") }
      if chat.auto != nil {
        Button { labelling = true } label: { Label("Auto model: wrong choice", systemImage: "flag") }
      }
      Button { router.push(.files(chat: cid)) } label: { Label("Files", systemImage: "folder") }
      if let view = chat.view {
        // Its chats keep things in the view's notebook: a page couldn't be seen from the view.
        Button { Task { await openNotebook(view.id) } } label: { Label("Notebook", systemImage: "book") }
        Button {
          ask(cid, "Write up this chat in a note in this view's notebook: what we are doing, the decisions so far, the steps and what is left. Keep it current from now on.")
        } label: {
          Label("Make a note", systemImage: "doc.text")
          Text("In the notebook this view's chats share: the plan, decisions, steps, what's left.")
        }
      } else if chat.kind != "view" {
        // This menu only shows on a chat without a page.
        Button {
          ask(cid, "Start a page for this chat (page.md): what we are doing, the decisions so far, the steps and what is left. Keep it current from now on.")
        } label: {
          Label("Make a page", systemImage: "doc.text")
          Text("A living page of what matters here: the plan, decisions, steps, what's left.")
        }
      }
      Button {
        Task { if let e = await compactChat(store, cid) { error = e } }
      } label: {
        Label("Compact the conversation", systemImage: "arrow.down.right.and.arrow.up.left")
        Text("\(chat.fullness)Earlier messages become a summary; the transcript stays.")
      }
      if chat.status == "active" {
        Button {
          Task { try? await store.net.fire("POST", "/api/chats/\(cid)/done"); await load() }
        } label: { Label("Done with this chat", systemImage: "checkmark.circle") }
      } else {
        Button {
          Task { try? await store.net.fire("POST", "/api/chats/\(cid)/reopen"); await load() }
        } label: { Label("Reopen", systemImage: "arrow.uturn.backward") }
      }
    } label: {
      Image(systemName: "ellipsis").font(.system(size: 18, weight: .medium)).foregroundStyle(Palette.ink2)
        .frame(width: 36, height: 36).contentShape(.rect)
    }
    .accessibilityLabel("Chat options")
  }

  private func ask(_ cid: String, _ text: String) {
    Task { do { try await store.send(cid, text: text, files: []) } catch { self.error = error.localizedDescription } }
  }

  private func openNotebook(_ view: String) async {
    do {
      let v: ViewChats = try await store.net.get("/api/views/\(view)/chats")
      if let r = Router.note(v.note.id) { router.push(r) }
    } catch { self.error = error.localizedDescription }
  }

  private func load() async {
    guard let cid = id ?? chatId else { return }
    do {
      chat = try await store.loadChat(cid)
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func send(_ text: String, _ files: [String]) async throws {
    if let cid = id ?? chatId {
      try await store.send(cid, text: text, files: files)
    } else {
      id = try await store.newChat(text: text, files: files)
      await load()
    }
  }

  private func cost(_ c: ChatSummary) -> String {
    let t = c.usage.inputTokens + (c.usage.cacheReadTokens ?? 0) + (c.usage.cacheWriteTokens ?? 0)
    let tokens = t >= 1_000_000 ? String(format: "%.1fM", Double(t) / 1e6) : t >= 1000 ? "\(t / 1000)k" : "\(t)"
    let usd = c.usage.costUsd < 0.01 ? "under 1¢" : String(format: "$%.2f", c.usage.costUsd)
    // OpenCode doesn't report usage, so show just the model rather than "0 in".
    return t == 0 ? c.modelLabel : "\(c.modelLabel) · \(tokens) in · \(usd)"
  }

  private enum Group { case one(ChatItem), tools([ChatItem])
    var id: String { switch self { case let .one(i): i.id; case let .tools(l): "t-\(l.first?.id ?? "")" } }
  }

  /// Runs of tool calls fold into one line.
  private func group(_ items: [ChatItem]) -> [Group] {
    var out: [Group] = []
    for it in items {
      if it.role == "tool", case let .tools(list)? = out.last {
        out[out.count - 1] = .tools(list + [it])
      } else {
        out.append(it.role == "tool" ? .tools([it]) : .one(it))
      }
    }
    return out
  }
}

/// "claude-sonnet-5-5" → "Sonnet 5.5".
/// Compact a chat now: its earlier messages become a summary. The answer's error, if any.
@MainActor func compactChat(_ store: Store, _ chatId: String) async -> String? {
  do {
    try await store.net.fire("POST", "/api/chats/\(chatId)/compact")
    return nil
  } catch {
    return "Couldn't compact: \((error as? NetError)?.message ?? error.localizedDescription)"
  }
}

func short(_ model: String) -> String {
  // "gpt-6.2-sol@medium" → "GPT 6.2 Sol".
  if model.hasPrefix("gpt-") {
    let parts = (model.split(separator: "@").first.map(String.init) ?? model).split(separator: "-")
    if parts.count == 3 {
      return "GPT \(parts[1]) \(parts[2].prefix(1).uppercased())\(parts[2].dropFirst())"
    }
  }
  let bare = model.split(separator: "@").first.map(String.init) ?? model
  let last = bare.split(separator: "/").last.map(String.init) ?? bare
  let parts = last.replacingOccurrences(of: "claude-", with: "").split(separator: "-")
  guard let name = parts.first else { return model }
  let version = parts.dropFirst().prefix(2).joined(separator: ".")
  return "\(name.prefix(1).uppercased())\(name.dropFirst()) \(version)".trimmingCharacters(in: .whitespaces)
}

private struct ToolRun: View {
  let tools: [ChatItem]
  @State private var open = false
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(open ? tools : Array(tools.suffix(1))) { t in
        if let tool = t.tool {
          HStack(spacing: 8) {
            Circle().fill(tool.status == "failed" ? Palette.red : tool.status == "running" ? Palette.accent : Palette.ink4).frame(width: 6, height: 6)
            Text("\(tool.name) \(tool.title.split(separator: "/").suffix(2).joined(separator: "/"))")
              .font(Fonts.mono(12)).foregroundStyle(Palette.ink4).lineLimit(1)
          }
        }
      }
      if tools.count > 1 && !open {
        Button("\(tools.count) steps") { open = true }.font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4)
      }
    }
  }
}

private struct ItemView: View {
  let item: ChatItem
  let chatId: String
  /// What the player calls it, and whether it has a speaker.
  var title = "Reply"
  var hear = false
  @Environment(FileOpener.self) private var opener: FileOpener?

  var body: some View {
    switch item.role {
    case "user":
      HStack {
        Spacer(minLength: 48)
        VStack(alignment: .trailing, spacing: 6) {
          ForEach(item.files ?? [], id: \.self) { f in
            Button { if let p = f.path { opener?.open(chat: chatId, path: p) } } label: {
              Label(f.name, systemImage: f.mime.hasPrefix("image/") ? "photo" : "doc")
                .font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink2)
                .padding(.vertical, 7).padding(.horizontal, 10)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.rule))
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .disabled(f.path == nil)
          }
          if !item.text.isEmpty {
            Text(item.text).font(Fonts.body(16)).lineSpacing(4).foregroundStyle(Palette.ink)
              .padding(.vertical, 10).padding(.horizontal, 16)
              .background(Palette.tint, in: .rect(cornerRadius: 18))
              .textSelection(.enabled)
          }
        }
      }
    case "assistant":
      VStack(alignment: .leading, spacing: 4) {
        let source = ReadSource(key: item.id, title: title, link: "lifeos://chat/\(chatId)", text: item.text)
        MarkdownView(text: item.text).environment(\.readSource, source)
        if hear { ReadButton(source: source).padding(.leading, -7) }
      }
    case "error":
      Dim(item.text).foregroundStyle(Palette.red)
    default:
      Dim(item.text)
    }
  }
}

/// An agent asking before it acts: Allow, Always in this chat (not for writes), No.
struct ApprovalCard: View {
  let approval: Approval
  @Environment(Store.self) private var store
  @State private var sent = false
  @State private var error: String?

  var body: some View {
    if let ask = approval.secret {
      CardBox(hot: true) { SecretForm(approval: approval, ask: ask) }
    } else {
      plain
    }
  }

  private var plain: some View {
    CardBox(hot: true) {
      Text(approval.chatTitle).font(Fonts.ui(12, .bold)).tracking(1.2).foregroundStyle(Palette.ink4).textCase(.uppercase)
      Text(approval.action).font(Fonts.medium(16)).foregroundStyle(Palette.ink)
      if let reason = approval.reason { Text(reason).font(Fonts.body(14)).lineSpacing(4).foregroundStyle(Palette.ink2) }
      Text(approval.input).font(Fonts.mono(12)).foregroundStyle(Palette.ink3).lineLimit(6)
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface, in: .rect(cornerRadius: 8))
      if let error { Dim(error).foregroundStyle(Palette.red) }
      HStack(spacing: 8) {
        Pill(label: "Allow", small: true) { decide("once") }
        if !approval.write { Pill(label: "Always in this chat", kind: .soft, small: true) { decide("chat") } }
        Pill(label: "No", kind: .plain, small: true) { decide("no") }
        Spacer(minLength: 0)
      }
      .disabled(sent)
      .opacity(sent ? 0.5 : 1)
      .padding(.top, 4)
    }
  }

  private func decide(_ d: String) {
    sent = true
    Task {
      do { try await store.decide(approval, d) } catch { self.error = error.localizedDescription; sent = false }
    }
  }
}

/// Pick the engine and model for a chat (as the web's chat menu does).
/// "Auto model: wrong choice": the level this chat needs and whether Auto should wait; re-routes the chat now.
struct AutoLabelSheet: View {
  let auto: ChatSummary.AutoRoute
  let onSave: (Int, Bool) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var tier = 2
  @State private var wait = false
  @State private var ready = false

  static let levels: [(Int, String, String)] = [
    (1, "Quick", "Lookups, short answers (Sonnet, GPT 6.1 Terra)"),
    (2, "Normal", "Most chats (Sonnet 5.5, GPT 6.2 Sol)"),
    (3, "Hard", "Real reasoning, specced work (Opus 5.5, GPT 6.3 Astra low)"),
    (4, "Hardest", "Broad or loose work, costly system-wide changes (Opus high, Astra)"),
  ]

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        Text("Auto model: wrong choice").font(Fonts.medium(18)).foregroundStyle(Palette.ink)
        Text("What this chat needs. It changes the model now and is saved to tune Auto.")
          .font(Fonts.body(14)).foregroundStyle(Palette.ink3)
        ForEach(Self.levels, id: \.0) { level in
          let on = tier == level.0
          Button { tier = level.0 } label: {
            HStack(spacing: 12) {
              Image(systemName: on ? "largecircle.fill.circle" : "circle")
                .font(.system(size: 20)).foregroundStyle(on ? Palette.accent : Palette.ink3)
              VStack(alignment: .leading, spacing: 2) {
                Text("\(level.0) · \(level.1)").font(Fonts.body(16)).foregroundStyle(Palette.ink)
                Text(level.2).font(Fonts.body(13)).foregroundStyle(Palette.ink3)
              }
              Spacer(minLength: 0)
            }
            .padding(10)
            .background(on ? Palette.tint : .clear, in: .rect(cornerRadius: 12))
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("\(level.0) \(level.1)")
          .accessibilityAddTraits(on ? .isSelected : [])
        }
        ToggleRow(title: "Wait", about: "More is coming: Auto decides again from your next message. Until then it runs this level, at most Normal.", on: wait) { wait = $0 }
        HStack(spacing: 10) {
          Button("Save") { onSave(tier, wait) }
            .font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.onAccent)
            .padding(.horizontal, 20).padding(.vertical, 10)
            .background(Palette.accent, in: Capsule())
          Button("Cancel") { dismiss() }
            .font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.ink2)
        }
        .padding(.top, 4)
      }
      .padding(22)
    }
    .background(Palette.surface)
    .presentationDetents([.large])
    .onAppear {
      guard !ready else { return }
      ready = true
      tier = auto.label?.tier ?? auto.tier ?? 2
      wait = auto.label?.wait ?? !auto.decided
    }
  }
}

struct ModelSheet: View {
  let engine: String
  let model: String
  var note = "Switching engine hands the chat over with its transcript."
  /// Auto routing is on: shown checked at the top, with why it picked this model.
  var auto: ChatSummary.AutoRoute?
  var autoOn = false
  var onAuto: (() -> Void)?
  let onPick: (String, String) -> Void
  @Environment(Store.self) private var store
  @State private var models: [String: [Option]] = [:]

  struct Option: Decodable, Hashable { let id: String; let label: String }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        if let onAuto {
          let on = auto != nil || autoOn
          VStack(alignment: .leading, spacing: 2) {
            Button { onAuto() } label: {
              HStack {
                Text("Auto").font(Fonts.body(16)).foregroundStyle(on ? Palette.accent : Palette.ink)
                Spacer()
                if on { Image(systemName: "checkmark").foregroundStyle(Palette.accent) }
              }
              .padding(.vertical, 11)
              .contentShape(.rect)
            }
            .buttonStyle(.plain)
            Dim(auto?.reason.map { "Now \($0)." } ?? "Picks the model and effort for the work, on whichever subscription has more left.")
          }
        }
        ForEach([("claude", "Claude"), ("codex", "ChatGPT (Codex)"), ("opencode", "OpenCode Go (free models)")], id: \.0) { e, name in
          VStack(alignment: .leading, spacing: 0) {
            Text(name.uppercased()).font(Fonts.ui(12, .semibold)).tracking(1.2).foregroundStyle(Palette.ink3)
              .padding(.bottom, 4)
            ForEach(models[e] ?? [], id: \.id) { m in
              let on = auto == nil && !autoOn && engine == e && model.split(separator: "@").first.map(String.init) == m.id
              Button { onPick(e, m.id) } label: {
                HStack {
                  Text(m.label).font(Fonts.body(16)).foregroundStyle(on ? Palette.accent : Palette.ink)
                  Spacer()
                  if on { Image(systemName: "checkmark").foregroundStyle(Palette.accent) }
                }
                .padding(.vertical, 11)
                .contentShape(.rect)
              }
              .buttonStyle(.plain)
            }
          }
        }
        if models.isEmpty { Dim("Loading models…") }
        Dim(note)
      }
      .padding(22)
    }
    .background(Palette.surface)
    .presentationDetents([.medium, .large])
    .task { models = (try? await store.net.get("/api/models")) ?? [:] }
  }
}
