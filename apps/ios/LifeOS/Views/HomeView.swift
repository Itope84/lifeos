import SwiftUI

struct HomeData: Decodable {
  var board: HomeBoard?
  var tasks: [TaskItem]
  var building: Bool
  var homeChatId: String
}

struct Weather: Decodable {
  struct Now: Decodable { var temp: Double; var sky: String }
  struct Today: Decodable { var min: Double; var max: Double; var rain: Int }
  var now: Now?
  var today: Today?
}

/// Home, as on the web: greeting, weather, the brief, the big composer, then waiting, today, next, worth knowing.
struct HomeView: View {
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(Panel.self) private var panel
  @State private var home: HomeData?
  @State private var weather: Weather?
  @State private var error: String?

  var body: some View {
    let board = home?.board
    let tasks = Dictionary((home?.tasks ?? []).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    let onBoard = Set((board.map { $0.needsYou + $0.pickUpNext } ?? []).compactMap(\.taskId))
    let next = (board?.pickUpNext ?? []) + (home?.tasks ?? []).filter { !onBoard.contains($0.id) }
      .map { HomeItem(text: $0.text, due: $0.due, taskId: $0.id) }
    let waiting = store.approvals.count + (board?.needsYou.count ?? 0)

    Screen {
      TopBar(title: "Home", sub: Date.now.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).locale(Locale(identifier: "en_GB")))) {
        HStack(spacing: 18) {
          SearchButton(place: .all)
          Button { router.push(.files(chat: nil)) } label: { Image(systemName: "folder").font(.system(size: 18)).foregroundStyle(Palette.ink3) }
            .accessibilityLabel("Files")
          Button { router.push(.settings) } label: { Image(systemName: "gearshape").font(.system(size: 18)).foregroundStyle(Palette.ink3) }
            .accessibilityLabel("Settings")
        }
      }
    } content: {
      VStack(alignment: .leading, spacing: 10) {
        TitleText(greeting())
        if let w = weather, let now = w.now, let t = w.today {
          Text("\(Int(now.temp.rounded()))° \(now.sky) · \(Int(t.min.rounded()))–\(Int(t.max.rounded()))°\(t.rain >= 40 ? " · \(t.rain)% chance of rain" : "")")
            .font(Fonts.body(14)).foregroundStyle(Palette.ink4)
        }
        Text(board?.headline ?? (home?.building == true ? "Putting today together…" : "Your briefing is written each morning at about 3."))
          .font(Fonts.body(17)).lineSpacing(6).foregroundStyle(Palette.ink3)
          .fixedSize(horizontal: false, vertical: true)
      }
      .padding(.top, 8)

      Composer(
        placeholder: "Capture a thought, start a chat, or ask anything…", sendLabel: "Ask", big: true,
        actions: [
          ComposerAction(label: "Add task", icon: "list.bullet") { text in
            struct B: Encodable { let text: String }
            try await store.net.fire("POST", "/api/tasks", json: B(text: text))
            await load()
          },
          ComposerAction(label: "Learn", icon: "graduationcap") { text in
            let id = try await store.newChat(text: learnPrompt(text), kind: "learn")
            router.push(.chat(id))
          },
          ComposerAction(label: "New chat", icon: "plus") { text in
            let id = try await store.newChat(text: text)
            router.push(.chat(id))
          },
        ],
        draft: "home"
      ) { text, files in
        struct B: Encodable { let text: String; let files: [String] }
        try await store.net.fire("POST", "/api/home/ask", json: B(text: text, files: files))
        panel.chat = "home"
        panel.open = true
      }

      if let error { Dim(error).foregroundStyle(Palette.red) }

      if waiting > 0 {
        SectionBlock("Waiting on you", count: waiting) {
          ForEach(store.approvals) { ApprovalCard(approval: $0) }
          ForEach(Array((board?.needsYou ?? []).enumerated()), id: \.offset) { n, i in
            ItemCard(item: i, hot: store.approvals.isEmpty && n == 0, task: i.taskId.flatMap { tasks[$0] }, tick: tick, dismiss: dismiss)
          }
        }
      }
      if let today = board?.today, !today.isEmpty {
        SectionBlock("Today") {
          VStack(alignment: .leading, spacing: 22) {
            ForEach(Array(today.enumerated()), id: \.offset) { _, i in
              Button { if let c = i.chatId { router.push(.chat(c)) } } label: {
                HStack(alignment: .top, spacing: 24) {
                  Text(i.time ?? "").font(Fonts.mono(14)).foregroundStyle(Palette.ink3).frame(width: 56, alignment: .leading).padding(.top, 3)
                  VStack(alignment: .leading, spacing: 4) {
                    Text(i.text).font(Fonts.medium(16)).foregroundStyle(Palette.ink)
                    if let d = i.detail { Text(d).font(Fonts.body(14)).lineSpacing(4).foregroundStyle(Palette.ink3) }
                    if i.chatId != nil { Text("Open").font(Fonts.ui(15, .regular)).foregroundStyle(Palette.link).padding(.top, 4) }
                  }
                  .multilineTextAlignment(.leading)
                }
              }
              .buttonStyle(.plain)
              .disabled(i.chatId == nil)
            }
          }
        }
      }
      if !next.isEmpty {
        SectionBlock("Pick up next") {
          ForEach(Array(next.enumerated()), id: \.offset) { n, i in
            ItemCard(item: i, hot: n == 0 && i.taskId != nil, task: i.taskId.flatMap { tasks[$0] }, tick: tick, dismiss: dismiss)
          }
        }
      }
      if let worth = board?.worthKnowing, !worth.isEmpty {
        SectionBlock("Worth knowing") {
          VStack(alignment: .leading, spacing: 14) {
            ForEach(Array(worth.enumerated()), id: \.offset) { _, i in
              VStack(alignment: .leading, spacing: 2) {
                Text(i.text).font(Fonts.medium(16)).foregroundStyle(Palette.ink)
                if let d = i.detail { Text(d).font(Fonts.body(14)).lineSpacing(4).foregroundStyle(Palette.ink3) }
              }
            }
          }
        }
      }
      HStack(spacing: 12) {
        Dim(home?.building == true ? "Rebuilding Home…" : board.map { "Built \(ago($0.builtAt)) ago" } ?? "")
        Spacer()
        if home?.building == false {
          Pill(label: "Rebuild now", kind: .plain, small: true) {
            Task { try? await store.net.fire("POST", "/api/home/rebuild"); await load() }
          }
        }
      }
    }
    .destinations()
    .panelChat("home")
    .refreshable { await load() }
    .task(id: store.homeVersion) { await load() }
    .task { weather = try? await store.net.get("/api/weather") }
  }

  private func load() async {
    do {
      home = try await store.net.get("/api/home")
      error = nil
    } catch {
      #if DEBUG
        print("Home failed: \(error)")
      #endif
      self.error = error.localizedDescription
    }
  }

  private func tick(_ t: TaskItem) {
    struct Body: Encodable { let done: Bool }
    Task {
      try? await store.net.fire("PATCH", "/api/tasks/\(t.id)", json: Body(done: !t.done))
      await load()
    }
  }

  private func dismiss(_ i: HomeItem) {
    struct Body: Encodable { let text: String }
    Task {
      try? await store.net.fire("POST", "/api/home/dismiss", json: Body(text: i.text))
      await load()
    }
  }

  private func greeting() -> String {
    let h = Calendar.current.component(.hour, from: .now)
    return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"
  }
}

