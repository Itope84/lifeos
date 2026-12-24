// LifeOS's speech-to-text helper on the Mac: Parakeet Unified English 0.6B (FluidAudio, Core ML on the Neural
// Engine). The server starts it on the first dictation and stops it when idle. It speaks JSON lines:
//   in:  {"op":"start","id":"…"}  {"op":"audio","id":"…","pcm":"<base64 16 kHz mono 16-bit LE>"}
//        {"op":"finish","id":"…"}  {"op":"cancel","id":"…"}
//   out: {"op":"ready"}  {"id":"…","partial":"…"}  {"id":"…","text":"…"}  {"id":"…","error":"…"}
// One streaming session per dictation; a second at the same time gets its own copy of the models.
import AVFoundation
import FluidAudio
import Foundation

let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!

func say(_ obj: [String: String]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj), let line = String(data: data, encoding: .utf8)
  else { return }
  FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
}

/// 16-bit little-endian PCM to the float buffer the model takes.
func buffer(_ pcm: Data) -> AVAudioPCMBuffer? {
  let n = pcm.count / 2
  guard n > 0, let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)) else { return nil }
  b.frameLength = AVAudioFrameCount(n)
  let out = b.floatChannelData![0]
  pcm.withUnsafeBytes { raw in
    let s = raw.bindMemory(to: Int16.self)
    for i in 0..<n { out[i] = Float(Int16(littleEndian: s[i])) / 32768 }
  }
  return b
}

actor Engine {
  /// Loaded managers not in use; models stay loaded between dictations while the helper runs.
  private var free: [StreamingUnifiedAsrManager] = []
  private var sessions: [String: StreamingUnifiedAsrManager] = [:]

  func warm() async throws { free.append(try await load()) }

  private func load() async throws -> StreamingUnifiedAsrManager {
    let m = StreamingUnifiedAsrManager()
    try await m.loadModels()
    return m
  }

  func start(_ id: String) async throws {
    let m = free.isEmpty ? try await load() : free.removeLast()
    try await m.reset()
    sessions[id] = m
  }

  func audio(_ id: String, _ pcm: Data) async throws -> String {
    guard let m = sessions[id] else { throw Failure.noSession }
    if let b = buffer(pcm) { try await m.appendAudio(b) }
    try await m.processBufferedAudio()
    return await m.getPartialTranscript()
  }

  func finish(_ id: String) async throws -> String {
    guard let m = sessions.removeValue(forKey: id) else { throw Failure.noSession }
    let text = try await m.finish()
    try await m.reset()
    free.append(m)
    return text
  }

  func cancel(_ id: String) async {
    guard let m = sessions.removeValue(forKey: id) else { return }
    try? await m.reset()
    free.append(m)
  }

  enum Failure: Error, CustomStringConvertible {
    case noSession
    var description: String { "That dictation has ended." }
  }
}

let engine = Engine()
do {
  try await engine.warm()
  say(["op": "ready"])
} catch {
  say(["op": "failed", "error": "\(error)"])
  exit(1)
}

while let line = readLine() {
  guard let data = line.data(using: .utf8),
    let msg = try? JSONSerialization.jsonObject(with: data) as? [String: String],
    let op = msg["op"], let id = msg["id"]
  else { continue }
  do {
    switch op {
    case "start":
      try await engine.start(id)
      say(["id": id, "partial": ""])
    case "audio":
      let pcm = Data(base64Encoded: msg["pcm"] ?? "") ?? Data()
      say(["id": id, "partial": try await engine.audio(id, pcm)])
    case "finish":
      say(["id": id, "text": try await engine.finish(id)])
    case "cancel":
      await engine.cancel(id)
      say(["id": id, "text": ""])
    default:
      say(["id": id, "error": "Unknown op \(op)"])
    }
  } catch {
    say(["id": id, "error": "\(error)"])
  }
}
