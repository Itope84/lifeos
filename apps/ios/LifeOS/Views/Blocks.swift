import SwiftUI

/// Built-in rich blocks drawn natively: callout, details, check, input, cards (Cards.swift) and lessons
/// (LessonBlocks.swift). They read the same fence as the web (apps/app/src/components/Markdown.tsx, PageEdit.tsx,
/// Cards.tsx, Lesson.tsx) and do the same things when tapped. Anything not drawn here (mermaid, math, custom
/// blocks, a card kind added later, a lesson whose YAML can't be read) still goes to the web's /embed in a web view
/// (`RichBlock`), so a chat always shows, natively or not.
/// The cases they're checked against are in packages/shared/fixtures/blocks (scripts/blocks-check.sh).
struct RichOrNative: View {
  /// The fence's info line after the ```: "callout kind=tip title=\"…\"", "input dob", "card".
  let lang: String
  let source: String
  /// Its place among inputs with the same name on the page (for page edits).
  var nth = 0

  var body: some View {
    let kind = String(lang.split(separator: " ", maxSplits: 1).first ?? "")
    switch kind {
    case "callout":
      CalloutBlock(kind: MD.attr(lang, "kind"), title: MD.attr(lang, "title"), text: source)
    case "details":
      DetailsBlock(summary: MD.attr(lang, "summary").isEmpty ? "Reveal" : MD.attr(lang, "summary"), text: source)
    case "check":
      CheckBlock(model: .parse(source))
    case "input":
      InputBlockView(model: .parse(name: MD.infoRest(lang), body: source), nth: nth)
    case "steps", "cases", "sim":
      if let m = LessonJS.shared.block(kind, source) {
        switch kind {
        case "steps": StepsBlock(model: m)
        case "cases": CasesBlock(model: m)
        default: SimBlock(model: m)
        }
      } else {
        RichBlock(lang: lang, source: source)
      }
    case "card":
      if let data = JSON.parse(source), data.isObject, CardView.draws(data) {
        CardView(data: data)
      } else {
        RichBlock(lang: lang, source: source)
      }
    default:
      RichBlock(lang: lang, source: source)
    }
  }
}

extension MD {
  /// `name="value"` or `name=value` on a fence's info line (as the web's attr()).
  static func attr(_ info: String, _ name: String) -> String {
    if let r = info.range(of: "\(name)=\"([^\"]*)\"", options: .regularExpression) {
      return String(info[r].dropFirst(name.count + 2).dropLast())
    }
    if let r = info.range(of: "\(name)=(\\S+)", options: .regularExpression) {
      return String(info[r].dropFirst(name.count + 1))
    }
    return ""
  }

  /// What follows the block's name on the info line ("input dob" → "dob").
  static func infoRest(_ info: String) -> String {
    let parts = info.split(separator: " ", maxSplits: 1)
    return parts.count > 1 ? String(parts[1]).trimmingCharacters(in: .whitespaces) : ""
  }
}

// MARK: - JSON

/// A card's data as it came, for reading loosely as the web does (a missing field is just empty). Objects keep
/// their keys in the order written, as JavaScript's do (chart ranges, score breakdowns show in that order).
enum JSON: Hashable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSON])
  case object([Pair])

  struct Pair: Hashable { let key: String; let value: JSON }

  static func parse(_ s: String) -> JSON? {
    var p = JSONReader(Array(s.utf8))
    guard let v = try? p.value() else { return nil }
    p.space()
    return p.done ? v : nil
  }

  subscript(_ key: String) -> JSON {
    if case let .object(o) = self { return o.first(where: { $0.key == key })?.value ?? .null }
    return .null
  }

  var isNull: Bool { if case .null = self { return true } else { return false } }
  /// Present and not empty/false/zero, as `x ? … : …` in the web code.
  var truthy: Bool {
    switch self {
    case .null: return false
    case let .bool(b): return b
    case let .number(n): return n != 0
    case let .string(s): return !s.isEmpty
    default: return true
    }
  }
  var number: Double? { if case let .number(n) = self { return n } else { return nil } }
  var array: [JSON] { if case let .array(a) = self { return a } else { return [] } }
  /// An object's entries in the order written.
  var entries: [Pair] { if case let .object(o) = self { return o } else { return [] } }
  var isObject: Bool { if case .object = self { return true } else { return false } }
  /// As the web's str(): numbers without a trailing .0, null as "".
  var str: String {
    switch self {
    case .null: return ""
    case let .bool(b): return b ? "true" : "false"
    case let .number(n): return n == n.rounded() && abs(n) < 1e15 ? String(Int64(n)) : String(n)
    case let .string(s): return s
    case .array, .object: return json
    }
  }
  /// Written back out as JSON.
  var json: String {
    switch self {
    case .null: return "null"
    case .bool, .number: return str
    case let .string(s):
      let d = (try? JSONSerialization.data(withJSONObject: s, options: [.fragmentsAllowed])) ?? Data()
      return String(decoding: d, as: UTF8.self)
    case let .array(a): return "[" + a.map(\.json).joined(separator: ",") + "]"
    case let .object(o): return "{" + o.map { JSON.string($0.key).json + ":" + $0.value.json }.joined(separator: ",") + "}"
    }
  }
}

