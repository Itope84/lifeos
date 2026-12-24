import PhotosUI
import SwiftUI

/// A note, working like a chat's page: drawn as markdown with its pictures (files beside it), checklists to tick
/// and inputs to fill in. Edit opens it as text (its name, then the rest), saved a moment after you stop typing; a
/// note with sections shows a pencil by each heading first, to rewrite just that one. The menu attaches files, starts
/// a note inside it, and makes a notebook private or open to agents again.
struct NoteScreen: View {
  /// "mine/garden"; it has a new one once it's made private, or isn't any more.
  @State private var note: String
  private enum Mode { case read, sections, text }
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(\.openURL) private var openURL
  @State private var text: String?
  @State private var name = ""
  @State private var words = ""
  /// The text as it was last saved, put together the way the editor does.
  @State private var saved = ""
  @State private var mode = Mode.read
  @State private var state = "Saved"
  /// What it's doing that takes a moment ("Adding plan.pdf…"); the text waits meanwhile.
  @State private var busy: String?
  @State private var error: String?
  @State private var reloads = 0
  @State private var section: SectionTarget?
  private enum Asking { case makePrivate, open, delete }
  @State private var asking: Asking?
  @State private var showPhotos = false
  @State private var showFiles = false
  @State private var photos: [PhotosPickerItem] = []
  @FocusState private var writing: Bool
  /// What's in this notebook, or the notebook this is in.
  @State private var notes: [NoteBrief] = []
  @State private var parent: NoteBrief?
  @State private var allNotes = false

  init(scope: String, slug: String) { _note = State(initialValue: "\(scope)/\(slug)") }

  private var scope: String { String(note.prefix { $0 != "/" }) }
  private var slug: String { String(note.drop { $0 != "/" }.dropFirst()) }
  /// Where its live blocks and files are: the notebook's folder.
  private var home: String { "note~\(scope)~\(slug.split(separator: "~").first ?? "")" }
  private var isPrivate: Bool { scope == "private" }
  private var inside: Bool { slug.contains("~") }
  private var draft: String { NoteText.join(name, words) }

