import AppIntents
import SwiftUI
import WidgetKit

@main
struct LifeOSWidgets: WidgetBundle {
  var body: some Widget {
    TodayWidget()
    AskWidget()
  }
}

/// Home at a glance: small (next thing, needs you), medium (headline and three to tick), large (needs you, today,
/// pick up next, with Allow / No), and the lock screen (next thing; needs-you count). StandBy shows the small one.
struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "today", provider: GlanceProvider()) { entry in
      TodayView(entry: entry)
        .containerBackground(Palette.canvas, for: .widget)
        .widgetURL(URL(string: "lifeos://home"))
    }
    .configurationDisplayName("Today")
    .description("What's next, what needs you, and what to pick up.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular, .accessoryInline])
  }
}

/// One tap to ask: opens Home's chat, listening.
struct AskWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "ask", provider: AskProvider()) { _ in
      AskView()
        .containerBackground(Palette.canvas, for: .widget)
        .widgetURL(URL(string: "lifeos://ask"))
    }
    .configurationDisplayName("Ask")
    .description("Opens LifeOS listening.")
    .supportedFamilies([.systemSmall, .accessoryCircular])
  }
}

struct AskProvider: TimelineProvider {
  struct E: TimelineEntry { let date: Date }
  func placeholder(in _: Context) -> E { E(date: .now) }
  func getSnapshot(in _: Context, completion: @escaping @Sendable (E) -> Void) { completion(E(date: .now)) }
  func getTimeline(in _: Context, completion: @escaping @Sendable (Timeline<E>) -> Void) {
    completion(Timeline(entries: [E(date: .now)], policy: .never))
  }
}

struct AskView: View {
  @Environment(\.widgetFamily) private var family
  var body: some View {
    if family == .accessoryCircular {
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "mic.fill").font(.system(size: 22, weight: .semibold))
      }
      .widgetAccentable()
    } else {
      VStack(alignment: .leading) {
        Image(systemName: "mic.fill").font(.system(size: 26, weight: .semibold)).foregroundStyle(Palette.onAccent)
          .frame(width: 52, height: 52).background(Palette.accent, in: .circle)
        Spacer()
        Text("Ask").font(.heading(22)).foregroundStyle(Palette.ink)
        Text("LifeOS listens").font(.system(size: 13)).foregroundStyle(Palette.ink3)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
  }
}

