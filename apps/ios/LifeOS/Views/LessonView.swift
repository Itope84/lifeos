import AVFoundation
import SwiftUI

/// What GET /api/chats/<id>/page answers: the chat's pages, one page's text, its Learn details, and (for a course,
/// parsed by the server) the course and the next chapter to build.
struct PageData: Decodable {
  var pages: [String]
  var name: String?
  var text: String?
  var learn: LearnState?
  var course: Course?
  var next: OutlineItem?

  struct LearnState: Decodable {
    var chaptersDone: [Int]?
    var goal: String?
    var gaps: [String]?
    var audio: [String]?
  }
  struct OutlineItem: Decodable { let n: Int; let title: String; let about: String? }
  struct Chapter: Decodable { let n: Int; let title: String; let body: String }
  struct Course: Decodable { let intro: String; let outline: [OutlineItem]; let chapters: [Chapter]; let rest: String? }
}

/// A chat's page: a Learn lesson (or a course, chapter by chapter) with its other pages and audio, or a chat's brief.
struct LessonView: View {
  let chatId: String
  let first: PageData
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var name: String?
  @State private var page: PageData?
  @State private var editing = false
  @State private var section: SectionTarget?
  /// Bumped after your own edit, to fetch the page again.
  @State private var reloads = 0

  /// The page to read aloud.
  private func source(_ text: String) -> ReadSource {
    ReadSource(key: "page:\(chatId)/\((page ?? first).name ?? "")", title: store.chats.first { $0.id == chatId }?.title ?? "Page",
               link: "lifeos://chat/\(chatId)", text: text)
  }

  var body: some View {
    let page = page ?? first
    let chat = store.chats.first { $0.id == chatId }
    let busy = store.busy[chatId] == true
    let learn = page.learn
    Screen {
      TopBar(title: chat?.kind == "learn" ? "Learning" : "Page", onBack: router.back) {
        // A course has a speaker in each chapter instead.
        if page.course == nil, let text = page.text {
          ReadButton(source: source(text), size: 18)
            .padding(.trailing, -8)
        }
        PageMenu(chatId: chatId, chat: chat, course: page.course != nil, editing: page.course == nil ? $editing : nil)
      }
    } content: {
      if let view = chat?.view { FromView(view: view).clipShape(.rect(cornerRadius: 12)) }
      if busy {
        HStack(spacing: 10) {
          Image(systemName: "sparkles").foregroundStyle(Palette.accent)
          Text("The agent is working; the page updates when it's done.").font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink3)
        }
      }
      if editing && page.course == nil {
        HStack(spacing: 10) {
          Image(systemName: "pencil").foregroundStyle(Palette.accent)
          Text("Edit mode: tap a pencil to change that section.").font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink3)
          Spacer()
          Button("Done") { editing = false }.font(Fonts.ui(14)).foregroundStyle(Palette.accent)
        }
      }
      if let chat { TitleText(chat.title) }
      if let goal = learn?.goal, page.name == "page.md" {
        Text(goal).font(Fonts.body(16)).lineSpacing(5).foregroundStyle(Palette.ink3)
      }
      if page.pages.count > 1 {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(page.pages, id: \.self) { p in
              let on = p == page.name
              Button { name = p } label: {
                Text(p == "page.md" ? "Lesson" : p.replacingOccurrences(of: "pages/", with: "").replacingOccurrences(of: ".md", with: ""))
                  .font(Fonts.ui(14)).foregroundStyle(on ? Palette.ink : Palette.ink3)
                  .padding(.vertical, 6).padding(.horizontal, 14)
                  .background(on ? Palette.select : Palette.tint, in: .capsule)
              }
              .buttonStyle(.plain)
            }
          }
        }
      }
      if let course = page.course {
        CourseView(chatId: chatId, course: course, page: page, busy: busy)
      } else {
        if let a = learn?.audio?.first { ListenBar(chatId: chatId, file: a) }
        if page.name == "page.md", let gaps = learn?.gaps, !gaps.isEmpty {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
              ForEach(gaps, id: \.self) { g in
                Text(g).font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink2)
                  .padding(.vertical, 5).padding(.horizontal, 12).background(Palette.tint, in: .capsule)
              }
            }
          }
        }
        if let text = page.text {
          MarkdownView(text: stripTitle(text))
            .environment(\.pageEdit, PageEditor(
              chatId: chatId, page: page.name ?? "page.md", editing: editing,
              reload: { reloads += 1 },
              openSection: { heading, nth in section = SectionTarget(heading: heading, nth: nth) }))
            .environment(\.readSource, source(text))
        } else { Dim("This page hasn't been written yet.") }
      }
    }
    .environment(\.richChat, chatId)
    .fileHost(chatId)
    .panelChat(chatId)
    .sheet(item: $section) { target in
      SectionEditor(chatId: chatId, page: page.name ?? "page.md", target: target) { reloads += 1 }
    }
    .task(id: "\(name ?? "")-\(busy)-\(reloads)") {
      if let p: PageData = try? await store.net.get("/api/chats/\(chatId)/page", query: name.map { ["name": $0] } ?? [:]) {
        self.page = p
      }
    }
  }
}

