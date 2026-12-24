import SwiftUI

/// Views: small live screens, each for one job. Ask for one at the top; the ones made sit below as pictures of
/// themselves, then a few that come ready.
struct ViewsView: View {
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Namespace private var space
  @State private var preview: ViewLook?
  @State private var removing: ViewLook?
  @State private var error: String?

  private let columns = [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)]

  var body: some View {
    @Bindable var router = router
    let mine = store.gallery?.views ?? []
    let ready = store.gallery?.starters ?? []
    Screen {
      TopBar(title: "Views")
    } content: {
      Composer(placeholder: "What do you want a screen for?",
               sendLabel: "Make", draft: "views") { text, files in
        let v = try await store.makeView(text, files: files)
        router.view = .init(id: v.id)
      }
      if let error { Text(error).font(Fonts.ui(14, .regular)).foregroundStyle(Palette.red) }
      if !mine.isEmpty {
        LazyVGrid(columns: columns, spacing: 14) {
          ForEach(mine) { v in
            Button { router.view = .init(id: v.id) } label: { ViewTile(look: v, step: store.viewSteps[v.id]?.last ?? v.step) }
              .buttonStyle(Press())
              .matchedTransitionSource(id: v.id, in: space) { $0.clipShape(.rect(cornerRadius: 22)) }
              .contextMenu {
                Button("Open", systemImage: "arrow.up.left.and.arrow.down.right") { router.view = .init(id: v.id) }
                Button("Delete", systemImage: "trash", role: .destructive) { removing = v }
              }
              .accessibilityIdentifier("view-\(v.id)")
          }
        }
      }
      if !ready.isEmpty {
        SectionBlock("Ready to add") {
          LazyVGrid(columns: columns, spacing: 14) {
            ForEach(ready) { v in
              Button { preview = v } label: { ViewTile(look: v, starter: true) }
                .buttonStyle(Press())
                .accessibilityIdentifier("starter-\(v.id)")
            }
          }
        }
      }
      if store.gallery == nil { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
    }
    .destinations()
    .panelChat(nil)
    .refreshable { await store.refreshViews() }
    .fullScreenCover(item: $router.view) { v in
      LiveView(id: v.id, store: store)
        .navigationTransition(.zoom(sourceID: v.id, in: space))
        .interactiveDismissDisabled()
    }
    .sheet(item: $preview) { s in
      StarterSheet(look: s) { added in
        preview = nil
        // The sheet goes first; then the new view opens from its tile.
        try? await Task.sleep(for: .milliseconds(450))
        router.view = .init(id: added.id)
      }
    }
    .confirmationDialog("Delete \(removing?.name ?? "this view")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                        titleVisibility: .visible, presenting: removing) { v in
      Button("Delete", role: .destructive) {
        Task {
          do { try await store.net.fire("DELETE", "/api/views/\(v.id)"); ViewCache.forget(v.id); await store.refreshViews() }
          catch { self.error = error.localizedDescription }
        }
      }
    } message: { _ in Text("The screen and what it remembers go. Your apps and their data stay as they are.") }
  }
}

/// Gives a little under the finger.
struct Press: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? 0.97 : 1)
      .animation(.snappy(duration: 0.18), value: configuration.isPressed)
  }
}

/// A view in the gallery: its name, with a picture of the screen itself coming up from below.
struct ViewTile: View {
  let look: ViewLook
  var step: String?
  var starter = false
  @Environment(Store.self) private var store
  @Environment(\.colorScheme) private var scheme
  @State private var picture: UIImage?

  var body: some View {
    let building = look.building == true
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 7) {
        Phosphor(glyph: look.glyph, size: 17).foregroundStyle(look.color)
        Text(look.name).font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.ink).lineLimit(1)
        Spacer(minLength: 0)
        if look.isNew == true || look.ready == true {
          Circle().fill(Palette.accent).frame(width: 8, height: 8)
        }
      }
      .padding(.horizontal, 14)
      .frame(height: 46)
      Group {
        if building, (look.version ?? 0) == 0 {
          VStack(alignment: .leading, spacing: 8) {
            ProgressView().controlSize(.small)
            Text(step ?? "Getting started").font(Fonts.body(14)).foregroundStyle(Palette.ink3).lineLimit(3)
              .contentTransition(.opacity)
              .animation(.easeOut(duration: 0.25), value: step)
          }
          .padding(14)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        } else if let picture {
          Image(uiImage: picture).resizable().scaledToFill()
            .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: .top)
            .blur(radius: look.private && !starter ? 9 : 0)
            .clipShape(.rect(topLeadingRadius: 12, topTrailingRadius: 12))
            .overlay(UnevenRoundedRectangle(topLeadingRadius: 12, topTrailingRadius: 12).stroke(Palette.border.opacity(0.7), lineWidth: 0.5))
            .padding(.horizontal, 12)
        } else {
          Phosphor(glyph: look.glyph, size: 120)
            .foregroundStyle(look.color.opacity(0.28))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
            .offset(x: 18, y: 20)
        }
      }
    }
    .frame(height: 208)
    .background(look.color.mix(with: Palette.card, by: scheme == .dark ? 0.84 : 0.87))
    .clipShape(.rect(cornerRadius: 22))
    .contentShape(.rect(cornerRadius: 22))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(look.name)
    .accessibilityValue(building ? "Being made. \(step ?? "")" : look.ready == true ? "New version ready" : look.job)
    .accessibilityAddTraits(.isButton)
    .task(id: "\(scheme)\(store.viewPictures)\(look.version ?? 0)") {
      picture = starter ? await StarterPicture.get(look.id, dark: scheme == .dark, store.net) : ViewCache.picture(look.id, dark: scheme == .dark)
      // One added from the ready ones shows theirs until it's been opened.
      if picture == nil, let s = look.starter, look.version == 1 { picture = await StarterPicture.get(s, dark: scheme == .dark, store.net) }
    }
  }
}

