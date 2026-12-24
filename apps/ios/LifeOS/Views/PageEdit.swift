import SwiftUI

/// A page you can work on, as on the web: tick its checklists, fill in its inputs (drawn by the web's /embed),
/// and in edit mode rewrite a section. Set by the page view; nil in chat replies, where all of this is read-only.
/// What you enter is saved into the page itself (PATCH /api/chats/<id>/page), so the agent reads it next turn.
/// Only ever used on the main actor (built in a view body, called from buttons).
struct PageEditor: @unchecked Sendable {
  let chatId: String
  /// page.md or pages/<name>.md
  let page: String
  var editing: Bool
  /// Fetch the page again after a save.
  let reload: () -> Void
  /// Open a section to rewrite (edit mode's pencils).
  let openSection: (String, Int) -> Void
  /// The note this is ("<scope>/<slug>"), when it's a note rather than a chat's page: notes work like pages,
  /// saved through PATCH /api/notebooks/<scope>/<slug>.
  var note: String? = nil

  /// Where edits go (PATCH) and sections come from (GET <target>/section).
  var target: String { editTarget(chat: chatId, note: note) }
}

func editTarget(chat: String, note: String?) -> String {
  note.map { "/api/notebooks/\($0)" } ?? "/api/chats/\(chat)/page"
}

private struct PageEditKey: EnvironmentKey { static let defaultValue: PageEditor? = nil }
extension EnvironmentValues {
  var pageEdit: PageEditor? {
    get { self[PageEditKey.self] }
    set { self[PageEditKey.self] = newValue }
  }
}

extension MD {
  /// `[ ] text` / `[x] text` at the start of a list item: whether it's ticked, what to show, and its text as
  /// the server matches it (the item's own lines, nested items left out, joined with spaces).
  static func checkbox(_ item: String) -> (checked: Bool, show: String, key: String)? {
    guard item.count >= 4, item.hasPrefix("["), item.dropFirst(2).hasPrefix("] ") else { return nil }
    let mark = item[item.index(after: item.startIndex)]
    guard mark == " " || mark == "x" || mark == "X" else { return nil }
    let show = String(item.dropFirst(4))
    var own: [String] = []
    for l in show.components(separatedBy: "\n") {
      if !own.isEmpty, listItem(l.trimmingCharacters(in: .whitespaces)) != nil { break }
      own.append(l.trimmingCharacters(in: .whitespaces))
    }
    return (mark != " ", show, norm(own.joined(separator: " ")))
  }

  static func norm(_ s: String) -> String {
    s.split(whereSeparator: { $0 == " " || $0 == "\n" || $0 == "\t" }).joined(separator: " ")
  }

  /// For each block, which of its kind it is as the server counts them: a heading's place among headings with
  /// the same text, a checklist item's among items with the same text (-1 for a plain item).
  static func nths(_ blocks: [Block]) -> [[Int]] {
    var seen: [String: Int] = [:]
    func next(_ key: String) -> Int {
      let n = seen[key] ?? 0
      seen[key] = n + 1
      return n
    }
    return blocks.map { b in
      switch b {
      case let .heading(_, s): return [next("h:" + norm(s))]
      case let .list(_, items): return items.map { checkbox($0).map { next("c:" + $0.key) } ?? -1 }
      case let .rich(lang, s) where lang == "input" || lang.hasPrefix("input "):
        return [next(InputModel.parse(name: MD.infoRest(lang), body: s).key)]
      default: return []
      }
    }
  }
}

/// A checklist item: a box to tick (when the page allows it) and its text.
struct CheckRow<Content: View>: View {
  let checked: Bool
  let key: String
  let nth: Int
  @ViewBuilder let content: Content
  @Environment(Store.self) private var store
  @Environment(\.pageEdit) private var edit
  @State private var on: Bool?