/// A page's options (as the web's): regenerate it, make a lesson a course, its chat's files, done or reopen, and the
/// model. Replaces the lone Files button, so a chat with a page keeps its menu.
struct PageMenu: View {
  let chatId: String
  let chat: ChatSummary?
  let course: Bool
  /// Edit mode, where the page can be edited (not a course).
  var editing: Binding<Bool>? = nil
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var picking = false
  @State private var labelling = false
  @State private var problem: String?

  var body: some View {
    if let chat {
      Menu {
        Button { send(course
          ? "Regenerate page.md: keep the course outline and the chapters I have marked done (see learn.json), rewrite the other chapters fresh."
          : "Regenerate page.md from scratch: same subject and goal, a fresh and better explanation that uses what we have talked about and my gaps.")
        } label: { Label("Regenerate the page", systemImage: "arrow.clockwise") }
        if let editing {
          Button { editing.wrappedValue.toggle() } label: {
            Label(editing.wrappedValue ? "Stop editing" : "Edit the page", systemImage: "pencil")
          }
        }
        if chat.kind == "learn" && !course {
          Button { send("Turn this into a course: plan the whole subject as chapters and rewrite page.md as a course (intro, ## Outline, then ## Chapter 1 from what is already here). Write only Chapter 1 now.") }
            label: { Label("Make it a course", systemImage: "list.bullet") }
        }
        Button { router.push(.files(chat: chatId)) } label: { Label("Files", systemImage: "folder") }
        Button {
          Task { problem = await compactChat(store, chatId) }
        } label: {
          Label("Compact the conversation", systemImage: "arrow.down.right.and.arrow.up.left")
          Text("\(chat.fullness)Earlier messages become a summary; the page stays.")
        }
        if chat.status == "active" {
          Button { post("done") } label: { Label(chat.kind == "learn" ? "Mark as done" : "Done with this chat", systemImage: "checkmark.circle") }
        } else {
          Button { post("reopen") } label: { Label("Reopen", systemImage: "arrow.uturn.backward") }
        }
        Button { picking = true } label: { Label("Model: \(chat.modelLabel)", systemImage: "cpu") }
        if chat.auto != nil {
          Button { labelling = true } label: { Label("Auto model: wrong choice", systemImage: "flag") }
        }
      } label: {
        Image(systemName: "ellipsis").font(.system(size: 18, weight: .medium)).foregroundStyle(Palette.ink2)
          .frame(width: 36, height: 36).contentShape(.rect)
      }
      .accessibilityLabel("Page options")
      .alert("Couldn't compact", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
        Button("OK") { problem = nil }
      } message: { Text(problem ?? "") }
      .sheet(isPresented: $labelling) {
        if let auto = chat.auto {
          AutoLabelSheet(auto: auto) { tier, wait in
            labelling = false
            Task {
              try? await store.net.fire("POST", "/api/chats/\(chatId)/auto-label", json: ChatSummary.AutoLabel(tier: tier, wait: wait))
              await store.refreshChats()
            }
          }
        }
      }
      .sheet(isPresented: $picking) {
        ModelSheet(engine: chat.engine, model: chat.model, auto: chat.auto, onAuto: {
          picking = false
          Task {
            try? await store.net.fire("PATCH", "/api/chats/\(chatId)", json: ["auto": true])
            await store.refreshChats()
          }
        }) { engine, model in
          picking = false
          Task {
            try? await store.net.fire("PATCH", "/api/chats/\(chatId)", json: ["engine": engine, "model": model])
            await store.refreshChats()
          }
        }
      }
    } else {
      Button { router.push(.files(chat: chatId)) } label: {
        Image(systemName: "folder").font(.system(size: 17)).foregroundStyle(Palette.ink3)
      }
      .accessibilityLabel("Chat files")
    }
  }