struct TodayView: View {
  let entry: GlanceEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    let g = entry.glance
    if !entry.signedIn {
      Text("Open LifeOS to sign in").font(.system(size: 14)).foregroundStyle(Palette.ink3)
    } else {
      switch family {
      case .accessoryInline:
        if let n = g.next { Text("\(n.time.map { "\($0) " } ?? "")\(n.text)") }
        else { Text(g.needsYou > 0 ? "\(g.needsYou) need you" : "Nothing timed today") }
      case .accessoryCircular:
        ZStack {
          AccessoryWidgetBackground()
          VStack(spacing: -2) {
            Text("\(g.needsYou)").font(.system(size: 22, weight: .bold, design: .rounded))
            Text("need you").font(.system(size: 8))
          }
        }
        .widgetAccentable()
      case .accessoryRectangular:
        VStack(alignment: .leading, spacing: 1) {
          if let n = g.next {
            Text(n.time ?? "Next").font(.system(size: 13, weight: .bold)).widgetAccentable()
            Text(n.text).font(.system(size: 14)).lineLimit(2)
          } else {
            Text("Today").font(.system(size: 13, weight: .bold)).widgetAccentable()
            Text(g.items.first?.text ?? "Nothing timed").font(.system(size: 14)).lineLimit(2)
          }
          if g.needsYou > 0 { Text("\(g.needsYou) need\(g.needsYou == 1 ? "s" : "") you").font(.system(size: 12)).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      case .systemMedium: medium(g)
      case .systemLarge: large(g)
      default: small(g)
      }
    }
  }

  private func small(_ g: Glance) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(g.next?.time ?? "Next").font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.accent)
      Text(g.next?.text ?? (g.items.first?.text ?? "Nothing timed today"))
        .font(.heading(17)).foregroundStyle(Palette.ink).lineLimit(4)
      if let d = g.next?.detail { Text(d).font(.system(size: 12)).foregroundStyle(Palette.ink3).lineLimit(1) }
      Spacer(minLength: 0)
      NeedsYou(count: g.needsYou)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private func medium(_ g: Glance) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline) {
        Text(g.headline.isEmpty ? "Today" : g.headline).font(.heading(15)).foregroundStyle(Palette.ink).lineLimit(2)
        Spacer(minLength: 4)
        if g.needsYou > 0 { NeedsYou(count: g.needsYou, short: true) }
      }
      if g.items.isEmpty { Text("Nothing to pick up.").font(.system(size: 13)).foregroundStyle(Palette.ink3) }
      ForEach(g.items.prefix(3), id: \.self) { ItemRow(item: $0) }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private func large(_ g: Glance) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(g.headline.isEmpty ? "Today" : g.headline).font(.heading(17)).foregroundStyle(Palette.ink).lineLimit(3)
      if let a = g.approval {
        VStack(alignment: .leading, spacing: 6) {
          Text("\(a.action) · \(a.chatTitle)").font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.ink)
          Text(a.input).font(.system(size: 12, design: .monospaced)).foregroundStyle(Palette.ink3).lineLimit(2)
          HStack(spacing: 8) {
            Button(intent: AllowRequest(id: a.id)) {
              Text("Allow").font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.onAccent)
                .padding(.vertical, 5).padding(.horizontal, 14).background(Palette.accent, in: .capsule)
            }
            Button(intent: DenyRequest(id: a.id)) {
              Text("No").font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.ink2)
                .padding(.vertical, 5).padding(.horizontal, 14).overlay(Capsule().stroke(Palette.border))
            }
          }
          .buttonStyle(.plain)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.hot, in: .rect(cornerRadius: 12))
      }
      if let n = g.next {
        Label { Text(n.text).lineLimit(1) } icon: { Text(n.time ?? "").foregroundStyle(Palette.accent) }
          .font(.system(size: 14)).foregroundStyle(Palette.ink)
      }
      if !g.items.isEmpty {
        Text(g.needsYou > 0 ? "Needs you, then pick up next" : "Pick up next")
          .font(.system(size: 12, weight: .semibold)).foregroundStyle(Palette.ink3)
        ForEach(g.items.prefix(3), id: \.self) { ItemRow(item: $0) }
      }
      Spacer(minLength: 0)
      if !entry.fresh { Text("Couldn't reach LifeOS; showing the last update.").font(.system(size: 11)).foregroundStyle(Palette.ink4) }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

private struct NeedsYou: View {
  let count: Int
  var short = false
  var body: some View {
    if count > 0 {
      Text(short ? "\(count) need you" : "\(count) need\(count == 1 ? "s" : "") you")
        .font(.system(size: 12, weight: .semibold)).foregroundStyle(Palette.onAccent)
        .padding(.vertical, 3).padding(.horizontal, 9).background(Palette.accent, in: .capsule)
    } else {
      Text("Nothing needs you").font(.system(size: 12)).foregroundStyle(Palette.ink3)
    }
  }
}

/// A row with a tick when it's a task; otherwise a dot.
private struct ItemRow: View {
  let item: Glance.Item
  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      if let id = item.taskId {
        Button(intent: TickTask(taskId: id)) {
          Image(systemName: "circle").font(.system(size: 16)).foregroundStyle(Palette.ink3)
        }
        .buttonStyle(.plain)
      } else {
        Image(systemName: "circle.fill").font(.system(size: 5)).foregroundStyle(Palette.ink4).frame(width: 16, height: 16)
      }
      VStack(alignment: .leading, spacing: 0) {
        Text(item.text).font(.system(size: 14)).foregroundStyle(Palette.ink).lineLimit(1)
        if let d = item.due ?? item.detail { Text(d).font(.system(size: 11)).foregroundStyle(Palette.ink3).lineLimit(1) }
      }
    }
  }
}
