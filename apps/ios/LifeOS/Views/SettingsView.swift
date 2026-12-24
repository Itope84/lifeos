import CoreLocation
import CoreImage
import SwiftUI
import UserNotifications

/// What /api/me returns: who I am and my settings.
struct Me: Decodable {
  let person: Person
  let settings: UserSettings
}

struct UserSettings: Decodable {
  var defaultEngine: String
  var auto: Bool?
  var defaults: [String: String]
  var homeModel: [String: String]
  var helperModel: [String: String]
  var briefing: Briefing
  var backstop: Bool
  var dictationTidy: Bool?
  var voice: String?
  var compactAt: Int?
  var browsers: Browsers

  struct Browsers: Codable { var mac: Bool; var phone: Bool }
}

struct Place: Codable, Hashable { var name: String; var lat: Double; var lon: Double }

struct Briefing: Codable {
  var home: Place?
  var work: Place?
  var commute: Commute?
  var news: [String]
  struct Commute: Codable { var days: [Int]; var leave: String; var back: String }
}

/// Settings: a short list of pages, as on the web. Only what applies to an iPhone is here (no Android download,
/// no phone browser).
struct SettingsView: View {
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var me: Me?

  static let pages: [(id: String, title: String, about: String)] = [
    ("device", "This device", "Look, notifications, outside home, sign out"),
    ("models", "Models", "Which engine and model chats, Home and helpers use"),
    ("briefing", "Briefing", "What the morning Home run reads: calendar, mail, news"),
    ("apps", "Apps", "The household apps agents can use"),
    ("browsers", "Browsers", "Which browsers agents can drive"),
    ("secrets", "Cards and sign-ins", "Saved for agents to pay and sign in with"),
    ("notebooks", "Notebooks and blocks", "Filing after chats, the block library"),
    ("people", "People and devices", "Who uses LifeOS, and where they are signed in"),
    ("ops", "Ops", "Schedules, runs, usage"),
  ]

  var body: some View {
    Screen {
      TopBar(title: "Settings", sub: me?.person.name, onBack: router.back)
    } content: {
      VStack(spacing: 0) {
        ForEach(Self.pages, id: \.id) { p in
          Button { router.push(p.id == "ops" ? .web(title: "Ops", path: "/ops") : .settingsPage(p.id)) } label: {
            HStack(spacing: 10) {
              VStack(alignment: .leading, spacing: 3) {
                Text(p.title).font(Fonts.body(16)).foregroundStyle(Palette.ink)
                Text(p.about).font(Fonts.body(13)).foregroundStyle(Palette.ink3)
              }
              Spacer(minLength: 0)
              Image(systemName: "chevron.right").font(.system(size: 14, weight: .medium)).foregroundStyle(Palette.ink3)
            }
            .padding(.vertical, 14)
            .contentShape(.rect)
            .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
          }
          .buttonStyle(.plain)
        }
      }
      Dim("LifeOS \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "") (\(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""))")
    }
    .panelChat(nil)
    .task { me = try? await store.net.get("/api/me") }
  }
}

/// One settings page.
struct SettingsPage: View {
  let id: String
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var me: Me?
  @State private var error: String?

  var body: some View {
    Screen {
      TopBar(title: SettingsView.pages.first { $0.id == id }?.title ?? "Settings", onBack: router.back)
    } content: {
      if let me {
        switch id {
        case "device": DevicePage(me: me)
        case "models": ModelsPage(settings: me.settings, save: save)
        case "briefing": BriefingPage(briefing: me.settings.briefing, save: save)
        case "apps": AppsPage()
        case "browsers": BrowsersPage(browsers: me.settings.browsers, save: save)
        case "notebooks": NotebooksPage(backstop: me.settings.backstop, admin: me.person.admin, save: save)
        case "people": PeoplePage(me: me.person)
        case "secrets": SecretsPage()
        default: Dim("No such settings page.")
        }
      } else {
        Dim(error ?? "Loading…")
      }
    }
    .panelChat(nil)
    .task { await load() }
  }

  private func load() async {
    do {
      let m: Me = try await store.net.get("/api/me")
      me = m
      store.dictationTidy = m.settings.dictationTidy ?? true
    } catch { self.error = error.localizedDescription }
  }

  /// PATCH /api/settings with one part, then reload.
  func save(_ patch: any Encodable) async {
    do {
      let net = store.net
      let data = try Net.encoder.encode(AnyBody(patch))
      _ = try await net.send(net.request("PATCH", "/api/settings", body: data))
      await load()
    } catch { self.error = error.localizedDescription }
  }
}

/// Lets an `any Encodable` go through the generic JSON calls.
struct AnyBody: Encodable {
  let value: any Encodable
  init(_ v: any Encodable) { value = v }
  func encode(to e: Encoder) throws { try value.encode(to: e) }
}

// MARK: - Shared bits

/// A text field in the web's raised style.
struct Field: View {
  let placeholder: String
  @Binding var text: String
  var secure = false
  var keyboard: UIKeyboardType = .default
  var onSubmit: () -> Void = {}

  var body: some View {
    Group {
      if secure { SecureField(placeholder, text: $text) } else { TextField(placeholder, text: $text) }
    }
    .font(Fonts.body(16))
    .foregroundStyle(Palette.ink)
    .keyboardType(keyboard)
    .textInputAutocapitalization(.never)
    .autocorrectionDisabled()
    .padding(.horizontal, 12).padding(.vertical, 10)
    .background(Palette.tint, in: .rect(cornerRadius: 12))
    .onSubmit(onSubmit)
  }
}

