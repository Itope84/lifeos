import SwiftUI

// The web app's building blocks (apps/app/src/components/ui.tsx, Shell.tsx), drawn natively.
// Helvetica Neue for headings and the interface, Avenir Next for reading — the same fonts the web uses on Apple.

enum Fonts {
  static func head(_ size: CGFloat) -> Font { .custom("HelveticaNeue-Bold", size: size) }
  static func ui(_ size: CGFloat, _ weight: Font.Weight = .medium) -> Font {
    .custom(weight == .bold || weight == .semibold ? "HelveticaNeue-Bold" : weight == .regular ? "HelveticaNeue" : "HelveticaNeue-Medium", size: size)
  }
  static func body(_ size: CGFloat = 16) -> Font { .custom("AvenirNext-Regular", size: size) }
  static func medium(_ size: CGFloat = 16) -> Font { .custom("AvenirNext-Medium", size: size) }
  static func mono(_ size: CGFloat = 14) -> Font { .system(size: size, design: .monospaced) }
}

/// The page: top bar, then content scrolling at 22 pt margins with 28 between blocks.
struct Screen<Bar: View, Content: View>: View {
  @ViewBuilder var bar: Bar
  @ViewBuilder var content: Content
  var body: some View {
    VStack(spacing: 0) {
      bar
      ScrollView {
        VStack(alignment: .leading, spacing: 28) { content }
          .padding(.horizontal, 22)
          .padding(.top, 20)
          .padding(.bottom, 120)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .scrollIndicators(.hidden)
      .scrollDismissesKeyboard(.interactively)
    }
    .background(Palette.canvas)
    .toolbar(.hidden, for: .navigationBar)
  }
}

/// "Home  Fri 4 Dec            ⚙".
struct TopBar<Right: View>: View {
  let title: String
  var sub: String?
  var onBack: (() -> Void)?
  var backLabel = "Back"
  @ViewBuilder var right: Right

  var body: some View {
    HStack(spacing: 14) {
      if let onBack {
        Button(action: onBack) { Image(systemName: "chevron.left").font(.system(size: 19, weight: .medium)) }
          .foregroundStyle(Palette.ink2)
          .padding(.leading, -6)
          .accessibilityLabel(backLabel)
      }
      Text(title).font(Fonts.ui(17)).foregroundStyle(Palette.ink).lineLimit(1)
      if let sub { Text(sub).font(Fonts.ui(16, .regular)).foregroundStyle(Palette.ink3).lineLimit(1) }
      Spacer(minLength: 0)
      right
    }
    .padding(.horizontal, 22)
    .frame(height: 52)
    .background(Palette.canvas)
    .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 1) }
  }
}

extension TopBar where Right == EmptyView {
  init(title: String, sub: String? = nil, onBack: (() -> Void)? = nil) {
    self.init(title: title, sub: sub, onBack: onBack) { EmptyView() }
  }
}

/// A link in the top bar ("New note").
struct BarLink: View {
  let label: String
  let action: () -> Void
  var body: some View {
    Button(action: action) { Text(label).font(Fonts.ui(16, .semibold)).foregroundStyle(Palette.ink3) }
  }
}

/// The big greeting: Helvetica Neue Bold 30, tight.
struct TitleText: View {
  let text: String
  init(_ text: String) { self.text = text }
  var body: some View { Text(text).font(Fonts.head(30)).tracking(-0.8).foregroundStyle(Palette.ink) }
}

/// "WAITING ON YOU  (2)".
struct SectionBlock<Content: View, Right: View>: View {
  let title: String
  var count: Int?
  @ViewBuilder var right: Right
  @ViewBuilder var content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack(spacing: 10) {
        Text(title.uppercased()).font(Fonts.ui(12, .bold)).tracking(2.2).foregroundStyle(Palette.ink)
        if let count, count > 0 {
          Text("\(count)").font(Fonts.ui(12, .bold)).foregroundStyle(Palette.ink)
            .frame(minWidth: 22, minHeight: 22).padding(.horizontal, 3)
            .overlay(Capsule().stroke(Palette.ink3, lineWidth: 1.5))
        }
        Spacer(minLength: 0)
        right
      }
      content
    }
  }
}

extension SectionBlock where Right == EmptyView {
  init(_ title: String, count: Int? = nil, @ViewBuilder content: () -> Content) {
    self.init(title: title, count: count, right: { EmptyView() }, content: content)
  }
}