/// A small JSON reader that keeps object keys in order (JSONSerialization doesn't).
private struct JSONReader {
  struct Bad: Error {}
  let b: [UInt8]
  var i = 0
  init(_ b: [UInt8]) { self.b = b }
  var done: Bool { i >= b.count }

  mutating func space() { while i < b.count, [0x20, 0x09, 0x0a, 0x0d].contains(b[i]) { i += 1 } }

  mutating func value() throws -> JSON {
    space()
    guard i < b.count else { throw Bad() }
    switch b[i] {
    case UInt8(ascii: "{"):
      i += 1
      var out: [JSON.Pair] = []
      space()
      if i < b.count, b[i] == UInt8(ascii: "}") { i += 1; return .object(out) }
      while true {
        space()
        guard case let .string(k) = try value() else { throw Bad() }
        space()
        guard i < b.count, b[i] == UInt8(ascii: ":") else { throw Bad() }
        i += 1
        let v = try value()
        if let at = out.firstIndex(where: { $0.key == k }) { out[at] = .init(key: k, value: v) }
        else { out.append(.init(key: k, value: v)) }
        space()
        guard i < b.count else { throw Bad() }
        if b[i] == UInt8(ascii: ",") { i += 1; continue }
        if b[i] == UInt8(ascii: "}") { i += 1; return .object(out) }
        throw Bad()
      }
    case UInt8(ascii: "["):
      i += 1
      var out: [JSON] = []
      space()
      if i < b.count, b[i] == UInt8(ascii: "]") { i += 1; return .array(out) }
      while true {
        out.append(try value())
        space()
        guard i < b.count else { throw Bad() }
        if b[i] == UInt8(ascii: ",") { i += 1; continue }
        if b[i] == UInt8(ascii: "]") { i += 1; return .array(out) }
        throw Bad()
      }
    case UInt8(ascii: "\""):
      // Find the closing quote, then let Foundation decode the escapes.
      let start = i
      i += 1
      while i < b.count, b[i] != UInt8(ascii: "\"") { i += b[i] == UInt8(ascii: "\\") ? 2 : 1 }
      guard i < b.count else { throw Bad() }
      i += 1
      let raw = Data(b[start..<i])
      guard let s = try JSONSerialization.jsonObject(with: raw, options: [.fragmentsAllowed]) as? String else { throw Bad() }
      return .string(s)
    case UInt8(ascii: "t"): return try word("true", .bool(true))
    case UInt8(ascii: "f"): return try word("false", .bool(false))
    case UInt8(ascii: "n"): return try word("null", .null)
    default:
      let start = i
      while i < b.count, "+-0123456789.eE".utf8.contains(b[i]) { i += 1 }
      guard i > start, let n = Double(String(decoding: b[start..<i], as: UTF8.self)) else { throw Bad() }
      return .number(n)
    }
  }

  mutating func word(_ w: String, _ v: JSON) throws -> JSON {
    let u = Array(w.utf8)
    guard i + u.count <= b.count, Array(b[i..<(i + u.count)]) == u else { throw Bad() }
    i += u.count
    return v
  }
}

// MARK: - Callout, details

