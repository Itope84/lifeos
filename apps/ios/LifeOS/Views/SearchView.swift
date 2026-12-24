import SwiftUI

/// What the search box looks through.
enum SearchIn: String, Identifiable {
  case all, chats, notes
  var id: String { rawValue }
  var hint: String {
    switch self {
    case .all: "Search notes and chats"
    case .chats: "Search chats"
    case .notes: "Search notes"
    }
  }
}

/// The magnifier at the top of Home, Chats and Notebooks: the same search, opened on what the page lists.
struct SearchButton: View {
  let place: SearchIn
  @Environment(Panel.self) private var panel
  var body: some View {
    Button { panel.search = place } label: {
      Image(systemName: "magnifyingglass").font(.system(size: 18)).foregroundStyle(Palette.ink3)
    }
    .accessibilityLabel("Search")
  }
}

/// Search notes and chats, or only one of them.
struct SearchSheet: View {
  @State var place: SearchIn
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(Panel.self) private var panel
  @State private var q = ""
  @State private var all: [SearchHit] = []
  /// The words `all` was found with; empty before the first answer.
  @State private var found = ""
  @State private var error: String?
  @FocusState private var focused: Bool

  struct SearchHit: Decodable, Hashable {
    let `where`: String
    let title: String
    let snippet: String
    let kind: String?
    let at: String?
    var isNote: Bool { `where`.hasPrefix("notebook ") }
    var label: String {
      if isNote { return `where`.hasPrefix("notebook private/") ? "Private note" : "Note" }
      return ["learn": "Lesson", "home": "Home chat", "view": "View"][kind ?? ""] ?? "Chat"
    }
  }

  private var term: String { q.trimmingCharacters(in: .whitespaces) }

  var body: some View {
    let hits = all.filter { place == .all || $0.isNote == (place == .notes) }
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        Image(systemName: "magnifyingglass").foregroundStyle(Palette.ink3)
        TextField(place.hint, text: $q)
          .font(Fonts.ui(17, .regular))
          .focused($focused)
          .autocorrectionDisabled()
          .submitLabel(.search)
          .onSubmit { if let h = hits.first { go(h) } }
        if !q.isEmpty {
          Button { q = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.ink4) }
            .buttonStyle(.plain)
            .accessibilityLabel("Clear")
        }
      }
      .padding(.horizontal, 18).frame(height: 60)
      .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 1) }
      Segments(options: [(.all, "All"), (.chats, "Chats"), (.notes, "Notes")], value: $place)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(hits, id: \.self) { h in
            Button { go(h) } label: {
              VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                  Text(h.title).font(Fonts.ui(16)).foregroundStyle(Palette.ink).lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                  Text(tag(h)).font(Fonts.body(12)).foregroundStyle(Palette.ink4)
                }
                if !h.snippet.isEmpty {
                  Text(h.snippet).font(Fonts.body(14)).foregroundStyle(Palette.ink4).lineLimit(2)
                }
              }
              .padding(.horizontal, 18).padding(.vertical, 12)
              .frame(maxWidth: .infinity, alignment: .leading)
              .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("searchHit")
          }
          if let error {
            Dim(error).foregroundStyle(Palette.red).padding(18)
          } else if hits.isEmpty, !found.isEmpty, found == term {
            VStack(alignment: .leading, spacing: 10) {
              Dim(all.isEmpty ? "Nothing found for “\(found)”." : "Nothing in your \(place.rawValue).")
              if !all.isEmpty {
                let other: SearchIn = place == .chats ? .notes : .chats
                Button("\(all.count) in your \(other.rawValue)") { place = other }
                  .font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.accent).buttonStyle(.plain)
              }
            }
            .padding(18)
          }
        }
      }
      .scrollDismissesKeyboard(.interactively)
    }
    .background(Palette.surface)
    .presentationDetents([.large])
    .onAppear { focused = true }
    .task(id: term) {
      let words = term
      guard words.count > 1 else { all = []; found = ""; error = nil; return }
      try? await Task.sleep(for: .milliseconds(250))
      guard !Task.isCancelled else { return }
      do {
        let r: [SearchHit] = try await store.net.get("/api/search", query: ["q": words])
        guard !Task.isCancelled else { return }
        all = r
        found = words
        error = nil
      } catch {
        if !Task.isCancelled { self.error = error.localizedDescription }
      }
    }
  }

  private func tag(_ h: SearchHit) -> String {
    [place == .all || h.label != "Chat" ? h.label : "", h.at.map(ago) ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func go(_ h: SearchHit) {
    panel.search = nil
    let parts = h.where.split(separator: " ").map(String.init)
    guard parts.count > 1 else { return }
    if parts[0] == "chat" { router.open(URL(string: "lifeos://chat/\(parts[1])")!) }
    else { router.openNote(parts[1]) }
  }
}