/// A label with a line or two under it and a switch on the right.
struct ToggleRow: View {
  let title: String
  var about: String?
  var state: String?
  let on: Bool
  let set: (Bool) -> Void
  var body: some View {
    HStack(alignment: .center, spacing: 12) {
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(Fonts.body(16)).foregroundStyle(Palette.ink)
        if let about { Text(about).font(Fonts.body(13)).foregroundStyle(Palette.ink3) }
        if let state { Text(state).font(Fonts.body(13)).foregroundStyle(Palette.ink2) }
      }
      Spacer(minLength: 0)
      Toggle("", isOn: Binding(get: { on }, set: set)).labelsHidden().tint(Palette.accent)
    }
  }
}

private struct FieldLabel: View {
  let text: String
  var body: some View { Text(text).font(Fonts.medium(15)).foregroundStyle(Palette.ink) }
}

// MARK: - This device

private struct DevicePage: View {
  let me: Me
  @Environment(Session.self) private var session
  @Environment(Store.self) private var store
  @AppStorage("appearance") private var appearance = "system"
  @State private var busy = false
  @State private var error: String?
  @State private var note: String?
  @State private var enrol: EnrolLink?
  @State private var location = PhoneLocation.shared.status
  @State private var alarmsOn = PhoneAlarms.allowed

  private var locationText: String {
    switch location {
    case .authorizedAlways: "On. Agents can ask where you are, and \u{201C}tell me when I\u{2019}m near…\u{201D} works with the app closed."
    case .authorizedWhenInUse: "While using the app only. Allow it all the time so \u{201C}tell me when I\u{2019}m near…\u{201D} works with LifeOS closed."
    case .denied, .restricted: "Off. Turn it on in the iPhone's Settings › LifeOS › Location."
    default: "Off. Location gives weather where you are and \u{201C}tell me when I\u{2019}m near…\u{201D}."
    }
  }

  var body: some View {
    SectionBlock("Look") {
      Segments(options: [("system", "Match device"), ("light", "Light"), ("dark", "Dark")], value: $appearance)
    }
    SectionBlock("Notifications") {
      Dim("Approvals, finished replies and reminders, when you're not looking at LifeOS. Allow, No and Reply work from the notification.")
      Pill(label: "Turn on for this iPhone", kind: .plain, small: true) {
        Task {
          await AppDelegate.start()
          let s = await UNUserNotificationCenter.current().notificationSettings()
          note = s.authorizationStatus == .authorized ? "On." : "Off: allow LifeOS in the iPhone's Settings › Notifications."
        }
      }
      if let note { Dim(note) }
    }
    SectionBlock("Alarms") {
      Dim("Alarms from your tasks ring like the Clock app's, over the lock screen and through silent mode. Reminders come as notifications.")
      if alarmsOn { Dim("On for this iPhone.") }
      else { Pill(label: "Allow alarms", kind: .outline, small: true) { Task { alarmsOn = await PhoneAlarms.ask(); await PhoneAlarms.refresh(session.net) } } }
    }
    SectionBlock("Location") {
      Dim(locationText)
      if location != .authorizedAlways {
        Pill(label: location == .authorizedWhenInUse ? "Allow all the time" : "Allow location", kind: .outline, icon: "location", small: true) {
          PhoneLocation.shared.enable()
        }
      }
    }
    .task {
      while !Task.isCancelled {
        location = PhoneLocation.shared.status
        alarmsOn = PhoneAlarms.allowed
        try? await Task.sleep(for: .seconds(1.5))
      }
    }
    SectionBlock("Outside home") {
      VStack(alignment: .leading, spacing: 12) {
        if let outside = session.outside {
          ListRow(title: "This iPhone works anywhere",
                  detail: "\(outside.replacingOccurrences(of: "https://", with: "")) · now on \(Net.route.usesOutside ? "the outside address" : "the home address")")
        } else {
          Dim("Away from the home Wi-Fi, LifeOS is reached at its outside address, which only lets in devices with their own certificate.")
          Pill(label: busy ? "Setting up…" : "Use outside home", small: true) { useOutside() }.disabled(busy)
        }
        if let error { Dim(error).foregroundStyle(Palette.red) }
        Pill(label: "Add a device", kind: .soft, small: true) { addDevice() }
      }
    }
    SectionBlock("This iPhone") {
      VStack(spacing: 0) {
        ListRow(title: "Signed in as \(me.person.name)", detail: session.server.replacingOccurrences(of: "https://", with: ""))
        ListRow(title: "Live link", detail: store.connected ? "Connected" : "Reconnecting…")
      }
      Pill(label: "Sign out \(me.person.name)", kind: .danger, small: true) { session.signOut() }
    }
    .sheet(item: $enrol) { AddDeviceSheet(link: $0) }
  }

  private func useOutside() {
    busy = true
    error = nil
    Task {
      do { try await session.useOutside() } catch { self.error = error.localizedDescription }
      busy = false
    }
  }

  private func addDevice() {
    error = nil
    Task {
      do { enrol = try await store.net.call("POST", "/api/people/\(me.person.id)/enrol", json: Empty()) }
      catch { self.error = error.localizedDescription }
    }
  }
}

struct EnrolLink: Decodable, Identifiable { let link: String; let expiresAt: Date; var id: String { link } }

/// The QR a new phone scans with its Camera: it opens LifeOS there, which sets itself up (certificate and sign-in).
struct AddDeviceSheet: View {
  let link: EnrolLink

