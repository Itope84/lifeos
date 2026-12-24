import SwiftUI

/// Native markdown for chat replies and pages: headings, paragraphs, lists, quotes, code, tables, rules.
/// Rich fences: callout, details, check, input and cards are drawn natively (Blocks.swift, Cards.swift); the rest
/// (mermaid, math, custom blocks) by `RichBlock` (the web's /embed in a web view).
/// Mirrors the parsing rules of apps/app/src/components/Markdown.tsx, including its streaming safeguards.
enum MD {
  indirect enum Block: Hashable {
    case heading(Int, String)
    case paragraph(String)
    case list(ordered: Bool, items: [String])
    case quote(String)
    case code(lang: String, text: String)
    case rich(lang: String, text: String)
    /// A file the agent hands over, drawn as a card.
    case file(String)
    /// A side chat the agent proposes (New chat block).
    case newChat(String)
    /// A rich fence still arriving.
    case pending(lang: String)
    case table(header: [String], rows: [[String]])
    /// ![caption](src) on a line of its own.
    case image(alt: String, src: String)
    case rule
  }

  static let richLangs: Set<String> = ["card", "block", "blocks", "steps", "cases", "sim", "mermaid", "check", "math", "latex", "tex", "callout", "details", "input"]

  static func parse(_ text: String) -> [Block] {
    // HTML comments are page markers (<!-- block … -->), never shown.
    let lines = text.replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "<!--[\\s\\S]*?-->[ \\t]*", with: "", options: .regularExpression)
      .components(separatedBy: "\n")
    var out: [Block] = []
    var i = 0
    var para: [String] = []
    func flush() {
      if !para.isEmpty { out.append(.paragraph(joinPara(para))) }
      para = []
    }
    while i < lines.count {
      let line = lines[i]
      let t = line.trimmingCharacters(in: .whitespaces)
      if t.hasPrefix("```") || t.hasPrefix("~~~") {
        flush()
        // The fence is the whole run of marks (````steps```` needs four to open and close,
        // so an inner ``` fence inside still works); the closer needs at least as many.
        let mark = t.first!
        let fenceCount = t.prefix(while: { $0 == mark }).count
        let info = String(t.dropFirst(fenceCount)).trimmingCharacters(in: .whitespaces)
        let space = info.firstIndex(of: " ") ?? info.endIndex
        let lang = String(info[..<space]).lowercased()
        let rest = String(info[space...]).trimmingCharacters(in: .whitespaces)
        // Rich blocks keep the whole info line: callout/details carry kind="…" title="…" there.
        let richLang = rest.isEmpty ? lang : "\(lang) \(rest)"
        var body: [String] = []
        i += 1
        var closed = false
        while i < lines.count {
          let cl = lines[i].trimmingCharacters(in: .whitespaces)
          if cl.count >= fenceCount, cl.allSatisfy({ $0 == mark }) { closed = true; i += 1; break }
          body.append(lines[i])
          i += 1
        }
        let rich = richLangs.contains(lang)
        if lang == "file" { out.append(closed ? .file(body.joined(separator: "\n")) : .pending(lang: lang)) }
        else if lang == "newchat" { out.append(closed ? .newChat(body.joined(separator: "\n")) : .pending(lang: lang)) }
        else if rich && !closed { out.append(.pending(lang: lang)) }
        else if rich { out.append(.rich(lang: richLang, text: body.joined(separator: "\n"))) }
        else { out.append(.code(lang: lang, text: body.joined(separator: "\n"))) }
        continue
      }
      if t.isEmpty { flush(); i += 1; continue }
      if let h = heading(t) { flush(); out.append(h); i += 1; continue }
      if t == "---" || t == "***" || t == "___" { flush(); out.append(.rule); i += 1; continue }
      if t.hasPrefix(">") {
        flush()
        var q: [String] = []
        while i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(">") {
          q.append(String(lines[i].trimmingCharacters(in: .whitespaces).dropFirst()).trimmingCharacters(in: .whitespaces))
          i += 1
        }
        out.append(.quote(q.joined(separator: "\n")))
        continue
      }
      if t.hasPrefix("|"), i + 1 < lines.count, isDivider(lines[i + 1]) {
        flush()
        let header = cells(t)
        i += 2
        var rows: [[String]] = []
        while i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
          rows.append(cells(lines[i]))
          i += 1
        }
        out.append(.table(header: header, rows: rows))
        continue
      }
      if let (ordered, _) = listItem(t) {
        flush()
        var items: [String] = []
        while i < lines.count {
          let l = lines[i]
          let lt = l.trimmingCharacters(in: .whitespaces)
          if let (o, item) = listItem(lt), o == ordered, !l.hasPrefix("    ") {
            items.append(item)
          } else if !lt.isEmpty, l.hasPrefix("  "), !items.isEmpty {
            // A continuation or nested item: kept with its parent, indented.
            items[items.count - 1] += "\n" + lt
          } else { break }
          i += 1
        }
        out.append(.list(ordered: ordered, items: items))
        continue
      }
      if let m = t.wholeMatch(of: /!\[([^\]]*)\]\(([^)\s]+)\)/) {
        flush(); out.append(.image(alt: String(m.1), src: String(m.2))); i += 1; continue
      }
      // Anything else (including a table row still arriving) is paragraph text; always move on.
      para.append(line)
      i += 1
    }
    flush()
    return out
  }

  /// Lines join with spaces; a line ending in two spaces or a backslash keeps its break.
  static func joinPara(_ lines: [String]) -> String {
    var s = ""
    for (n, l) in lines.enumerated() {
      let hard = l.hasSuffix("  ") || l.hasSuffix("\\")
      var piece = l.trimmingCharacters(in: .whitespaces)
      if piece.hasSuffix("\\") { piece.removeLast() }
      s += piece
      if n < lines.count - 1 { s += hard ? "\n" : " " }
    }
    return s
  }

  static func heading(_ t: String) -> Block? {
    let hashes = t.prefix { $0 == "#" }.count
    guard (1...6).contains(hashes), t.dropFirst(hashes).first == " " else { return nil }
    return .heading(hashes, String(t.dropFirst(hashes + 1)))
  }

  static func listItem(_ t: String) -> (Bool, String)? {
    for m in ["- ", "* ", "+ "] where t.hasPrefix(m) { return (false, String(t.dropFirst(2))) }
    let digits = t.prefix { $0.isNumber }
    if !digits.isEmpty, digits.count < 4 {
      let rest = t.dropFirst(digits.count)
      if rest.hasPrefix(". ") || rest.hasPrefix(") ") { return (true, String(rest.dropFirst(2))) }
    }
    return nil
  }

  static func isDivider(_ l: String) -> Bool {
    let t = l.trimmingCharacters(in: .whitespaces)
    return t.hasPrefix("|") && t.contains("-") && t.allSatisfy { "|-: ".contains($0) }
  }

  static func cells(_ l: String) -> [String] {
    var t = l.trimmingCharacters(in: .whitespaces)
    if t.hasPrefix("|") { t.removeFirst() }
    if t.hasSuffix("|") { t.removeLast() }
    return t.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
  }

  /// Inline markdown (bold, italic, code, links) via Foundation.
  static func inline(_ s: String) -> AttributedString {
    let opts = AttributedString.MarkdownParsingOptions(
      interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
    return (try? AttributedString(markdown: s, options: opts)) ?? AttributedString(s)
  }
}

