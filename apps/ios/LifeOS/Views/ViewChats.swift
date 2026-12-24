import SwiftUI

/// A view's chats and their notebook, over it: write to start another chat, or pick one up. A button in the view opens
/// straight onto its own. Everything opened from here stays here, so closing it is always back at the view.
struct ViewChatsSheet: View {
  let host: ViewHost
  /// The sheet's own stack; the list is under whatever it starts on.
  @State private var over: Router
  @State private var size: PresentationDetent
  @Environment(Store.self) private var store
  @State private var all: ViewChats?
  @State private var error: String?

  /// `leave`: close the sheet, and (with a link) go there, out of the view.
  init(host: ViewHost, start: Route?, leave: @escaping (URL?) -> Void) {
    self.host = host
    _over = State(initialValue: Router(overView: host.id, start: start, leave: leave))
    if case .note = start { _size = State(initialValue: .large) } else { _size = State(initialValue: .medium) }
  }

  var body: some View {
    @Bindable var o = over
    VStack(spacing: 0) {
      NavigationStack(path: $o.over) {
        list.toolbar(.hidden, for: .navigationBar).destinations()
      }
      ReadingBar { over.open($0) }
    }
    .environment(over)
    // Reading wants the room: up once something is opened. With a stack inside, a sheet doesn't follow its own
    // selection, so the sheet itself is asked.
    .onChange(of: over.over.count) { was, n in if was == 0, n > 0 { Self.rise() } }
    .background(Palette.side)
    .presentationDetents([.medium, .large], selection: $size)
    .presentationDragIndicator(.visible)
  }

  private var list: some View {
    VStack(spacing: 0) {
      TopBar(title: "Chats") {
        CloseOver()
      }
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          if let error, all == nil { Text(error).font(Fonts.body(16)).foregroundStyle(Palette.red).padding(.top, 20) }
          if let all {
            notebook(all.note)
            if all.chats.isEmpty {
              Text("Ask about this view or what\u{2019}s in it. Each chat stands alone, so start another for another subject.")
                .font(Fonts.body(16)).lineSpacing(5).foregroundStyle(Palette.ink3).padding(.vertical, 20)
            }
            ForEach(all.chats) { t in row(t, t.title) }
            if let main = all.main {
              row(main, "Changes to this view", icon: "wand.and.sparkles").padding(.top, all.chats.isEmpty ? 0 : 14)
            }
          }
        }
        .padding(.horizontal, 22)
      }
      .scrollDismissesKeyboard(.interactively)
      Composer(placeholder: "Start a chat", draft: "view-chats:\(host.id)") { text, files in
        let r = try await host.say(text, files: files)
        if let c = r.chatId { over.push(.chat(c)) }
      }
      .padding(.horizontal, 12).padding(.top, 6).padding(.bottom, 8)
    }
    .task(id: "\(store.viewsVersion)-\(store.listVersion)-\(store.notebooksVersion)") {
      do { all = try await store.net.get("/api/views/\(host.id)/chats"); error = nil } catch { self.error = error.localizedDescription }
    }
  }

  private static func rise() {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    var top = scene?.keyWindow?.rootViewController
    while let next = top?.presentedViewController { top = next }
    guard let sheet = top?.sheetPresentationController else { return }
    sheet.animateChanges { sheet.selectedDetentIdentifier = .large }
  }

  private func notebook(_ n: ViewChats.Note) -> some View {
    Button {
      guard let r = Router.note(n.id) else { return }
      over.push(r)
    } label: {
      HStack(spacing: 12) {
        Image(systemName: "book").font(.system(size: 16)).foregroundStyle(Palette.ink3)
        VStack(alignment: .leading, spacing: 3) {
          Text("Notebook").font(Fonts.ui(16)).foregroundStyle(Palette.ink)
          Text(n.updatedAt == nil ? "Nothing in it yet" : n.notes == 0 ? n.title : "\(n.title) · \(n.notes) note\(n.notes == 1 ? "" : "s")")
            .font(Fonts.body(14)).foregroundStyle(Palette.ink4).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if let at = n.updatedAt { Dim(ago(at)) }
      }
      .padding(.vertical, 10).frame(minHeight: 60)
      .contentShape(Rectangle())
      .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("viewNotebook")
  }

  private func row(_ t: ViewThread, _ title: String, icon: String? = nil) -> some View {
    let busy = store.busy[t.id] ?? t.busy
    return Button {
      // It opens whatever the server answers: what's on the screen is only a help.
      Task {
        await host.saw(t.id)
        over.push(.chat(t.id))
      }
    } label: {
      HStack(spacing: 12) {
        if let icon { Image(systemName: icon).font(.system(size: 16)).foregroundStyle(Palette.ink3) }
        VStack(alignment: .leading, spacing: 3) {
          Text(title).font(Fonts.ui(16)).foregroundStyle(Palette.ink).lineLimit(1)
          if busy || t.last != nil {
            Text(busy ? "Working…" : t.last ?? "").font(Fonts.body(14)).foregroundStyle(Palette.ink4).lineLimit(1)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if busy { ProgressView().controlSize(.small) } else { Dim(ago(t.updatedAt)) }
      }
      .padding(.vertical, 10).frame(minHeight: 60)
      .contentShape(Rectangle())
      .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("viewThread")
  }
}

/// Closes what's over a view.
struct CloseOver: View {
  @Environment(Router.self) private var router
  var body: some View {
    Button(action: router.close) { Image(systemName: "xmark").font(.system(size: 18)).foregroundStyle(Palette.ink3) }
      .accessibilityLabel("Close")
  }
}

/// A chat over a view: its conversation, whatever else it has.
struct OverChat: View {
  let id: String
  var body: some View {
    Conversation(chatId: id, title: nil, empty: "Say what you need. This chat has the details from the view.", onClose: nil, over: true)
  }
}

/// On a chat that was opened from a view: the way back to it.
struct FromView: View {
  let view: ChatSummary.ViewLink
  @Environment(Router.self) private var router
  var body: some View {
    Button { router.open(URL(string: "lifeos://view/\(view.id)")!) } label: {
      HStack(spacing: 10) {
        Image(systemName: "square.grid.2x2").foregroundStyle(Palette.ink3)
        Text("From \(view.name)").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink3).lineLimit(1)
        Spacer()
        Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.ink4)
      }
      .padding(.horizontal, 22).padding(.vertical, 10)
      .background(Palette.tint)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("From the view \(view.name)")
    .accessibilityIdentifier("fromView")
  }
}
