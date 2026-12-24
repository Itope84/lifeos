import Charts
import JavaScriptCore
import SwiftUI

/// The lesson blocks (steps, cases, sim) drawn natively. Their YAML is read and the sim's maths worked out by the
/// web's own code (apps/app/src/lib/lesson.ts and expr.js, bundled into Resources/lesson.js by
/// scripts/build-lesson-js.sh) running in JavaScriptCore, so a block means the same here as on the web.
@MainActor
final class LessonJS {
  static let shared = LessonJS()
  private let lesson: JSValue?

  private init() {
    let ctx = JSContext()
    if let url = Bundle.main.url(forResource: "lesson", withExtension: "js"),
       let src = try? String(contentsOf: url, encoding: .utf8) {
      ctx?.evaluateScript(src)
    }
    lesson = ctx?.objectForKeyedSubscript("LifeOSLesson")
  }

  private var cache: [String: JSON?] = [:]

  /// A block's model, or nil when its YAML can't be read (the web view shows it as the web does then).
  func block(_ kind: String, _ body: String) -> JSON? {
    let key = kind + "\u{0}" + body
    if let hit = cache[key] { return hit }
    let m = parse(kind, body)
    if cache.count > 200 { cache.removeAll() }
    cache[key] = m
    return m
  }

  private func parse(_ kind: String, _ body: String) -> JSON? {
    guard let s = lesson?.objectForKeyedSubscript("block")?.call(withArguments: [kind, body])?.toString(),
          let m = JSON.parse(s), m.isObject else { return nil }
    return m
  }

  func calc(_ src: String, _ scope: [String: JSON]) -> JSON {
    let s = scope.mapValues(\.any)
    guard let v = lesson?.objectForKeyedSubscript("calc")?.call(withArguments: [src, s]) else { return .number(.nan) }
    if v.isBoolean { return .bool(v.toBool()) }
    if v.isString { return .string(v.toString()) }
    if v.isNumber { return .number(v.toDouble()) }
    return .number(.nan)
  }

  /// As the web's lesson fmt(): yes/no, text as it is, numbers to `digits` places without trailing zeros, "—".
  func fmt(_ v: JSON, _ digits: Int = 2, _ unit: String? = nil) -> String {
    lesson?.objectForKeyedSubscript("fmt")?.call(withArguments: [v.any, digits, unit ?? NSNull()])?.toString() ?? "—"
  }
}

extension JSON {
  /// For handing to JavaScriptCore (NaN stays a number).
  var any: Any {
    switch self {
    case .null: return NSNull()
    case let .bool(b): return b
    case let .number(n): return n
    case let .string(s): return s
    case let .array(a): return a.map(\.any)
    case let .object(o): return Dictionary(o.map { ($0.key, $0.value.any) }, uniquingKeysWith: { $1 })
    }
  }
}

/// The box every lesson block sits in: a kicker ("Steps", "Cases", "Try it") and a title.
private struct LessonBox<Content: View>: View {
  let kicker: String
  let title: String
  @ViewBuilder let content: Content
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(kicker.uppercased()).font(Fonts.ui(12)).tracking(0.8).foregroundStyle(Palette.accent)
      if !title.isEmpty { Text(title).font(Fonts.head(17)).foregroundStyle(Palette.ink) }
      content
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.surface, in: .rect(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Palette.rule))
  }
}

private struct Chip: View {
  let text: String
  var on = false
  var hot = false
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      Text(text).font(Fonts.ui(14)).foregroundStyle(on ? Palette.onAccent : Palette.ink2)
        .padding(.vertical, 6).padding(.horizontal, 12)
        .background(on ? Palette.accent : .clear, in: Capsule())
        .overlay(Capsule().stroke(on || hot ? Palette.accent : Palette.ruleStrong))
    }
    .buttonStyle(.plain)
  }
}

// MARK: - Steps

/// A walk-through, one frame at a time: caption above, the frame's code, maths, diagram, table or text.
struct StepsBlock: View {
  let model: JSON
  @State private var at = 0

  var body: some View {
    let frames = model["frames"].array
    let n = frames.count
    let i = min(at, max(0, n - 1))
    LessonBox(kicker: "Steps", title: model["title"].str) {
      HStack(spacing: 4) {
        ForEach(0..<n, id: \.self) { k in
          Capsule().fill(k <= i ? Palette.accent : Palette.select).frame(height: 3)
            .contentShape(.rect.inset(by: -6))
            .onTapGesture { at = k }
        }
      }
      if i < n {
        let f = frames[i]
        MarkdownView(text: f["caption"].str).environment(\.pageEdit, nil).environment(\.readSource, nil)
        frame(f)
      }
      HStack {
        Button { at = max(0, i - 1) } label: {
          Text("Back").font(Fonts.ui(14)).foregroundStyle(Palette.ink2)
            .padding(.vertical, 7).padding(.horizontal, 14).overlay(Capsule().stroke(Palette.ruleStrong))
        }
        .buttonStyle(.plain).disabled(i == 0).opacity(i == 0 ? 0.4 : 1)
        Spacer()
        Text("\(i + 1) of \(n)").font(Fonts.mono(12)).foregroundStyle(Palette.ink3)
        Spacer()
        Button { at = min(n - 1, i + 1) } label: {
          Text("Next").font(Fonts.ui(14)).foregroundStyle(Palette.onAccent)
            .padding(.vertical, 7).padding(.horizontal, 14).background(Palette.accent, in: Capsule())
        }
        .buttonStyle(.plain).disabled(i >= n - 1).opacity(i >= n - 1 ? 0.4 : 1)
      }
    }
  }

