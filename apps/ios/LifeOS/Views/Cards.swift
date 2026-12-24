import Charts
import SwiftUI

/// ```card blocks drawn natively, as the web's Cards.tsx: one JSON object with a kind (jobs, table, chart, stats,
/// kv, progress, list, files, controls, approval, images). Buttons "say" a message into the chat as you, "act" in the app
/// (the card redraws with its answer) or open a link; a live card refreshes until it's done. A kind this doesn't
/// know goes to the web view instead (see RichOrNative).
struct CardView: View {
  static let kinds: Set<String> = ["jobs", "table", "chart", "stats", "kv", "progress", "list", "files", "controls", "approval", "images"]
  static func draws(_ d: JSON) -> Bool { kinds.contains(d["kind"].str) }

  let data: JSON
  @Environment(Store.self) private var store
  @Environment(\.richChat) private var chat
  @Environment(Panel.self) private var panel
  @Environment(\.openURL) private var openURL
  @Environment(\.colorScheme) private var scheme
  @State private var current: JSON?
  @State private var note = ""
  @State private var err = ""

  var body: some View {
    let d = current ?? data
    let signals = scheme == .dark
    let radius: CGFloat = signals ? 18 : 16
    VStack(alignment: .leading, spacing: 12) {
      if d["app"].truthy || d["module"].truthy || d["title"].truthy {
        VStack(alignment: .leading, spacing: 4) {
          if d["app"].truthy || d["module"].truthy {
            HStack(spacing: 6) {
              if d["app"].truthy {
                Text(d["app"].str.uppercased()).font(Fonts.ui(11, .bold)).tracking(1).foregroundStyle(Palette.accent)
              }
              if d["module"].truthy { Text(d["module"].str).font(Fonts.ui(11)).foregroundStyle(Palette.ink3) }
            }
          }
          if d["title"].truthy { Text(d["title"].str).font(Fonts.ui(17, .semibold)).foregroundStyle(Palette.ink) }
          if d["subtitle"].truthy { Dimmed(d["subtitle"].str) }
        }
      }
      if d["empty"].truthy && d["items"].array.isEmpty && d["rows"].array.isEmpty {
        Dimmed(d["empty"].str)
      } else {
        kindBody(d)
      }
      let actions = d["actions"].array.map(CardAction.init).filter(\.usable)
      if !actions.isEmpty, !d["state"].truthy { CardButtons(actions: actions, run: run) }
      if !note.isEmpty { Dimmed(note) }
      if !err.isEmpty { Text(err).font(Fonts.body(13)).foregroundStyle(Palette.red) }
      if let u = URL(string: d["link"]["url"].str), u.scheme?.hasPrefix("http") == true {
        Button { openURL(u) } label: {
          Text("\(d["link"]["label"].str.isEmpty ? "Open" : d["link"]["label"].str) ›")
            .font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.link)
        }
        .buttonStyle(.plain)
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.card, in: .rect(cornerRadius: radius))
    .overlay(RoundedRectangle(cornerRadius: radius).stroke(Palette.border, lineWidth: signals ? 1.5 : 1))
    .task(id: d["live"].str) { await live(d["live"].str) }
  }

  @ViewBuilder private func kindBody(_ d: JSON) -> some View {
    switch d["kind"].str {
    case "jobs": JobsKind(d: d, say: say, run: run)
    case "table": TableKind(d: d)
    case "chart": ChartKind(d: d)
    case "stats": StatsKind(d: d)
    case "kv": KvKind(d: d, say: say)
    case "progress": ProgressKind(d: d)
    case "list": ListKind(d: d, say: say)
    case "files": FilesKind(d: d)
    case "controls": ControlsKind(d: d, say: say)
    case "approval": ApprovalKind(d: d)
    case "images": ImagesKind(d: d, say: say)
    default: Dimmed(String(d.str.prefix(300)))
    }
  }

  /// A live card asks the app for its latest version until it says it's done.
  private func live(_ ref: String) async {
    guard !ref.isEmpty else { return }
    var wait = 4.0
    while !Task.isCancelled {
      try? await Task.sleep(for: .seconds(wait))
      guard !Task.isCancelled,
            let raw = try? await store.net.send(store.net.request("GET", "/api/cards/live", query: ["ref": ref])),
            let r = JSON.parse(String(decoding: raw, as: UTF8.self))
      else { return }
      if r["card"].isObject { current = r["card"] }
      if r["done"].truthy { return }
      wait = max(3, r["every"].number ?? 5)
    }
  }

