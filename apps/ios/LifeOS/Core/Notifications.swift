import SwiftUI
import UIKit
import UserNotifications

/// Apple push: registers this iPhone with the server, and answers notification actions without opening the app
/// (Allow / No on an approval, Reply on a finished chat). A tap opens the chat.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  /// Set by the app once signed in, so actions can call the server and taps can navigate.
  @MainActor static var session: Session?
  @MainActor static var router: Router?

  func application(_ app: UIApplication, didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    // Made now, so a location event that relaunched the app in the background reaches it.
    MainActor.assumeIsolated { PhoneLocation.shared.start() }
    let allow = UNNotificationAction(identifier: "ALLOW", title: "Allow", options: [.authenticationRequired])
    let no = UNNotificationAction(identifier: "NO", title: "No", options: [.destructive, .authenticationRequired])
    let reply = UNTextInputNotificationAction(
      identifier: "REPLY", title: "Reply", options: [.authenticationRequired], textInputButtonTitle: "Send", textInputPlaceholder: "Message")
    center.setNotificationCategories([
      UNNotificationCategory(identifier: "APPROVAL", actions: [allow, no], intentIdentifiers: []),
      UNNotificationCategory(identifier: "REPLY", actions: [reply], intentIdentifiers: []),
    ])
    return true
  }

  func application(_: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    let hex = token.map { String(format: "%02x", $0) }.joined()
    Task { @MainActor in await Self.register(hex) }
  }

  func application(_: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    #if DEBUG
      print("Push registration failed: \(error)")
    #endif
  }

  /// Long-press on the app's icon → a view.
  func application(_: UIApplication, configurationForConnecting scene: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    if let item = options.shortcutItem { Shortcuts.open(item) }
    let c = UISceneConfiguration(name: nil, sessionRole: scene.role)
    c.delegateClass = Shortcuts.self
    return c
  }

  @MainActor static func register(_ hex: String) async {
    guard let net = session?.net, session?.signedIn == true else { return }
    struct Body: Encodable { let token: String; let env: String }
    #if DEBUG
      let env = "sandbox"
    #else
      let env = "production"
    #endif
    try? await net.fire("POST", "/api/push/apns", json: Body(token: hex, env: env))
  }

  /// Ask once after sign-in; then register on every launch (tokens can change).
  @MainActor static func start() async {
    // The simulator gets real Apple pushes on this Mac; it must never become one of your devices.
    #if targetEnvironment(simulator)
      return
    #endif
    let ok = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    if ok { UIApplication.shared.registerForRemoteNotifications() }
  }

  // In front: still show it as a banner (an approval matters even with the app open).
  nonisolated func userNotificationCenter(_: UNUserNotificationCenter, willPresent _: UNNotification) async -> UNNotificationPresentationOptions {
    [.banner, .sound, .list]
  }

  /// A tap that arrived before the app was ready (it launched the app): opened once the router exists.
  @MainActor static var pendingOpen: URL?

  @MainActor static func open(_ url: URL) {
    if let router { router.open(url) } else { pendingOpen = url }
  }

  nonisolated func userNotificationCenter(
    _: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping @Sendable () -> Void
  ) {
    let info = response.notification.request.content.userInfo
    let approvalId = info["approvalId"] as? String
    let chatId = info["chatId"] as? String
    let url = info["url"] as? String
    let reply = (response as? UNTextInputNotificationResponse)?.userText
    let action = response.actionIdentifier
    Task { @MainActor in
      let net = AppDelegate.session?.net
      switch action {
      case "ALLOW", "NO":
        struct Body: Encodable { let decision: String }
        if let approvalId { try? await net?.fire("POST", "/api/approvals/\(approvalId)", json: Body(decision: action == "ALLOW" ? "once" : "no")) }
      case "REPLY":
        struct Body: Encodable { let text: String; let files: [String] }
        if let chatId, let reply, !reply.isEmpty {
          try? await net?.fire("POST", "/api/chats/\(chatId)/messages", json: Body(text: reply, files: []))
        }
      default:
        // A tap: open the chat (the server sends web paths like /chat/<id>).
        if let chatId { AppDelegate.open(URL(string: "lifeos://chat/\(chatId)")!) }
        else if let url, let u = URL(string: "lifeos:/\(url)") { AppDelegate.open(u) }
      }
      done()
    }
  }
}

/// The app's icon menu while the app is already running.
final class Shortcuts: NSObject, UIWindowSceneDelegate {
  func windowScene(_: UIWindowScene, performActionFor item: UIApplicationShortcutItem) async -> Bool {
    Self.open(item)
    return true
  }

  static func open(_ item: UIApplicationShortcutItem) {
    if let id = item.userInfo?["id"] as? String, let u = URL(string: "lifeos://view/\(id)") { AppDelegate.open(u) }
  }
}