  private func send(_ text: String) { Task { try? await store.send(chatId, text: text, files: []) } }
  private func post(_ path: String) {
    Task {
      try? await store.net.fire("POST", "/api/chats/\(chatId)/\(path)")
      await store.refreshChats()
    }
  }
}

/// The page's own first heading repeats the title shown above it.
func stripTitle(_ text: String) -> String {
  guard text.hasPrefix("# ") else { return text }
  return text.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).dropFirst().joined(separator: "\n")
}

/// A course: intro, the outline as a checklist, each chapter folding away once done, and Next chapter.
private struct CourseView: View {
  let chatId: String
  let course: PageData.Course
  let page: PageData
  let busy: Bool
  @Environment(Store.self) private var store
  @State private var finished: Set<Int>?
  @State private var open: [Int: Bool] = [:]

  var body: some View {
    let finished = finished ?? Set(page.learn?.chaptersDone ?? [])
    let built = Set(course.chapters.map(\.n))
    let current = course.chapters.first { !finished.contains($0.n) }?.n
    let audio = page.learn?.audio ?? []
    VStack(alignment: .leading, spacing: 16) {
      if !course.intro.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        MarkdownView(text: stripTitle(course.intro.trimmingCharacters(in: .whitespacesAndNewlines)))
          .environment(\.readSource, source("intro", "Introduction", course.intro))
      }
      VStack(alignment: .leading, spacing: 10) {
        Text("Course · \(finished.count) of \(course.outline.count) chapters done").font(Fonts.ui(13, .semibold)).foregroundStyle(Palette.ink3)
        ForEach(course.outline, id: \.n) { o in
          let done = finished.contains(o.n)
          let isBuilt = built.contains(o.n)
          HStack(alignment: .top, spacing: 10) {
            Image(systemName: done ? "checkmark.circle" : "circle")
              .foregroundStyle(done ? Palette.accent : isBuilt ? Palette.ink2 : Palette.ink4)
            VStack(alignment: .leading, spacing: 2) {
              Text("\(o.n). \(o.title)").font(Fonts.ui(15)).foregroundStyle(isBuilt ? Palette.ink : Palette.ink3)
              if let about = o.about { Text(about).font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4) }
            }
          }
        }
      }
      .padding(14)
      .frame(maxWidth: .infinity, alignment: .leading)
      .overlay(RoundedRectangle(cornerRadius: 14).stroke(Palette.border))
      ForEach(course.chapters, id: \.n) { ch in
        let done = finished.contains(ch.n)
        let isOpen = open[ch.n] ?? (ch.n == current)
        VStack(alignment: .leading, spacing: 8) {
          Button { open[ch.n] = !isOpen } label: {
            HStack(spacing: 8) {
              Image(systemName: isOpen ? "chevron.down" : "chevron.right").foregroundStyle(Palette.ink3).frame(width: 18)
              Text("Chapter \(ch.n): \(ch.title)").font(.heading(18)).foregroundStyle(done ? Palette.ink3 : Palette.ink)
                .multilineTextAlignment(.leading)
              Spacer(minLength: 0)
              if done { Image(systemName: "checkmark.circle").foregroundStyle(Palette.accent) }
            }
            .padding(.vertical, 6)
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          if isOpen {
            if let a = audio.first(where: { $0.hasPrefix(String(format: "ch%02d-", ch.n)) }) { ListenBar(chatId: chatId, file: a) } else {
              ReadButton(source: chapter(ch), label: "Read this chapter")
            }
            MarkdownView(text: ch.body).environment(\.readSource, chapter(ch))
            Button { toggle(ch.n, finished) } label: {
              Label(done ? "Not done yet" : "Done with chapter \(ch.n)", systemImage: done ? "arrow.uturn.backward" : "checkmark")
                .font(Fonts.ui(14)).foregroundStyle(Palette.ink2)
                .padding(.vertical, 9).padding(.horizontal, 16)
                .overlay(Capsule().stroke(Palette.border))
            }
            .buttonStyle(.plain)
          }
        }
      }
      if let rest = course.rest, !rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { MarkdownView(text: rest).environment(\.readSource, source("rest", "After the chapters", rest)) }
      if let next = page.next {
        Button {
          Task {
            try? await store.send(chatId, text: "Build the next chapter: Chapter \(next.n), \(next.title). Add it to page.md after Chapter \(next.n - 1); leave the earlier chapters as they are.", files: [])
          }
        } label: {
          Label(busy ? "The agent is working…" : "Next chapter: \(next.title)", systemImage: "sparkles")
            .font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.onAccent)
            .padding(.vertical, 12).padding(.horizontal, 18)
            .background(Palette.accent.opacity(busy ? 0.6 : 1), in: .capsule)
        }
        .buttonStyle(.plain)
        .disabled(busy)
      } else {
        Dim("That's the whole course.")
      }
    }
  }

  /// A part of the course to read aloud: each is its own, as a chapter is.
  private func source(_ part: String, _ title: String, _ text: String) -> ReadSource {
    ReadSource(key: "page:\(chatId)/\(part)", title: title, link: "lifeos://chat/\(chatId)", text: text)
  }

  private func chapter(_ ch: PageData.Chapter) -> ReadSource { source("chapter-\(ch.n)", "Chapter \(ch.n): \(ch.title)", ch.body) }

  private func toggle(_ n: Int, _ now: Set<Int>) {
    var next = now
    if next.contains(n) { next.remove(n) } else { next.insert(n) }
    finished = next
    open[n] = !next.contains(n)
    struct Body: Encodable { let chaptersDone: [Int] }
    let sorted = next.sorted()
    Task { try? await store.net.fire("PATCH", "/api/chats/\(chatId)/learn", json: Body(chaptersDone: sorted)) }
  }
}

