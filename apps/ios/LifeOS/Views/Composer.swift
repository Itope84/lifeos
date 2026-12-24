import PhotosUI
import SwiftUI

/// Something the composer can do with what was typed, beside Send (Add task, Learn, New chat).
struct ComposerAction: Identifiable {
  let label: String
  let icon: String
  let run: (String) async throws -> Void
  var id: String { label }
}

/// The writing box, as on the web: a rounded card with the text, then attach, mic, actions and the send pill.
struct Composer: View {
  var placeholder = "Message"
  var sendLabel = "Send"
  var attach = true
  var big = false
  var actions: [ComposerAction] = []
  var busy = false
  /// Keeps what's typed on this phone under this name until it's sent (nil: not kept).
  var draft: String?
  /// Sends text plus uploaded file ids; throws to keep what was typed.
  let onSend: (String, [String]) async throws -> Void
  var onStop: (() -> Void)?
  /// A passage to ask about ("Ask in chat"): added to the box as a quote, not sent.
  var quote: String?
  var onQuoteUsed: (() -> Void)?
  /// The chat being written in, so tidying dictation knows the context.
  var chatId: String?

  @Environment(Store.self) private var store
  @State private var text = ""
  @State private var pending: [Pending] = []
  @State private var photos: [PhotosPickerItem] = []
  @State private var showFiles = false
  @State private var showPhotos = false
  @State private var sending = false
  @State private var error: String?
  @State private var dictation = Dictation()
  /// What was typed before dictation began; dictated words are added after it.
  @State private var before = ""
  @FocusState private var focused: Bool
  @State private var tidying = false
  /// After a tidy: what was there before, and the tidied text (Undo shows while the box still holds it).
  @State private var undo: (before: String, after: String)?

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if !pending.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(pending) { p in
              HStack(spacing: 8) {
                Image(systemName: p.mime.hasPrefix("image/") ? "photo" : "doc").foregroundStyle(Palette.ink3)
                VStack(alignment: .leading, spacing: 1) {
                  Text(p.name).font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink2).lineLimit(1).frame(maxWidth: 140, alignment: .leading)
                  Text(size(p.data.count)).font(Fonts.ui(11, .regular)).foregroundStyle(Palette.ink4)
                }
                Button { pending.removeAll { $0.id == p.id } } label: { Image(systemName: "xmark").font(.system(size: 11, weight: .bold)) }
                  .foregroundStyle(Palette.ink4)
                  .accessibilityLabel("Remove \(p.name)")
              }
              .padding(.vertical, 6).padding(.horizontal, 8)
              .overlay(RoundedRectangle(cornerRadius: 12).stroke(Palette.rule))
            }
          }
        }
      }

      TextField(placeholder, text: $text, axis: .vertical)
        .font(Fonts.body(big ? 17 : 16))
        .foregroundStyle(Palette.ink)
        .lineLimit(2...8)
        .focused($focused)

      if let error = error ?? dictation.error {
        Text(error).font(Fonts.ui(13, .regular)).foregroundStyle(Palette.red)
      }
      if dictation.finishing {
        Text("Finishing…").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4)
      } else if tidying {
        Text("Tidying…").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4)
      } else if let undo, text == undo.after {
        HStack(spacing: 12) {
          Text("Tidied").font(Fonts.ui(13, .regular)).foregroundStyle(Palette.ink4)
          Button("Undo") { text = undo.before; self.undo = nil }
            .font(Fonts.ui(13, .semibold)).foregroundStyle(Palette.accent)
        }
      }

      HStack(spacing: 4) {
        if attach {
          Menu {
            Button("Photos", systemImage: "photo.on.rectangle") { showPhotos = true }
            Button("Files", systemImage: "folder") { showFiles = true }
          } label: {
            Image(systemName: "paperclip").font(.system(size: 19)).foregroundStyle(Palette.ink3).frame(width: 36, height: 36)
          }
          .accessibilityLabel("Attach files")
        }
        Button {
          undo = nil
          if !dictation.listening { before = text.isEmpty ? "" : text + " " }
          Task { await dictation.toggle(store.net) }
        } label: {
          Image(systemName: dictation.listening ? "mic.fill" : "mic")
            .font(.system(size: 18))
            .foregroundStyle(dictation.listening ? Palette.onAccent : Palette.ink3)
            .frame(width: 36, height: 36)
            .background(dictation.listening ? Palette.accent : .clear, in: .circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(dictation.listening ? "Stop dictating" : "Dictate")
        .disabled(dictation.finishing)

        // With tidying off in Settings: tidy the whole box on request.
        if !store.dictationTidy && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !tidying && !dictation.listening {
          Button { Task { await tidy(head: "", words: text) } } label: {
            Image(systemName: "wand.and.stars").font(.system(size: 17)).foregroundStyle(Palette.ink3).frame(width: 36, height: 36)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Tidy")
        }

        Spacer(minLength: 0)

        ForEach(actions) { a in
          Button { run(a.run) } label: {
            Image(systemName: a.icon).font(.system(size: 18)).foregroundStyle(canSend ? Palette.ink2 : Palette.ink4)
              .frame(width: 40, height: 36)
          }
          .buttonStyle(.plain)
          .disabled(!canSend || sending)
          .accessibilityLabel(a.label)
        }

        if busy, let onStop {
          Button(action: onStop) {
            HStack(spacing: 6) {
              Image(systemName: "stop.fill").font(.system(size: 11))
              Text("Stop").font(Fonts.ui(15, .semibold))
            }
            .foregroundStyle(Palette.ink)
            .padding(.vertical, 9).padding(.horizontal, 16)
            .background(Palette.select, in: .capsule)
          }
          .buttonStyle(.plain)
        }

        Button { run(onSend) } label: {
          HStack(spacing: 6) {
            if sending { ProgressView().controlSize(.small).tint(Palette.onAccent) } else { Image(systemName: "arrow.up").font(.system(size: 14, weight: .bold)) }
            Text(sendLabel).font(Fonts.ui(15, .semibold))
          }
          .foregroundStyle(Palette.onAccent)
          .padding(.vertical, 9).padding(.horizontal, 16)
          .background(Palette.accent, in: .capsule)
          .opacity(canSend ? 1 : 0.55)
        }
        .buttonStyle(.plain)
        .disabled(!canSend || sending)
        .padding(.leading, 4)
      }
    }
    .padding(.horizontal, 18).padding(.top, 14).padding(.bottom, 10)
    .background(Palette.card, in: .rect(cornerRadius: 22))
    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Palette.border, lineWidth: 1))
    .onAppear {
      if text.isEmpty { text = Drafts.get(draft, token: store.session.token) }
      useQuote()
      if Dictation.autostart {
        Dictation.autostart = false
        before = text.isEmpty ? "" : text + " "
        Task { await dictation.start(store.net) }
      }
    }
    .contentShape(Rectangle())
    .onTapGesture { focused = true }
    .onChange(of: draft) { _, box in text = Drafts.get(box, token: store.session.token) }
    .onChange(of: text) { _, t in Drafts.put(draft, token: store.session.token, t) }
    .onChange(of: quote) { useQuote() }
    .onChange(of: dictation.text) { _, words in if dictation.listening || !words.isEmpty { text = before + words } }
    .onChange(of: dictation.done) { if store.dictationTidy { Task { await tidy(head: before, words: dictation.text) } } }
    .photosPicker(isPresented: $showPhotos, selection: $photos, maxSelectionCount: 10, matching: .any(of: [.images, .videos]))
    .onChange(of: photos) { _, items in Task { await addPhotos(items) } }
    .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      if case let .success(urls) = result { addFiles(urls) }
    }
  }

  /// Put a waiting passage into the box as a quote and hand the box over for the question.
  private func useQuote() {
    guard let quote else { return }
    text = addQuote(text, quote)
    onQuoteUsed?()
    focused = true
  }

  private struct TidyIn: Encodable { let text: String; let chatId: String? }
  private struct TidyOut: Decodable { let text: String }

  /// The helper model's version replaces what was said, unless the box changed meanwhile; Undo brings it back.
  private func tidy(head: String, words: String) async {
    guard !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    tidying = true
    defer { tidying = false }
    do {
      let out: TidyOut = try await store.net.call("POST", "/api/dictation/tidy", json: TidyIn(text: words, chatId: chatId))
      if text == head + words && out.text != words {
        undo = (head + words, head + out.text)
        text = head + out.text
      }
    } catch {
      self.error = "Couldn't tidy: \(error.localizedDescription)"
    }
  }

  private var canSend: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !pending.isEmpty }

  private func size(_ n: Int) -> String {
    n < 1024 ? "\(n) B" : n < 1_048_576 ? "\(n / 1024) KB" : String(format: "%.1f MB", Double(n) / 1_048_576)
  }

  private func addFiles(_ urls: [URL]) {
    for url in urls {
      let ok = url.startAccessingSecurityScopedResource()
      defer { if ok { url.stopAccessingSecurityScopedResource() } }
      guard let data = try? Data(contentsOf: url) else { error = "Couldn't read \(url.lastPathComponent)."; continue }
      pending.append(Pending(name: url.lastPathComponent, mime: Mime.of(url), data: data))
    }
  }

  private func addPhotos(_ items: [PhotosPickerItem]) async {
    for (n, item) in items.enumerated() {
      guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
      let type = item.supportedContentTypes.first
      let ext = type?.preferredFilenameExtension ?? "jpg"
      pending.append(Pending(name: "photo-\(n + 1).\(ext)", mime: type?.preferredMIMEType ?? "image/jpeg", data: data))
    }
    photos = []
  }

  /// Send (or an action): upload the files, hand over, clear on success.
  private func run(_ handler: @escaping (String, [String]) async throws -> Void) {
    guard canSend, !sending else { return }
    dictation.stop()
    sending = true
    error = nil
    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let files = pending, box = draft
    Task {
      do {
        var ids: [String] = []
        for f in files { ids.append(try await store.net.upload(f).id) }
        try await handler(words, ids)
        // The box may already be gone from the screen (a chat opened in its place), so its draft is dropped here too.
        Drafts.put(box, token: store.session.token, "")
        text = ""
        pending = []
        focused = false
      } catch {
        self.error = error.localizedDescription
      }
      sending = false
    }
  }

  private func run(_ action: @escaping (String) async throws -> Void) {
    run { text, _ in try await action(text) }
  }
}