/// ```callout kind=… title="…": a soft box tinted by its kind, with a small icon and label, as the web's
/// Callout.tsx. Kinds: key, tip, watch, example, definition, note.
struct CalloutBlock: View {
  let kind: String
  let title: String
  let text: String

  struct Kind { let label: String; let tone: Color; let icon: String }

  static func kind(_ raw: String) -> Kind? {
    let k = raw.lowercased().filter(\.isLetter)
    if k.isEmpty { return nil }
    if ["key", "keyidea", "important", "remember"].contains(k) { return Kind(label: "Key idea", tone: Palette.accent, icon: "key") }
    if ["tip", "hint", "idea"].contains(k) { return Kind(label: "Tip", tone: Palette.accent, icon: "lightbulb") }
    if ["watch", "watchout", "warning", "warn", "caution", "danger", "gotcha"].contains(k) {
      return Kind(label: "Watch out", tone: Palette.amber, icon: "exclamationmark.triangle")
    }
    if ["example", "eg", "workedexample"].contains(k) { return Kind(label: "Example", tone: Palette.green, icon: "flask") }
    if ["definition", "define", "term"].contains(k) { return Kind(label: "Definition", tone: Palette.ink3, icon: "book") }
    if ["note", "info", "aside"].contains(k) { return Kind(label: "Note", tone: Palette.ink3, icon: "info.circle") }
    return Kind(label: raw.replacingOccurrences(of: "-", with: " ").replacingOccurrences(of: "_", with: " "),
                tone: Palette.ink3, icon: "info.circle")
  }

  var body: some View {
    let k = Self.kind(kind)
    let tone = k?.tone ?? Palette.ink3
    VStack(alignment: .leading, spacing: 5) {
      if k != nil || !title.isEmpty {
        HStack(spacing: 6) {
          Image(systemName: k?.icon ?? "info.circle").font(.system(size: 13, weight: .semibold)).foregroundStyle(tone)
          if let k {
            Text(k.label.uppercased()).font(Fonts.ui(11.5, .semibold)).tracking(0.8).foregroundStyle(tone)
          } else {
            Text(title).font(Fonts.head(16)).foregroundStyle(Palette.ink)
          }
        }
        .accessibilityElement(children: .combine)
      }
      if k != nil, !title.isEmpty {
        Text(title).font(Fonts.head(16)).lineSpacing(2).foregroundStyle(Palette.ink)
      }
      MarkdownView(text: text).environment(\.pageEdit, nil)
    }
    .padding(.horizontal, 16)
    .padding(.top, 14)
    .padding(.bottom, 15)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(
      RoundedRectangle(cornerRadius: 14).fill(Palette.canvas).overlay(RoundedRectangle(cornerRadius: 14).fill(tone.opacity(0.09)))
    )
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(tone.opacity(0.22), lineWidth: 1))
  }
}

/// ```details summary="…": hidden until tapped.
struct DetailsBlock: View {
  let summary: String
  let text: String
  @State private var open = false
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
        Text("\(open ? "▾" : "▸") \(summary)").font(Fonts.medium(15)).foregroundStyle(Palette.ink2)
          .frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityHint(open ? "Hides it" : "Shows it")
      if open { MarkdownView(text: text).environment(\.pageEdit, nil) }
    }
    .padding(12)
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Palette.rule))
  }
}

// MARK: - Check

/// The `check` blocks in lessons: a question, options with feedback, an explanation.
struct CheckModel: Hashable {
  struct Option: Hashable { var label = ""; var correct = false; var feedback = "" }
  var question = ""
  var options: [Option] = []
  var explain = ""