/// The lesson's audio: play, pause, skip, and where you are. Downloaded first through the app's own connection (so
/// it works outside home with the certificate), then played from the phone; keeps playing with the screen locked.
struct ListenBar: View {
  let chatId: String
  let file: String
  @Environment(Store.self) private var store
  @State private var player: AVAudioPlayer?
  @State private var loading = false
  @State private var playing = false
  @State private var at: TimeInterval = 0
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 16) {
        Button(action: toggle) {
          ZStack {
            Circle().fill(Palette.accent).frame(width: 40, height: 40)
            if loading { ProgressView().tint(Palette.onAccent) }
            else { Image(systemName: playing ? "pause.fill" : "play.fill").foregroundStyle(Palette.onAccent) }
          }
        }
        .buttonStyle(.plain)
        .disabled(loading)
        .accessibilityLabel(playing ? "Pause" : "Listen")
        Button { skip(-10) } label: { Image(systemName: "gobackward.10") }.buttonStyle(.plain).foregroundStyle(Palette.ink3)
          .accessibilityLabel("Back 10 seconds")
        Button { skip(30) } label: { Image(systemName: "goforward.30") }.buttonStyle(.plain).foregroundStyle(Palette.ink3)
          .accessibilityLabel("Forward 30 seconds")
        Text(player.map { "\(mmss(at)) / \(mmss($0.duration))" } ?? "Listen").font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink3)
          .monospacedDigit()
        Spacer(minLength: 0)
      }
      if let player, player.duration > 0 {
        ProgressView(value: min(1, at / player.duration)).tint(Palette.accent)
      }
      if let error { Dim(error).foregroundStyle(Palette.red) }
    }
    .padding(.horizontal, 14).padding(.vertical, 10)
    .background(Palette.tint, in: .rect(cornerRadius: 14))
    .task(id: playing) {
      while playing, !Task.isCancelled {
        at = player?.currentTime ?? 0
        if player?.isPlaying == false { playing = false }
        try? await Task.sleep(for: .milliseconds(500))
      }
    }
    .onDisappear { player?.stop() }
    .onReceive(NotificationCenter.default.publisher(for: .readingStarted)) { _ in player?.pause(); playing = false }
  }

  private func toggle() {
    if !playing { Reader.shared.close() }
    if let player {
      if player.isPlaying { player.pause(); playing = false } else { player.play(); playing = true }
      return
    }
    loading = true
    Task {
      defer { loading = false }
      do {
        let local = FileManager.default.temporaryDirectory
          .appending(path: "listen-\(chatId)-\(file.replacingOccurrences(of: "/", with: "_"))")
        if !FileManager.default.fileExists(atPath: local.path()) {
          let net = store.net
          let data = try await net.send(net.request("GET", "/api/chats/\(chatId)/file/attachments/\(file)"))
          try data.write(to: local)
        }
        try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try AVAudioSession.sharedInstance().setActive(true)
        let p = try AVAudioPlayer(contentsOf: local)
        p.play()
        player = p
        playing = true
      } catch {
        self.error = "Couldn't play the audio: \(error.localizedDescription)"
      }
    }
  }

  private func skip(_ by: TimeInterval) {
    guard let player else { return }
    player.currentTime = max(0, min(player.duration, player.currentTime + by))
    at = player.currentTime
  }

  private func mmss(_ s: TimeInterval) -> String { String(format: "%d:%02d", Int(s) / 60, Int(s) % 60) }
}
