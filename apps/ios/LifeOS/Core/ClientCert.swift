import Foundation
import Security

/// This phone's client certificate for reaching LifeOS from outside home (the outside address sits behind a Cloudflare
/// rule that needs one). The private key is made here, in the Keychain, and never leaves the phone: the server only
/// sees a certificate signing request, which Cloudflare signs.
enum ClientCert {
  private static let tag = Data("com.example.lifeos.client".utf8)
  private static let label = "LifeOS client certificate"

  /// A fresh EC P-256 key in the Keychain (replacing any earlier one).
  static func newKey() throws -> SecKey {
    SecItemDelete([kSecClass: kSecClassKey, kSecAttrApplicationTag: tag] as CFDictionary)
    let attrs: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits: 256,
      kSecPrivateKeyAttrs: [
        kSecAttrIsPermanent: true,
        kSecAttrApplicationTag: tag,
        kSecAttrAccessGroup: Keychain.group,
        kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      ] as [CFString: Any],
    ]
    var err: Unmanaged<CFError>?
    guard let key = SecKeyCreateRandomKey(attrs as CFDictionary, &err) else {
      throw err!.takeRetainedValue() as Error
    }
    return key
  }

  /// A PEM certificate signing request for `key`, with `name` as the common name.
  static func csr(key: SecKey, name: String) throws -> String {
    guard let pub = SecKeyCopyPublicKey(key),
          let point = SecKeyCopyExternalRepresentation(pub, nil) as Data?
    else { throw NetError(status: 0, message: "Couldn't read the new key.") }
    let info = CSR.info(commonName: name, publicPoint: point)
    var err: Unmanaged<CFError>?
    guard let sig = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, info as CFData, &err) as Data? else {
      throw err!.takeRetainedValue() as Error
    }
    return CSR.pem(info: info, signature: sig)
  }

  /// Keeps the signed certificate next to its key, so the Keychain pairs them into an identity.
  static func store(pem: String) throws {
    let b64 = pem.split(separator: "\n").filter { !$0.hasPrefix("-----") }.joined()
    guard let der = Data(base64Encoded: b64), let cert = SecCertificateCreateWithData(nil, der as CFData) else {
      throw NetError(status: 0, message: "The certificate came back unreadable.")
    }
    SecItemDelete([kSecClass: kSecClassCertificate, kSecAttrLabel: label] as CFDictionary)
    let status = SecItemAdd([
      kSecClass: kSecClassCertificate,
      kSecValueRef: cert,
      kSecAttrLabel: label,
      kSecAttrAccessGroup: Keychain.group,
      kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ] as CFDictionary, nil)
    guard status == errSecSuccess || status == errSecDuplicateItem else {
      throw NetError(status: 0, message: "Couldn't keep the certificate (\(status)).")
    }
  }

  /// The key and certificate together, for answering the server's certificate challenge.
  static func identity() -> SecIdentity? {
    var out: CFTypeRef?
    let status = SecItemCopyMatching([
      kSecClass: kSecClassIdentity,
      kSecAttrLabel: label,
      kSecReturnRef: true,
      kSecMatchLimit: kSecMatchLimitOne,
    ] as CFDictionary, &out)
    guard status == errSecSuccess, let out, CFGetTypeID(out) == SecIdentityGetTypeID() else { return nil }
    return (out as! SecIdentity)
  }

  static var installed: Bool { identity() != nil }

  /// Moves a certificate and key made before the shared group into it, so the widgets can reach the outside address.
  static func share() {
    let to = [kSecAttrAccessGroup: Keychain.group] as CFDictionary
    SecItemUpdate([kSecClass: kSecClassKey, kSecAttrApplicationTag: tag] as CFDictionary, to)
    SecItemUpdate([kSecClass: kSecClassCertificate, kSecAttrLabel: label] as CFDictionary, to)
  }

  static func remove() {
    SecItemDelete([kSecClass: kSecClassCertificate, kSecAttrLabel: label] as CFDictionary)
    SecItemDelete([kSecClass: kSecClassKey, kSecAttrApplicationTag: tag] as CFDictionary)
  }
}

/// Just enough DER to write a PKCS#10 request for an EC P-256 key (iOS has no API for it).
enum CSR {
  static func info(commonName: String, publicPoint: Data) -> Data {
    let name = seq(set(seq(oid([0x55, 0x04, 0x03]) + tlv(0x0C, Data(commonName.utf8)))))
    let algo = seq(oid([0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01]) + oid([0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07]))
    let spki = seq(algo + tlv(0x03, Data([0]) + publicPoint))
    return seq(tlv(0x02, Data([0])) + name + spki + Data([0xA0, 0x00]))
  }

  static func pem(info: Data, signature: Data) -> String {
    let sigAlgo = seq(oid([0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04, 0x03, 0x02]))
    let der = seq(info + sigAlgo + tlv(0x03, Data([0]) + signature))
    let b64 = der.base64EncodedString(options: [.lineLength64Characters, .endLineWithLineFeed])
    return "-----BEGIN CERTIFICATE REQUEST-----\n\(b64)\n-----END CERTIFICATE REQUEST-----\n"
  }

  private static func tlv(_ tag: UInt8, _ body: Data) -> Data {
    var out = Data([tag])
    let n = body.count
    if n < 0x80 { out.append(UInt8(n)) }
    else if n < 0x100 { out.append(contentsOf: [0x81, UInt8(n)]) }
    else { out.append(contentsOf: [0x82, UInt8(n >> 8), UInt8(n & 0xFF)]) }
    return out + body
  }
  private static func seq(_ body: Data) -> Data { tlv(0x30, body) }
  private static func set(_ body: Data) -> Data { tlv(0x31, body) }
  private static func oid(_ bytes: [UInt8]) -> Data { tlv(0x06, Data(bytes)) }
}
