import SwiftUI

/// The speaker beside a reply, or in a page's or note's bar. While its words are being read it pauses and carries on.
struct ReadButton: View {
  let source: ReadSource
  var size: CGFloat = 16
  /// Words beside it, where the speaker alone wouldn't say what it reads.
  var label: String?
  @Environment(Store.self) private var store
  private let reader = Reader.shared

  var body: some View {
    let mine = reader.source?.key == source.key
    Button { reader.press(source, store.net) } label: {
      HStack(spacing: 7) {
        if mine && reader.state == .loading {
          ProgressView().controlSize(.small).tint(Palette.accent).frame(width: size + 8)
        } else {
          Image(systemName: !mine ? "speaker.wave.2" : reader.state == .playing ? "pause.circle.fill" : "play.circle.fill")
            .font(.system(size: mine ? size + 4 : size)).foregroundStyle(mine ? Palette.accent : Palette.ink3)
            .frame(width: size + 8)
        }
        if let label { Text(label).font(Fonts.ui(14)).foregroundStyle(mine ? Palette.accent : Palette.ink2) }
      }
      .frame(minWidth: 36, minHeight: 36, alignment: label == nil ? .center : .leading)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(!mine ? label ?? "Read aloud" : reader.state == .playing ? "Pause reading" : "Carry on reading")
  }
}

extension EnvironmentValues {
  /// What the words here are part of, for "Read from here" when some are highlighted; nil where nothing's read.
  @Entry var readSource: ReadSource?
}

/// What's being read, over the tabs (or under a sheet's chat) until it ends or is closed.
struct ReadingBar: View {
  /// Opens where the words are from (nil: a tap on the title does nothing).
  var open: ((URL) -> Void)?
  private let reader = Reader.shared

  var body: some View {
    if let source = reader.source {
      HStack(spacing: 0) {
        Button(action: reader.toggle) {
          ZStack {
            Circle().fill(Palette.accent).frame(width: 38, height: 38)
            if reader.state == .loading { ProgressView().controlSize(.small).tint(Palette.onAccent) }
            else {
              Image(systemName: reader.state == .playing ? "pause.fill" : reader.state == .failed ? "arrow.clockwise" : "play.fill")
                .font(.system(size: 16, weight: .semibold)).foregroundStyle(Palette.onAccent)
            }
          }
          .frame(width: 44, height: 48).contentShape(.rect)
        }
        .disabled(reader.state == .loading)
        .accessibilityLabel(reader.state == .playing ? "Pause" : reader.state == .failed ? "Try again" : "Play")
        Button { if let l = source.link, let u = URL(string: l) { open?(u) } } label: {
          VStack(alignment: .leading, spacing: 2) {
            Text(source.title).font(Fonts.medium(14)).foregroundStyle(Palette.ink).lineLimit(1)
            Text(sub).font(Fonts.ui(12, .regular)).foregroundStyle(reader.state == .failed ? Palette.red : Palette.ink3)
              .lineLimit(reader.state == .failed ? 2 : 1).monospacedDigit()
          }
          .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).padding(.leading, 8).contentShape(.rect)
        }
        .accessibilityIdentifier("readingTitle")
        if reader.parts.count > 1 {
          icon("backward.end.fill", "Back a paragraph") { reader.skip(-1) }
          icon("forward.end.fill", "Next paragraph") { reader.skip(1) }
            .disabled(reader.part + 1 >= reader.parts.count)
            .opacity(reader.part + 1 >= reader.parts.count ? 0.35 : 1)
        }
        Button(action: reader.nextSpeed) {
          Text("\(reader.speed.formatted())×").font(Fonts.medium(14)).foregroundStyle(Palette.ink2)
            .frame(width: 46, height: 48).contentShape(.rect)
        }
        .accessibilityLabel("Speed \(reader.speed.formatted()) times")
        .accessibilityHint("Changes the speed")
        icon("xmark", "Stop reading", reader.close)
      }
      .buttonStyle(.plain)
      .padding(.leading, 12).padding(.trailing, 6)
      .frame(height: 58)
      .background(Palette.surface)
      .overlay(alignment: .top) {
        ZStack(alignment: .leading) {
          Rectangle().fill(Palette.rule).frame(height: 1)
          GeometryReader { g in Rectangle().fill(Palette.accent).frame(width: g.size.width * reader.at, height: 2) }
        }
        .frame(height: 2)
        .accessibilityHidden(true)
      }
      .transition(.move(edge: .bottom).combined(with: .opacity))
    }
  }

  private var sub: String {
    switch reader.state {
    case .failed: reader.error
    case .loading: "Getting ready…"
    default: reader.parts.count > 1 ? "Paragraph \(reader.part + 1) of \(reader.parts.count)" : "Reading aloud"
    }
  }

  private func icon(_ name: String, _ label: String, _ go: @escaping () -> Void) -> some View {
    Button(action: go) {
      Image(systemName: name).font(.system(size: 15, weight: .medium)).foregroundStyle(Palette.ink2)
        .frame(width: 36, height: 48).contentShape(.rect)
    }
    .accessibilityLabel(label)
  }
}

/// The replies with a speaker: the last of each turn, once it's over, and any long one before it. The short "I'll
/// check that now" lines between steps go without.
func heard(_ items: [ChatItem], busy: Bool) -> Set<String> {
  var out = Set<String>()
  var last: String?
  for it in items {
    if it.role == "user" { if let last { out.insert(last) }; last = nil }
    guard it.role == "assistant", !it.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
    last = it.id
    if it.text.count >= 400 { out.insert(it.id) }
  }
  if !busy, let last { out.insert(last) }
  return out
}