  var body: some View {
    VStack(spacing: 22) {
      Text("Add a device").font(Fonts.head(22)).foregroundStyle(Palette.ink)
      if let img = QR.image(link.link) {
        Image(uiImage: img).interpolation(.none).resizable().scaledToFit()
          .padding(16).background(.white, in: .rect(cornerRadius: 16))
          .frame(maxWidth: 280)
      }
      Text("On the new phone, install LifeOS, then point its Camera at this code. It works once, until \(link.expiresAt.formatted(date: .omitted, time: .shortened)).")
        .font(Fonts.body(15)).foregroundStyle(Palette.ink3).multilineTextAlignment(.center)
    }
    .padding(28)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Palette.surface)
    .presentationDetents([.large])
  }
}

enum QR {
  static func image(_ text: String) -> UIImage? {
    let f = CIFilter(name: "CIQRCodeGenerator")
    f?.setValue(Data(text.utf8), forKey: "inputMessage")
    f?.setValue("M", forKey: "inputCorrectionLevel")
    guard let out = f?.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
          let cg = CIContext().createCGImage(out, from: out.extent) else { return nil }
    return UIImage(cgImage: cg)
  }
}

// MARK: - Models

private struct ModelsPage: View {
  let settings: UserSettings
  let save: (any Encodable) async -> Void
  @Environment(Store.self) private var store
  @State private var models: [String: [ModelOption]] = [:]
  @State private var pick: Pick?

  struct ModelOption: Decodable, Hashable { let id: String; let label: String }
  struct UsageWindow: Decodable, Hashable { let usedPercent: Double; let resetsAt: Double?; let minutes: Int? }
  struct SideLimits: Decodable, Hashable {
    let name: String
    let fiveHour: UsageWindow?
    let week: UsageWindow?
    let blocked: Bool
    let freeAt: Double?
  }
  @State private var limits: [String: SideLimits]?
  struct Pick: Identifiable { let slot: String; let engine: String; var id: String { slot + engine } }

  /// The two subscriptions; OpenCode stays pickable per chat for its free models, but not as the default.
  static let engines = [("claude", "Claude"), ("codex", "ChatGPT")]
  static let slots = [
    ("defaults", "Chats", "New chats start on this."),
    ("homeModel", "Home", "Home asks and the 3am rebuild."),
    ("helperModel", "Helper", "Titles, summaries, small jobs."),
  ]

  /// "19:00" today, "Tue 19:00" later.
  private func resetTime(_ ms: Double) -> String {
    let d = Date(timeIntervalSince1970: ms / 1000)
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_GB")
    f.dateFormat = Calendar.current.isDateInToday(d) ? "HH:mm" : "EEE HH:mm"
    return f.string(from: d)
  }

  /// One subscription's two windows as bars.
  @ViewBuilder private func meter(_ side: SideLimits) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(side.name + (side.blocked ? " · used up" + (side.freeAt.map { " until \(resetTime($0))" } ?? "") : ""))
        .font(Fonts.body(16)).foregroundStyle(Palette.ink)
      if side.fiveHour == nil && side.week == nil {
        Dim("Not reported yet: it shows after the next chat on it.")
      }
      ForEach([("5 hours", side.fiveHour), ("Week", side.week)], id: \.0) { name, w in
        if let w {
          let pct = min(100, max(0, w.usedPercent))
          let reset = (w.resetsAt ?? 0) > Date().timeIntervalSince1970 * 1000 ? " · resets \(resetTime(w.resetsAt ?? 0))" : ""
          Text("\(name): \(Int(pct))% used\(reset)").font(Fonts.body(12)).foregroundStyle(Palette.ink3)
          GeometryReader { g in
            ZStack(alignment: .leading) {
              Capsule().fill(Palette.select)
              Capsule().fill(pct >= 90 ? Palette.red : Palette.accent).frame(width: g.size.width * pct / 100)
            }
          }
          .frame(height: 4)
        }
      }
    }
    .padding(.vertical, 8)
  }

  var body: some View {
    SectionBlock("Usage left") {
      Dim("What each subscription has used, as it last reported. When one runs out, its chats carry on with the other.")
      if let limits {
        ForEach(["claude", "codex"], id: \.self) { k in
          if let side = limits[k] { meter(side) }
        }
      } else {
        Dim("Loading…")
      }
    }
    .task {
      while !Task.isCancelled {
        if let l: [String: SideLimits] = try? await store.net.get("/api/limits") { limits = l }
        try? await Task.sleep(for: .seconds(60))
      }
    }
    SectionBlock("Auto routing") {
      ToggleRow(
        title: "Start new chats on Auto",
        about: "A quick judge reads the first messages and picks the model and effort for the work, on whichever subscription has more left; pictures and long documents go to ChatGPT. Home takes Sonnet or GPT 6.2 Sol. Pick a model in a chat to override it.",
        on: settings.auto ?? true) { v in Task { await save(["auto": v]) } }
    }
    SectionBlock("Default engine") {
      Segments(options: Self.engines.map { ($0.0, $0.1) }, value: Binding(
        get: { settings.defaultEngine },
        set: { v in let b: [String: String] = ["defaultEngine": v]; Task { await save(b) } }))
    }
    ForEach(Self.slots, id: \.0) { slot, title, hint in
      SectionBlock(title) {
        Dim(hint)
        VStack(spacing: 0) {
          ForEach(Self.engines, id: \.0) { engine, name in
            Button { pick = Pick(slot: slot, engine: engine) } label: {
              VStack(alignment: .leading, spacing: 2) {
                let used = settings.defaultEngine == engine
                Text(name + (used ? " · in use" : " · used only when the default engine is \(name)"))
                  .font(Fonts.body(12)).foregroundStyle(Palette.ink3)
                Text(label(engine, current(slot)[engine] ?? "")).font(Fonts.body(16))
                  .foregroundStyle(used ? Palette.ink : Palette.ink3)
              }
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(.vertical, 10)
              .contentShape(.rect)
              .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
            }
            .buttonStyle(.plain)
          }
        }
      }
    }
    SectionBlock("Compact long chats") {
      Dim("When a chat fills this much of what the model can hold, its earlier messages become a summary so it can keep going. The transcript and page stay as they are. You can also compact any chat from its menu.")
      Segments(options: [("70", "70%"), ("80", "80%"), ("90", "90%"), ("0", "Never")], value: Binding(
        get: { String(settings.compactAt ?? 80) },
        set: { v in let b: [String: Int] = ["compactAt": Int(v) ?? 80]; Task { await save(b) } }))
    }
    SectionBlock("Dictation") {
      ToggleRow(
        title: "Tidy what you dictate",
        about: "The helper model drops ums and false starts, applies your spoken corrections and fixes names. Undo brings back your exact words. Off: a Tidy button instead.",
        on: settings.dictationTidy ?? true) { v in Task { await save(["dictationTidy": v]) } }
    }
    SectionBlock("Reading aloud") {
      Dim("The voice for the speaker on replies, pages and notes. It runs on your Mac, so nothing is sent anywhere. Tap one to hear it.")
      Segments(options: [("emma", "Emma"), ("george", "George"), ("fable", "Fable")], value: Binding(
        get: { settings.voice ?? "emma" },
        set: { v in
          let name = v.capitalized
          Reader.shared.read(ReadSource(key: "voice:\(v)", title: "\(name)’s voice", text: "Hello, I’m \(name). This is how I’ll read your replies, pages and notes.", voice: v), store.net)
          Task { await save(["voice": v]) }
        }))
    }
    Color.clear.frame(height: 1)
      .task { models = (try? await store.net.get("/api/models")) ?? [:] }
      .sheet(item: $pick) { p in
        ScrollView {
          VStack(spacing: 0) {
            ForEach(models[p.engine] ?? [], id: \.id) { m in
              let on = current(p.slot)[p.engine] == m.id
              Button {
                var next = current(p.slot)
                next[p.engine] = m.id
                pick = nil
                Task { await save([p.slot: next]) }
              } label: {
                HStack {
                  Text(m.label).font(Fonts.body(16)).foregroundStyle(on ? Palette.accent : Palette.ink)
                  Spacer()
                  if on { Image(systemName: "checkmark").foregroundStyle(Palette.accent) }
                }
                .padding(.vertical, 12)
                .contentShape(.rect)
              }
              .buttonStyle(.plain)
            }
          }
          .padding(20)
        }
        .background(Palette.surface)
        .presentationDetents([.medium, .large])
      }
  }

  private func current(_ slot: String) -> [String: String] {
    switch slot {
    case "homeModel": settings.homeModel
    case "helperModel": settings.helperModel
    default: settings.defaults
    }
  }

  private func label(_ engine: String, _ id: String) -> String {
    models[engine]?.first { $0.id == id }?.label ?? id
  }
}

