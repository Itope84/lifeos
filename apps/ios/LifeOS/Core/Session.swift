import Foundation
import Observation
import UIKit

/// Who is signed in, to which server. The token is in the Keychain; the server address in the shared defaults.
@MainActor @Observable
final class Session {
  static let defaultServer = "http://localhost:8860"
  /// Shared with the widgets and extensions (App Group).
  static let defaults = UserDefaults(suiteName: "group.com.example.lifeos") ?? .standard

  var server: String
  private(set) var token: String?
  /// The outside address, once this phone has a client certificate for it.
  private(set) var outside: String?

  var signedIn: Bool { token != nil }
  var net: Net {
    Net(server: URL(string: server) ?? URL(string: Self.defaultServer)!, token: token,
        outside: outside.flatMap { URL(string: $0) })
  }

  init() {
    Self.shareKeychainOnce()
    server = Self.defaults.string(forKey: "server") ?? Self.defaultServer
    token = Keychain.get("token")
    outside = ClientCert.installed ? Self.defaults.string(forKey: "outside") : nil
  }

  /// A QR link from another device (lifeos://enrol?server=…&home=…&code=…): make a key here, get it certified and
  /// this phone signed in, in one go. Works from anywhere: the enrol route is the one Cloudflare lets through.
  func enrol(_ link: URL) async throws {
    let q = Dictionary(
      (URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") },
      uniquingKeysWith: { a, _ in a })
    guard let code = q["code"], let outsideURL = q["server"].flatMap(URL.init(string:)) else {
      throw NetError(status: 0, message: "That QR code isn't a LifeOS one.")
    }
    let home = q["home"] ?? outsideURL.absoluteString
    let key = try ClientCert.newKey()
    let csr = try ClientCert.csr(key: key, name: UIDevice.current.name)
    struct Body: Encodable { let code: String; let csr: String; let label: String }
    struct Res: Decodable { let token: String; let certificate: String }
    let body = Body(code: code, csr: csr, label: "\(UIDevice.current.name) app")
    var res: Res
    do {
      res = try await Net(server: outsideURL, token: nil).call("POST", "/api/enrol", json: body)
    } catch let e as NetError where e.status == 0 {
      // No internet but on the home Wi-Fi: ask the Mac directly.
      res = try await Net(server: URL(string: home)!, token: nil).call("POST", "/api/enrol", json: body)
    }
    try ClientCert.store(pem: res.certificate)
    server = home
    outside = outsideURL.absoluteString
    Self.defaults.set(home, forKey: "server")
    Self.defaults.set(outside, forKey: "outside")
    Keychain.set("token", res.token)
    token = res.token
    await net.probe()
  }

  /// Once: move what was saved before the widgets' shared keychain group into it (token, certificate and key).
  private static func shareKeychainOnce() {
    let flag = "keychain.shared"
    guard !defaults.bool(forKey: flag) else { return }
    if let token = Keychain.get("token") { Keychain.set("token", token) }
    ClientCert.share()
    defaults.set(true, forKey: flag)
  }

  /// Shown on the sign-in screen while a QR link is being used, and why it failed.
  var enrolling = false
  var enrolError: String?

  func enrolFrom(_ link: URL) async {
    enrolling = true
    enrolError = nil
    do { try await enrol(link) } catch { enrolError = error.localizedDescription }
    enrolling = false
  }

  /// For a phone signed in before certificates: ask (from home or Tailscale) for one.
  func useOutside() async throws {
    let key = try ClientCert.newKey()
    let csr = try ClientCert.csr(key: key, name: UIDevice.current.name)
    struct Body: Encodable { let csr: String }
    struct Res: Decodable { let certificate: String; let server: String }
    let res: Res = try await net.call("POST", "/api/devices/certificate", json: Body(csr: csr))
    try ClientCert.store(pem: res.certificate)
    outside = res.server
    Self.defaults.set(outside, forKey: "outside")
  }

  /// Trade a one-use code (from `pnpm cli invite <person>`) for this device's token.
  func signIn(code: String, server: String) async throws {
    let trimmed = server.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: .init(charactersIn: "/"))
    guard let url = URL(string: trimmed), url.scheme != nil else {
      throw NetError(status: 0, message: "That server address doesn't look right.")
    }
    struct Redeem: Encodable { let code: String; let label: String }
    struct Redeemed: Decodable { let token: String }
    let label = "\(UIDevice.current.name) app"
    let res: Redeemed = try await Net(server: url, token: nil)
      .call("POST", "/api/auth/redeem", json: Redeem(code: code.trimmingCharacters(in: .whitespaces), label: label))
    self.server = trimmed
    Self.defaults.set(trimmed, forKey: "server")
    Keychain.set("token", res.token)
    token = res.token
  }

  func signOut() {
    Reader.shared.close()
    Keychain.set("token", nil)
    token = nil
    ClientCert.remove()
    outside = nil
    ViewCache.clear()
    UIApplication.shared.shortcutItems = []
    Self.defaults.removeObject(forKey: "outside")
  }
}