/// A card. `hot` is the one thing that matters most (tinted, shadowed); `mute` steps back.
struct CardBox<Content: View>: View {
  var hot = false
  var mute = false
  @ViewBuilder var content: Content
  @Environment(\.colorScheme) private var scheme
  var body: some View {
    // Dark is Signals: a firmer border, rounder corners and a hard offset shadow on the hot card.
    let signals = scheme == .dark
    let radius: CGFloat = signals ? 18 : 16
    VStack(alignment: .leading, spacing: 6) { content }
      .padding(.vertical, 14).padding(.horizontal, 16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(mute ? Color.clear : hot ? Palette.hot : Palette.card, in: .rect(cornerRadius: radius))
      .overlay(RoundedRectangle(cornerRadius: radius).stroke(hot ? Palette.hotBorder : Palette.border, lineWidth: signals ? 1.5 : 1))
      .background {
        if hot && signals { RoundedRectangle(cornerRadius: radius).fill(Palette.hardShadow).offset(x: 3, y: 3) }
      }
      .shadow(color: hot && !signals ? .black.opacity(0.08) : .clear, radius: 2, y: 1)
  }
}

/// Pill buttons: primary (accent), soft (accent outline), outline, plain (words only), danger.
struct Pill: View {
  enum Kind { case primary, soft, outline, plain, danger }
  let label: String
  var kind: Kind = .primary
  var icon: String?
  var small = false
  let action: () -> Void

  var body: some View {
    let color: Color = switch kind {
    case .primary: Palette.onAccent
    case .soft: Palette.accent
    case .danger: Palette.red
    case .plain: Palette.ink3
    case .outline: Palette.ink
    }
    Button(action: action) {
      HStack(spacing: 6) {
        if let icon { Image(systemName: icon).font(.system(size: 14, weight: .semibold)) }
        Text(label).font(Fonts.ui(small ? 14 : 15, .semibold))
      }
      .foregroundStyle(color)
      .padding(.vertical, small ? 7 : 10)
      .padding(.horizontal, kind == .plain ? 8 : small ? 14 : 18)
      .background(kind == .primary ? Palette.accent : .clear, in: .capsule)
      .overlay(Capsule().stroke(
        kind == .soft ? Palette.accent : kind == .outline ? Palette.border : .clear, lineWidth: 1.5))
    }
    .buttonStyle(.plain)
  }
}

/// A square tick box.
struct CheckBox: View {
  let on: Bool
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      RoundedRectangle(cornerRadius: 6)
        .fill(on ? Palette.accent : .clear)
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(on ? Palette.accent : Palette.ink3, lineWidth: 1.5))
        .overlay { if on { Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(Palette.onAccent) } }
        .frame(width: 22, height: 22)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(on ? "Done" : "Not done")
  }
}

/// Choices in a row (Active | Done | All).
struct Segments<K: Hashable>: View {
  let options: [(K, String)]
  @Binding var value: K
  var body: some View {
    HStack(spacing: 6) {
      ForEach(options, id: \.0) { k, label in
        Button { value = k } label: {
          Text(label).font(Fonts.ui(14)).foregroundStyle(value == k ? Palette.ink : Palette.ink4)
            .padding(.vertical, 6).padding(.horizontal, 14)
            .background(value == k ? Palette.select : .clear, in: .capsule)
        }
        .buttonStyle(.plain)
      }
    }
  }
}

/// A list row: title (Avenir 16, ink) with its age on the right, then a dim line or two; a hairline under it.
struct ListRow<Extra: View>: View {
  let title: String
  var at: String?
  var detail: String?
  var detailLines = 1
  var titleLines = 1
  var dot: Color?
  @ViewBuilder var extra: Extra

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        if let dot { Circle().fill(dot).frame(width: 8, height: 8).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 } }
        Text(title).font(Fonts.body(16)).foregroundStyle(Palette.ink).lineLimit(titleLines)
          .frame(maxWidth: .infinity, alignment: .leading)
        if let at { Text(ago(at)).font(Fonts.body(14)).foregroundStyle(Palette.ink4) }
      }
      extra
      if let detail, !detail.isEmpty {
        Text(detail).font(Fonts.body(14)).lineSpacing(3).foregroundStyle(Palette.ink4).lineLimit(detailLines)
      }
    }
    .padding(.vertical, 12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .contentShape(Rectangle())
    .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
  }
}

extension ListRow where Extra == EmptyView {
  init(title: String, at: String? = nil, detail: String? = nil, detailLines: Int = 1, titleLines: Int = 1, dot: Color? = nil) {
    self.init(title: title, at: at, detail: detail, detailLines: detailLines, titleLines: titleLines, dot: dot) { EmptyView() }
  }
}

/// "+ New note".
struct AddLink: View {
  let label: String
  let action: () -> Void
  var body: some View {
    Button(action: action) { Text("+ \(label)").font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.accent) }
      .buttonStyle(.plain)
      .padding(.vertical, 4)
  }
}

/// Dim body text (Avenir 14, ink4).
struct Dim: View {
  let text: String
  init(_ text: String) { self.text = text }
  var body: some View { Text(text).font(Fonts.body(14)).lineSpacing(3).foregroundStyle(Palette.ink4) }
}

/// "13h", "4d", "22 Nov" — the web's ago().
func ago(_ iso: String) -> String {
  let f = ISO8601DateFormatter()
  f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
  let m = Int((-d.timeIntervalSinceNow / 60).rounded())
  if m < 1 { return "now" }
  if m < 60 { return "\(m)m" }
  let h = Int((Double(m) / 60).rounded())
  if h < 24 { return "\(h)h" }
  let days = Int((Double(h) / 24).rounded())
  if days < 7 { return "\(days)d" }
  return d.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "en_GB")))
}