// MARK: - Briefing

private struct BriefingPage: View {
  let briefing: Briefing
  let save: (any Encodable) async -> Void
  @Environment(Store.self) private var store
  @State private var weather: Weather?
  @State private var topic = ""

  struct Weather: Decodable {
    struct Now: Decodable { let temp: Double; let sky: String }
    struct Today: Decodable { let min: Double; let max: Double; let rain: Int }
    struct At: Decodable { let name: String }
    let now: Now?
    let today: Today?
    let place: At?
  }

  private var commute: Briefing.Commute { briefing.commute ?? .init(days: [1, 2, 3, 4, 5], leave: "08:00", back: "17:30") }

  private func put(_ change: (inout Briefing) -> Void) {
    var b = briefing
    change(&b)
    let next = b
    Task {
      await save(["briefing": next])
      weather = try? await store.net.get("/api/weather")
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 22) {
      if let w = weather, let now = w.now, let t = w.today {
        (Text("\(Int(now.temp.rounded()))° \(now.sky) now · \(Int(t.min.rounded()))–\(Int(t.max.rounded()))° today\(t.rain >= 40 ? " · \(t.rain)% rain" : "")")
          .foregroundStyle(Palette.ink)
          + Text(w.place.map { " · \($0.name.components(separatedBy: ",")[0])" } ?? "").foregroundStyle(Palette.ink4))
          .font(Fonts.body(16))
      }
      PlaceField(label: "Home", hint: "Weather where you are most days.", place: briefing.home) { p in put { $0.home = p } }
      PlaceField(label: "Work", hint: "Weather for the way back.", place: briefing.work) { p in put { $0.work = p } }
      VStack(alignment: .leading, spacing: 10) {
        FieldLabel(text: "Work days")
        HStack(spacing: 8) {
          ForEach(0..<7, id: \.self) { i in
            let on = briefing.commute?.days.contains(i) ?? false
            Button {
              let c = commute
              let days = on ? c.days.filter { $0 != i } : (c.days + [i]).sorted()
              put { $0.commute = .init(days: days, leave: c.leave, back: c.back) }
            } label: {
              Text(["S", "M", "T", "W", "T", "F", "S"][i]).font(Fonts.medium(14))
                .foregroundStyle(on ? Palette.onAccent : Palette.ink3)
                .frame(width: 38, height: 38)
                .background(on ? Palette.accent : Palette.tint, in: .circle)
            }
            .buttonStyle(.plain)
          }
        }
        HStack(spacing: 10) {
          TimeField(label: "Leave", value: commute.leave) { v in let c = commute; put { $0.commute = .init(days: c.days, leave: v, back: c.back) } }
          TimeField(label: "Back", value: commute.back) { v in let c = commute; put { $0.commute = .init(days: c.days, leave: c.leave, back: v) } }
        }
      }
      MailAndCalendar()
      VStack(alignment: .leading, spacing: 10) {
        FieldLabel(text: "News to watch")
        Dim("Companies, tickers, your line of work, places. Home mentions news only when it touches you.")
        if !briefing.news.isEmpty {
          FlowLayout(spacing: 6) {
            ForEach(briefing.news, id: \.self) { n in
              Button { put { $0.news.removeAll { $0 == n } } } label: {
                HStack(spacing: 4) {
                  Text(n).font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink2)
                  Image(systemName: "xmark").font(.system(size: 11)).foregroundStyle(Palette.ink3)
                }
                .padding(.vertical, 6).padding(.horizontal, 12)
                .background(Palette.tint, in: .capsule)
              }
              .buttonStyle(.plain)
              .accessibilityLabel("Remove \(n)")
            }
          }
        }
        Field(placeholder: "Add a topic", text: $topic) {
          let v = topic.trimmingCharacters(in: .whitespaces)
          topic = ""
          if !v.isEmpty, !briefing.news.contains(v) { put { $0.news.append(v) } }
        }
      }
    }
    .task { weather = try? await store.net.get("/api/weather") }
  }
}