  var body: some View {
    VStack(spacing: 0) {
      bar
      if mode == .sections {
        HStack(spacing: 10) {
          Image(systemName: "pencil").foregroundStyle(Palette.accent)
          Text("Edit mode: tap a pencil to change that section.")
            .font(Fonts.ui(14, .regular)).foregroundStyle(Palette.ink3)
            .frame(maxWidth: .infinity, alignment: .leading)
          Button("Whole note", action: write)
            .font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.accent)
        }
        .padding(.horizontal, 22).padding(.vertical, 10)
      }
      if let busy {
        HStack(spacing: 10) { ProgressView().controlSize(.small); Dim(busy).lineLimit(1) }
          .padding(.horizontal, 22).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
      } else if let error {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          Dim(error).foregroundStyle(Palette.red).frame(maxWidth: .infinity, alignment: .leading)
          Button { self.error = nil } label: { Image(systemName: "xmark").font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.ink3) }
            .buttonStyle(.plain).accessibilityLabel("Dismiss")
        }
        .padding(.horizontal, 22).padding(.vertical, 10)
      }
      if mode == .text { editor } else { page }
    }
    .background(Palette.canvas)
    .toolbar(.hidden, for: .navigationBar)
    .environment(\.richNote, scope)
    .environment(\.richHome, home)
    // A relative link means a file beside the note (a gallery): open it through LifeOS.
    .environment(\.openURL, OpenURLAction { url in
      if url.scheme == "lifeos" { router.open(url); return .handled }
      guard url.scheme == nil, url.host() == nil, !url.relativeString.hasPrefix("/"),
            !url.relativeString.hasPrefix("#") else { return .systemAction }
      let rel = url.relativeString.hasPrefix("./") ? String(url.relativeString.dropFirst(2)) : url.relativeString
      let name = (rel.removingPercentEncoding ?? rel).split(separator: "/").last.map(String.init) ?? "File"
      let q = URLComponents(string: "?token=\(store.net.token ?? "")")?.percentEncodedQuery ?? ""
      let base = isPrivate ? "/api/chats/\(home)/file" : "/api/notebooks/\(scope)/file"
      router.push(.web(title: name, path: "\(base)/\(rel)?\(q)"))
      return .handled
    })
    // For its file cards; links in the text keep to the rule above.
    .fileHost(home)
    // No agent beside a private note: it couldn't read it.
    .panelChat(isPrivate ? nil : "home")
    .sheet(item: $section) { target in
      SectionEditor(chatId: "", page: "", target: target, note: note) { reloads += 1 }
    }
    .photosPicker(isPresented: $showPhotos, selection: $photos, maxSelectionCount: 10, matching: .any(of: [.images, .videos]), preferredItemEncoding: .compatible)
    .onChange(of: photos) { _, items in
      guard !items.isEmpty else { return }
      photos = []
      attach(count: items.count) { try await Pending.photo(items[$0], as: $0) }
    }
    .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      if case let .success(urls) = result { attach(count: urls.count) { try Pending.file(urls[$0]) } }
    }
    .alert(asked.title, isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), presenting: asking) { a in
      switch a {
      case .makePrivate: Button("Make private") { setPrivate(true) }
      case .open: Button("Let the AI read it") { setPrivate(false) }
      case .delete: Button("Delete", role: .destructive, action: delete)
      }
      Button(a == .delete ? "Keep" : "Cancel", role: .cancel) {}
    } message: { _ in Text(asked.message) }
    // Leaving by any way keeps the last words typed.
    .onDisappear(perform: flush)
    .task(id: "\(note)/\(reloads)/\(store.notebooksVersion)") { await load() }
  }

  private var bar: some View {
    TopBar(title: inside ? "Note" : "Notebook", sub: isPrivate ? "Private" : scope == "shared" ? "Shared" : nil, onBack: { router.back() }) {
      if mode == .text {
        Dim(state).font(Fonts.ui(12, .regular))
        Menu { attachItems } label: {
          Image(systemName: "paperclip").font(.system(size: 18)).foregroundStyle(Palette.ink2).frame(width: 32, height: 36).contentShape(.rect)
        }
        .accessibilityLabel("Attach photos or files")
        .disabled(busy != nil)
      }
      if mode == .read {
        if let text, !NoteText.split(text).body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          ReadButton(source: source(text), size: 18)
            .padding(.trailing, -8)
        }
        BarLink(label: "Edit") { if NoteText.hasSections(text ?? "") { mode = .sections } else { write() } }
          .disabled(text == nil || busy != nil)
        Menu {
          Section { attachItems }
          Section {
            if !inside { Button("Add a note inside", systemImage: "plus", action: addInside) }
            if scope == "mine", !inside, slug != "inbox" {
              Button("Make private", systemImage: "lock") { asking = .makePrivate }
            }
            if isPrivate, !inside { Button("Let the AI read it", systemImage: "lock.open") { asking = .open } }
          }
          // The Inbox stays: thoughts land in it.
          if slug != "inbox" {
            Section { Button("Delete", systemImage: "trash", role: .destructive) { asking = .delete } }
          }
        } label: {
          Image(systemName: "ellipsis").font(.system(size: 18, weight: .medium)).foregroundStyle(Palette.ink2).frame(width: 32, height: 36).contentShape(.rect)
        }
        .accessibilityLabel("More")
        .disabled(text == nil || busy != nil)
      } else {
        BarLink(label: "Done", action: done).disabled(busy != nil)
      }
      if router.overView != nil { CloseOver().padding(.leading, 6) }
    }
  }

  @ViewBuilder private var attachItems: some View {
    Button("Attach photos", systemImage: "photo.on.rectangle") { showPhotos = true }
    Button("Attach files", systemImage: "paperclip") { showFiles = true }
  }

  private var editor: some View {
    VStack(spacing: 0) {
      TextField("Name", text: $name)
        .font(Fonts.head(24)).foregroundStyle(Palette.ink)
        .submitLabel(.next)
        .onSubmit { writing = true }
        .padding(.horizontal, 22).padding(.top, 20)
        .accessibilityIdentifier("noteName")
      TextEditor(text: $words)
        .font(Fonts.body(16))
        .lineSpacing(4)
        .foregroundStyle(Palette.ink)
        .scrollContentBackground(.hidden)
        .focused($writing)
        .overlay(alignment: .topLeading) {
          if words.isEmpty {
            Text("Write here").font(Fonts.body(16)).foregroundStyle(Palette.ink4)
              .padding(.horizontal, 5).padding(.vertical, 8).allowsHitTesting(false)
          }
        }
        .padding(.horizontal, 17).padding(.top, 4)
        .accessibilityIdentifier("noteText")
    }
    .disabled(busy != nil)
    // Autosave: 800 ms after the last keystroke.
    .task(id: draft) {
      guard draft != saved else { return }
      state = "Not saved yet"
      try? await Task.sleep(for: .milliseconds(800))
      if !Task.isCancelled { await save(draft) }
    }
  }

  private var page: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        if mode == .read, let parent {
          Button { if let r = Router.note(parent.id) { router.push(r) } } label: {
            HStack(spacing: 8) {
              Image(systemName: "book").font(.system(size: 13))
              Text("In \(parent.title)").font(Fonts.ui(13, .regular)).lineLimit(1)
              Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(Palette.ink3).frame(minHeight: 32).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("noteParent")
        }
        if mode == .read, !notes.isEmpty { list }
        if let text {
          MarkdownView(text: text)
            .environment(\.pageEdit, PageEditor(
              chatId: "", page: "", editing: mode == .sections,
              reload: { reloads += 1 },
              openSection: { heading, nth in section = SectionTarget(heading: heading, nth: nth) },
              note: note))
            .environment(\.readSource, source(text))
          if NoteText.split(text).body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Button(action: write) { Dim("Nothing here yet. Tap to write.").frame(minHeight: 44).contentShape(.rect) }
              .buttonStyle(.plain)
              .accessibilityIdentifier("startWriting")
          }
        } else if error == nil { ProgressView() }
      }
      .padding(.horizontal, 22).padding(.top, 20).padding(.bottom, 120)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  /// The notes in this notebook, newest first.
  private var list: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(allNotes ? notes : Array(notes.prefix(5))) { n in
        Button { if let r = Router.note(n.id) { router.push(r) } } label: { ListRow(title: n.title, at: n.updatedAt) }
          .buttonStyle(.plain)
          .accessibilityIdentifier("subNote")
      }
      if notes.count > 5, !allNotes {
        Button("All \(notes.count) notes") { allNotes = true }
          .font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.accent).buttonStyle(.plain).frame(minHeight: 44)
      }
    }
    .padding(.bottom, 10)
  }

  private var asked: (title: String, message: String) {
    switch asking {
    case .makePrivate: ("Make it private?", "From now on the AI can’t open, list or search it, or anything in it. It’s encrypted, and opens only on your phone and other devices, at home or on Tailscale: not on the Mac itself, nor through the outside-home address.\n\nWhat’s past isn’t undone: chats that used it keep what they read, and older versions stay in LifeOS’s history on the Mac.")
    case .open: ("Let the AI read it?", "It’s no longer encrypted, and agents can read, search and add to it like your other notebooks.")
    case .delete: (inside ? "Delete this note?" : "Delete this notebook?", notes.isEmpty ? "" : notes.count == 1 ? "The note in it will go too." : "The \(notes.count) notes in it will go too.")
    case nil: ("", "")
    }
  }

  /// The note to read aloud.
  private func source(_ text: String) -> ReadSource {
    let name = NoteText.split(text).name
    return ReadSource(key: "note:\(note)", title: name.isEmpty ? inside ? "Note" : "Notebook" : name, link: "lifeos://note/\(note)", text: text, isPrivate: isPrivate)
  }

  private func load() async {
    // The editor keeps what you're typing; others' changes show when you're done.
    guard mode != .text else { return }
    struct Note: Decodable { let text: String; let notes: [NoteBrief]?; let parent: NoteBrief? }
    do {
      let n = try await store.net.get("/api/notebooks/\(note)", as: Note.self)
      text = n.text
      notes = n.notes ?? []
      parent = n.parent
      if router.writing == note { router.writing = nil; write() }
    } catch {
      // A view's notebook is there to open before anything is in it.
      if router.overView != nil, text == nil, (error as? NetError)?.status == 404 { text = "" }
      else if !Task.isCancelled { self.error = error.localizedDescription }
    }
  }

  private func write() {
    (name, words) = NoteText.split(text ?? "")
    saved = draft
    state = "Saved"
    mode = .text
    writing = true
  }

  private func done() {
    Task {
      // Not saved: the words stay on the screen, with why above them.
      guard await savePending() else { return }
      mode = .read
      reloads += 1
    }
  }

  /// Saves what's typed now, if anything is waiting.
  private func flush() { Task { _ = await savePending() } }

  private func savePending() async -> Bool {
    guard mode == .text, draft != saved else { return true }
    return await save(draft)
  }

  @discardableResult private func save(_ t: String) async -> Bool {
    struct Body: Encodable { let text: String }
    state = "Saving…"
    do {
      try await store.net.fire("PUT", "/api/notebooks/\(note)", json: Body(text: t))
      text = t
      saved = t
      state = draft == t ? "Saved" : "Not saved yet"
      return true
    } catch {
      state = "Not saved yet"
      if !Task.isCancelled { self.error = error.localizedDescription }
      return false
    }
  }

  /// Runs something that takes a moment, saying what.
  private func run(_ what: String, _ go: @escaping () async throws -> Void) {
    guard busy == nil else { return }
    busy = what
    error = nil
    Task {
      do { try await go() } catch { self.error = error.localizedDescription }
      busy = nil
    }
  }

  /// Each file is read, sent and let go before the next.
  private func attach(count: Int, _ file: @escaping (Int) async throws -> Pending) {
    writing = false
    run("Adding…") {
      guard await savePending() else { throw NetError(status: 0, message: "The note couldn’t be saved first.") }
      defer { reloads += 1 }
      for i in 0..<count {
        let f = try await file(i)
        busy = "Adding \(f.name)…"
        text = try await store.net.attach(f, note: note)
        // Drawn, so what was added is there to see; in the text it's only its path.
        mode = .read
      }
    }
  }

  private func addInside() {
    run("Starting a note…") {
      let n: NotePlace = try await store.net.call("POST", "/api/notebooks", json: NewNote(title: unnamedNote(), within: note))
      router.writing = n.id
      router.push(.note(scope: n.scope, slug: n.slug))
    }
  }

  private func setPrivate(_ on: Bool) {
    struct B: Encodable { let on: Bool }
    run(on ? "Making it private…" : "Opening it to agents…") {
      let n: NotePlace = try await store.net.call("POST", "/api/notebooks/\(note)/private", json: B(on: on))
      note = n.id
    }
  }

  private func delete() {
    run("Deleting…") {
      try await store.net.fire("DELETE", "/api/notebooks/\(note)")
      router.back()
    }
  }
}