/// The prompt that turns a Learn ask into a topic (apps/app/src/lib/chats.ts).
func learnPrompt(_ text: String) -> String {
  "\(text)\n\nThis is a new Learn topic. Ask me one or two short questions about what I already know and why I want this, then build page.md: one lesson if this fits a sitting, or, for a long subject, a course (intro, outline of chapters, Chapter 1 only)."
}

/// A task (tick, due, who it's from, dismiss) or a chat (open).
private struct ItemCard: View {
  let item: HomeItem
  var hot = false
  let task: TaskItem?
  let tick: (TaskItem) -> Void
  let dismiss: (HomeItem) -> Void
  @Environment(Router.self) private var router

  var body: some View {
    let work = task == nil && item.chatId != nil
    // Only a work item is a button: a Button wrapping the tick and dismiss buttons swallows
    // their taps (its action is a no-op for task items), so task items render the card directly.
    if work {
      Button { if let c = item.chatId { router.push(.chat(c)) } } label: { card }
        .buttonStyle(.plain)
    } else {
      card
    }
  }

  private var card: some View {
    let work = task == nil && item.chatId != nil
    return CardBox(hot: hot, mute: work) {
      HStack(alignment: .top, spacing: 12) {
        if let task { CheckBox(on: task.done) { tick(task) }.padding(.top, 2) }
        // Not a saved task: ticking it clears it from Home, same as on the web.
        else if !work { CheckBox(on: false) { dismiss(item) }.padding(.top, 2) }
        VStack(alignment: .leading, spacing: 6) {
          (Text(item.text).font(Fonts.medium(16)).foregroundStyle(work ? Palette.ink2 : Palette.ink)
            + Text(item.due.map { "  \(dueLabel($0))" } ?? "").font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink4))
            .strikethrough(task?.done == true)
            .lineSpacing(4)
          if item.from != nil || item.detail != nil {
            (Text(item.from.map { "\($0). " } ?? "").foregroundStyle(Palette.ink2) + Text(item.detail ?? "").foregroundStyle(Palette.ink3))
              .font(Fonts.body(14)).lineSpacing(4)
          }
        }
        .multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        if work {
          Text("Open").font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.ink3).padding(.top, 3)
        } else {
          Button { dismiss(item) } label: { Image(systemName: "xmark").font(.system(size: 15)).foregroundStyle(Palette.ink4) }
            .buttonStyle(.plain)
            .accessibilityLabel("Dismiss")
        }
      }
    }
  }

  /// "2026-12-07" → "Mon 7 Dec"; anything else as written.
  private func dueLabel(_ due: String) -> String {
    let f = DateFormatter()
    f.dateFormat = "yyyy-MM-dd"
    guard due.count == 10, let d = f.date(from: due) else { return due }
    return d.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).locale(Locale(identifier: "en_GB")))
  }
}