private struct PlaceField: View {
  let label: String
  let hint: String
  let place: Place?
  let pick: (Place?) -> Void
  @Environment(Store.self) private var store
  @State private var editing = false
  @State private var q = ""
  @State private var hits: [Place] = []
  @State private var err = ""

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 8) {
        VStack(alignment: .leading, spacing: 2) {
          FieldLabel(text: label)
          Text(place?.name ?? hint).font(Fonts.body(13)).foregroundStyle(Palette.ink3)
        }
        Spacer(minLength: 0)
        Pill(label: editing ? "Cancel" : place == nil ? "Set" : "Change", kind: .plain, small: true) { editing.toggle(); q = "" }
        if place != nil, !editing {
          Button { pick(nil) } label: { Image(systemName: "xmark").foregroundStyle(Palette.ink3) }
            .buttonStyle(.plain).accessibilityLabel("Clear \(label)")
        }
      }
      if editing {
        Field(placeholder: "Town, street or postcode", text: $q)
        ForEach(hits, id: \.self) { h in
          Button {
            pick(Place(name: h.name.components(separatedBy: ", ").prefix(2).joined(separator: ", "), lat: h.lat, lon: h.lon))
            editing = false
            q = ""
          } label: {
            HStack(spacing: 8) {
              Image(systemName: "mappin").foregroundStyle(Palette.ink3)
              Text(h.name).font(Fonts.body(15)).foregroundStyle(Palette.ink2).multilineTextAlignment(.leading)
            }
            .padding(.vertical, 6)
          }
          .buttonStyle(.plain)
        }
        if !err.isEmpty { Dim(err) }
      }
    }
    .task(id: q) {
      guard q.trimmingCharacters(in: .whitespaces).count >= 3 else { hits = []; return }
      try? await Task.sleep(for: .milliseconds(500))
      guard !Task.isCancelled else { return }
      do {
        hits = try await store.net.get("/api/places", query: ["q": q])
        err = hits.isEmpty ? "Nothing found. Try a postcode." : ""
      } catch { err = error.localizedDescription }
    }
  }
}

private struct TimeField: View {
  let label: String
  let value: String
  let save: (String) -> Void
  @State private var v = ""

  private var ok: Bool { v.wholeMatch(of: /([01]\d|2[0-3]):[0-5]\d/) != nil }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(Fonts.body(13)).foregroundStyle(Palette.ink3)
      Field(placeholder: "08:00", text: $v, keyboard: .numbersAndPunctuation) { if ok, v != value { save(v) } }
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(ok ? .clear : Palette.red))
    }
    .onAppear { v = value }
    .onChange(of: value) { _, n in v = n }
  }
}

/// Gmail (app password) and Google Calendar (secret iCal address), read only. Each is tested before it's kept.
private struct MailAndCalendar: View {
  @Environment(Store.self) private var store
  @State private var st: Accounts?
  @State private var user = ""
  @State private var pass = ""
  @State private var ical = ""
  @State private var busy = ""
  @State private var note = ""