/// A note's name (its "# " first line) and the rest, edited apart and kept together.
enum NoteText {
  static func split(_ text: String) -> (name: String, body: String) {
    let t = String(text.drop { $0.isWhitespace })
    guard t.hasPrefix("# ") else { return ("", text) }
    let line = t.prefix { !$0.isNewline }
    return (line.dropFirst(2).trimmingCharacters(in: .whitespaces), String(t.dropFirst(line.count).drop { $0.isNewline }))
  }

  static func join(_ name: String, _ body: String) -> String {
    let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return n.isEmpty ? body : "# \(n)\n\n\(body)"
  }

  /// Has sections to edit one at a time.
  static func hasSections(_ text: String) -> Bool { text.split(whereSeparator: \.isNewline).contains { $0.hasPrefix("## ") } }
}

extension Pending {
  static let most = 30 * 1024 * 1024

  private static func fits(_ size: Int, _ name: String) throws {
    if size > most { throw NetError(status: 413, message: "\(name) is over 30 MB.") }
  }

  static func file(_ url: URL) throws -> Pending {
    let ok = url.startAccessingSecurityScopedResource()
    defer { if ok { url.stopAccessingSecurityScopedResource() } }
    let name = url.lastPathComponent
    try fits((try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0, name)
    guard let data = try? Data(contentsOf: url) else { throw NetError(status: 0, message: "Couldn’t read \(name).") }
    return Pending(name: name, mime: Mime.of(url), data: data)
  }

  /// A photo as something every browser can draw: an iPhone's HEIC becomes a JPEG.
  static func photo(_ item: PhotosPickerItem, as n: Int) async throws -> Pending {
    guard let data = try await item.loadTransferable(type: Data.self) else { throw NetError(status: 0, message: "Couldn’t read that photo.") }
    let types = item.supportedContentTypes
    if types.contains(where: { $0.conforms(to: .image) }) {
      let drawn: [(String, [UInt8])] = [("jpg", [0xFF, 0xD8]), ("png", [0x89, 0x50]), ("gif", [0x47, 0x49]), ("webp", [0x52, 0x49])]
      if let ext = drawn.first(where: { data.starts(with: $0.1) })?.0 {
        let name = "photo-\(n + 1).\(ext)"
        try fits(data.count, name)
        return Pending(name: name, mime: "image/\(ext == "jpg" ? "jpeg" : ext)", data: data)
      }
      if let jpeg = UIImage(data: data)?.jpegData(compressionQuality: 0.9) {
        return Pending(name: "photo-\(n + 1).jpg", mime: "image/jpeg", data: jpeg)
      }
    }
    let ext = types.first?.preferredFilenameExtension ?? "mov"
    let name = "video-\(n + 1).\(ext)"
    try fits(data.count, name)
    return Pending(name: name, mime: types.first?.preferredMIMEType ?? "video/quicktime", data: data)
  }
}