struct MarkdownView: View {
  let text: String
  @Environment(\.pageEdit) private var edit
  @Environment(Panel.self) private var panel: Panel?
  var body: some View {
    let blocks = MD.parse(text)
    let nths = MD.nths(blocks)
    // Reading text runs together so a selection can cross paragraphs (FlowText.swift); edit mode keeps one view
    // per block for its pencils.
    VStack(alignment: .leading, spacing: 10) {
      ForEach(Array(MD.runs(blocks, merge: !(edit?.editing ?? false)).enumerated()), id: \.offset) { _, run in
        switch run {
        case let .flow(bs): FlowText(text: MD.flow(bs), onAsk: askInChat(panel))
        case let .one(n): BlockView(block: blocks[n], nths: nths[n])
        }
      }
    }
  }
}

private struct BlockView: View {
  let block: MD.Block
  /// Its place among same-text headings or checklist items (see MD.nths), for page edits.
  var nths: [Int] = []
  @Environment(Panel.self) private var panel: Panel?

  var body: some View {
    switch block {
    case let .heading(level, s):
      HStack(alignment: .center, spacing: 8) {
        Text(MD.inline(s))
          .font(Fonts.head(level == 1 ? 22 : level == 2 ? 19 : 18))
          .lineSpacing(4)
          .foregroundStyle(Palette.ink)
          .frame(maxWidth: .infinity, alignment: .leading)
        SectionPencil(heading: s, nth: nths.first ?? 0)
      }
      .padding(.top, 4)
    case let .paragraph(s):
      SelectableText(text: MD.inline(s), onAsk: ask)
    case let .list(ordered, items):
      VStack(alignment: .leading, spacing: 6) {
        ForEach(Array(items.enumerated()), id: \.offset) { n, item in
          if let box = MD.checkbox(item) {
            CheckRow(checked: box.checked, key: box.key, nth: n < nths.count ? nths[n] : 0) {
              ListItemView(text: box.show)
            }
          } else {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Text(ordered ? "\(n + 1)." : "•").font(Fonts.body(16)).foregroundStyle(Palette.ink3).monospacedDigit()
              ListItemView(text: item)
            }
          }
        }
      }
    case let .quote(s):
      HStack(spacing: 12) {
        Rectangle().fill(Palette.ruleStrong).frame(width: 3)
        // Nested markdown is read-only: page edits target top-level items.
        MarkdownView(text: s).environment(\.pageEdit, nil)
      }
    case let .code(_, s):
      ScrollView(.horizontal, showsIndicators: false) {
        Text(s).font(Fonts.mono(13)).lineSpacing(4).foregroundStyle(Palette.ink2).textSelection(.enabled).padding(12)
      }
      .background(Palette.surface, in: .rect(cornerRadius: 10))
      .overlay(alignment: .topTrailing) { CopyCodeButton(text: s) }
    case let .rich(lang, s):
      RichOrNative(lang: lang, source: s, nth: nths.first ?? 0)
    case let .file(s):
      FileCard(source: s)
    case let .newChat(s):
      NewChatCard(source: s)
    case let .pending(lang):
      HStack(spacing: 8) {
        ProgressView()
        Text(lang == "mermaid" ? "Drawing…" : lang == "file" ? "Adding a file…" : "Making a card…").font(Fonts.body(14)).foregroundStyle(Palette.ink3)
      }
      .padding(12)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Palette.tint, in: .rect(cornerRadius: 10))
    case let .table(header, rows):
      TableView(header: header, rows: rows)
    case .rule:
      Rectangle().fill(Palette.rule).frame(height: 1)
    case let .image(alt, src):
      PictureBlock(src: src, alt: alt)
    }
  }

  /// Highlight › Ask in chat: the passage goes to the page's chat (as the web's selection bar and Android do).
  private var ask: ((String) -> Void)? { askInChat(panel) }
}