  /// As the web's parseCheck (Markdown.tsx).
  static func parse(_ body: String) -> CheckModel {
    let lines = body.components(separatedBy: "\n")
    func unq(_ v: String) -> String {
      var s = v.trimmingCharacters(in: .whitespaces)
      if s.count >= 2, s.hasPrefix("\""), s.hasSuffix("\"") { s = String(s.dropFirst().dropLast()) }
      return s.replacingOccurrences(of: "\\\"", with: "\"")
    }
    var m = CheckModel()
    var i = 0
    while i < lines.count {
      let l = lines[i]
      func block(_ key: String) -> String? {
        guard l.hasPrefix("\(key):") else { return nil }
        let v = String(l.dropFirst(key.count + 1)).trimmingCharacters(in: .whitespaces)
        if v == "|" {
          var out: [String] = []
          while i + 1 < lines.count {
            let next = lines[i + 1]
            let blank = next.trimmingCharacters(in: .whitespaces).isEmpty
            guard blank || (next.hasPrefix("  ") && !next.trimmingCharacters(in: .whitespaces).isEmpty) else { break }
            i += 1
            out.append(lines[i].trimmingCharacters(in: .whitespaces))
          }
          return out.joined(separator: " ").trimmingCharacters(in: .whitespaces)
        }
        return unq(v)
      }
      if let q = block("question") { m.question = q }
      if let e = block("explain") { m.explain = e }
      let t = l.trimmingCharacters(in: .whitespaces)
      if t.hasPrefix("-"), t.dropFirst().trimmingCharacters(in: .whitespaces).hasPrefix("id:"), t.dropFirst().first == " " {
        m.options.append(Option())
      }
      if !m.options.isEmpty, l.hasPrefix(" ") {
        for key in ["label", "correct", "feedback"] where t.hasPrefix("\(key):") {
          let v = String(t.dropFirst(key.count + 1))
          if key == "label" { m.options[m.options.count - 1].label = unq(v) }
          if key == "correct" { m.options[m.options.count - 1].correct = v.trimmingCharacters(in: .whitespaces) == "true" }
          if key == "feedback" { m.options[m.options.count - 1].feedback = unq(v) }
        }
      }
      i += 1
    }
    return m
  }
}

struct CheckBlock: View {
  let model: CheckModel
  @State private var picked: Int?
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Check").font(Fonts.medium(14)).foregroundStyle(Palette.accent)
      Text(MD.inline(model.question)).font(Fonts.body(16)).foregroundStyle(Palette.ink)
      ForEach(Array(model.options.enumerated()), id: \.offset) { n, o in
        Button { picked = n } label: {
          Text(MD.inline(o.label)).font(Fonts.body(15)).foregroundStyle(Palette.ink2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(border(n, o), lineWidth: 1))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
      }
      if let p = picked, p < model.options.count {
        let o = model.options[p]
        Text((o.feedback.isEmpty ? (o.correct ? "Right." : "Not quite.") : o.feedback)
          + (model.explain.isEmpty ? "" : " \(model.explain)"))
          .font(Fonts.body(15)).foregroundStyle(o.correct ? Palette.green : Palette.amber)
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Palette.surface, in: .rect(cornerRadius: 10))
  }

  private func border(_ n: Int, _ o: CheckModel.Option) -> Color {
    guard let p = picked else { return Palette.ruleStrong }
    if o.correct { return Palette.green }
    return p == n ? Palette.red : Palette.ruleStrong
  }
}

// MARK: - Input

/// An ```input <name> block: label, kind, options, value (a JSON string, or bare text). As PageEdit.tsx.
struct InputModel: Hashable {
  enum Kind: String { case text, long, date, choice }
  var name: String
  var label: String
  var kind: Kind
  var options: [String]
  var value: String

  static func parse(name: String, body: String) -> InputModel {
    func field(_ k: String) -> String {
      for l in body.components(separatedBy: "\n") {
        let t = l.trimmingCharacters(in: .whitespaces)
        guard t.hasPrefix(k) else { continue }
        let rest = t.dropFirst(k.count).drop(while: { $0 == " " || $0 == "\t" })
        if rest.first == ":" { return String(rest.dropFirst()).trimmingCharacters(in: .whitespaces) }
      }
      return ""
    }
    func read(_ v: String) -> String {
      if v.hasPrefix("\""), let s = JSON.parse(v), case let .string(t) = s { return t }
      return v
    }
    return InputModel(
      name: name, label: read(field("label")), kind: Kind(rawValue: field("kind")) ?? .text,
      options: field("options").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty },
      value: read(field("value")))
  }

  /// What inputs are counted by for their place on the page (as the web's `i:${name || label}`).
  var key: String { "i:" + (name.isEmpty ? label : name) }
}

struct InputBlockView: View {
  let model: InputModel
  let nth: Int
  @Environment(Store.self) private var store
  @Environment(\.pageEdit) private var edit
  @State private var value: String?
  @State private var saved: String?
  @State private var state: SaveState = .idle
  @FocusState private var focused: Bool
  private enum SaveState { case idle, saving, saved, failed }