  private func say(_ text: String) {
    err = ""
    guard let chat else {
      note = ""
      err = "This card isn’t in a chat, so its buttons have nowhere to send."
      return
    }
    note = "Sending…"
    Task {
      do {
        try await store.send(chat, text: text, files: [])
        note = "Sent to the chat: “\(text.count > 80 ? String(text.prefix(80)) + "…" : text)”"
        // On a page the chat isn't on screen: open it, where the answer comes.
        if panel.chat == chat { panel.open = true }
      } catch {
        note = ""
        err = "Couldn’t send: \(error.localizedDescription)"
      }
    }
  }

  private func run(_ a: CardAction) {
    if !a.act.isEmpty {
      err = ""
      Task {
        do {
          let raw = try await store.net.send(store.net.request(
            "POST", "/api/cards/act", body: try JSONSerialization.data(withJSONObject: ["ref": a.act])))
          let r = JSON.parse(String(decoding: raw, as: UTF8.self)) ?? .null
          if r["card"].isObject { current = r["card"] } else if r["error"].truthy { err = r["error"].str }
        } catch {
          err = error.localizedDescription
        }
      }
    } else if let u = URL(string: a.url), u.scheme?.hasPrefix("http") == true {
      openURL(u)
    } else if !a.say.isEmpty {
      say(a.say)
    }
  }
}

struct CardAction: Hashable {
  var label: String
  var say = ""
  var url = ""
  var act = ""
  init(label: String, say: String = "", url: String = "", act: String = "") {
    self.label = label; self.say = say; self.url = url; self.act = act
  }
  init(_ j: JSON) { self.init(label: j["label"].str, say: j["say"].str, url: j["url"].str, act: j["act"].str) }
  var usable: Bool { !say.isEmpty || !url.isEmpty || !act.isEmpty }
}

private struct CardButtons: View {
  let actions: [CardAction]
  let run: (CardAction) -> Void
  var body: some View {
    FlowRow(spacing: 8) {
      ForEach(Array(actions.enumerated()), id: \.offset) { i, a in
        Button { run(a) } label: {
          Text(a.label).font(Fonts.ui(14, .semibold)).foregroundStyle(i == 0 ? Palette.onAccent : Palette.ink)
            .padding(.vertical, 7).padding(.horizontal, 14)
            .background(i == 0 ? Palette.accent : .clear, in: Capsule())
            .overlay(Capsule().stroke(i == 0 ? Palette.accent : Palette.ruleStrong, lineWidth: 1.5))
        }
        .buttonStyle(.plain)
      }
    }
  }
}

// MARK: - Shared bits

private struct Dimmed: View {
  let text: String
  var color: Color = Palette.ink4
  init(_ text: String, color: Color = Palette.ink4) { self.text = text; self.color = color }
  var body: some View { Text(text).font(Fonts.body(13)).lineSpacing(3).foregroundStyle(color) }
}

private struct BodyText: View {
  let text: String
  var color: Color = Palette.ink2
  init(_ text: String, color: Color = Palette.ink2) { self.text = text; self.color = color }
  var body: some View { Text(text).font(Fonts.body(15)).lineSpacing(4).foregroundStyle(color) }
}

/// A row with a rule under it (kv, list, files).
private struct RuledRow<Content: View>: View {
  var last = false
  @ViewBuilder let content: Content
  var body: some View {
    HStack(spacing: 8) { content }
      .padding(.vertical, 10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .overlay(alignment: .bottom) { if !last { Rectangle().fill(Palette.rule).frame(height: 1) } }
  }
}

/// The first `show` items, then "Show N more".
private struct More<Item, Row: View>: View {
  let items: [Item]
  let show: Double?
  @ViewBuilder let row: (Item, Int) -> Row
  @State private var all = false
  var body: some View {
    let n = show.map(Int.init) ?? items.count
    let list = all ? items : Array(items.prefix(n))
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(list.enumerated()), id: \.offset) { i, x in row(x, i) }
      if items.count > n {
        Button { all.toggle() } label: {
          Text(all ? "Show fewer" : "Show \(items.count - n) more").font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.link)
        }
        .buttonStyle(.plain)
        .padding(.top, 8)
      }
    }
  }
}

enum CardFormat {
  /// As the web's fmt(): currencies (gbp, usd, eur), pct, else a number with up to two decimals.
  static func fmt(_ v: JSON, _ format: JSON = .null) -> String {
    guard let n = v.number else { return v.str }
    return fmt(n, format.str)
  }