/// What "Ask in chat" does on a page with a chat; nil where there's none.
@MainActor func askInChat(_ panel: Panel?) -> ((String) -> Void)? {
  guard let panel, panel.chat != nil else { return nil }
  return { s in
    panel.quote = s
    panel.open = true
  }
}

/// A list item's own first line plus anything nested under it.
private struct ListItemView: View {
  let text: String
  @Environment(Panel.self) private var panel: Panel?
  var body: some View {
    if text.contains("\n") {
      MarkdownView(text: text).environment(\.pageEdit, nil)
    } else {
      SelectableText(text: MD.inline(text), onAsk: askInChat(panel))
    }
  }
}

/// A table whose columns size to their widest cell (90–220pt) and whose cells wrap.
/// A Grid in a horizontal ScrollView gets an unbounded width, which passes straight through
/// `.frame(maxWidth:)` to the text: it measures one line tall and truncates with "…". This layout
/// proposes each cell its column's finite width, so text wraps and rows grow taller.
private struct WrapTable: Layout {
  var columns: Int
  var minWidth: CGFloat = 90
  var maxWidth: CGFloat = 220

  /// Separators sit between rows: index columns, then every columns+1 after that.
  private func isSeparator(_ index: Int) -> Bool {
    index >= columns && index % (columns + 1) == columns
  }