  struct Accounts: Decodable { let gmail: String?; let calendar: Bool }
  struct Gmail: Encodable { let user: String; let pass: String }
  struct GmailBody: Encodable { let gmail: Gmail? }
  struct IcalBody: Encodable { let ical: String? }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            FieldLabel(text: "Gmail")
            Text(st?.gmail.map { "Reading \($0) (read only)." }
              ?? "Home reads what needs you. Needs an app password: Google Account › Security › 2-Step Verification › App passwords.")
              .font(Fonts.body(13)).foregroundStyle(Palette.ink3)
          }
          Spacer(minLength: 0)
          if st?.gmail != nil { Pill(label: "Remove", kind: .plain, small: true) { put("gmail", GmailBody(gmail: nil)) } }
        }
        if let st, st.gmail == nil {
          Field(placeholder: "you@gmail.com", text: $user, keyboard: .emailAddress)
          Field(placeholder: "App password (16 letters)", text: $pass, secure: true)
          Pill(label: busy == "gmail" ? "Checking…" : "Connect Gmail", kind: .soft, small: true) {
            put("gmail", GmailBody(gmail: Gmail(user: user, pass: pass)))
          }
          .disabled(!busy.isEmpty || user.isEmpty || pass.isEmpty)
        }
      }
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            FieldLabel(text: "Calendar")
            Text(st?.calendar == true ? "Connected (read only)."
              : "Today’s events on Home. Google Calendar › Settings › your calendar › “Secret address in iCal format”.")
              .font(Fonts.body(13)).foregroundStyle(Palette.ink3)
          }
          Spacer(minLength: 0)
          if st?.calendar == true { Pill(label: "Remove", kind: .plain, small: true) { put("ical", IcalBody(ical: nil)) } }
        }
        if let st, !st.calendar {
          Field(placeholder: "https://calendar.google.com/calendar/ical/…/basic.ics", text: $ical, keyboard: .URL)
          Pill(label: busy == "ical" ? "Checking…" : "Connect calendar", kind: .soft, small: true) { put("ical", IcalBody(ical: ical)) }
            .disabled(!busy.isEmpty || ical.isEmpty)
        }
      }
      if !note.isEmpty { Dim(note).foregroundStyle(Palette.red) }
    }
    .task { st = try? await store.net.get("/api/accounts") }
  }

  /// Nil values are sent as JSON null (that's how the server knows to remove).
  private func put(_ what: String, _ body: some Encodable) {
    busy = what
    note = ""
    Task {
      do {
        let net = store.net
        let data = try Net.encoder.encode(NullKeeping(body))
        st = try Net.decoder.decode(Accounts.self, from: try await net.send(net.request("PUT", "/api/accounts", body: data)))
        user = ""; pass = ""; ical = ""
      } catch { note = error.localizedDescription }
      busy = ""
    }
  }
}

/// JSONEncoder leaves out nil optionals; the accounts call needs an explicit null to remove one.
private struct NullKeeping<T: Encodable>: Encodable {
  let value: T
  init(_ v: T) { value = v }
  func encode(to e: Encoder) throws {
    var c = e.container(keyedBy: Key.self)
    if let g = value as? MailAndCalendar.GmailBody {
      if let gm = g.gmail { try c.encode(gm, forKey: Key("gmail")) } else { try c.encodeNil(forKey: Key("gmail")) }
    } else if let i = value as? MailAndCalendar.IcalBody {
      if let s = i.ical { try c.encode(s, forKey: Key("ical")) } else { try c.encodeNil(forKey: Key("ical")) }
    } else {
      try value.encode(to: e)
    }
  }
  struct Key: CodingKey {
    var stringValue: String
    var intValue: Int? { nil }
    init(_ s: String) { stringValue = s }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue _: Int) { nil }
  }
}

// MARK: - Apps

private struct AppsPage: View {
  @Environment(Store.self) private var store
  @State private var apps: [AppStatus] = []
  @State private var error: String?

  struct AppStatus: Decodable, Identifiable {
    let id: String
    let name: String
    let about: String
    let multi: Bool
    let builtin: Bool
    let active: String?
    let accounts: [Account]
    struct Account: Decodable, Identifiable { let id: String; let name: String; let email: String? }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 24) {
      ForEach(apps.filter { !$0.builtin }) { a in AppRow(app: a) { await load() } }
      if let error { Dim(error).foregroundStyle(Palette.red) }
    }
    .task { await load() }
  }

  private func load() async {
    do { apps = try await store.net.get("/api/apps") } catch { self.error = error.localizedDescription }
  }
}

private struct AppRow: View {
  let app: AppsPage.AppStatus
  let refresh: () async -> Void
  @Environment(Store.self) private var store
  @Environment(\.openURL) private var openURL
  @State private var busy = false
  @State private var note = ""

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(app.name).font(Fonts.ui(16, .semibold)).foregroundStyle(Palette.ink)
        Spacer()
        if app.accounts.isEmpty { Dim("Not connected") }
      }
      Dim(app.about)
      ForEach(app.accounts) { a in
        let on = a.id == app.active
        HStack(spacing: 10) {
          Button {
            guard !on else { return }
            Task { try? await store.net.fire("POST", "/api/apps/\(app.id)/accounts/\(a.id)/use"); await refresh() }
          } label: {
            HStack(spacing: 10) {
              Image(systemName: on ? "largecircle.fill.circle" : "circle").foregroundStyle(on ? Palette.accent : Palette.ink4)
              VStack(alignment: .leading, spacing: 1) {
                Text(a.name).font(Fonts.body(15)).foregroundStyle(Palette.ink)
                if let e = a.email { Dim(e) }
              }
              Spacer(minLength: 0)
            }
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          Button("Disconnect") {
            Task {
              do { try await store.net.fire("DELETE", "/api/apps/\(app.id)/accounts/\(a.id)") } catch { note = error.localizedDescription }
              await refresh()
            }
          }
          .font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.red).buttonStyle(.plain)
        }
        .padding(.vertical, 8)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
      }
      if app.accounts.isEmpty || app.multi {
        Pill(label: busy ? "Waiting…" : app.accounts.isEmpty ? "Connect" : "Connect another account",
             kind: app.accounts.isEmpty ? .primary : .outline, small: true) { connect() }
          .disabled(busy)
      }
      if !note.isEmpty { Dim(note) }
    }
  }

  /// Opens the app's Allow page in Safari, then waits (up to 10 minutes) for the answer.
  private func connect() {
    busy = true
    note = ""
    Task {
      struct Started: Decodable { let url: String; let code: String }
      struct Check: Decodable { let status: String }
      do {
        let s: Started = try await store.net.call("POST", "/api/apps/\(app.id)/connect", json: Empty())
        if let u = URL(string: s.url) { openURL(u) }
        note = "Allow LifeOS in \(app.name), signed in as the account you want."
        let until = Date.now.addingTimeInterval(600)
        while Date.now < until {
          try await Task.sleep(for: .seconds(2.5))
          let r: Check = try await store.net.call("POST", "/api/apps/\(app.id)/connect/\(s.code)", json: Empty())
          if r.status == "pending" { continue }
          note = r.status == "allowed" ? "Connected." : r.status == "denied" ? "Not allowed." : "The link ran out. Try again."
          break
        }
      } catch { note = error.localizedDescription }
      busy = false
      await refresh()
    }
  }
}

