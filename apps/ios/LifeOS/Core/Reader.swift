import AVFoundation
import MediaPlayer
import Observation

/// Something to read aloud: a reply, a page, a note.
struct ReadSource: Equatable {
  /// Which button shows it's the one playing.
  let key: String
  let title: String
  /// Where it is in the app ("lifeos://chat/…"), for a tap on the player.
  var link: String?
  /// The markdown as written; the server turns it into words to say.
  let text: String
  /// From a private notebook: its name stays off the lock screen, and its words off the outside-home address.
  var isPrivate = false
  /// Another voice than the one in Settings, to try it.
  var voice: String?
  /// Where to start, when it isn't the top ("Read from here").
  var from: From?

  /// The words as shown from the place chosen on, and those just before it, to tell the same words apart.
  struct From: Equatable, Encodable {
    let text: String
    let before: String

    /// From where a highlight starts, or the start of the word it starts in.
    init(_ all: String, at place: String.Index) {
      var i = place
      while i > all.startIndex {
        let b = all.index(before: i)
        guard i < all.endIndex, all[i].isLetter || all[i].isNumber, all[b].isLetter || all[b].isNumber else { break }
        i = b
      }
      text = String(all[i...].prefix(4000))
      before = String(all[..<i].suffix(600))
    }
  }
}

/// Reads things aloud in the Mac's voice (Kokoro), a paragraph at a time, with the next one fetched while this one
/// plays. One for the whole app, so it carries on from screen to screen and with the phone locked. Mirrors
/// lib/reading.ts and Reader.kt.
@MainActor @Observable
final class Reader: NSObject {
  static let shared = Reader()
  enum State { case loading, playing, paused, failed }
  static let speeds: [Double] = [1, 1.25, 1.5, 1.75]

  private(set) var source: ReadSource?
  private(set) var state = State.paused
  /// How long each paragraph is, in characters, and the one being said.
  private(set) var parts: [Int] = []
  private(set) var part = 0
  /// Where Next goes from each: past a whole table.
  @ObservationIgnored private var next: [Int] = []
  /// How far through it all, 0 to 1.
  private(set) var at = 0.0
  private(set) var error = ""
  private(set) var speed: Double

  @ObservationIgnored private var net: Net?
  @ObservationIgnored private var id = ""
  @ObservationIgnored private var player: AVAudioPlayer?
  @ObservationIgnored private var sounds: [Int: Task<Data, Error>] = [:]
  /// Goes up with each new source or jump; what was on its way for an older one is dropped.
  @ObservationIgnored private var run = 0
  /// A reading the server no longer has is started again once, not for ever.
  @ObservationIgnored private var retried = false
  @ObservationIgnored private var ticker: Task<Void, Never>?
  /// Stopped by a call or an alarm, so it carries on after.
  @ObservationIgnored private var interrupted = false

  override private init() {
    let saved = UserDefaults.standard.double(forKey: "readingSpeed")
    speed = Self.speeds.contains(saved) ? saved : 1
    super.init()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(interruption), name: AVAudioSession.interruptionNotification, object: nil)
    center.addObserver(self, selector: #selector(route), name: AVAudioSession.routeChangeNotification, object: nil)
    commands()
  }

  /// The button beside something: starts it, or pauses and carries on when it's the one playing.
  func press(_ s: ReadSource, _ net: Net) {
    if source?.key == s.key { toggle() } else { read(s, net) }
  }

  func read(_ s: ReadSource, _ net: Net) {
    drop()
    // One thing talks at a time: a lesson's own audio stops.
    NotificationCenter.default.post(name: .readingStarted, object: nil)
    self.net = net
    source = s
    parts = []
    part = 0
    at = 0
    retried = false
    let mine = begin()
    Task { await start(at: nil, mine) }
  }