/// Pictures of the ready ones, drawn from made-up answers.
@MainActor enum StarterPicture {
  private static var kept: [String: UIImage] = [:]
  static func get(_ id: String, dark: Bool, _ net: Net) async -> UIImage? {
    let key = "\(id)\(dark)"
    if let k = kept[key] { return k }
    guard let d = try? await net.send(net.request("GET", "/api/views/starters/\(id)/picture", query: dark ? ["dark": "1"] : [:])),
          let img = UIImage(data: d) else { return nil }
    kept[key] = img
    return img
  }
}

/// One that's ready: what it's for, how it looks, and what it needs.
private struct StarterSheet: View {
  let look: ViewLook
  let onAdded: (ViewLook) async -> Void
  @Environment(Store.self) private var store
  @Environment(\.colorScheme) private var scheme
  @State private var picture: UIImage?
  @State private var adding = false
  @State private var error: String?
  @State private var height: CGFloat = 560

  var body: some View {
    let needs = look.needs ?? []
    VStack(spacing: 0) {
      ZStack {
        look.color.mix(with: Palette.surface, by: scheme == .dark ? 0.8 : 0.82)
        if let picture {
          Image(uiImage: picture).resizable().scaledToFill()
            .frame(width: 262, height: 300, alignment: .top)
            .clipShape(.rect(topLeadingRadius: 22, topTrailingRadius: 22))
            .shadow(color: .black.opacity(0.14), radius: 18, y: 6)
            .frame(maxHeight: .infinity, alignment: .bottom)
            .transition(.opacity)
        }
      }
      .frame(height: 336)
      .clipped()
      .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 10) {
          Phosphor(glyph: look.glyph, size: 24).foregroundStyle(look.color)
          Text(look.name).font(Fonts.head(24)).tracking(-0.4).foregroundStyle(Palette.ink)
        }
        Text(look.job).font(Fonts.body(16)).lineSpacing(3).foregroundStyle(Palette.ink2).fixedSize(horizontal: false, vertical: true)
        Text(needs.isEmpty ? "The picture uses made-up data. Yours will show your own." : "Connect \(needs.formatted(.list(type: .and))) in Settings first, or parts of it will be empty.")
          .font(Fonts.body(14)).foregroundStyle(needs.isEmpty ? Palette.ink4 : Palette.amber).fixedSize(horizontal: false, vertical: true)
        if let error { Text(error).font(Fonts.ui(14, .regular)).foregroundStyle(Palette.red) }
        WideButton(label: "Add", busy: adding) {
          adding = true
          Task {
            do { let v = try await store.addStarter(look.id); await onAdded(v) } catch { self.error = error.localizedDescription }
            adding = false
          }
        }
        .padding(.top, 14)
        .accessibilityIdentifier("addStarter")
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 22).padding(.top, 20).padding(.bottom, 12)
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    .frame(maxHeight: .infinity, alignment: .top)
    .background(Palette.surface)
    .presentationDetents([.height(height)])
    .presentationDragIndicator(.visible)
    .task {
      let img = await StarterPicture.get(look.id, dark: scheme == .dark, store.net)
      withAnimation(.easeOut(duration: 0.2)) { picture = img }
    }
  }
}

/// The one thing to press on a sheet.
struct WideButton: View {
  let label: String
  var quiet = false
  var busy = false
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      ZStack {
        if busy { ProgressView().tint(quiet ? Palette.ink : Palette.onAccent) } else { Text(label).font(Fonts.ui(17, .semibold)) }
      }
      .foregroundStyle(quiet ? Palette.ink : Palette.onAccent)
      .frame(maxWidth: .infinity).frame(height: 52)
      .background(quiet ? Palette.select : Palette.accent, in: .rect(cornerRadius: 16))
    }
    .buttonStyle(Press())
    .disabled(busy)
  }
}
