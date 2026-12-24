import SwiftUI
import UIKit

/// Reading text you can select across paragraphs. Back-to-back headings, paragraphs, plain lists and quotes become
/// one text view (one selection can run across them all); checklists, code, tables, cards and other blocks stay
/// their own views, and a selection stops at them. Page edit mode keeps one view per block, for its pencils.
extension MD {
  enum Run {
    case flow([Block])
    case one(Int)
  }

  /// Groups blocks into runs of reading text and single blocks.
  static func runs(_ blocks: [Block], merge: Bool) -> [Run] {
    guard merge else { return blocks.indices.map { .one($0) } }
    var out: [Run] = []
    var flow: [Block] = []
    for (n, b) in blocks.enumerated() {
      if flows(b) { flow.append(b); continue }
      if !flow.isEmpty { out.append(.flow(flow)); flow = [] }
      out.append(.one(n))
    }
    if !flow.isEmpty { out.append(.flow(flow)) }
    return out
  }

  static func flows(_ b: Block) -> Bool {
    switch b {
    case .heading, .paragraph: return true
    case let .list(_, items):
      // A box to tick is a control, not text; nested text other than list items keeps the full renderer.
      return items.allSatisfy { item in
        checkbox(item) == nil && item.split(separator: "\n").dropFirst().allSatisfy { listItem(String($0)) != nil }
      }
    case let .quote(s): return parse(s).allSatisfy { if case .paragraph = $0 { true } else { false } }
    default: return false
    }
  }

  /// The run as one styled string, spaced like the stacked views it replaces.
  static func flow(_ blocks: [Block]) -> NSAttributedString {
    let out = NSMutableAttributedString()
    let body = UIFont(name: "AvenirNext-Regular", size: 16) ?? .systemFont(ofSize: 16)
    func add(_ s: AttributedString, font: UIFont, color: Color, indent: CGFloat = 0, first: CGFloat? = nil,
             line: CGFloat = 5, before: CGFloat = 0, after: CGFloat = 10, prefix: String = "",
             prefixColor: Color = Palette.ink3, heading: Int = 0) {
      if out.length > 0 { out.append(NSAttributedString(string: "\n")) }
      let para = NSMutableParagraphStyle()
      para.lineSpacing = line
      para.paragraphSpacingBefore = before
      para.paragraphSpacing = after
      para.headIndent = indent
      para.firstLineHeadIndent = first ?? indent
      if !prefix.isEmpty { para.tabStops = [NSTextTab(textAlignment: .left, location: indent)] }
      let start = out.length
      if !prefix.isEmpty {
        out.append(NSAttributedString(string: prefix + "\t", attributes: [
          .font: body, .foregroundColor: UIColor(prefixColor),
        ]))
      }
      out.append(styled(s, font: font, color: UIColor(color)))
      let r = NSRange(location: start, length: out.length - start)
      out.addAttribute(.paragraphStyle, value: para, range: r)
      if heading > 0 { out.addAttribute(.accessibilityTextHeadingLevel, value: heading, range: r) }
    }
    for b in blocks {
      switch b {
      case let .heading(level, s):
        let size: CGFloat = level == 1 ? 22 : level == 2 ? 19 : 18
        add(inline(s), font: UIFont(name: "HelveticaNeue-Bold", size: size) ?? .boldSystemFont(ofSize: size),
            color: Palette.ink, line: 4, before: out.length > 0 ? 4 : 0, heading: level)
      case let .paragraph(s):
        add(inline(lines(s)), font: body, color: Palette.ink2)
      case let .list(ordered, items):
        for (n, item) in items.enumerated() {
          let parts = item.split(separator: "\n").map(String.init)
          let last = n == items.count - 1
          add(inline(parts.first ?? ""), font: body, color: Palette.ink2, indent: 22, first: 0,
              after: last && parts.count == 1 ? 10 : 6, prefix: ordered ? "\(n + 1)." : "•")
          // Nested items, one level in.
          for (k, sub) in parts.dropFirst().enumerated() {
            guard let (o, text) = listItem(sub) else { continue }
            add(inline(text), font: body, color: Palette.ink2, indent: 44, first: 22,
                after: last && k == parts.count - 2 ? 10 : 6, prefix: o ? "\(k + 1)." : "◦")
          }
        }
      case let .quote(s):
        for case let .paragraph(p) in parse(s) {
          add(inline(lines(p)), font: body, color: Palette.ink3, indent: 15)
        }
      default: break
      }
    }
    return out
  }

  /// A hard break inside a paragraph stays a line break, not a new paragraph (so no paragraph spacing).
  private static func lines(_ s: String) -> String { s.replacingOccurrences(of: "\n", with: "\u{2028}") }

  /// Inline markdown (bold, italic, code, links) as UIKit attributes.
  static func styled(_ text: AttributedString, font: UIFont, color: UIColor) -> NSAttributedString {
    let out = NSMutableAttributedString()
    for run in text.runs {
      var f = font
      let intent = run.inlinePresentationIntent ?? []
      var traits: UIFontDescriptor.SymbolicTraits = []
      if intent.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
      if intent.contains(.emphasized) { traits.insert(.traitItalic) }
      if !traits.isEmpty, let d = font.fontDescriptor.withSymbolicTraits(traits) { f = UIFont(descriptor: d, size: font.pointSize) }
      if intent.contains(.code) { f = .monospacedSystemFont(ofSize: font.pointSize * 0.92, weight: .regular) }
      var attrs: [NSAttributedString.Key: Any] = [.font: f, .foregroundColor: color]
      if let link = run.link { attrs[.link] = link }
      out.append(NSAttributedString(string: String(text[run.range].characters), attributes: attrs))
    }
    return out
  }
}

/// A run of reading text in one selectable view, with "Ask in chat" and "Read from here" first in the highlight menu.
struct FlowText: UIViewRepresentable {
  let text: NSAttributedString
  var onAsk: ((String) -> Void)?

  func makeCoordinator() -> SelectableText.Coordinator { SelectableText.Coordinator() }

  func makeUIView(context: Context) -> UITextView {
    let v = UITextView()
    v.isEditable = false
    v.isSelectable = true
    v.isScrollEnabled = false
    v.backgroundColor = .clear
    v.textContainerInset = .zero
    v.textContainer.lineFragmentPadding = 0
    v.delegate = context.coordinator
    v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    v.linkTextAttributes = [.foregroundColor: UIColor(Palette.link), .underlineStyle: NSUnderlineStyle.single.rawValue]
    return v
  }

  func updateUIView(_ v: UITextView, context: Context) {
    context.coordinator.onAsk = onAsk
    context.coordinator.openURL = context.environment.openURL
    context.coordinator.read = readFromHere(context.environment)
    if !v.attributedText.isEqual(to: text) { v.attributedText = text }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView v: UITextView, context _: Context) -> CGSize? {
    let w = proposal.width ?? UIScreen.main.bounds.width - 44
    let h = v.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude)).height
    return CGSize(width: w, height: ceil(h))
  }
}
