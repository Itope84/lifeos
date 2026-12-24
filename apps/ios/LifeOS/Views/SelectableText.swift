import SwiftUI
import UIKit

/// A passage you can highlight like any text, with "Ask in chat" and "Read from here" first in the highlight menu (SwiftUI's own selectable
/// Text can't add to that menu). Bold, italic, code and links from the inline markdown are kept.
struct SelectableText: UIViewRepresentable {
  let text: AttributedString
  var font: UIFont = UIFont(name: "AvenirNext-Regular", size: 16) ?? .systemFont(ofSize: 16)
  var color: Color = Palette.ink2
  var lineSpacing: CGFloat = 5
  /// Nil hides "Ask in chat" (no chat to ask).
  var onAsk: ((String) -> Void)?
  /// As wide as its words rather than all the room there is (a table's cell).
  var hugs = false
  /// The words shown before and after this view, where it's one of many (a table's cells): "Read from here" tells the
  /// same words apart by them. Asked for only when something is highlighted.
  var around: (() -> (before: String, after: String))?

  func makeCoordinator() -> Coordinator { Coordinator() }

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
    context.coordinator.around = around
    let s = styled()
    if v.attributedText != s { v.attributedText = s }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView v: UITextView, context _: Context) -> CGSize? {
    let most = CGFloat.greatestFiniteMagnitude
    if hugs {
      let natural = v.sizeThatFits(CGSize(width: most, height: most))
      let room = proposal.width ?? most
      if ceil(natural.width) <= room { return CGSize(width: ceil(natural.width), height: ceil(natural.height)) }
    }
    let w = proposal.width ?? UIScreen.main.bounds.width - 44
    let h = v.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude)).height
    return CGSize(width: w, height: ceil(h))
  }

  private func styled() -> NSAttributedString {
    let para = NSMutableParagraphStyle()
    para.lineSpacing = lineSpacing
    let out = NSMutableAttributedString()
    let ink = UIColor(color)
    for run in text.runs {
      let piece = String(text[run.range].characters)
      var f = font
      let intent = run.inlinePresentationIntent ?? []
      var traits: UIFontDescriptor.SymbolicTraits = []
      if intent.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
      if intent.contains(.emphasized) { traits.insert(.traitItalic) }
      if !traits.isEmpty, let d = font.fontDescriptor.withSymbolicTraits(traits) { f = UIFont(descriptor: d, size: font.pointSize) }
      if intent.contains(.code) { f = .monospacedSystemFont(ofSize: font.pointSize * 0.92, weight: .regular) }
      var attrs: [NSAttributedString.Key: Any] = [.font: f, .foregroundColor: ink, .paragraphStyle: para]
      if let link = run.link { attrs[.link] = link }
      out.append(NSAttributedString(string: piece, attributes: attrs))
    }
    return out
  }

  final class Coordinator: NSObject, UITextViewDelegate {
    var onAsk: ((String) -> Void)?
    var openURL: OpenURLAction?
    /// "Read from here": all the words in this view, and where the highlight starts. Nil where nothing's read.
    var read: ((ReadSource.From) -> Void)?
    var around: (() -> (before: String, after: String))?

    /// Taps go the way SwiftUI's own links do, so a link to a chat file opens it here.
    func textView(_: UITextView, primaryActionFor item: UITextItem, defaultAction: UIAction) -> UIAction? {
      guard case let .link(url) = item.content, let openURL else { return defaultAction }
      return UIAction { _ in openURL(url) }
    }

    func textView(_ v: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
      guard range.length > 0, let r = Range(range, in: v.text) else { return UIMenu(children: suggestedActions) }
      var ours: [UIMenuElement] = []
      if let onAsk {
        let picked = String(v.text[r])
        ours.append(UIAction(title: "Ask in chat", image: UIImage(systemName: "bubble.left")) { _ in
          v.selectedTextRange = nil
          onAsk(picked)
        })
      }
      if let read {
        let from = place(v.text, r.lowerBound)
        ours.append(UIAction(title: "Read from here", image: UIImage(systemName: "speaker.wave.2")) { _ in
          v.selectedTextRange = nil
          read(from)
        })
      }
      return UIMenu(children: ours + suggestedActions)
    }

    private func place(_ text: String, _ i: String.Index) -> ReadSource.From {
      guard let near = around?() else { return ReadSource.From(text, at: i) }
      let lead = near.before + "\n" + text[..<i]
      let all = lead + text[i...] + "\n" + near.after
      return ReadSource.From(all, at: all.utf8.index(all.startIndex, offsetBy: lead.utf8.count))
    }
  }
}

/// Reads what the words are part of, from a highlight on.
@MainActor func readFromHere(_ env: EnvironmentValues) -> ((ReadSource.From) -> Void)? {
  guard let source = env.readSource, let store = env[Store.self] else { return nil }
  return { from in
    var s = source
    s.from = from
    Reader.shared.read(s, store.net)
  }
}
