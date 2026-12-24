import Foundation

/// A failed call, in words the app can show.
struct NetError: LocalizedError {
  let status: Int
  let message: String
  var errorDescription: String? { message }
  var signedOut: Bool { status == 401 }
}

/// Talks to the LifeOS server: JSON calls with the bearer token, and server-sent event streams.
/// Request and response types are generated from packages/api/lifeos.yaml (see Generated/).
struct Net: Sendable {
  let server: URL
  let token: String?
  /// The outside address (needs this phone's client certificate), tried when the home address can't be reached.
  var outside: URL? = nil

  /// Where calls go: the home address if it answers, else the outside one. Remembered between calls.
  static let route = AddressChoice()
  private var base: URL { outside.map { Self.route.usesOutside ? $0 : server } ?? server }

  static let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .custom { dec in
      let s = try dec.singleValueContainer().decode(String.self)
      if let date = isoFrac.date(from: s) ?? iso.date(from: s) { return date }
      throw DecodingError.dataCorrupted(.init(codingPath: dec.codingPath, debugDescription: "Bad date \(s)"))
    }
    return d
  }()

  static let encoder: JSONEncoder = {
    let e = JSONEncoder()
    e.dateEncodingStrategy = .custom { date, enc in
      var c = enc.singleValueContainer()
      try c.encode(isoFrac.string(from: date))
    }
    return e
  }()

  nonisolated(unsafe) private static let isoFrac: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()
  nonisolated(unsafe) private static let iso = ISO8601DateFormatter()

  private static let session: URLSession = {
    let c = URLSessionConfiguration.default
    c.timeoutIntervalForRequest = 30
    c.waitsForConnectivity = false
    return URLSession(configuration: c, delegate: ClientCertDelegate(), delegateQueue: nil)
  }()

  /// Long-lived streams get their own session with no request timeout.
  private static let streams: URLSession = {
    let c = URLSessionConfiguration.default
    c.timeoutIntervalForRequest = .infinity
    c.timeoutIntervalForResource = .infinity
    return URLSession(configuration: c, delegate: ClientCertDelegate(), delegateQueue: nil)
  }()

  /// Checks the home address with a short timeout and picks it or the outside one. Run when the app comes to the
  /// front and when a call can't connect.
  func probe() async {
    guard outside != nil else { return }
    var r = URLRequest(url: server.appending(path: "/api/health"))
    r.timeoutInterval = 2.5
    let home = ((try? await Self.session.data(for: r))?.1 as? HTTPURLResponse)?.statusCode == 200
    Self.route.usesOutside = !home
  }

  func url(_ path: String, query: [String: String] = [:]) -> URL {
    var comps = URLComponents(url: base.appending(path: path), resolvingAgainstBaseURL: false)!
    if !query.isEmpty { comps.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
    return comps.url!
  }

  func request(_ method: String, _ path: String, query: [String: String] = [:], body: Data? = nil,
               contentType: String = "application/json") -> URLRequest {
    var r = URLRequest(url: url(path, query: query))
    r.httpMethod = method
    if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    if let body {
      r.httpBody = body
      r.setValue(contentType, forHTTPHeaderField: "Content-Type")
    }
    return r
  }

  func send(_ r: URLRequest) async throws -> Data {
    let data: Data
    let res: URLResponse
    do {
      (data, res) = try await Self.session.data(for: r)
    } catch {
      if (error as? URLError)?.code == .cancelled { throw error }
      // Left home (or came back): switch address and try once more.
      let was = Self.route.usesOutside
      await probe()
      guard outside != nil, was != Self.route.usesOutside, let path = r.url.map(relative) else {
        throw NetError(status: 0, message: outside == nil
          ? "Can't reach LifeOS. Check Tailscale or the home Wi-Fi."
          : "Can't reach LifeOS. Check the phone's connection.")
      }
      var again = r
      again.url = URL(string: path, relativeTo: base)?.absoluteURL
      return try await send(again)
    }
    let status = (res as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(status) else {
      let msg = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
      throw NetError(status: status, message: msg ?? "LifeOS answered \(status).")
    }
    return data
  }

  func get<T: Decodable>(_ path: String, query: [String: String] = [:], as: T.Type = T.self) async throws -> T {
    try Self.decoder.decode(T.self, from: try await send(request("GET", path, query: query)))
  }

  @discardableResult
  func call<T: Decodable>(_ method: String, _ path: String, json: some Encodable, as: T.Type = T.self) async throws -> T {
    let body = try Self.encoder.encode(json)
    return try Self.decoder.decode(T.self, from: try await send(request(method, path, body: body)))
  }

  /// A call whose answer we don't need.
  func fire(_ method: String, _ path: String, json: (some Encodable)? = nil as Empty?) async throws {
    let body = try json.map { try Self.encoder.encode($0) }
    _ = try await send(request(method, path, body: body))
  }

  /// Server-sent events: yields each `data:` payload; ends when the connection drops.
  func events(_ path: String) -> AsyncThrowingStream<Data, Error> {
    let r = request("GET", path)
    return AsyncThrowingStream { cont in
      let task = Task {
        do {
          let (bytes, res) = try await Self.streams.bytes(for: r)
          let status = (res as? HTTPURLResponse)?.statusCode ?? 0
          guard status == 200 else { throw NetError(status: status, message: "Stream answered \(status).") }
          var event = "", data = ""
          for try await line in bytes.lines {
            if line.hasPrefix("event:") {
              event = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("data:") {
              data += (data.isEmpty ? "" : "\n") + line.dropFirst(5).trimmingCharacters(in: .init(charactersIn: " "))
              // URLSession's line reader drops the blank separator line, so each data line is one event.
              if event != "ping", !data.isEmpty { cont.yield(Data(data.utf8)) }
              event = ""
              data = ""
            }
          }
          cont.finish()
        } catch {
          cont.finish(throwing: error)
        }
      }
      cont.onTermination = { _ in task.cancel() }
    }
  }
}

struct Empty: Codable {}

extension Net {
  /// A request URL's path and query, without the server, so it can be sent to the other address.
  fileprivate func relative(_ u: URL) -> String {
    let c = URLComponents(url: u, resolvingAgainstBaseURL: false)
    return (c?.percentEncodedPath ?? "") + (c?.percentEncodedQuery.map { "?\($0)" } ?? "")
  }
}

/// Which address calls use; shared by every Net.
final class AddressChoice: @unchecked Sendable {
  private let lock = NSLock()
  private var outside = false
  var usesOutside: Bool {
    get { lock.withLock { outside } }
    set { lock.withLock { outside = newValue } }
  }
}

/// Answers Cloudflare's request for a client certificate with this phone's (only the outside address asks).
final class ClientCertDelegate: NSObject, URLSessionDelegate, URLSessionTaskDelegate, Sendable {
  func urlSession(_: URLSession, didReceive challenge: URLAuthenticationChallenge) async
    -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    answer(challenge)
  }

  func urlSession(_: URLSession, task _: URLSessionTask, didReceive challenge: URLAuthenticationChallenge) async
    -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    answer(challenge)
  }

  private func answer(_ challenge: URLAuthenticationChallenge) -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodClientCertificate,
          let id = ClientCert.identity()
    else { return (.performDefaultHandling, nil) }
    return (.useCredential, URLCredential(identity: id, certificates: nil, persistence: .forSession))
  }
}
