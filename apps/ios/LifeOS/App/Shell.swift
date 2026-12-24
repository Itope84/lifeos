import Observation
import SwiftUI
import WidgetKit

/// What the round Chat button opens: today's agent on most pages, a topic's own chat beside its page.
@MainActor @Observable
final class Panel {
  /// "home" or a chat id; nil hides the button.
  var chat: String? = "home"
  var open = false
  /// The search box, open on everything or on what the page it was opened from lists; nil is shut.
  var search: SearchIn?
  /// A passage from a page to ask about ("Ask in chat"); cleared when the panel closes.
  var quote: String?
}

/// The bottom nav (Home, Chats, Views, Learn, Notebooks) and the Chat button, as on the web. Search is at the top of Home, Chats and Notebooks.
struct RootView: View {
  @Environment(Session.self) private var session
  @Environment(\.scenePhase) private var phase
  @State private var store: Store?
  @State private var router = Router()
  @State private var panel = Panel()
  @State private var keyboard = false

  var body: some View {
    Group {
      if let store {
        @Bindable var r = router
        // The nav sits below the tabs rather than as a safe-area inset: an inset on the TabView didn't reach
        // pushed screens, so a chat's reply box slid under it. Hidden while typing.
        VStack(spacing: 0) {
          TabView(selection: $r.tab) {
            Tab(value: AppTab.home) { NavigationStack(path: $r.home) { HomeView() }.toolbar(.hidden, for: .tabBar) }
            Tab(value: AppTab.chats) { NavigationStack(path: $r.chats) { ChatsView() }.toolbar(.hidden, for: .tabBar) }
            Tab(value: AppTab.views) { NavigationStack(path: $r.views) { ViewsView() }.toolbar(.hidden, for: .tabBar) }
            Tab(value: AppTab.learn) { NavigationStack(path: $r.learn) { LearnView() }.toolbar(.hidden, for: .tabBar) }
            Tab(value: AppTab.notebooks) {
              NavigationStack(path: $r.notebooks) { NotebooksView() }.toolbar(.hidden, for: .tabBar)
            }
          }
          if !keyboard {
            ReadingBar { router.open($0) }
            BottomNav()
          }
        }
        .overlay(alignment: .bottomTrailing) {
          // Home, and pages that have a chat (a chat's page or lesson, a note); not lists or Settings.
          // "home" only on Home: a chat opened as the app starts can appear before Home does, which then set it.
          if let chat = panel.chat, chat != "home" || router.tab == .home, !keyboard {
            ChatFab { panel.open = true }
              .padding(.trailing, 18)
              .padding(.bottom, Reader.shared.source == nil ? 86 : 86 + 58)
          }
        }
        .animation(.snappy(duration: 0.25), value: Reader.shared.source == nil)
        .sheet(isPresented: Binding(get: { panel.open }, set: { panel.open = $0 })) { AgentPanel() }
        .sheet(item: Binding(get: { panel.search }, set: { panel.search = $0 })) { SearchSheet(place: $0) }
        .environment(store)
        .environment(router)
        .environment(panel)
        .onOpenURL { if $0.host() != "enrol" { router.open($0) } }
        #if DEBUG
        // Checks open a screen at launch without iOS's "Open in LifeOS?" prompt (scripts, the simulator).
        .task {
          if let s = ProcessInfo.processInfo.environment["LIFEOS_OPEN"], let u = URL(string: s) { router.open(u) }
        }
        #endif
        .task(id: router.wantedView) {
          guard let id = router.wantedView else { return }
          // One thing over the app at a time: whatever's open goes first.
          if panel.open || panel.search != nil || (router.view != nil && router.view?.id != id) {
            panel.open = false
            panel.search = nil
            router.view = nil
            try? await Task.sleep(for: .milliseconds(650))
          }
          router.view = .init(id: id)
          router.wantedView = nil
        }
        .onChange(of: router.ask) {
          panel.chat = "home"
          Dictation.autostart = true
          panel.open = true
        }
        .task { await store.run() }
        .task { await AppDelegate.start() }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboard = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboard = false }
      } else {
        Palette.canvas
      }
    }
    .background(Palette.canvas)
    .onAppear {
      if store == nil { store = Store(session: session) }
      AppDelegate.session = session
      AppDelegate.router = router
      if let url = AppDelegate.pendingOpen { AppDelegate.pendingOpen = nil; router.open(url) }
    }
    // In the background the live link closes, so the server notifies instead.
    .onChange(of: phase) { _, p in
      store?.active = p == .active
      // The widgets show what the app last saw: refresh them as the app comes and goes.
      if p != .inactive { WidgetCenter.shared.reloadAllTimelines() }
      // Home or out: pick the address that answers before the live link reconnects.
      if p == .active {
        Task {
          await session.net.probe()
          await PhoneAlarms.refresh(session.net)
        }
        PhoneLocation.shared.start()
      }
    }
    .task {
      await session.net.probe()
      await PhoneAlarms.refresh(session.net)
    }
  }
}

