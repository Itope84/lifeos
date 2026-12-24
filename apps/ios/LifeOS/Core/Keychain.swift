import Foundation
import Security

/// The sign-in token lives in the Keychain, readable after first unlock, in the group the widgets share (so they can
/// call the server too). Reads search every group this app has, so a token saved before the group still counts.
enum Keychain {
  private static let service = "com.example.lifeos"
  /// keychain-access-groups in both entitlements ($(AppIdentifierPrefix) is the team id).
  static let group =
    (Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String ?? "") + "com.example.lifeos.shared"

  static func get(_ key: String) -> String? {
    var out: AnyObject?
    let q: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: key,
      kSecReturnData as String: true,
    ]
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  static func set(_ key: String, _ value: String?) {
    let q: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: key,
    ]
    SecItemDelete(q as CFDictionary)
    guard let value else { return }
    var add = q
    add[kSecValueData as String] = Data(value.utf8)
    add[kSecAttrAccessGroup as String] = group
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    let status = SecItemAdd(add as CFDictionary, nil)
    #if DEBUG
      if status != errSecSuccess { print("Keychain: couldn't save \(key): \(status)") }
    #endif
  }
}