  static func fmt(_ n: Double, _ format: String) -> String {
    let f = NumberFormatter()
    f.locale = Locale(identifier: "en_GB")
    if let cur = ["gbp": "GBP", "usd": "USD", "eur": "EUR"][format] {
      f.numberStyle = .currency
      f.currencyCode = cur
      let whole = n == n.rounded() || abs(n) >= 1000
      f.maximumFractionDigits = whole ? 0 : 2
      f.minimumFractionDigits = whole ? 0 : 2
      f.roundingMode = .halfUp
      return f.string(from: n as NSNumber) ?? String(n)
    }
    if format == "pct" { return "\(JSON.number(n).str)%" }
    f.numberStyle = .decimal
    f.maximumFractionDigits = 2
    f.roundingMode = .halfUp
    return f.string(from: n as NSNumber) ?? String(n)
  }

  /// Green for up (+…), red for down (−…), as the web's toneOf().
  static func tone(_ d: JSON) -> Color? {
    let t: String
    if case let .string(s) = d { t = s } else { t = d["text"].str }
    var dir = d["dir"].str
    if dir.isEmpty { dir = t.hasPrefix("+") ? "up" : (t.hasPrefix("−") || t.hasPrefix("-")) ? "down" : "" }
    return dir == "up" ? Palette.green : dir == "down" ? Palette.red : nil
  }

  static let palette: [Color] = [0xe07a52, 0x8db5a1, 0xd6b36a, 0x8fa6d6, 0xc48bb5, 0x9a9a8f].map {
    Color(red: Double(($0 >> 16) & 0xff) / 255, green: Double(($0 >> 8) & 0xff) / 255, blue: Double($0 & 0xff) / 255)
  }
}

// MARK: - Kinds

private struct JobsKind: View {
  let d: JSON
  let say: (String) -> Void
  let run: (CardAction) -> Void
  @State private var open: Int?

  var body: some View {
    More(items: d["items"].array, show: d["show"].number) { j, i in
      let on = (open ?? d["open"].number.map(Int.init) ?? -1) == i
      Button { open = on ? -1 : i } label: {
        VStack(alignment: .leading, spacing: 6) {
          HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
              Text(j["title"].str).font(Fonts.medium(16)).foregroundStyle(Palette.ink)
              Dimmed(["company", "location", "pay", "terms", "posted"].map { j[$0] }.filter(\.truthy).map(\.str).joined(separator: " · "))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let s = j["score"].number {
              Text(String(format: "%.1f", s)).font(Fonts.ui(14, .bold)).foregroundStyle(Palette.accent)
                .padding(.horizontal, 8).frame(minWidth: 40, minHeight: 28)
                .background(Palette.hot, in: Capsule())
            }
          }
          if j["reason"].truthy { BodyText(j["reason"].str) }
          if on {
            VStack(alignment: .leading, spacing: 8) {
              let breakdown = j["breakdown"].entries
              if !breakdown.isEmpty {
                FlowRow(spacing: 6) {
                  ForEach(breakdown, id: \.key) { e in
                    Text("\(e.key) \(CardFormat.fmt(e.value))").font(Fonts.ui(12)).foregroundStyle(Palette.ink3)
                      .padding(.vertical, 3).padding(.horizontal, 9)
                      .overlay(Capsule().stroke(Palette.ruleStrong))
                  }
                }
              }
              if j["whyNot"].truthy { Dimmed("Why not: \(j["whyNot"].str)") }
              CardButtons(actions: actions(j)) { a in if !a.say.isEmpty { say(a.say) } else { run(a) } }
            }
            .padding(.top, 4)
          }
        }
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 1) }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
    }
  }

  private func actions(_ j: JSON) -> [CardAction] {
    let own = j["actions"].array.map(CardAction.init)
    if !own.isEmpty { return own.filter(\.usable) }
    let name = "\(j["title"].str) at \(j["company"].str) (\(j["id"].str))"
    var a = [CardAction(label: "Draft CV & letter", say: "Draft a CV and cover letter for \(name)"),
             CardAction(label: "Not for me", say: "Not for me: \(name)")]
    if j["url"].truthy { a.append(CardAction(label: "Posting", url: j["url"].str)) }
    return a
  }
}

private struct TableKind: View {
  let d: JSON
  @State private var sort: (key: String, dir: Double)?
  @State private var q = ""
  @State private var all = false
  @State private var width: CGFloat = 300

