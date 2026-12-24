import SwiftUI

/// Topics to learn: each is a chat whose page is the lesson. Grouped by course, newest first.
struct LearnView: View {
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var showDone = false

  var body: some View {
    let topics = store.chats.filter { $0.kind == "learn" }.sorted { $0.updatedAt > $1.updatedAt }
    let active = topics.filter { $0.status == "active" }
    let done = topics.filter { $0.status != "active" }
    Screen {
      TopBar(title: "Learning", sub: "\(active.count) topics")
    } content: {
      Composer(placeholder: "What do you want to learn?", sendLabel: "Learn", draft: "learn") { text, files in
        let id = try await store.newChat(text: learnPrompt(text.isEmpty ? "what is in the attached files" : text), kind: "learn", files: files)
        router.push(.chat(id))
      }
      ForEach(group(active), id: \.0) { course, list in
        SectionBlock(course) {
          VStack(spacing: 0) { ForEach(list) { TopicRow(t: $0) } }
        }
      }
      if !done.isEmpty {
        Button { showDone.toggle() } label: {
          Text("\(showDone ? "Hide" : "Show") \(done.count) finished").font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.ink3)
        }
        .buttonStyle(.plain)
        if showDone { VStack(spacing: 0) { ForEach(done) { TopicRow(t: $0) } } }
      }
      if topics.isEmpty { Dim("No topics yet.") }
    }
    .destinations()
    .panelChat(nil)
    .refreshable { await store.refreshChats() }
  }

  /// Course series (course ids) together, in order; single topics under "Topics", first.
  private func group(_ list: [ChatSummary]) -> [(String, [ChatSummary])] {
    var by: [String: [ChatSummary]] = [:]
    var order: [String] = []
    for t in list {
      var key = "Topics"
      if let m = t.id.firstMatch(of: /^learn-(.+)-(\d{2})-/) {
        let s = String(m.1).replacingOccurrences(of: "-", with: " ")
        key = s.prefix(1).uppercased() + s.dropFirst()
      }
      if by[key] == nil { order.append(key) }
      by[key, default: []].append(t)
    }
    for (k, v) in by where k != "Topics" { by[k] = v.sorted { $0.id < $1.id } }
    return order.sorted { $0 == "Topics" ? true : $1 == "Topics" ? false : $0 < $1 }.map { ($0, by[$0] ?? []) }
  }
}

private struct TopicRow: View {
  let t: ChatSummary
  @Environment(Router.self) private var router
  var body: some View {
    Button { router.push(.chat(t.id)) } label: {
      ListRow(title: t.title, at: t.updatedAt, detail: t.lastReply, detailLines: 2, titleLines: 2) {
        if let c = t.course {
          HStack(spacing: 8) {
            GeometryReader { g in
              Capsule().fill(Palette.select).overlay(alignment: .leading) {
                Capsule().fill(Palette.accent).frame(width: g.size.width * CGFloat(c.done) / CGFloat(max(1, c.total)))
              }
            }
            .frame(height: 3)
            Text("Course · \(c.done) of \(c.total)").font(Fonts.body(13)).foregroundStyle(Palette.ink4)
          }
          .padding(.vertical, 2)
        }
      }
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("topicRow")
  }
}