  var body: some View {
    let ticked = on ?? checked
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Button { toggle(!ticked) } label: {
        Image(systemName: ticked ? "checkmark.square.fill" : "square")
          .font(.system(size: 19))
          .foregroundStyle(ticked ? Palette.accent : Palette.ink3)
          .frame(width: 24, height: 24)
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .disabled(edit == nil)
      .accessibilityLabel(ticked ? "Ticked" : "Not ticked")
      content.opacity(ticked ? 0.6 : 1)
    }
    .onChange(of: checked) { on = nil }
  }

  private func toggle(_ value: Bool) {
    guard let edit else { return }
    on = value
    Task {
      do {
        try await store.net.fire("PATCH", edit.target,
                                 json: CheckEdit(name: edit.page, check: .init(text: key, nth: nth, checked: value)))
        edit.reload()
      } catch {
        on = !value
      }
    }
  }
}

private struct CheckEdit: Encodable {
  let name: String
  let check: Item
  struct Item: Encodable { let text: String; let nth: Int; let checked: Bool }
}

/// The pencil beside a heading in edit mode.
struct SectionPencil: View {
  let heading: String
  let nth: Int
  @Environment(\.pageEdit) private var edit
  var body: some View {
    if let edit, edit.editing {
      Button { edit.openSection(heading, nth) } label: {
        Image(systemName: "pencil")
          .font(.system(size: 14, weight: .semibold))
          .foregroundStyle(Palette.accent)
          .frame(width: 30, height: 30)
          .background(Palette.tint, in: .circle)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Edit \(heading)")
    }
  }
}

/// The section to rewrite, for `.sheet(item:)`.
struct SectionTarget: Identifiable {
  let heading: String
  let nth: Int
  var id: String { "\(heading)#\(nth)" }
}

/// Rewrite one section of a page in markdown. Refused (and offered the latest) if the agent changed it meanwhile.
struct SectionEditor: View {
  let chatId: String
  let page: String
  let target: SectionTarget
  var note: String? = nil
  let done: () -> Void
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var base: String?
  @State private var text = ""
  @State private var error: String?
  @State private var saving = false

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 12) {
        if base == nil && error == nil { ProgressView().frame(maxWidth: .infinity) }
        if base != nil {
          TextEditor(text: $text)
            .font(Fonts.mono(14))
            .scrollContentBackground(.hidden)
            .padding(8)
            .background(Palette.surface, in: .rect(cornerRadius: 10))
        }
        if let error {
          Text(error).font(Fonts.body(14)).foregroundStyle(Palette.red)
          if base != nil { Button("Load the latest version") { Task { await load() } } }
        }
      }
      .padding(16)
      .background(Palette.canvas)
      .navigationTitle(target.heading)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "Saving…" : "Save") { Task { await save() } }
            .disabled(base == nil || saving || text == base)
        }
      }
    }
    .task { await load() }
  }

  private struct Section: Decodable { let text: String }
  private struct Edit: Encodable {
    let name: String
    let section: Body
    struct Body: Encodable { let heading: String; let nth: Int; let base: String; let text: String }
  }

  private func load() async {
    do {
      let s: Section = try await store.net.get("\(editTarget(chat: chatId, note: note))/section",
                                               query: ["name": page, "heading": target.heading, "nth": String(target.nth)])
      base = s.text
      text = s.text
      error = nil
    } catch {
      self.error = (error as? NetError)?.message ?? error.localizedDescription
    }
  }

  private func save() async {
    guard let base else { return }
    saving = true
    defer { saving = false }
    do {
      try await store.net.fire("PATCH", editTarget(chat: chatId, note: note),
                               json: Edit(name: page, section: .init(heading: target.heading, nth: target.nth, base: base, text: text)))
      done()
      dismiss()
    } catch let e as NetError where e.status == 409 {
      error = "The agent changed this section while you were editing. Load the latest version to edit it (your changes will go)."
    } catch {
      self.error = (error as? NetError)?.message ?? error.localizedDescription
    }
  }
}
