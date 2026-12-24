// LifeOS's reading voice on the Mac: Kokoro 82M (FluidAudio, Core ML). The server starts it on the first thing read
// aloud and stops it when idle. It speaks JSON lines, answered in the order asked:
//   in:  {"id":"…","text":"…","voice":"bf_emma","gap":"0.7"}   (gap: seconds of quiet to leave after the words)
//   out: {"op":"ready"}  {"id":"…","pcm":"<base64 24 kHz mono 16-bit LE>"}  {"id":"…","error":"…"}
// FluidAudio reads English the American way whatever the voice, so the British word list goes in as our own words,
// with the household's names (LIFEOS_TTS_NAMES: a JSON file of word → Misaki phonemes) over it.
import CryptoKit
import FluidAudio
import Foundation

let rate = 24000
let words = (
  url: "https://huggingface.co/FluidInference/kokoro-82m-coreml/resolve/2a6fab11d9a58509115c37b56a82a1b3357893b9/gb_lexicon_cache.json",
  sha256: "022bd262f04a7848fcba4b191e9bb9af366cb30ac3af5d565e8260dab2330cb6"
)

func say(_ obj: [String: String]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

struct Failure: Error, CustomStringConvertible { let description: String }

/// The British word list, fetched once and kept beside Kokoro's own files.
func british() async throws -> [String: String] {
  let file = FileManager.default.homeDirectoryForCurrentUser
    .appending(path: ".cache/fluidaudio/Models/kokoro/gb_lexicon_cache.json")
  func right(_ d: Data) -> Bool { SHA256.hash(data: d).map { String(format: "%02x", $0) }.joined() == words.sha256 }
  var data = (try? Data(contentsOf: file)) ?? Data()
  if !right(data) {
    data = try await URLSession.shared.data(from: URL(string: words.url)!).0
    guard right(data) else { throw Failure(description: "The British word list didn't download properly.") }
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: file, options: .atomic)
  }
  struct List: Decodable { let lower: [String: [String]]; let caseSensitive: [String: [String]] }
  let list = try JSONDecoder().decode(List.self, from: data)
  return list.lower.merging(list.caseSensitive) { $1 }.mapValues { $0.joined() }
}

/// The household's names and how they're said.
func names() -> [String: String] {
  guard let path = ProcessInfo.processInfo.environment["LIFEOS_TTS_NAMES"],
    let data = FileManager.default.contents(atPath: path)
  else { return [:] }
  return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
}

/// The words without the silence Kokoro leaves around them, then `gap` seconds of quiet: pauses are the server's call.
func trimmed(_ wav: Data, gap: Double) -> Data {
  let pcm = wav.dropFirst(44)
  let loud = pcm.withUnsafeBytes { raw -> Range<Int>? in
    let s = raw.bindMemory(to: Int16.self)
    guard let a = s.firstIndex(where: { abs(Int($0)) > 130 }), let b = s.lastIndex(where: { abs(Int($0)) > 130 })
    else { return nil }
    // A little is kept each side: the start of a soft consonant and the end of a breath are quieter than this.
    return max(0, a - rate / 25)..<min(s.count, b + rate / 8)
  }
  let quiet = Data(count: Int(gap * Double(rate)) * 2)
  guard let loud else { return quiet }
  let start = pcm.startIndex
  return Data(pcm[(start + loud.lowerBound * 2)..<(start + loud.upperBound * 2)]) + quiet
}

let kokoro = KokoroAneManager(defaultVoice: "bf_emma")
do {
  await kokoro.setEnglishCustomLexicon(try await british().merging(names()) { $1 })
  try await kokoro.initialize(preloadVoices: ["bf_emma", "bm_george", "bm_fable"])
  say(["op": "ready"])
} catch {
  say(["op": "failed", "error": "\(error)"])
  exit(1)
}

while let line = readLine() {
  guard let msg = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: String], let id = msg["id"]
  else { continue }
  do {
    let wav = try await kokoro.synthesize(text: msg["text"] ?? "", voice: msg["voice"])
    say(["id": id, "pcm": trimmed(wav, gap: Double(msg["gap"] ?? "") ?? 0).base64EncodedString()])
  } catch {
    say(["id": id, "error": "\(error)"])
  }
}