/// Sets which chat the Chat button opens while a screen is showing.
struct PanelChat: ViewModifier {
  let chat: String?
  @Environment(Panel.self) private var panel
  @Environment(Router.self) private var router
  func body(content: Content) -> some View {
    // Over a view there's no Chat button, and the screen under it keeps its own.
    content.onAppear { if router.overView == nil { panel.chat = chat } }
  }
}

extension View {
  func panelChat(_ chat: String?) -> some View { modifier(PanelChat(chat: chat)) }
}

private struct BottomNav: View {
  @Environment(Router.self) private var router
  @Environment(Store.self) private var store
  @Environment(Panel.self) private var panel

  private let tabs: [(AppTab, String, String, String)] = [
    (.home, "Home", "house.fill", "house"),
    (.chats, "Chats", "bubble.left.and.bubble.right.fill", "bubble.left.and.bubble.right"),
    (.views, "Views", "square.grid.2x2.fill", "square.grid.2x2"),
    (.learn, "Learn", "graduationcap.fill", "graduationcap"),
    (.notebooks, "Notebooks", "book.fill", "book"),
  ]

  var body: some View {
    HStack(spacing: 0) {
      ForEach(tabs, id: \.0) { tab, label, on, off in
        let active = router.tab == tab
        Button {
          if active { router.popToRoot(tab) } else { router.tab = tab }
        } label: {
          item(label: label, icon: active ? on : off, active: active, badge: tab == .home && !store.approvals.isEmpty)
        }
        .buttonStyle(.plain)
      }
    }
    .padding(.top, 8)
    .padding(.bottom, 2)
    .background(Palette.canvas)
    .overlay(alignment: .top) { Rectangle().fill(Palette.rule).frame(height: 1) }
  }

  private func item(label: String, icon: String, active: Bool, badge: Bool) -> some View {
    VStack(spacing: 3) {
      Image(systemName: icon)
        .font(.system(size: 18, weight: .regular))
        .foregroundStyle(active ? Palette.ink : Palette.ink3)
        .frame(width: 52, height: 30)
        .background(active ? Palette.select : .clear, in: .capsule)
        .overlay(alignment: .topTrailing) {
          if badge { Circle().fill(Palette.accent).frame(width: 8, height: 8).padding(.top, 3).padding(.trailing, 12) }
        }
      Text(label).font(Fonts.ui(11)).foregroundStyle(active ? Palette.ink : Palette.ink3)
    }
    .frame(maxWidth: .infinity)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityLabel(label)
    .accessibilityAddTraits(active ? .isSelected : [])
  }
}

/// The page's agent: a pill that says Chat, so it's clear what it opens.
private struct ChatFab: View {
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 8) {
        Image(systemName: "ellipsis.bubble").font(.system(size: 18))
        Text("Chat").font(Fonts.medium(16))
      }
      .foregroundStyle(Palette.onAccent)
      .padding(.horizontal, 20)
      .frame(height: 52)
      .background(Palette.accent, in: .capsule)
      .shadow(color: .black.opacity(0.18), radius: 7, y: 4)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Chat")
  }
}

/// Today's agent (or the page's own chat) in a sheet.
private struct AgentPanel: View {
  @Environment(Panel.self) private var panel
  @Environment(Store.self) private var store
  @State private var id: String?

  var body: some View {
    VStack(spacing: 0) {
      NavigationStack {
        Group {
          if let id {
            Conversation(chatId: id, title: "Agent", empty: panel.chat == "home"
              ? "This is your Today agent. It writes the briefing, keeps your tasks, and answers questions about your day."
              : "Ask about this page, or ask for the next one.", onClose: { panel.open = false }, quote: panel.quote,
              onQuoteUsed: { panel.quote = nil })
          } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Palette.side)
          }
        }
      }
      ReadingBar()
    }
    .background(Palette.side)
    .animation(.snappy(duration: 0.25), value: Reader.shared.source == nil)
    .presentationDragIndicator(.visible)
    .onDisappear { panel.quote = nil }
    .task {
      if panel.chat == "home" {
        struct H: Decodable { let homeChatId: String }
        id = (try? await store.net.get("/api/home", as: H.self))?.homeChatId
      } else {
        id = panel.chat
      }
    }
  }
}
