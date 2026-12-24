import SwiftUI

/// Notebooks with their one-line summaries, a box to dump a thought into, and a way to start one or search them.
struct NotebooksView: View {
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @State private var notes: [NoteSummary]?
  @State private var note = ""
  @State private var error: String?
  @State private var creating: Whose?

  var body: some View {
    // A notebook's sub-notes are inside it.
    let tops = (notes ?? []).filter { $0.parent == nil }
    let mine = tops.filter { $0.scope == "mine" }
    let shared = tops.filter { $0.scope == "shared" }
    let kept = tops.filter { $0.scope == "private" }
    let locked = kept.filter { $0.locked == true }
    Screen {
      TopBar(title: "Notebooks", sub: notes == nil ? nil : "\(tops.count)") {
        HStack(spacing: 18) {
          SearchButton(place: .notes)
          BarLink(label: "New") { creating = .mine }
        }
      }
    } content: {
      Composer(placeholder: "Dump a thought (the morning run files it)", attach: false, draft: "notebooks") { text, _ in
        struct B: Encodable { let text: String }
        try await store.net.fire("POST", "/api/notebooks/dump", json: B(text: text))
        note = "Kept in your Inbox."
        Task { try? await Task.sleep(for: .seconds(2.5)); note = "" }
      }
      if !note.isEmpty { Dim(note) }
      if let error { Dim(error).foregroundStyle(Palette.red) }
      SectionBlock("Mine") {
        VStack(spacing: 0) { ForEach(mine) { NoteRow(n: $0, within: within($0)) } }
        AddLink(label: "New notebook") { creating = .mine }
      }
      if !kept.isEmpty {
        SectionBlock("Private") {
          if let why = locked.first?.summary {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
              Image(systemName: "lock").font(.system(size: 14)).foregroundStyle(Palette.ink3)
              Dim("\(locked.count) notebook\(locked.count == 1 ? "" : "s"). \(why)")
            }
          } else {
            Dim("Only you. The AI can’t read these.")
            VStack(spacing: 0) { ForEach(kept) { NoteRow(n: $0, within: within($0)) } }
            AddLink(label: "New private notebook") { creating = .private }
          }
        }
      }
      SectionBlock("Shared with the household") {
        VStack(spacing: 0) { ForEach(shared) { NoteRow(n: $0, within: within($0)) } }
        AddLink(label: "New shared notebook") { creating = .shared }
      }
    }
    .destinations()
    .panelChat(nil)
    .refreshable { await load() }
    .sheet(item: $creating) { NewNotebook(whose: $0) }
    .task(id: store.notebooksVersion) { await load() }
  }

  private func within(_ n: NoteSummary) -> Int { (notes ?? []).count { $0.parent == n.id } }

  private func load() async {
    do { notes = try await store.net.get("/api/notebooks"); error = nil } catch { self.error = error.localizedDescription }
  }
}

private struct NoteRow: View {
  let n: NoteSummary
  /// How many sub-notes it has.
  let within: Int
  @Environment(Router.self) private var router
  var body: some View {
    Button { router.push(.note(scope: n.scope, slug: n.slug)) } label: {
      ListRow(title: n.title, at: n.updatedAt, detail: within == 0 ? n.summary : "\(within) note\(within == 1 ? "" : "s") in it. \(n.summary)", detailLines: 2)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("noteRow")
  }
}

/// Who a notebook is for.
enum Whose: String, CaseIterable, Identifiable {
  case mine, `private`, shared
  var id: String { rawValue }
  var name: String { rawValue.capitalized }
  var icon: String {
    switch self {
    case .mine: "book"
    case .private: "lock"
    case .shared: "person.2"
    }
  }
  var about: String {
    switch self {
    case .mine: "Agents can read it and add to it."
    case .private: "Only you. Encrypted, so the AI can’t read it."
    case .shared: "The household, and agents."
    }
  }
}

/// What an unnamed note is called: "Note, 23 Dec".
func unnamedNote() -> String {
  "Note, \(Date.now.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "en_GB"))))"
}

struct NewNote: Encodable {
  let title: String
  var `private`: Bool?
  var shared: Bool?
  var within: String?
}
struct NotePlace: Decodable { let id: String; let scope: String; let slug: String }

/// A new notebook: its name and who it's for, then straight to writing. Who it's for is asked before there's anything
/// in it, so a private one is never kept readable, not even for a moment.
private struct NewNotebook: View {
  @State var whose: Whose
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""
  @State private var busy = false
  @State private var error: String?
  @FocusState private var focused: Bool

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        Text("New notebook").font(Fonts.head(20)).foregroundStyle(Palette.ink)
        TextField(unnamedNote(), text: $title)
          .font(Fonts.ui(17, .regular)).foregroundStyle(Palette.ink)
          .focused($focused)
          .submitLabel(.done)
          .onSubmit(create)
          .padding(.horizontal, 14).frame(height: 50)
          .overlay(RoundedRectangle(cornerRadius: 14).stroke(Palette.border, lineWidth: 1))
          .accessibilityLabel("Name")
          .accessibilityIdentifier("newName")
        VStack(spacing: 4) {
          ForEach(Whose.allCases) { w in
            Button { whose = w; error = nil } label: {
              HStack(spacing: 14) {
                Image(systemName: w.icon).font(.system(size: 17)).foregroundStyle(whose == w ? Palette.ink : Palette.ink3).frame(width: 26)
                VStack(alignment: .leading, spacing: 2) {
                  Text(w.name).font(Fonts.body(16)).foregroundStyle(Palette.ink)
                  Text(w.about).font(Fonts.body(13)).foregroundStyle(Palette.ink4)
                }
                Spacer(minLength: 0)
                if whose == w { Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Palette.accent) }
              }
              .padding(.horizontal, 12).padding(.vertical, 10)
              .background(whose == w ? Palette.select : .clear, in: .rect(cornerRadius: 14))
              .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(whose == w ? .isSelected : [])
            .accessibilityIdentifier("whose-\(w.rawValue)")
          }
        }
        if let error { Dim(error).foregroundStyle(Palette.red) }
        WideButton(label: "Create", busy: busy, action: create)
      }
      .padding(22)
    }
    .background(Palette.surface)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .onAppear { focused = true }
  }

  private func create() {
    guard !busy else { return }
    busy = true
    error = nil
    let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
    Task {
      do {
        let n: NotePlace = try await store.net.call("POST", "/api/notebooks", json: NewNote(
          title: name.isEmpty ? unnamedNote() : name,
          private: whose == .private ? true : nil, shared: whose == .shared ? true : nil))
        router.writing = n.id
        dismiss()
        router.push(.note(scope: n.scope, slug: n.slug))
      } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}
