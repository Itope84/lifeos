import Foundation
import UniformTypeIdentifiers

/// A file waiting to go with the next message.
struct Pending: Identifiable, Hashable, Sendable {
  let id = UUID()
  var name: String
  var mime: String
  var data: Data
}

struct Upload: Decodable, Sendable {
  var id: String
  var name: String
  var mime: String
  var size: Int
}

extension Net {
  /// POST /api/uploads as multipart, field `file`; the returned id is claimed by the next message.
  func upload(_ p: Pending) async throws -> Upload { try await post(p, to: "/api/uploads") }

  /// Puts a file in a note ("mine/garden"), at its end; the note's new text.
  func attach(_ p: Pending, note: String) async throws -> String {
    struct R: Decodable { let text: String }
    return try await post(p, to: "/api/notebooks/\(note)/files", as: R.self).text
  }

  private func post<T: Decodable>(_ p: Pending, to path: String, as: T.Type = T.self) async throws -> T {
    let boundary = "lifeos-\(UUID().uuidString)"
    var body = Data()
    let safe = p.name.replacingOccurrences(of: "\"", with: "'")
    body.append("--\(boundary)\r\n".data(using: .utf8)!)
    body.append("Content-Disposition: form-data; name=\"file\"; filename=\"\(safe)\"\r\n".data(using: .utf8)!)
    body.append("Content-Type: \(p.mime)\r\n\r\n".data(using: .utf8)!)
    body.append(p.data)
    body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
    let r = request("POST", path, body: body, contentType: "multipart/form-data; boundary=\(boundary)")
    return try Net.decoder.decode(T.self, from: try await send(r))
  }
}

enum Mime {
  static func of(_ url: URL) -> String {
    UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
  }
}
