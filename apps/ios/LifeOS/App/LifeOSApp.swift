import SwiftUI

@main
struct LifeOSApp: App {
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
  @State private var session = Session()
  /// Settings › This device › Look: system, light or dark.
  @AppStorage("appearance") private var appearance = "system"

  var body: some Scene {
    WindowGroup {
      Group {
        if session.signedIn {
          RootView()
        } else {
          SignInView()
        }
      }
      .environment(session)
      .tint(Palette.accent)
      .preferredColorScheme(appearance == "light" ? .light : appearance == "dark" ? .dark : nil)
      // The QR from "Add a device" on another phone, scanned with the Camera.
      .onOpenURL { url in
        guard url.host() == "enrol" else { return }
        Task { await session.enrolFrom(url) }
      }
    }
  }
}
