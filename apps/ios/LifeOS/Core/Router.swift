import Observation
import SwiftUI

enum AppTab: Hashable { case home, chats, views, learn, notebooks }

/// Somewhere a stack can push to.
enum Route: Hashable {
  /// A chat; with a page (a Learn lesson) the page is the screen and the conversation sits behind Chat.
  case chat(String)
  case newChat
  case note(scope: String, slug: String)
  case settings
  /// The files gallery; with a chat, that chat's files.
  case files(chat: String?)
  /// A settings page: device, models, briefing, apps, browsers, notebooks, people, ops.
  case settingsPage(String)
  /// One of the web app's pages in a web view (Ops).
  case web(title: String, path: String)
  /// The agents' Chrome on the Mac, live; `open` opens that site in a new tab first.
  case macBrowser(open: String?)
}

/// Which tab is showing and what's pushed on each. Links (`lifeos://chat/<id>`, `lifeos://learn`, …) from
/// notifications, widgets and Siri land here.
@MainActor @Observable
final class Router {
  var tab: AppTab = .home
  var home = NavigationPath()
  var chats = NavigationPath()
  var views = NavigationPath()
  var learn = NavigationPath()
  var notebooks = NavigationPath()
  /// Bumped by `lifeos://ask` (the Ask widget): Home's chat opens, listening.
  var ask = 0

  /// A note just made ("private/x"): it opens in its text, ready to write.
  @ObservationIgnored var writing: String?

  /// The view that's open, over everything.
  struct OpenView: Identifiable, Hashable { let id: String }
  var view: OpenView?
  /// A view asked for by a link; the shell clears anything in the way, then shows it.
  var wantedView: String?

  func popToRoot(_ t: AppTab) {
    switch t {
    case .home: home = NavigationPath()
    case .chats: chats = NavigationPath()
    case .views: views = NavigationPath()
    case .learn: learn = NavigationPath()
    case .notebooks: notebooks = NavigationPath()
    }
  }

  /// Set on the router of a sheet over a view: chats, notes and files push onto the sheet's own stack, so the view
  /// stays under them. Anything else leaves through `leave` (nil: only close the sheet).
  @ObservationIgnored let overView: String?
  @ObservationIgnored private let leave: (URL?) -> Void
  var over = NavigationPath()

  init(overView: String? = nil, start: Route? = nil, leave: @escaping (URL?) -> Void = { _ in }) {
    self.overView = overView
    self.leave = leave
    if let start { over.append(start) }
  }

  func close() { leave(nil) }

  /// Push onto the current tab's stack.
  func push(_ r: Route) {
    if overView != nil { over.append(r); return }
    switch tab {
    case .home: home.append(r)
    case .chats: chats.append(r)
    case .views: views.append(r)
    case .learn: learn.append(r)
    case .notebooks: notebooks.append(r)
    }
  }

  func back() {
    if overView != nil { if over.isEmpty { close() } else { over.removeLast() }; return }
    switch tab {
    case .home: if !home.isEmpty { home.removeLast() }
    case .chats: if !chats.isEmpty { chats.removeLast() }
    case .views: if !views.isEmpty { views.removeLast() }
    case .learn: if !learn.isEmpty { learn.removeLast() }
    case .notebooks: if !notebooks.isEmpty { notebooks.removeLast() }
    }
  }

  /// Show a tab with only this on it. The stack is replaced in one go, and only once its tab is up: a stack given
  /// something to show before it was ever drawn could come up blank.
  private func show(_ t: AppTab, _ r: Route) {
    let there = tab == t && view == nil
    tab = t
    let put = {
      switch t {
      case .home: self.home = NavigationPath([r])
      case .chats: self.chats = NavigationPath([r])
      case .views: self.views = NavigationPath([r])
      case .learn: self.learn = NavigationPath([r])
      case .notebooks: self.notebooks = NavigationPath([r])
      }
    }
    if there { put(); return }
    popToRoot(t)
    Task { try? await Task.sleep(for: .milliseconds(60)); if self.tab == t { put() } }
  }

  /// "mine/garden", "mine/garden~tools" or "mine/garden/tools" → the note.
  static func note(_ id: String) -> Route? {
    let p = id.split(separator: "/").map(String.init)
    guard p.count == 2 || p.count == 3 else { return nil }
    return .note(scope: p[0], slug: p.dropFirst().joined(separator: "~"))
  }

  func openNote(_ id: String) {
    guard let r = Self.note(id) else { return }
    if overView != nil { push(r) } else { show(.notebooks, r) }
  }

  func open(_ url: URL) {
    guard url.scheme == "lifeos" else { return }
    let parts = [url.host() ?? ""] + url.pathComponents.filter { $0 != "/" }
    if let overView {
      switch parts.first {
      case "note": openNote(parts.dropFirst().joined(separator: "/"))
      case "chat" where parts.count > 1: push(.chat(parts[1]))
      case "view" where parts.count > 1 && parts[1] == overView: close()
      default: leave(url)
      }
      return
    }
    if parts.first == "view", parts.count > 1 {
      tab = .views
      views = NavigationPath()
      wantedView = parts[1]
      return
    }
    // Anything else is under an open view.
    defer { view = nil }
    switch parts.first {
    case "views": tab = .views; views = NavigationPath()
    case "home": tab = .home; home = NavigationPath()
    case "ask": tab = .home; home = NavigationPath(); ask += 1
    case "chats": tab = .chats; chats = NavigationPath()
    case "files": show(.home, .files(chat: nil))
    case "learn": tab = .learn; learn = NavigationPath()
    case "notebooks": tab = .notebooks; notebooks = NavigationPath()
    case "note": openNote(parts.dropFirst().joined(separator: "/"))
    case "chat":
      guard parts.count > 1 else { return }
      show(.chats, .chat(parts[1]))
    default: break
    }
  }
}

/// Every stack shows the same destinations.
struct Destinations: ViewModifier {
  @Environment(Router.self) private var router
  func body(content: Content) -> some View {
    content.navigationDestination(for: Route.self) { r in
      switch r {
      case let .chat(id):
        if router.overView != nil { OverChat(id: id) } else { ChatScreen(chatId: id) }
      case .newChat: ChatScreen(chatId: nil)
      case let .note(scope, slug): NoteScreen(scope: scope, slug: slug)
      case .settings: SettingsView()
      case let .files(chat): FilesView(chat: chat)
      case let .settingsPage(id): SettingsPage(id: id)
      case let .web(title, path): WebPageScreen(title: title, path: path)
      case let .macBrowser(open): MacBrowserScreen(open: open)
      }
    }
  }
}

extension View {
  func destinations() -> some View { modifier(Destinations()) }
}