// MARK: - Browsers

private struct BrowsersPage: View {
  let browsers: UserSettings.Browsers
  let save: (any Encodable) async -> Void
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var status: UserSettings.Browsers?

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      ToggleRow(
        title: "Mac browser",
        about: "The Mac's own Chrome. Sign in to a site there once and agents use it from then on. Works whatever phone you're on, app open or not.",
        state: status.map { $0.mac ? "Running" : "Not running: start the agents' Chrome on the Mac" },
        on: browsers.mac) { v in var b = browsers; b.mac = v; let n = b; Task { await save(["browsers": n]) } }
      ToggleRow(
        title: "Phone browser",
        about: "The Android app's agent tab, on the phone itself. Hands you logins and payments there.",
        state: status.map { $0.phone ? "Phone connected" : "Phone not connected right now" },
        on: browsers.phone) { v in var b = browsers; b.phone = v; let n = b; Task { await save(["browsers": n]) } }
      Dim("With both on, agents use the Mac browser for sites it's signed in to and the phone when the task needs your phone.")
      Pill(label: "Open the Mac browser", kind: .outline) { router.push(.macBrowser(open: nil)) }
    }
    .task { status = try? await store.net.get("/api/browsers") }
  }
}

// MARK: - Notebooks and blocks

private struct NotebooksPage: View {
  let backstop: Bool
  let admin: Bool
  let save: (any Encodable) async -> Void
  @Environment(Store.self) private var store
  @State private var blocks: [Block]?

  struct Block: Decodable, Identifiable { let name: String; let about: String?; let keptBy: String; var id: String { name } }

  var body: some View {
    SectionBlock("Notebooks") {
      ToggleRow(
        title: "File what chats missed",
        about: "A few minutes after a chat goes quiet, a small model reads the new turns and adds anything worth keeping to your notebooks. The chat says what it filed.",
        on: backstop) { v in Task { await save(["backstop": v]) } }
    }
    SectionBlock("Block library") {
      if let blocks, blocks.isEmpty {
        Dim("None yet. When an agent builds a block for a chat, “Keep this block” under it adds it here.")
      }
      VStack(spacing: 0) {
        ForEach(blocks ?? []) { b in
          HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
              Text(b.name).font(Fonts.mono(14)).foregroundStyle(Palette.ink)
              Text([b.about ?? "", "kept by \(b.keptBy)"].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(Fonts.body(13)).foregroundStyle(Palette.ink3)
            }
            Spacer(minLength: 0)
            if admin {
              Button {
                Task {
                  let name = b.name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? b.name
                  if let r: [Block] = try? await store.net.call("DELETE", "/api/blocks/\(name)", json: Empty()) { blocks = r }
                }
              } label: { Image(systemName: "trash").foregroundStyle(Palette.ink3) }
                .buttonStyle(.plain).accessibilityLabel("Remove \(b.name)")
            }
          }
          .padding(.vertical, 12)
          .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
        }
      }
    }
    Color.clear.frame(height: 1).task { blocks = try? await store.net.get("/api/blocks") }
  }
}

// MARK: - People and devices

private struct PeoplePage: View {
  let me: Person
  @Environment(Store.self) private var store
  @State private var people: [PersonView] = []
  @State private var name = ""
  @State private var shell = false
  @State private var note = ""
  @State private var code: Code?
  @State private var enrol: EnrolLink?

  struct Code { let who: String; let code: String }

  struct PersonView: Decodable, Identifiable {
    let id: String
    let name: String
    let admin: Bool
    let shell: Bool?
    let devices: [Device]
    struct Device: Decodable, Identifiable {
      let id: String
      let label: String
      let createdAt: String
      let lastUsed: String?
      let current: Bool
      let certificate: Bool?
    }
  }

  var body: some View {
    if let code {
      CardBox(hot: true) {
        HStack {
          Text("Sign-in code for \(code.who)").font(Fonts.head(17)).foregroundStyle(Palette.ink)
          Spacer()
          Button { self.code = nil } label: { Image(systemName: "xmark").foregroundStyle(Palette.ink3) }.buttonStyle(.plain)
        }
        Text(code.code.count == 6 ? "\(code.code.prefix(3)) \(code.code.suffix(3))" : code.code)
          .font(Fonts.mono(34)).tracking(4).foregroundStyle(Palette.ink).textSelection(.enabled)
        Dim("On the new device, enter this code in LifeOS. It works once, for 30 minutes. For a phone, Add a phone (a QR code) is easier.")
      }
    }
    SectionBlock("Your devices") {
      ForEach(people.filter { $0.id == me.id }) { p in
        PersonCard(p: p, me: true, admin: me.admin, onCode: { invite(p) }, onEnrol: { qr(p) }, refresh: load)
      }
    }
    if me.admin {
      SectionBlock("People") {
        VStack(alignment: .leading, spacing: 12) {
          ForEach(people.filter { $0.id != me.id }) { p in
            PersonCard(p: p, me: false, admin: true, onCode: { invite(p) }, onEnrol: { qr(p) }, refresh: load)
          }
          CardBox {
            Text("Add someone").font(Fonts.head(17)).foregroundStyle(Palette.ink)
            Field(placeholder: "Their name", text: $name)
            ToggleRow(title: "Shell access (commands and code)", on: shell) { shell = $0 }
            Pill(label: "Add and get a sign-in code", small: true) { add() }
              .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
          }
        }
      }
    }
    if !note.isEmpty { Dim(note).foregroundStyle(Palette.red) }
    Color.clear.frame(height: 1)
      .task { await load() }
      .sheet(item: $enrol) { AddDeviceSheet(link: $0) }
  }