  func toggle() {
    interrupted = false
    switch state {
    case .playing: pause()
    case .paused: resume()
    case .failed:
      let mine = begin()
      let n = part
      Task { if parts.isEmpty || id.isEmpty { await start(at: parts.isEmpty ? nil : n, mine) } else { await say(n, mine) } }
    case .loading: break
    }
  }

  /// On a paragraph, or past a table; back to the start of this one, or the one before if it has only just begun.
  func skip(_ by: Int) {
    guard !parts.isEmpty else { return }
    let n = by > 0 ? (part < next.count ? next[part] : part + 1) : (player?.currentTime ?? 0) > 3 ? part : max(0, part - 1)
    guard n < parts.count else { return close() }
    player?.stop()
    let mine = begin()
    Task { await say(n, mine) }
  }

  func nextSpeed() {
    let i = Self.speeds.firstIndex(of: speed) ?? 0
    speed = Self.speeds[(i + 1) % Self.speeds.count]
    UserDefaults.standard.set(speed, forKey: "readingSpeed")
    player?.rate = Float(speed)
    nowPlaying()
  }

  func close() {
    guard source != nil else { return }
    drop()
    source = nil
    state = .paused
    parts = []
    at = 0
    error = ""
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    // Music that was stopped for this can carry on.
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  // MARK: Playing

  private func begin() -> Int {
    run += 1
    state = .loading
    error = ""
    return run
  }

  private struct Ask: Encodable { let text: String; let voice: String?; let `private`: Bool?; let from: ReadSource.From? }
  private struct Started: Decodable { let id: String; let parts: [Int]; let start: Int?; let next: [Int]? }

  /// `n`: the paragraph it had got to; nil at first, for wherever it starts.
  private func start(at n: Int?, _ mine: Int) async {
    guard let source, let net else { return }
    do {
      let r: Started = try await net.call("POST", "/api/speech",
        json: Ask(text: source.text, voice: source.voice, private: source.isPrivate ? true : nil, from: source.from))
      guard mine == run else { return end(r.id) }
      id = r.id
      parts = r.parts
      next = r.next ?? []
      await say(min(n ?? r.start ?? 0, r.parts.count - 1), mine)
    } catch { fail(error, mine) }
  }

  private func fail(_ e: Error, _ mine: Int) {
    guard mine == run else { return }
    state = .failed
    error = e.localizedDescription
    nowPlaying()
  }

  private func sound(_ n: Int) -> Task<Data, Error> {
    if let had = sounds[n] { return had }
    let net = net!, id = id
    let t = Task { try await net.send(net.request("GET", "/api/speech/\(id)/\(n)")) }
    sounds[n] = t
    return t
  }

  /// Says paragraph `n`, having the next one fetched meanwhile.
  private func say(_ n: Int, _ mine: Int) async {
    guard mine == run else { return }
    part = n
    at = through(0)
    do {
      let data = try await sound(n).value
      guard mine == run else { return }
      let audio = AVAudioSession.sharedInstance()
      try audio.setCategory(.playback, mode: .spokenAudio)
      try audio.setActive(true)
      let p = try AVAudioPlayer(data: data)
      p.enableRate = true
      p.rate = Float(speed)
      p.delegate = self
      player = p
      guard p.play() else { throw NetError(status: 0, message: "The phone couldn't play it. Try again.") }
      state = .playing
      retried = false
      tick()
      nowPlaying()
      for k in sounds.keys where k < n - 1 { sounds[k] = nil }
      if n + 1 < parts.count { _ = sound(n + 1) }
    } catch {
      sounds[n] = nil
      guard mine == run else { return }
      // Paused for hours, or LifeOS restarted: start again where it was.
      if (error as? NetError)?.status == 404, !retried {
        retried = true
        sounds = [:]
        return await start(at: n, mine)
      }
      fail(error, mine)
    }
  }

  private func pause() {
    player?.pause()
    state = .paused
    nowPlaying()
  }

  private func resume() {
    guard let player else { return }
    try? AVAudioSession.sharedInstance().setActive(true)
    guard player.play() else { return }
    state = .playing
    tick()
    nowPlaying()
  }

  private func through(_ here: Double) -> Double {
    let all = parts.reduce(0, +)
    guard all > 0, part < parts.count else { return 0 }
    return (Double(parts[..<part].reduce(0, +)) + Double(parts[part]) * here) / Double(all)
  }

  private func tick() {
    ticker?.cancel()
    ticker = Task { [weak self] in
      while !Task.isCancelled, let self, self.state == .playing {
        if let p = self.player, p.duration > 0 { self.at = self.through(p.currentTime / p.duration) }
        try? await Task.sleep(for: .milliseconds(250))
      }
    }
  }

  fileprivate func finished(_ p: ObjectIdentifier) {
    guard let player, ObjectIdentifier(player) == p, state == .playing else { return }
    guard part + 1 < parts.count else { return close() }
    let n = part + 1
    // Quiet about waiting unless it does wait: the next one is normally here.
    run += 1
    let mine = run
    Task {
      let late = Task { try? await Task.sleep(for: .milliseconds(300)); if mine == run, !Task.isCancelled { state = .loading } }
      await say(n, mine)
      late.cancel()
    }
  }

  private func end(_ reading: String) {
    guard let net, !reading.isEmpty else { return }
    Task { try? await net.fire("DELETE", "/api/speech/\(reading)") }
  }

  private func drop() {
    run += 1
    ticker?.cancel()
    player?.stop()
    player = nil
    for t in sounds.values { t.cancel() }
    sounds = [:]
    interrupted = false
    end(id)
    id = ""
  }

  // MARK: The phone around it

  @objc nonisolated private func interruption(_ n: Notification) {
    let began = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
    let options = AVAudioSession.InterruptionOptions(rawValue: n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
    let carryOn = options.contains(.shouldResume)
    Task { @MainActor in
      if began {
        if state == .playing { pause(); interrupted = true }
      } else if interrupted {
        interrupted = false
        if carryOn { resume() }
      }
    }
  }

  /// Headphones out: stop talking rather than carry on through the speaker.
  @objc nonisolated private func route(_ n: Notification) {
    guard (n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
    else { return }
    Task { @MainActor in if state == .playing { pause() } }
  }

  /// Lock screen, Control Centre and headphone buttons.
  private func commands() {
    let c = MPRemoteCommandCenter.shared()
    func on(_ command: MPRemoteCommand, _ go: @escaping @MainActor @Sendable (Reader) -> Void) {
      command.addTarget { @Sendable _ in
        Task { @MainActor in if Reader.shared.source != nil { go(Reader.shared) } }
        return .success
      }
    }
    on(c.playCommand) { if $0.state != .playing { $0.toggle() } }
    on(c.pauseCommand) { if $0.state == .playing { $0.toggle() } }
    on(c.togglePlayPauseCommand) { $0.toggle() }
    on(c.nextTrackCommand) { $0.skip(1) }
    on(c.previousTrackCommand) { $0.skip(-1) }
  }

  private func nowPlaying() {
    guard let source, let player else { return }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = [
      MPMediaItemPropertyTitle: source.isPrivate ? "Private note" : source.title,
      MPMediaItemPropertyArtist: parts.count > 1 ? "LifeOS · \(part + 1) of \(parts.count)" : "LifeOS",
      MPMediaItemPropertyPlaybackDuration: player.duration,
      MPNowPlayingInfoPropertyElapsedPlaybackTime: player.currentTime,
      MPNowPlayingInfoPropertyPlaybackRate: state == .playing ? speed : 0,
      MPNowPlayingInfoPropertyDefaultPlaybackRate: speed,
    ]
  }
}

extension Reader: AVAudioPlayerDelegate {
  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully _: Bool) {
    let p = ObjectIdentifier(player)
    Task { @MainActor in finished(p) }
  }
}

extension Notification.Name {
  /// Something is being read aloud: other sound in the app stops.
  static let readingStarted = Notification.Name("readingStarted")
}