  @ViewBuilder private func frame(_ f: JSON) -> some View {
    let content = f["content"].str
    switch f["kind"].str {
    case "code":
      let hl = Set(f["highlight"].array.compactMap { $0.number.map(Int.init) })
      ScrollView(.horizontal, showsIndicators: false) {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(content.components(separatedBy: "\n").enumerated()), id: \.offset) { k, line in
            Text(line.isEmpty ? " " : line)
              .font(hl.contains(k + 1) ? Fonts.mono(13).bold() : Fonts.mono(13))
              .foregroundStyle(hl.contains(k + 1) ? Palette.ink : Palette.ink2)
          }
        }
        .lineSpacing(4).textSelection(.enabled).padding(12)
      }
      .background(Palette.canvas, in: .rect(cornerRadius: 10))
    case "math", "mermaid":
      // Drawn by the web view, as everywhere else in the app.
      RichBlock(lang: f["kind"].str, source: content)
    case "table", "text":
      MarkdownView(text: content).environment(\.pageEdit, nil).environment(\.readSource, nil)
    default:
      EmptyView()
    }
  }
}

// MARK: - Cases

/// The same idea in a few situations: pick one to read it.
struct CasesBlock: View {
  let model: JSON
  @State private var at = 0
  var body: some View {
    let cases = model["cases"].array
    LessonBox(kicker: "Cases", title: model["title"].str) {
      FlowRow(spacing: 6) {
        ForEach(Array(cases.enumerated()), id: \.offset) { i, k in
          Chip(text: k["name"].str, on: i == at) { at = i }
        }
      }
      if at < cases.count { MarkdownView(text: cases[at]["body"].str).environment(\.pageEdit, nil).environment(\.readSource, nil) }
    }
  }
}

// MARK: - Sim

/// A small model to play with: inputs, worked-out outputs, and presets that set the inputs.
struct SimBlock: View {
  let model: JSON
  @State private var vals: [String: JSON]?
  @State private var note = ""
  private var js: LessonJS { .shared }

  var body: some View {
    let v = vals ?? start
    let scope = scope(v)
    LessonBox(kicker: "Try it", title: model["title"].str) {
      let describe = model["describe"].str
      if !describe.isEmpty, describe != model["title"].str {
        Text(describe).font(Fonts.body(15)).lineSpacing(4).foregroundStyle(Palette.ink2)
      }
      ForEach(Array(model["inputs"].array.enumerated()), id: \.offset) { _, i in input(i, v) }
      ForEach(Array(model["outputs"].array.enumerated()), id: \.offset) { _, o in
        VStack(alignment: .leading, spacing: 6) {
          Text(o["label"].str).font(Fonts.ui(13)).foregroundStyle(Palette.ink3)
          output(o, scope)
        }
        .padding(.top, 4)
      }
      let presets = model["presets"].array
      if !presets.isEmpty {
        FlowRow(spacing: 6) {
          ForEach(Array(presets.enumerated()), id: \.offset) { _, p in
            Chip(text: p["name"].str, hot: p["surprise"].truthy) {
              var next = vals ?? start
              for e in p["set"].entries { next[e.key] = e.value }
              vals = next
              note = p["note"].str
            }
          }
        }
      }
      if !note.isEmpty { Text(note).font(Fonts.body(15)).lineSpacing(4).foregroundStyle(Palette.ink2) }
    }
  }

  private var start: [String: JSON] {
    Dictionary(model["inputs"].array.map { ($0["id"].str, $0["value"]) }, uniquingKeysWith: { $1 })
  }

  private func scope(_ v: [String: JSON]) -> [String: JSON] {
    var s = v
    for c in model["compute"].array { s[c["name"].str] = js.calc(c["expr"].str, s) }
    return s
  }

  private func set(_ id: String, _ x: JSON) {
    var next = vals ?? start
    next[id] = x
    vals = next
  }