  var body: some View {
    let columns = d["columns"].array
    let rows = sorted(filtered(d["rows"].array))
    let n = d["show"].number.map(Int.init) ?? 8
    let shown = all ? rows : Array(rows.prefix(n))
    let totals = d["totals"]
    let colW = max(104, width / CGFloat(max(columns.count, 1)))
    VStack(alignment: .leading, spacing: 8) {
      if d["rows"].array.count > 8 {
        TextField("Search", text: $q)
          .font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink)
          .padding(.horizontal, 12).padding(.vertical, 8)
          .background(Palette.tint, in: .rect(cornerRadius: 10))
      }
      ViewThatFits(in: .horizontal) {
        grid(columns, shown, totals, colW)
        ScrollView(.horizontal, showsIndicators: false) { grid(columns, shown, totals, colW) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
      if rows.count > n {
        Button { all.toggle() } label: {
          Text(all ? "Show fewer" : "Show all \(rows.count)").font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.link)
        }
        .buttonStyle(.plain)
      }
    }
  }

  private func grid(_ columns: [JSON], _ shown: [JSON], _ totals: JSON, _ colW: CGFloat) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 0) {
        ForEach(Array(columns.enumerated()), id: \.offset) { _, col in
          let key = col["key"].str
          Button {
            sort = (key, sort?.key == key && sort?.dir == 1 ? -1 : 1)
          } label: {
            Text((col["label"].isNull ? key : col["label"].str) + (sort?.key == key ? (sort?.dir == 1 ? " ↑" : " ↓") : ""))
              .font(Fonts.ui(13, .semibold)).foregroundStyle(Palette.ink3)
              .frame(maxWidth: .infinity, alignment: right(col, d["rows"].array.first?[key] ?? .null) ? .trailing : .leading)
          }
          .buttonStyle(.plain)
          .padding(.vertical, 8).padding(.trailing, 12)
          .frame(width: colW)
        }
      }
      .overlay(alignment: .bottom) { Rectangle().fill(Palette.ruleStrong).frame(height: 1) }
      ForEach(Array(shown.enumerated()), id: \.offset) { _, r in
        row(columns, colW) { col in r[col["key"].str] }
          .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 1) }
      }
      if !totals.entries.isEmpty {
        row(columns, colW, head: true) { col in
          col == columns.first ? (totals["label"].isNull ? .string("Total") : totals["label"]) : totals[col["key"].str]
        }
      }
    }
  }

  private func row(_ columns: [JSON], _ w: CGFloat, head: Bool = false, value: @escaping (JSON) -> JSON) -> some View {
    HStack(spacing: 0) {
      ForEach(Array(columns.enumerated()), id: \.offset) { _, col in
        let v = value(col)
        let tone: Color? = col["tone"].truthy ? v.number.flatMap { $0 < 0 ? Palette.red : $0 > 0 ? Palette.green : nil } : nil
        Text(CardFormat.fmt(v, col["format"]))
          .font(head ? Fonts.ui(14, .semibold) : Fonts.body(14))
          .foregroundStyle(tone ?? (head ? Palette.ink : Palette.ink2))
          .lineLimit(2)
          .frame(maxWidth: .infinity, alignment: right(col, v) ? .trailing : .leading)
          .padding(.vertical, 9).padding(.trailing, 12)
          .frame(width: w)
      }
    }
  }

  private func right(_ col: JSON, _ v: JSON) -> Bool { col["align"].str == "right" || v.number != nil }

  private func filtered(_ rows: [JSON]) -> [JSON] {
    guard !q.isEmpty else { return rows }
    return rows.filter { r in r.entries.contains { $0.value.str.localizedCaseInsensitiveContains(q) } }
  }

  private func sorted(_ rows: [JSON]) -> [JSON] {
    guard let sort else { return rows }
    return rows.sorted { a, b in
      let x = a[sort.key], y = b[sort.key]
      if let p = x.number, let q = y.number { return sort.dir > 0 ? p < q : p > q }
      let c = x.str.localizedCompare(y.str)
      return sort.dir > 0 ? c == .orderedAscending : c == .orderedDescending
    }
  }
}

private struct ChartKind: View {
  let d: JSON
  @State private var range: String?
  @State private var picked: String?