  private func colWidths(_ subviews: Subviews) -> [CGFloat] {
    var widths = [CGFloat](repeating: minWidth, count: columns)
    for (n, sv) in subviews.enumerated() where !isSeparator(n) {
      let ideal = sv.sizeThatFits(.unspecified).width
      widths[n % (columns + 1)] = max(widths[n % (columns + 1)], min(maxWidth, ideal))
    }
    return widths
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let widths = colWidths(subviews)
    var size = CGSize.zero
    var rowH: CGFloat = 0
    var col = 0
    for (n, sv) in subviews.enumerated() {
      if isSeparator(n) {
        size.height += rowH + 0.5
        rowH = 0; col = 0
      } else {
        rowH = max(rowH, sv.sizeThatFits(ProposedViewSize(width: widths[col], height: nil)).height)
        col += 1
        if col == columns { size.height += rowH; rowH = 0; col = 0 }
      }
    }
    size.height += rowH
    size.width = widths.reduce(0, +)
    return size
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let widths = colWidths(subviews)
    // Row heights first (cheap: tables are small).
    var heights: [CGFloat] = []
    var cur: CGFloat = 0
    var col = 0
    for (n, sv) in subviews.enumerated() where !isSeparator(n) {
      cur = max(cur, sv.sizeThatFits(ProposedViewSize(width: widths[n % (columns + 1)], height: nil)).height)
      col += 1
      if col == columns { heights.append(cur); cur = 0; col = 0 }
    }
    var x = bounds.minX
    var y = bounds.minY
    var row = 0
    for (n, sv) in subviews.enumerated() {
      if isSeparator(n) {
        // The separator sits below the row just finished, not at its top.
        if row < heights.count { y += heights[row] }
        sv.place(at: CGPoint(x: bounds.minX, y: y), anchor: .topLeading,
                 proposal: ProposedViewSize(width: widths.reduce(0, +), height: 0.5))
        y += 0.5
        x = bounds.minX; row += 1
      } else {
        let h = row < heights.count ? heights[row] : 0
        sv.place(at: CGPoint(x: x, y: y), anchor: .topLeading,
                 proposal: ProposedViewSize(width: widths[n % (columns + 1)], height: h))
        x += widths[n % (columns + 1)]
      }
    }
  }
}

private struct TableView: View {
  let header: [String]
  let rows: [[String]]
  @Environment(Panel.self) private var panel: Panel?
  /// Each selectable cell is a text view of its own, too many of which are slow to lay out; a longer table is plain.
  private static let most = 240

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      WrapTable(columns: header.count) {
        ForEach(Array(header.enumerated()), id: \.offset) { c, h in
          cell(h, head: true, at: c)
        }
        ForEach(Array(rows.enumerated()), id: \.offset) { n, row in
          Rectangle().fill(Palette.rule).frame(height: 0.5)
          ForEach(0..<header.count, id: \.self) { c in
            cell(c < row.count ? row[c] : "", head: false, at: (n + 1) * header.count + c)
          }
        }
      }
    }
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Palette.rule))
    .clipShape(.rect(cornerRadius: 8))
  }

  /// `at`: which cell it is, counting along the rows from the first heading.
  private func cell(_ s: String, head: Bool, at: Int) -> some View {
    Group {
      if (rows.count + 1) * header.count <= Self.most, !s.isEmpty {
        SelectableText(text: MD.inline(s), font: Self.font(head), color: head ? Palette.ink : Palette.ink2, lineSpacing: 0,
                       onAsk: askInChat(panel), hugs: true, around: { around(at) })
      } else {
        Text(MD.inline(s))
          .font(head ? Fonts.medium(14) : Fonts.body(14))
          .foregroundStyle(head ? Palette.ink : Palette.ink2)
      }
    }
    .padding(.vertical, 8).padding(.horizontal, 10)
    .frame(minWidth: 90, maxWidth: 220, alignment: .leading)
  }

  private static func font(_ head: Bool) -> UIFont {
    let f = UIFont(name: head ? "AvenirNext-Medium" : "AvenirNext-Regular", size: 14) ?? .systemFont(ofSize: 14)
    return UIFontMetrics.default.scaledFont(for: f)
  }

  private func around(_ at: Int) -> (before: String, after: String) {
    let all = header + rows.flatMap { row in header.indices.map { $0 < row.count ? row[$0] : "" } }
    func said(_ s: ArraySlice<String>) -> String { s.map { String(MD.inline($0).characters) }.joined(separator: "\n") }
    return (said(all[..<at]), said(all[(at + 1)...]))
  }
}


/// Small Copy button in the corner of a code block; says Copied for a moment.
private struct CopyCodeButton: View {
  let text: String
  @State private var done = false
  var body: some View {
    Button {
      UIPasteboard.general.string = text
      done = true
      Task { try? await Task.sleep(for: .seconds(1.5)); done = false }
    } label: {
      Text(done ? "Copied" : "Copy").font(Fonts.mono(12)).foregroundStyle(Palette.ink3)
        .padding(.vertical, 6).padding(.horizontal, 8).contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
}