  private func load() async {
    do { people = try await store.net.get("/api/people") } catch { note = error.localizedDescription }
  }

  private func invite(_ p: PersonView) {
    struct R: Decodable { let code: String }
    Task {
      do {
        let r: R = try await store.net.call("POST", "/api/people/\(p.id)/invite", json: Empty())
        code = Code(who: p.name, code: r.code)
      } catch { note = error.localizedDescription }
    }
  }

  private func qr(_ p: PersonView) {
    Task {
      do { enrol = try await store.net.call("POST", "/api/people/\(p.id)/enrol", json: Empty()) }
      catch { note = error.localizedDescription }
    }
  }

  private func add() {
    struct B: Encodable { let name: String; let shell: Bool }
    struct R: Decodable { struct P: Decodable { let name: String }; let person: P; let code: String }
    Task {
      do {
        let r: R = try await store.net.call("POST", "/api/people", json: B(name: name.trimmingCharacters(in: .whitespaces), shell: shell))
        code = Code(who: r.person.name, code: r.code)
        name = ""
        shell = false
        await load()
      } catch { note = error.localizedDescription }
    }
  }
}

private struct PersonCard: View {
  let p: PeoplePage.PersonView
  let me: Bool
  let admin: Bool
  let onCode: () -> Void
  let onEnrol: () -> Void
  let refresh: () async -> Void
  @Environment(Store.self) private var store
  @State private var err = ""

  var body: some View {
    CardBox {
      (Text(p.name).font(Fonts.head(17)).foregroundStyle(Palette.ink)
        + Text(me ? " · you" : "").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4)
        + Text(p.admin ? " · owner" : "").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4))
      if admin {
        ToggleRow(title: "Shell access", on: p.shell ?? false) { v in change(["shell": v]) }
        if !me { ToggleRow(title: "Owner (manages people and access)", on: p.admin) { v in change(["admin": v]) } }
      }
      Text(p.devices.isEmpty ? "Not signed in anywhere yet" : "Signed in on \(p.devices.count) device\(p.devices.count > 1 ? "s" : "")")
        .font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink3)
      ForEach(p.devices) { d in
        HStack(spacing: 10) {
          VStack(alignment: .leading, spacing: 1) {
            (Text(d.label).foregroundStyle(Palette.ink2)
              + Text(d.current ? " · this one" : "").foregroundStyle(Palette.ink4)
              + Text(d.certificate == true ? " · works outside home" : "").foregroundStyle(Palette.ink4))
              .font(Fonts.medium(15))
            Text(d.lastUsed.map { "Last used \(ago($0) == "now" ? "just now" : ago($0) + " ago")" } ?? "Added \(ago(d.createdAt) == "now" ? "just now" : ago(d.createdAt) + " ago")")
              .font(Fonts.ui(12, .regular)).foregroundStyle(Palette.ink4)
          }
          Spacer(minLength: 0)
          if !d.current {
            Button { signOut(d.id) } label: { Image(systemName: "rectangle.portrait.and.arrow.right").foregroundStyle(Palette.ink3) }
              .buttonStyle(.plain).accessibilityLabel("Sign out \(d.label)")
          }
        }
        .padding(.vertical, 4)
      }
      HStack(spacing: 8) {
        Pill(label: "Add a phone (QR)", kind: .soft, icon: "qrcode", small: true, action: onEnrol)
        Pill(label: "Sign-in code", kind: .plain, small: true, action: onCode)
      }
      if p.devices.contains(where: { !$0.current }), admin || me {
        Pill(label: "Sign out everywhere else", kind: .plain, small: true) {
          for d in p.devices where !d.current { signOut(d.id) }
        }
      }
      if !err.isEmpty { Dim(err).foregroundStyle(Palette.red) }
    }
  }

  private func change(_ patch: [String: Bool]) {
    Task {
      do { try await store.net.fire("PATCH", "/api/people/\(p.id)", json: patch); await refresh() } catch { err = error.localizedDescription }
    }
  }

  private func signOut(_ device: String) {
    Task {
      do { try await store.net.fire("DELETE", "/api/people/\(p.id)/devices/\(device)"); await refresh() } catch { err = error.localizedDescription }
    }
  }
}

/// Wraps chips onto as many lines as they need.
struct FlowLayout: Layout {
  var spacing: CGFloat = 6
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
    let width = proposal.width ?? .infinity
    var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
    for v in subviews {
      let s = v.sizeThatFits(.unspecified)
      if x > 0, x + s.width > width { x = 0; y += line + spacing; line = 0 }
      x += s.width + spacing
      line = max(line, s.height)
      widest = max(widest, x)
    }
    return CGSize(width: min(widest, width), height: y + line)
  }

  func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
    var x = bounds.minX, y = bounds.minY, line: CGFloat = 0
    for v in subviews {
      let s = v.sizeThatFits(.unspecified)
      if x > bounds.minX, x + s.width > bounds.maxX { x = bounds.minX; y += line + spacing; line = 0 }
      v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
      x += s.width + spacing
      line = max(line, s.height)
    }
  }
}