  var body: some View {
    let v = value ?? model.value
    VStack(alignment: .leading, spacing: 8) {
      if !model.label.isEmpty { Text(model.label).font(Fonts.medium(14)).foregroundStyle(Palette.ink2) }
      if model.kind == .choice {
        FlowRow(spacing: 8) {
          ForEach(model.options, id: \.self) { o in
            Button {
              let next = v == o ? "" : o
              value = next
              save(next)
            } label: {
              Text(o).font(Fonts.medium(14)).foregroundStyle(v == o ? Palette.onAccent : Palette.ink2)
                .padding(.horizontal, 12).padding(.vertical, 6)
                .background(v == o ? Palette.accent : .clear, in: Capsule())
                .overlay(Capsule().stroke(v == o ? Palette.accent : Palette.ruleStrong))
            }
            .buttonStyle(.plain)
            .disabled(edit == nil)
          }
        }
      } else if edit != nil {
        field
      } else {
        Text(v.isEmpty ? "Not filled in" : v).font(Fonts.body(16)).foregroundStyle(v.isEmpty ? Palette.ink4 : Palette.ink)
      }
      switch state {
      case .idle: EmptyView()
      case .saving: Text("Saving…").font(Fonts.body(12)).foregroundStyle(Palette.ink4)
      case .saved: Text("Saved").font(Fonts.body(12)).foregroundStyle(Palette.ink4)
      case .failed: Text("Couldn't save. Try again.").font(Fonts.body(12)).foregroundStyle(Palette.red)
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Palette.rule))
    .onChange(of: model.value) { _, _ in value = nil; saved = nil }
  }

  private var text: Binding<String> { Binding(get: { value ?? model.value }, set: { value = $0 }) }

  @ViewBuilder private var field: some View {
    Group {
      if model.kind == .long {
        TextField("Type here", text: text, axis: .vertical).lineLimit(4...)
      } else {
        TextField(model.kind == .date ? "YYYY-MM-DD" : "Type here", text: text)
          .keyboardType(model.kind == .date ? .numbersAndPunctuation : .default)
      }
    }
    .font(Fonts.body(16))
    .foregroundStyle(Palette.ink)
    .focused($focused)
    .onSubmit { save(text.wrappedValue) }
    .onChange(of: focused) { _, f in if !f { save(text.wrappedValue) } }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Palette.ruleStrong))
  }

  private func save(_ v: String) {
    guard let edit, v != (saved ?? model.value) else { return }
    state = .saving
    Task {
      do {
        try await store.net.fire("PATCH", "/api/chats/\(edit.chatId)/page",
                                 json: InputEdit(name: edit.page,
                                                 input: .init(name: model.name, label: model.label, nth: nth, value: v)))
        saved = v
        state = .saved
        edit.reload()
      } catch {
        state = .failed
      }
    }
  }

  private struct InputEdit: Encodable {
    let name: String
    let input: Item
    struct Item: Encodable { let name: String; let label: String; let nth: Int; let value: String }
  }
}

/// Lays its children out in rows, wrapping to the next row when one is full (chips, buttons).
struct FlowRow: Layout {
  var spacing: CGFloat = 8

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? .infinity
    var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0, widest: CGFloat = 0
    for sv in subviews {
      let s = sv.sizeThatFits(.unspecified)
      if x > 0, x + s.width > width { y += rowH + spacing; x = 0; rowH = 0 }
      x += s.width + spacing
      rowH = max(rowH, s.height)
      widest = max(widest, x - spacing)
    }
    return CGSize(width: proposal.width ?? widest, height: y + rowH)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var x = bounds.minX, y = bounds.minY, rowH: CGFloat = 0
    for sv in subviews {
      let s = sv.sizeThatFits(.unspecified)
      if x > bounds.minX, x + s.width > bounds.maxX { y += rowH + spacing; x = bounds.minX; rowH = 0 }
      sv.place(at: CGPoint(x: x, y: y), anchor: .topLeading, proposal: ProposedViewSize(s))
      x += s.width + spacing
      rowH = max(rowH, s.height)
    }
  }
}