  @ViewBuilder private func input(_ i: JSON, _ v: [String: JSON]) -> some View {
    let id = i["id"].str
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(i["label"].str).font(Fonts.ui(13)).foregroundStyle(Palette.ink3)
        Spacer()
        if i["kind"].str == "slider" {
          Text(js.fmt(v[id] ?? .null, 6, i["unit"].isNull ? nil : i["unit"].str))
            .font(Fonts.mono(13)).foregroundStyle(Palette.ink2)
        }
      }
      switch i["kind"].str {
      case "slider":
        let lo = i["min"].number ?? 0, hi = i["max"].number ?? 1, step = i["step"].number ?? 1
        Slider(value: Binding(get: { v[id]?.number ?? lo }, set: { set(id, .number($0)) }),
               in: lo...max(hi, lo + step), step: step)
          .tint(Palette.accent)
      case "choice":
        FlowRow(spacing: 6) {
          ForEach(Array(i["options"].array.enumerated()), id: \.offset) { _, o in
            Chip(text: o["label"].str, on: v[id] == o["value"]) { set(id, o["value"]) }
          }
        }
      default:
        let on = v[id]?.truthy ?? false
        Chip(text: on ? "On" : "Off", on: on) { set(id, .bool(!on)) }
      }
    }
  }

  @ViewBuilder private func output(_ o: JSON, _ scope: [String: JSON]) -> some View {
    switch o["kind"].str {
    case "number":
      Text(js.fmt(js.calc(o["value"].str, scope), Int(o["digits"].number ?? 2), o["unit"].isNull ? nil : o["unit"].str))
        .font(Fonts.head(22)).foregroundStyle(Palette.ink)
    case "bar":
      let val = js.calc(o["value"].str, scope).number ?? .nan
      let mx = js.calc(o["max"].str, scope).number ?? .nan
      let pct = val.isFinite && mx.isFinite && mx > 0 ? min(1, max(0, val / mx)) : 0
      VStack(alignment: .leading, spacing: 4) {
        GeometryReader { g in
          ZStack(alignment: .leading) {
            Capsule().fill(Palette.select)
            Capsule().fill(Palette.accent).frame(width: g.size.width * pct)
          }
        }
        .frame(height: 6)
        Text("\(js.fmt(.number(val))) of \(js.fmt(.number(mx)))").font(Fonts.mono(13)).foregroundStyle(Palette.ink2)
      }
    case "table":
      simTable(o, scope)
    case "line":
      simLine(o, scope)
    default:
      EmptyView()
    }
  }

  @ViewBuilder private func simTable(_ o: JSON, _ scope: [String: JSON]) -> some View {
    let r = o["rows"]
    let v = r["var"].str
    let from = r["from"].number ?? 0, to = r["to"].number ?? 0, step = r["step"].number ?? 1
    let cols = o["columns"].array
    let rows: [[String]] = {
      var out: [[String]] = []
      var x = from
      while x <= to + 1e-9, out.count < 20 {
        var s = scope
        s[v] = .number(x)
        out.append([js.fmt(.number(x))] + cols.map { js.fmt(js.calc($0["value"].str, s)) })
        x += step
      }
      return out
    }()
    let head = [v] + cols.map { $0["label"].str }
    ScrollView(.horizontal, showsIndicators: false) {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(([head] + rows).enumerated()), id: \.offset) { ri, row in
          HStack(spacing: 0) {
            ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
              Text(cell).font(ri == 0 ? Fonts.medium(13) : Fonts.mono(13))
                .foregroundStyle(ri == 0 ? Palette.ink : Palette.ink2)
                .padding(.vertical, 4).padding(.horizontal, 10).frame(minWidth: 70, alignment: .leading)
            }
          }
        }
      }
    }
  }

  private struct Pt: Identifiable { let id: Int; let x: Double; let y: Double }

  @ViewBuilder private func simLine(_ o: JSON, _ scope: [String: JSON]) -> some View {
    let xs = o["x"]
    let v = xs["var"].str
    let from = xs["from"].number ?? 0, to = xs["to"].number ?? 1
    let steps = max(2, Int(xs["steps"].number ?? 40))
    let pts: [Pt] = (0...steps).compactMap { k in
      let x = from + (to - from) * Double(k) / Double(steps)
      var s = scope
      s[v] = .number(x)
      guard let y = js.calc(o["y"].str, s).number, y.isFinite else { return nil }
      return Pt(id: k, x: x, y: y)
    }
    if pts.count < 2 {
      Text("—").font(Fonts.mono(13)).foregroundStyle(Palette.ink2)
    } else {
      let y0 = pts.map(\.y).min()!, y1 = pts.map(\.y).max()!
      Chart(pts) { p in
        LineMark(x: .value("x", p.x), y: .value("y", p.y)).foregroundStyle(Palette.accent)
          .lineStyle(StrokeStyle(lineWidth: 2))
      }
      .chartXAxis(.hidden).chartYAxis(.hidden)
      .chartYScale(domain: y0 == y1 ? (y0 - 1)...(y1 + 1) : y0...y1)
      .chartXScale(domain: pts.first!.x...pts.last!.x)
      .frame(height: 120)
      let xl = xs["label"].isNull ? v : xs["label"].str
      let yl = o["yLabel"].isNull ? "" : "; \(o["yLabel"].str)"
      Text("\(xl): \(js.fmt(.number(pts.first!.x))) to \(js.fmt(.number(pts.last!.x)))\(yl): \(js.fmt(.number(y0 == y1 ? y0 - 1 : y0))) to \(js.fmt(.number(y0 == y1 ? y1 + 1 : y1)))")
        .font(Fonts.mono(13)).foregroundStyle(Palette.ink2)
    }
  }
}
