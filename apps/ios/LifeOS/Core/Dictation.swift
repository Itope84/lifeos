import AVFoundation
import Observation

/// The composer's mic. The phone records 16 kHz mono audio and streams it to LifeOS a second at a time; the Mac
/// turns it into words (Parakeet on its Neural Engine) and sends back the words so far, then the final words when you
/// stop. The box tidies those with the helper model (see Composer). Mirrors Dictation.kt.
@MainActor @Observable
final class Dictation {
  var listening = false
  /// Finishing: the last audio is going up and the final words are on their way.
  var finishing = false
  /// The words so far while listening; the final words once finished.
  var text = ""
  var error: String?
  /// Goes up each time a dictation's final words are in.
  var done = 0
  /// Set by the Ask widget: the next composer to appear starts listening.
  static var autostart = false

  private let engine = AVAudioEngine()
  private let pending = Pending()
  private var task: Task<Void, Never>?

  func toggle(_ net: Net) async {
    if listening { stop() } else { await start(net) }
  }

  func start(_ net: Net) async {
    guard !listening, !finishing else { return }
    // It would hear itself, and the Mac hasn't room for both.
    Reader.shared.close()
    error = nil
    guard await AVAudioApplication.requestRecordPermission() else { error = "Allow the microphone in Settings to dictate."; return }
    do {
      let audio = AVAudioSession.sharedInstance()
      try audio.setCategory(.record, mode: .measurement, options: .duckOthers)
      try audio.setActive(true, options: .notifyOthersOnDeactivation)
      let input = engine.inputNode
      let from = input.outputFormat(forBus: 0)
      let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
      guard let converter = AVAudioConverter(from: from, to: to) else { throw NetError(status: 0, message: "") }
      pending.reset()
      let feed = pending
      // The tap runs on the audio thread: it must be @Sendable (not main-actor), or Swift 6 traps when it runs.
      nonisolated(unsafe) let conv = converter
      input.installTap(onBus: 0, bufferSize: 4096, format: from) { @Sendable buffer, _ in
        let cap = AVAudioFrameCount(Double(buffer.frameLength) * 16000 / from.sampleRate) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: cap) else { return }
        nonisolated(unsafe) var given = false
        conv.convert(to: out, error: nil) { _, status in
          if given { status.pointee = .noDataNow; return nil }
          given = true
          status.pointee = .haveData
          return buffer
        }
        if out.frameLength > 0, let p = out.int16ChannelData {
          feed.add(Data(bytes: p[0], count: Int(out.frameLength) * 2))
        }
      }
      engine.prepare()
      try engine.start()
    } catch {
      self.error = "Couldn't start the mic."
      stopEngine()
      return
    }
    text = ""
    listening = true
    task = Task { await run(net) }
  }

  /// Stop listening; the final words follow.
  func stop() {
    guard listening else { return }
    listening = false
    stopEngine()
  }

  private func stopEngine() {
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private struct Started: Decodable { let id: String }
  private struct Partial: Decodable { let partial: String }
  private struct Final: Decodable { let text: String }

  private func run(_ net: Net) async {
    var id: String?
    do {
      let started: Started = try await net.call("POST", "/api/dictation", json: [String: String]())
      id = started.id
      while listening {
        try await Task.sleep(for: .milliseconds(700))
        let chunk = pending.take()
        if !chunk.isEmpty { text = try await send(net, started.id, chunk) }
      }
      finishing = true
      let rest = pending.take()
      if !rest.isEmpty { _ = try await send(net, started.id, rest) }
      let final: Final = try await net.call("POST", "/api/dictation/\(started.id)/finish", json: [String: String]())
      text = final.text
      done += 1
    } catch {
      self.error = error.localizedDescription
      if listening { stop() }
      if let id { try? await net.fire("DELETE", "/api/dictation/\(id)") }
    }
    finishing = false
  }

  private func send(_ net: Net, _ id: String, _ pcm: Data) async throws -> String {
    let data = try await net.send(net.request("POST", "/api/dictation/\(id)/audio", body: pcm, contentType: "application/octet-stream"))
    return try JSONDecoder().decode(Partial.self, from: data).partial
  }

  /// Audio recorded but not yet sent; filled on the audio thread, emptied by the sender.
  private final class Pending: @unchecked Sendable {
    private let lock = NSLock()
    private var data = Data()
    func add(_ d: Data) { lock.lock(); data.append(d); lock.unlock() }
    func take() -> Data { lock.lock(); defer { data = Data(); lock.unlock() }; return data }
    func reset() { _ = take() }
  }
}