  var body: some View {
    let type = d["type"].str.isEmpty ? "line" : d["type"].str
    VStack(alignment: .leading, spacing: 10) {
      if !d["value"].isNull {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          Text(CardFormat.fmt(d["value"], d["format"])).font(Fonts.ui(24, .bold)).foregroundStyle(Palette.ink)
          if d["delta"].truthy {
            Dimmed(d["delta"].str, color: CardFormat.tone(d["delta"]) ?? Palette.ink3)
          }
        }
      }
      if type == "hbar" || type == "donut" { bars(type) } else { plot(type) }
    }
  }

  @ViewBuilder private func bars(_ type: String) -> some View {
    let items = d["items"].array
    let total = items.reduce(0) { $0 + ($1["value"].number ?? 0) }
    let mx = max(1, items.map { max($0["value"].number ?? 0, $0["target"].number ?? 0, $0["max"].number ?? 0) }.max() ?? 1)
    ForEach(Array(items.enumerated()), id: \.offset) { i, x in
      let v = x["value"].number ?? 0
      let over = x["max"].number.map { v > $0 } ?? false
      let w = type == "donut" ? v / (total == 0 ? 1 : total) : v / mx
      VStack(alignment: .leading, spacing: 4) {
        HStack {
          BodyText(x["label"].str)
          Spacer()
          BodyText(CardFormat.fmt(v, d["format"].str) + (type == "donut" ? "  \(Int((w * 100).rounded()))%" : ""),
                   color: over ? Palette.red : Palette.ink2)
        }
        GeometryReader { g in
          ZStack(alignment: .leading) {
            Capsule().fill(Palette.select)
            Capsule().fill(over ? Palette.red : type == "donut" ? CardFormat.palette[i % 6] : Palette.accent)
              .frame(width: g.size.width * min(1, max(0, w)))
            if let t = x["target"].number {
              Rectangle().fill(Palette.ink).frame(width: 2, height: 12).offset(x: g.size.width * t / mx)
            }
          }
        }
        .frame(height: 8)
        if x["note"].truthy { Dimmed(x["note"].str) }
      }
    }
  }

  private struct Point: Identifiable {
    let id: String
    let series: String
    let n: Int
    let label: String
    let value: Double
    let projected: Bool
  }

  @ViewBuilder private func plot(_ type: String) -> some View {
    let names = d["ranges"].entries.map(\.key)
    let chosen = range ?? (d["range"].str.isEmpty ? names.first ?? "" : d["range"].str)
    let raw = !chosen.isEmpty && !d["ranges"][chosen].isNull ? d["ranges"][chosen] : d["series"]
    let series: [JSON] = raw.array.first.map { if case .array = $0 { return true } else { return false } } == true
      ? [.object([.init(key: "name", value: .string("")), .init(key: "points", value: raw)])] : raw.array
    let points = series.enumerated().flatMap { si, s in
      s["points"].array.enumerated().compactMap { i, p -> Point? in
        guard let v = p.array.count > 1 ? p.array[1].number : nil else { return nil }
        let name = s["name"].str.isEmpty ? "Series \(si + 1)" : s["name"].str
        return Point(id: "\(si)-\(i)", series: name, n: i, label: p.array.first?.str ?? "", value: v,
                     projected: s["projected"].truthy)
      }
    }
    let labels = series.first?["points"].array.map { $0.array.first?.str ?? "" } ?? []
    let seriesNames = points.reduce(into: [String]()) { if !$0.contains($1.series) { $0.append($1.series) } }
    if !names.isEmpty {
      HStack(spacing: 6) {
        ForEach(names, id: \.self) { n in
          Button { range = n } label: {
            Text(n).font(Fonts.body(13)).foregroundStyle(chosen == n ? Palette.ink : Palette.ink4)
              .padding(.vertical, 5).padding(.horizontal, 12)
              .background(chosen == n ? Palette.select : .clear, in: Capsule())
              .overlay(Capsule().stroke(Palette.rule))
          }
          .buttonStyle(.plain)
        }
      }
    }
    let last = labels.count - 1
    Group {
      if type == "bar" {
        Chart {
          ForEach(points) { p in
            BarMark(x: .value("When", p.label), y: .value("Value", p.value))
              .foregroundStyle(by: .value("Series", p.series))
              .position(by: .value("Series", p.series))
              .opacity(d["highlightLast"].truthy && p.n != last ? 0.45 : 1)
              .clipShape(.rect(cornerRadius: 3))
          }
          target
          if let picked { RuleMark(x: .value("When", picked)).foregroundStyle(Palette.ruleStrong) }
        }
        .chartXSelection(value: $picked)
      } else {
        // Numeric x so the line runs edge to edge like the web's, not inset by category bands.
        Chart {
          ForEach(points) { p in
            LineMark(x: .value("When", p.n), y: .value("Value", p.value), series: .value("Series", p.series))
              .foregroundStyle(by: .value("Series", p.series))
              .lineStyle(StrokeStyle(lineWidth: 2.5, lineJoin: .round, dash: p.projected ? [6, 5] : []))
              .interpolationMethod(.linear)
          }
          target
          if let i = labels.firstIndex(where: { $0 == picked }) {
            RuleMark(x: .value("When", i)).foregroundStyle(Palette.ruleStrong)
          }
        }
        .chartXScale(domain: 0...max(1, last))
        .chartXSelection(value: Binding(
          get: { labels.firstIndex(where: { $0 == picked }) },
          set: { i in picked = i.map { labels[min(max(0, $0), last)] } }))
      }
    }
    .chartForegroundStyleScale(domain: seriesNames, range: Array(CardFormat.palette.prefix(max(1, seriesNames.count))))
    .chartLegend(.hidden)
    .chartXAxis(.hidden)
    .chartYAxis(.hidden)
    .chartYScale(domain: .automatic(includesZero: type == "bar" || d["zero"].truthy))
    .frame(height: 150)
    HStack {
      Text(labels.first ?? "").font(Fonts.ui(11)).foregroundStyle(Palette.ink4)
      Spacer()
      Text(tip(points) ?? d["targetLabel"].str).font(Fonts.ui(11)).foregroundStyle(Palette.ink4)
      Spacer()
      Text(labels.last ?? "").font(Fonts.ui(11)).foregroundStyle(Palette.ink4)
    }
    if seriesNames.count > 1 {
      FlowRow(spacing: 12) {
        ForEach(Array(seriesNames.enumerated()), id: \.offset) { i, n in
          HStack(spacing: 6) {
            Circle().fill(CardFormat.palette[i % 6]).frame(width: 10, height: 10)
            Dimmed(n)
          }
        }
      }
    }
  }

  @ChartContentBuilder private var target: some ChartContent {
    if let t = d["target"].number {
      RuleMark(y: .value("Target", t))
        .foregroundStyle(Color(red: 0x8a / 255, green: 0x87 / 255, blue: 0x7f / 255).opacity(0.7))
        .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
    }
  }

  private func tip(_ points: [Point]) -> String? {
    guard let picked else { return nil }
    let at = points.filter { $0.label == picked }
    guard !at.isEmpty else { return nil }
    return "\(picked): " + at.map { CardFormat.fmt($0.value, d["format"].str) }.joined(separator: " · ")
  }
}

