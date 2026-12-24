import AlarmKit
import CoreLocation
import CryptoKit
import Foundation
import SwiftUI

/// LifeOS alarms as real iPhone alarms (AlarmKit): they ring over the lock screen and through silent mode, like the
/// Clock app's. Set from GET /api/alarms whenever the app comes to the front. Plain reminders stay as the server's
/// push notification (setting them here too would show them twice).
@MainActor
enum PhoneAlarms {
  struct Meta: AlarmMetadata {}
  private struct Upcoming: Decodable { let id: String; let text: String; let at: Date; let alarm: Bool }
  private static let key = "alarms.set"

  static var allowed: Bool { AlarmManager.shared.authorizationState == .authorized }

  /// Ask once (from Settings › This device, or the first alarm).
  @discardableResult
  static func ask() async -> Bool {
    (try? await AlarmManager.shared.requestAuthorization()) == .authorized
  }

  /// Set what's coming; cancel ones the server no longer has (done, deleted, moved).
  static func refresh(_ net: Net) async {
    guard let list: [Upcoming] = try? await net.get("/api/alarms") else { return }
    let alarms = list.filter(\.alarm)
    if alarms.isEmpty && !allowed { return }
    if !allowed, await !ask() { return }
    let manager = AlarmManager.shared
    var set: [String: String] = [:]
    let existing = Set(((try? manager.alarms) ?? []).map(\.id))
    for a in alarms where a.at > .now {
      let id = uuid(a.id, a.at)
      set[a.id] = id.uuidString
      if existing.contains(id) { continue }
      let alert = AlarmPresentation.Alert(
        title: LocalizedStringResource(stringLiteral: a.text),
        stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle"))
      let attrs = AlarmAttributes<Meta>(presentation: AlarmPresentation(alert: alert), tintColor: Palette.accent)
      _ = try? await manager.schedule(id: id, configuration: .alarm(schedule: .fixed(a.at), attributes: attrs))
    }
    let before = (Session.defaults.dictionary(forKey: key) as? [String: String]) ?? [:]
    for (task, old) in before where set[task] != old {
      if let u = UUID(uuidString: old) { try? manager.cancel(id: u) }
    }
    Session.defaults.set(set, forKey: key)
  }

  /// The same task at the same time is the same alarm; a moved time is a new one.
  private static func uuid(_ id: String, _ at: Date) -> UUID {
    let d = Array(Insecure.MD5.hash(data: Data("\(id)@\(Int(at.timeIntervalSince1970))".utf8)))
    return UUID(uuid: (d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9], d[10], d[11], d[12], d[13], d[14], d[15]))
  }
}

/// Where the phone is, for the Mac: "where am I", weather where you are, and "tell me when I'm near…". iOS watches
/// each place itself (a geofence that wakes the app even when closed) and the phone reports a fix on arrival, so the
/// server says "Near …". Big moves (a few hundred metres) also report, which keeps the last fix fresh.
@MainActor
final class PhoneLocation: NSObject, CLLocationManagerDelegate {
  static let shared = PhoneLocation()
  private let manager = CLLocationManager()
  private struct Watches: Decodable {
    struct Watch: Decodable {
      let id: String
      let radius: Double
      let place: Place
    }
    struct Place: Decodable { let lat: Double; let lon: Double }
    let watches: [Watch]
  }

  override init() {
    super.init()
    manager.delegate = self
    manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
  }

  var status: CLAuthorizationStatus { manager.authorizationStatus }

  /// From Settings: while using first, then Always (iOS asks the second time on its own schedule).
  func enable() {
    switch manager.authorizationStatus {
    case .notDetermined: manager.requestWhenInUseAuthorization()
    case .authorizedWhenInUse: manager.requestAlwaysAuthorization()
    default: break
    }
  }

  /// At launch (also when iOS relaunches the app for a location event) and when the app comes to the front.
  func start() {
    let s = manager.authorizationStatus
    guard s == .authorizedAlways || s == .authorizedWhenInUse else { return }
    if s == .authorizedAlways { manager.startMonitoringSignificantLocationChanges() }
    manager.requestLocation()
    Task { await syncWatches() }
  }

  /// Geofences match the server's watches (iOS allows 20; the server rarely has more).
  func syncWatches() async {
    guard manager.authorizationStatus == .authorizedAlways,
          let w: Watches = try? await Session().net.get("/api/location") else { return }
    let want = Dictionary(w.watches.prefix(20).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    for r in manager.monitoredRegions where want[r.identifier] == nil { manager.stopMonitoring(for: r) }
    let have = Set(manager.monitoredRegions.map(\.identifier))
    for (id, x) in want where !have.contains(id) {
      let r = CLCircularRegion(
        center: CLLocationCoordinate2D(latitude: x.place.lat, longitude: x.place.lon),
        radius: min(max(x.radius, 100), manager.maximumRegionMonitoringDistance), identifier: id)
      r.notifyOnEntry = true
      r.notifyOnExit = false
      manager.startMonitoring(for: r)
    }
  }

  private func post(_ l: CLLocation) async {
    struct Fix: Encodable { let lat: Double; let lon: Double; let accuracy: Double?; let fixAt: Double }
    let fix = Fix(lat: l.coordinate.latitude, lon: l.coordinate.longitude,
                  accuracy: l.horizontalAccuracy >= 0 ? l.horizontalAccuracy : nil,
                  fixAt: (l.timestamp.timeIntervalSince1970 * 1000).rounded())
    try? await Session().net.fire("POST", "/api/location", json: fix)
  }

  nonisolated func locationManager(_: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard let l = locations.last else { return }
    Task { @MainActor in
      await post(l)
      await syncWatches()
    }
  }

  nonisolated func locationManager(_ m: CLLocationManager, didEnterRegion region: CLRegion) {
    // Arrived somewhere watched: report where we are (the region's centre if there's no fresh fix yet).
    let here = m.location
    let centre = (region as? CLCircularRegion).map { ($0.center.latitude, $0.center.longitude, $0.radius) }
    Task { @MainActor in
      if let here, Date.now.timeIntervalSince(here.timestamp) < 120 { await post(here) }
      else if let (lat, lon, radius) = centre {
        await post(CLLocation(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon), altitude: 0,
                              horizontalAccuracy: radius / 2, verticalAccuracy: -1, timestamp: .now))
      }
    }
  }

  nonisolated func locationManagerDidChangeAuthorization(_: CLLocationManager) {
    Task { @MainActor in start() }
  }

  nonisolated func locationManager(_: CLLocationManager, didFailWithError _: Error) {}
}