private struct StatsKind: View {
  let d: JSON
  var body: some View {
    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
      ForEach(Array(d["items"].array.enumerated()), id: \.offset) { _, s in
        VStack(alignment: .leading, spacing: 2) {
          Dimmed(s["label"].str)
          Text(CardFormat.fmt(s["value"], s["format"].isNull ? d["format"] : s["format"]))
            .font(Fonts.ui(24, .bold)).foregroundStyle(Palette.ink).minimumScaleFactor(0.6).lineLimit(1)
          let delta = s["delta"].isObject ? s["delta"]["text"].str : s["delta"].str
          if s["delta"].truthy || s["sub"].truthy {
            Dimmed([delta, s["sub"].str].filter { !$0.isEmpty }.joined(separator: " "),
                   color: CardFormat.tone(s["delta"]) ?? Palette.ink4)
          }
        }
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.tint, in: .rect(cornerRadius: 14))
      }
    }
  }
}

private struct KvKind: View {
  let d: JSON
  let say: (String) -> Void
  var body: some View {
    let items: [JSON] = d["items"].array.map { x in
      if case let .array(a) = x { return .object([.init(key: "label", value: a.first ?? .null), .init(key: "value", value: a.count > 1 ? a[1] : .null)]) }
      return x
    }
    More(items: items, show: d["show"].number) { x, i in
      Button { say(x["say"].str) } label: {
        RuledRow(last: i == items.count - 1) {
          Dimmed(x["label"].str).frame(maxWidth: .infinity, alignment: .leading)
          BodyText(CardFormat.fmt(x["value"], x["format"].isNull ? d["format"] : x["format"]), color: Palette.ink)
            .multilineTextAlignment(.trailing)
          if x["say"].truthy { Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Palette.ink4) }
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .allowsHitTesting(x["say"].truthy)
    }
  }
}

private struct ProgressKind: View {
  let d: JSON
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      ForEach(Array(d["items"].array.enumerated()), id: \.offset) { _, x in
        if d["style"].str == "steps" {
          let steps = max(1, Int(x["steps"].number ?? 1))
          let cur = Int(x["current"].number ?? 0)
          VStack(alignment: .leading, spacing: 6) {
            BodyText("\(x["label"].str) · \(cur) of \(steps)")
            HStack(spacing: 4) {
              ForEach(0..<steps, id: \.self) { i in
                Capsule().fill(i < cur ? Palette.accent : Palette.select).frame(height: 8)
              }
            }
          }
        } else {
          let v = x["value"].number ?? 0
          let mx = (x["max"].number ?? 0) == 0 ? 1 : x["max"].number!
          let over = v > mx
          let f = x["format"].isNull ? d["format"].str : x["format"].str
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              BodyText(x["label"].str, color: Palette.ink).frame(maxWidth: .infinity, alignment: .leading)
              BodyText("\(CardFormat.fmt(v, f)) of \(CardFormat.fmt(mx, f))\(x["suffix"].truthy ? " \(x["suffix"].str)" : "")",
                       color: over ? Palette.red : Palette.ink2)
            }
            GeometryReader { g in
              ZStack(alignment: .leading) {
                Capsule().fill(Palette.select)
                Capsule().fill(over ? Palette.red : Palette.accent).frame(width: g.size.width * min(1, max(0, v / mx)))
              }
            }
            .frame(height: 8)
            if x["note"].truthy { Dimmed(x["note"].str) }
          }
        }
      }
    }
  }
}

private struct ListKind: View {
  let d: JSON
  let say: (String) -> Void
  var body: some View {
    More(items: d["items"].array, show: d["show"].number) { x, _ in
      Button { say(x["say"].str) } label: {
        RuledRow {
          Text(initials(x)).font(Fonts.ui(13, .semibold)).foregroundStyle(Palette.ink2)
            .frame(width: 34, height: 34).background(Palette.select, in: .circle)
            .padding(.trailing, 4)
          VStack(alignment: .leading, spacing: 1) {
            BodyText(x["title"].str, color: Palette.ink)
            if x["subtitle"].truthy { Dimmed(x["subtitle"].str) }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          VStack(alignment: .trailing, spacing: 1) {
            if !x["value"].isNull {
              BodyText(CardFormat.fmt(x["value"], x["format"].isNull ? d["format"] : x["format"]), color: Palette.ink)
            }
            if x["sub"].truthy { Dimmed(x["sub"].str) }
          }
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .allowsHitTesting(x["say"].truthy)
    }
  }

  private func initials(_ x: JSON) -> String {
    if x["initials"].truthy { return x["initials"].str }
    return x["title"].str.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
  }
}

private struct FilesKind: View {
  let d: JSON
  @Environment(\.openURL) private var openURL
  var body: some View {
    More(items: d["items"].array, show: d["show"].number) { x, _ in
      RuledRow {
        Image(systemName: "doc.text").font(.system(size: 20)).foregroundStyle(Palette.ink3).frame(width: 26)
        VStack(alignment: .leading, spacing: 1) {
          BodyText(x["name"].str, color: Palette.ink)
          Dimmed(["type", "size", "meta"].map { x[$0] }.filter(\.truthy).map(\.str).joined(separator: " · "))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if let u = URL(string: x["url"].str), u.scheme?.hasPrefix("http") == true {
          Button("Open") { openURL(u) }.font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.link).buttonStyle(.plain)
        }
      }
    }
  }
}

private struct ControlsKind: View {
  let d: JSON
  let say: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      ForEach(Array(d["items"].array.enumerated()), id: \.offset) { _, x in
        switch x["type"].str {
        case "toggle":
          HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
              BodyText(x["label"].str, color: Palette.ink)
              if x["sub"].truthy { Dimmed(x["sub"].str) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button {
              let on = x["on"].truthy
              let s = (on ? x["sayOff"] : x["sayOn"]).str
              say(s.isEmpty ? "Turn \(on ? "off" : "on") \(x["label"].str)" : s)
            } label: {
              Capsule().fill(x["on"].truthy ? Palette.accent : Palette.select).frame(width: 46, height: 28)
                .overlay(alignment: x["on"].truthy ? .trailing : .leading) {
                  Circle().fill(.white).frame(width: 22, height: 22).padding(3)
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(x["label"].str), \(x["on"].truthy ? "on" : "off")")
          }
        case "segmented":
          VStack(alignment: .leading, spacing: 6) {
            Dimmed(x["label"].str)
            FlowRow(spacing: 6) {
              ForEach(Array(x["options"].array.enumerated()), id: \.offset) { _, o in
                Button { say(fill(x["say"], o.str, o, x["label"])) } label: {
                  Text(o.str).font(Fonts.body(13)).foregroundStyle(x["value"] == o ? Palette.ink : Palette.ink4)
                    .padding(.vertical, 5).padding(.horizontal, 12)
                    .background(x["value"] == o ? Palette.select : .clear, in: Capsule())
                    .overlay(Capsule().stroke(Palette.rule))
                }
                .buttonStyle(.plain)
              }
            }
          }
        case "slider", "stepper":
          StepperControl(x: x) { v in
            say(fill(x["say"], CardFormat.fmt(v, x["format"].str) + x["unit"].str, .number(v), x["label"]))
          }
        case "checklist":
          VStack(alignment: .leading, spacing: 6) {
            if x["label"].truthy { Dimmed(x["label"].str) }
            ForEach(Array(x["items"].array.enumerated()), id: \.offset) { _, it in
              Button { say("\(it["checked"].truthy ? "Untick" : "Tick") \(it["label"].str)") } label: {
                HStack(spacing: 10) {
                  Image(systemName: it["checked"].truthy ? "checkmark.square.fill" : "square")
                    .font(.system(size: 19)).foregroundStyle(it["checked"].truthy ? Palette.accent : Palette.ink3)
                  BodyText(it["label"].str)
                }
              }
              .buttonStyle(.plain)
            }
          }
        default:
          EmptyView()
        }
      }
    }
  }

  private func fill(_ tpl: JSON, _ value: String, _ raw: JSON, _ label: JSON) -> String {
    tpl.str.replacingOccurrences(of: "{value}", with: value)
      .replacingOccurrences(of: "{raw}", with: raw.str)
      .replacingOccurrences(of: "{label}", with: label.str)
  }
}

private struct StepperControl: View {
  let x: JSON
  let onSet: (Double) -> Void
  @State private var v: Double?

  var body: some View {
    let step = (x["step"].number ?? 0) == 0 ? 1 : x["step"].number!
    let cur = v ?? x["value"].number ?? 0
    HStack(spacing: 10) {
      BodyText(x["label"].str, color: Palette.ink).frame(maxWidth: .infinity, alignment: .leading)
      Button { v = clamp(cur - step) } label: { Image(systemName: "minus.circle").font(.system(size: 22)) }
        .foregroundStyle(Palette.ink3).buttonStyle(.plain).accessibilityLabel("Less")
      BodyText(CardFormat.fmt(cur, x["format"].str) + x["unit"].str, color: Palette.ink).frame(minWidth: 56)
      Button { v = clamp(cur + step) } label: { Image(systemName: "plus.circle").font(.system(size: 22)) }
        .foregroundStyle(Palette.ink3).buttonStyle(.plain).accessibilityLabel("More")
      Button { onSet(cur) } label: {
        Text("Set").font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.ink)
          .padding(.vertical, 7).padding(.horizontal, 14)
          .overlay(Capsule().stroke(Palette.ruleStrong, lineWidth: 1.5))
      }
      .buttonStyle(.plain)
    }
  }

  private func clamp(_ n: Double) -> Double {
    min(x["max"].number ?? .infinity, max(x["min"].number ?? -.infinity, n))
  }
}

private struct ApprovalKind: View {
  let d: JSON
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if d["detail"].truthy { BodyText(d["detail"].str) }
      ForEach(Array(d["rows"].array.enumerated()), id: \.offset) { _, r in
        RuledRow {
          Dimmed(r.array.first?.str ?? "").frame(maxWidth: .infinity, alignment: .leading)
          BodyText(r.array.count > 1 ? r.array[1].str : "", color: Palette.ink)
        }
      }
      if d["state"].truthy {
        Dimmed(d["state"].str == "approved" ? "Approved" : "Denied", color: d["state"].str == "approved" ? Palette.green : Palette.red)
      } else if d["expires"].truthy {
        Dimmed("Waiting for you · expires \(d["expires"].str)")
      }
    }
  }
}
