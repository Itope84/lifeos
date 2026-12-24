import SwiftUI
import WebKit

/// One view, full screen: its page edge to edge under a small glass bar. The wand changes it (point at a thing, say
/// what you want, compare before and after); ⋯ says what it can see and do.
struct LiveView: View {
  let id: String
  @Environment(Store.self) private var store
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @Environment(\.colorScheme) private var scheme
  @State private var host: ViewHost
  @State private var changing = false
  @State private var about = false
  @State private var pull: CGFloat = 0
  @State private var panel: CGFloat = 320

  init(id: String, store: Store) {
    self.id = id
    _host = State(initialValue: ViewHost(id: id, store: store))
  }

  private var fresh: Bool { (host.detail?.view.version ?? 0) == 0 }
  private var making: Bool { host.page == nil && host.detail != nil }
  private var canvas: Color { host.canvas ?? Palette.canvas }

  var body: some View {
    GeometryReader { g in
      let top = g.safeAreaInsets.top, bottom = g.safeAreaInsets.bottom
      let full = CGSize(width: g.size.width, height: g.size.height + top + bottom)
      ZStack(alignment: .top) {
        (changing ? Palette.side : making ? Palette.accent.mix(with: Palette.canvas, by: 0.94) : canvas).ignoresSafeArea()
        if host.page != nil {
          page(full: full, top: top, bottom: bottom)
        } else if let d = host.detail {
          Making(look: d.view, steps: store.viewSteps[id] ?? d.view.step.map { [$0] } ?? [], said: d.said, host: host)
            .padding(.top, 47)
        } else if let e = host.error {
          VStack(spacing: 16) {
            Text(e).font(Fonts.body(16)).foregroundStyle(Palette.ink2).multilineTextAlignment(.center)
            Pill(label: "Try again", kind: .outline) { Task { await host.open() } }
          }
          .padding(40).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        if !changing { bar.transition(.opacity) }
      }
      // The page runs under the status bar and the home bar; everything over it keeps to the space between.
      .frame(width: g.size.width, height: g.size.height, alignment: .top)
      .overlay(alignment: .bottom) { below }
      .overlay(alignment: .leading) { if !changing { edge } }
      .overlay { if host.detail?.view.private == true, phase != .active { Rectangle().fill(.ultraThickMaterial).ignoresSafeArea() } }
    }
    .ignoresSafeArea(.keyboard, edges: changing ? [] : .bottom)
    .offset(x: pull)
    .task { await host.open() }
    .onDisappear { host.close(); Task { await store.refreshViews() } }
    .onChange(of: phase) { _, p in host.active(p == .active) }
    .onChange(of: scheme) { host.lookChanged() }
    .onChange(of: store.viewsVersion) { Task { await host.load() } }
    .onChange(of: changing) { _, on in
      host.point(on && !host.trying)
      if !on, !fresh, host.trying { host.trying = false; host.present() }
    }
    .onChange(of: host.trying) { _, t in if changing { host.point(!t) } }
    .sheet(item: Binding(get: { host.confirm }, set: { if $0 == nil { host.confirm?.answer(false) } })) { ConfirmSheet(ask: $0) }
    .sheet(item: Binding(get: { host.chats }, set: { host.chats = $0 }), onDismiss: { host.active(phase == .active) }) { c in
      ViewChatsSheet(host: host, start: c.start) { url in
        host.chats = nil
        guard let url else { return }
        dismiss()
        Task {
          try? await Task.sleep(for: .milliseconds(500))
          router.open(url)
        }
      }
    }
    .sheet(isPresented: $about) { AboutView(host: host) { dismiss() } }
    .alert("Open this page?", isPresented: Binding(get: { host.outgoing != nil }, set: { if !$0 { host.outgoing = nil } }), presenting: host.outgoing) { o in
      Button("Open") { UIApplication.shared.open(o.url) }
      Button("Cancel", role: .cancel) {}
    } message: { Text($0.url.absoluteString) }
  }

  // MARK: The page

  private func page(full: CGSize, top: CGFloat, bottom: CGFloat) -> some View {
    // While changing it, the whole screen shrinks to sit above the panel.
    let scale = changing ? min(0.62, max(0.44, (full.height - top - panel - 26) / full.height)) : 1
    return PageView(web: host.web)
      .frame(width: full.width, height: full.height)
      .opacity(host.drawn ? 1 : 0)
      .overlay(alignment: .top) {
        LinearGradient(stops: [.init(color: canvas, location: 0), .init(color: canvas.opacity(0.92), location: 0.55), .init(color: canvas.opacity(0), location: 1)],
                       startPoint: .top, endPoint: .bottom)
          .frame(height: top + 58)
          .allowsHitTesting(false)
          .opacity(changing ? 0 : 1)
      }
      .background(canvas)
      .clipShape(.rect(cornerRadius: changing ? 44 : 0))
      .overlay { if changing { RoundedRectangle(cornerRadius: 44).stroke(Palette.border, lineWidth: 1.5) } }
      .shadow(color: .black.opacity(changing ? 0.16 : 0), radius: 30, y: 10)
      .scaleEffect(scale, anchor: .top)
      .offset(y: changing ? 10 : -top)
      .frame(width: full.width, height: full.height, alignment: .top)
      .onAppear { host.setInsets(top: top + 47, bottom: bottom + (fresh ? 92 : 0)) }
      .onChange(of: fresh) { host.setInsets(top: top + 47, bottom: bottom + (fresh ? 92 : 0)) }
      .accessibilityHidden(!host.drawn)
  }

  // MARK: The bar

  private var bar: some View {
    HStack(spacing: 8) {
      Button { dismiss() } label: { Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold)).frame(width: 42, height: 42) }
        .glassEffect(.regular.interactive(), in: .circle)
        .accessibilityLabel("Back")
        .accessibilityIdentifier("viewBack")
      Spacer(minLength: 0)
      if host.page != nil {
        HStack(spacing: 0) {
          if !fresh {
            Button { open(changing: true) } label: { Image(systemName: "wand.and.sparkles").font(.system(size: 16, weight: .medium)).frame(width: 42, height: 42) }
              .accessibilityLabel("Change this view")
              .accessibilityIdentifier("viewChange")
          }
          if !fresh {
            Button { host.chats = .init(start: nil) } label: { Image(systemName: "bubble.left").font(.system(size: 16, weight: .medium)).frame(width: 42, height: 42) }
              .accessibilityLabel("Chats about this view")
              .accessibilityIdentifier("viewChat")
          }
          Button { about = true } label: { Image(systemName: "ellipsis").font(.system(size: 17, weight: .semibold)).frame(width: 42, height: 42) }
            .accessibilityLabel("About this view")
            .accessibilityIdentifier("viewAbout")
        }
        .glassEffect(.regular.interactive(), in: .capsule)
      }
    }
    .foregroundStyle(Palette.ink)
    .buttonStyle(.plain)
    .overlay { middle.padding(.leading, 54).padding(.trailing, fresh ? 54 : 134) }
    .padding(.horizontal, 14)
    .frame(height: 47)
  }

  /// The name; for a moment after doing something, what happened.
  @ViewBuilder private var middle: some View {
    if let n = host.notice {
      HStack(spacing: 10) {
        Text(n.text).font(Fonts.ui(14)).foregroundStyle(n.bad ? Palette.red : Palette.ink).lineLimit(2).minimumScaleFactor(0.85)
        if let u = n.undo {
          Button("Undo") { host.undo(u) }.font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.accent)
        }
      }
      .padding(.horizontal, 16).padding(.vertical, 6)
      .frame(minHeight: 38)
      .glassEffect(.regular, in: .capsule)
      .fixedSize(horizontal: false, vertical: true)
      .transition(.scale(scale: 0.9).combined(with: .opacity))
      .accessibilityIdentifier("viewNotice")
    } else if let v = host.detail?.view, !making {
      VStack(spacing: 1) {
        Text(v.name).font(Fonts.ui(15, .semibold)).foregroundStyle(Palette.ink).lineLimit(1)
        if host.trying {
          Text("Trying it out").font(Fonts.ui(11)).foregroundStyle(Palette.amber)
        } else if let o = host.oldest {
          Text("From \(o.formatted(.relative(presentation: .named)))").font(Fonts.ui(11)).foregroundStyle(Palette.amber)
        }
      }
      .transition(.opacity)
      .accessibilityElement(children: .combine)
    }
  }

  private func open(changing on: Bool) { withAnimation(.spring(duration: 0.42, bounce: 0.12)) { changing = on } }

  // MARK: Below

  @ViewBuilder private var below: some View {
    if changing {
      ChangePanel(host: host, steps: store.viewSteps[id] ?? []) { open(changing: false) }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { h in withAnimation(.snappy) { panel = h } }
        .transition(.move(edge: .bottom))
    } else if host.page != nil {
      VStack(spacing: 10) {
        if let b = host.broken {
          Card(text: "Something in this view went wrong.", yes: "Ask for a fix", no: "Leave it") { yes in
            host.broken = nil
            if yes { Task { await send("This went wrong: \(b.message) (\(b.at)). Please fix it.") } }
          }
        }
        if let s = host.suggestion {
          Card(text: s.text, yes: "Yes", no: "No") { host.answer(s, yes: $0) }
        }
        if fresh, host.trying {
          FirstTry(host: host, onChange: { open(changing: true) }, onGone: { dismiss() })
        } else if host.detail?.draft != nil, !fresh {
          Button { host.trying = true; host.present(); open(changing: true) } label: {
            HStack(spacing: 8) {
              Circle().fill(Palette.accent).frame(width: 8, height: 8)
              Text("Your change is ready").font(Fonts.ui(15, .semibold))
              Image(systemName: "chevron.right").font(.system(size: 12, weight: .bold)).foregroundStyle(Palette.ink3)
            }
            .foregroundStyle(Palette.ink).padding(.horizontal, 20).frame(height: 46)
          }
          .buttonStyle(.plain)
          .glassEffect(.regular.interactive(), in: .capsule)
          .accessibilityIdentifier("viewDraftReady")
        } else if host.detail?.view.building == true {
          HStack(spacing: 8) {
            ProgressView().controlSize(.mini)
            Text(store.viewSteps[id]?.last ?? "Changing it").font(Fonts.ui(13)).lineLimit(1)
          }
          .foregroundStyle(Palette.ink2).padding(.horizontal, 16).frame(height: 36)
          .glassEffect(.regular, in: .capsule)
          .onTapGesture { open(changing: true) }
        }
      }
      .padding(.horizontal, 16).padding(.bottom, 8)
      .animation(.snappy, value: host.suggestion)
      .animation(.snappy, value: host.broken)
    }
  }

  private func send(_ text: String) async {
    do { try await host.change(text); open(changing: true) } catch { host.say(error.localizedDescription, bad: true) }
  }

  /// Pull from the left edge to close, as anywhere else on the phone. The rest of the screen is the view's own.
  private var edge: some View {
    Color.clear.frame(width: 14).contentShape(Rectangle())
      .gesture(
        DragGesture(minimumDistance: 6)
          .onChanged { pull = max(0, $0.translation.width) * 0.6 }
          .onEnded { v in
            if v.translation.width > 90 || v.predictedEndTranslation.width > 220 { dismiss() }
            withAnimation(.snappy(duration: 0.25)) { pull = 0 }
          }
      )
      .ignoresSafeArea()
      .accessibilityHidden(true)
  }
}

private struct PageView: UIViewRepresentable {
  let web: WKWebView
  func makeUIView(context _: Context) -> WKWebView { web }
  func updateUIView(_: WKWebView, context _: Context) {}
}

/// A question with two answers, over the page.
private struct Card: View {
  let text: String
  let yes: String
  let no: String
  let answer: (Bool) -> Void
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(text).font(Fonts.body(16)).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
      HStack(spacing: 10) {
        Pill(label: yes) { answer(true) }
        Pill(label: no, kind: .outline) { answer(false) }
      }
    }
    .padding(18).frame(maxWidth: .infinity, alignment: .leading)
    .glassEffect(.regular, in: .rect(cornerRadius: 26))
    .transition(.move(edge: .bottom).combined(with: .opacity))
  }
}

/// A brand-new view: try it, then keep it.
private struct FirstTry: View {
  let host: ViewHost
  let onChange: () -> Void
  let onGone: () -> Void
  @State private var busy = false
  @State private var dropping = false
  @Environment(Store.self) private var store

  var body: some View {
    VStack(spacing: 10) {
      Text("Have a go. Nothing is sent until you keep it.").font(Fonts.ui(13)).foregroundStyle(Palette.ink3)
      HStack(spacing: 10) {
        Button("Drop") { dropping = true }.font(Fonts.ui(16)).foregroundStyle(Palette.ink3).frame(width: 62, height: 46)
        Button(action: onChange) { Text("Change").font(Fonts.ui(16, .semibold)).foregroundStyle(Palette.ink).frame(maxWidth: .infinity).frame(height: 46).background(Palette.select, in: .capsule) }
          .accessibilityIdentifier("firstChange")
        Button {
          busy = true
          Task {
            do { try await host.settle("keep"); UINotificationFeedbackGenerator().notificationOccurred(.success); host.say("Kept") }
            catch { host.say(error.localizedDescription, bad: true) }
            busy = false
          }
        } label: {
          ZStack { if busy { ProgressView().tint(Palette.onAccent) } else { Text("Keep").font(Fonts.ui(16, .semibold)) } }
            .foregroundStyle(Palette.onAccent).frame(maxWidth: .infinity).frame(height: 46).background(Palette.accent, in: .capsule)
        }
        .disabled(busy)
        .accessibilityIdentifier("firstKeep")
      }
      .buttonStyle(.plain)
    }
    .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 10)
    .glassEffect(.regular, in: .rect(cornerRadius: 32))
    .confirmationDialog("Drop this view?", isPresented: $dropping, titleVisibility: .visible) {
      Button("Drop", role: .destructive) { Task { try? await host.remove(); onGone() } }
    }
  }
}

/// While the first version is being made, or when it stopped without one.
private struct Making: View {
  let look: ViewLook
  let steps: [String]
  let said: String?
  let host: ViewHost
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var breathe = false

  var body: some View {
    let building = look.building == true
    VStack(alignment: .leading, spacing: 0) {
      Spacer(minLength: 0)
      Phosphor(glyph: look.glyph, size: 60)
        .foregroundStyle(Palette.accent)
        .opacity(building && breathe ? 0.45 : 1)
        .animation(building && !still ? .easeInOut(duration: 1.3).repeatForever() : .default, value: breathe)
        .onAppear { breathe = true }
      Text(building ? "Making your view" : "It needs a word from you").font(Fonts.head(28)).tracking(-0.6).foregroundStyle(Palette.ink).padding(.top, 18)
      Text("\u{201C}\(look.name)\(look.name.count >= 60 ? "…" : "")\u{201D}").font(Fonts.body(17)).lineSpacing(3).foregroundStyle(Palette.ink3).padding(.top, 8)
      if building {
        VStack(alignment: .leading, spacing: 12) {
          ForEach(Array(steps.suffix(5).enumerated()), id: \.element) { i, s in
            let last = i == min(steps.count, 5) - 1
            HStack(alignment: .firstTextBaseline, spacing: 10) {
              Group {
                if last { Circle().fill(Palette.accent).frame(width: 8, height: 8).opacity(breathe && !still ? 0.35 : 1).animation(still ? nil : .easeInOut(duration: 1.3).repeatForever(), value: breathe) } else { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)) }
              }
              .frame(width: 16, height: 16)
              .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
              Text(s).font(Fonts.body(16))
            }
            .foregroundStyle(last ? Palette.ink2 : Palette.ink4)
            .transition(.move(edge: .bottom).combined(with: .opacity))
          }
          if steps.isEmpty { Text("Looking at what your apps can do").font(Fonts.body(16)).foregroundStyle(Palette.ink3) }
        }
        .animation(.snappy, value: steps)
        .padding(.top, 18)
        Text("This takes a few minutes. You can leave: you'll get a notification when it's ready to try.")
          .font(Fonts.body(15)).lineSpacing(3).foregroundStyle(Palette.ink4).padding(.top, 26)
        Spacer(minLength: 0)
      } else {
        ScrollView {
          Text(said ?? look.stopped ?? "It stopped before the view was ready.").font(Fonts.body(16)).lineSpacing(4).foregroundStyle(Palette.ink2)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxHeight: 220).padding(.top, 12)
        Spacer(minLength: 16)
        Composer(placeholder: "Answer, or say it another way", draft: "view-\(look.id)") { text, files in
          try await host.change(text, files: files)
          await host.load()
        }
        .padding(.bottom, 12)
      }
    }
    .padding(.horizontal, 28)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
  }
}

/// Under the shrunken page: say what should change, watch it happen, then compare and keep.
private struct ChangePanel: View {
  let host: ViewHost
  let steps: [String]
  let onClose: () -> Void
  @State private var again = false
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    let d = host.detail
    let building = d?.view.building == true
    let draft = d?.draft
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text(building ? "Changing it" : draft != nil && !again ? (d?.current == nil ? "First version" : "Your change") : "What should change?")
          .font(Fonts.head(20)).tracking(-0.3).foregroundStyle(Palette.ink)
        Spacer()
        Button(action: onClose) { Image(systemName: "xmark").font(.system(size: 14, weight: .bold)).foregroundStyle(Palette.ink2).frame(width: 34, height: 34).background(Palette.select, in: .circle) }
          .buttonStyle(.plain)
          .frame(width: 44, height: 44)
          .accessibilityLabel("Close")
          .accessibilityIdentifier("changeClose")
      }
      if let error { Text(error).font(Fonts.ui(14, .regular)).foregroundStyle(Palette.red) }
      if building {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          ProgressView().controlSize(.small)
          Text(steps.last ?? "Getting started").font(Fonts.body(16)).foregroundStyle(Palette.ink2)
            .contentTransition(.opacity).animation(.easeOut, value: steps.last)
        }
        Text("The view keeps working meanwhile. You can close this and come back.").font(Fonts.body(14)).foregroundStyle(Palette.ink4)
      } else if let draft, !again {
        review(draft)
      } else {
        compose
      }
    }
    .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background {
      UnevenRoundedRectangle(topLeadingRadius: 30, topTrailingRadius: 30).fill(Palette.surface)
        .shadow(color: .black.opacity(0.1), radius: 20, y: -4)
        .ignoresSafeArea(edges: .bottom)
    }
    .animation(.snappy, value: building)
    .animation(.snappy, value: host.pointed)
    .onChange(of: draft?.hash) { _, new in
      again = false
      // It's here: show what changed.
      if new != nil, !host.trying { host.trying = true; host.present() }
    }
  }

  @ViewBuilder private var compose: some View {
    if let p = host.pointed {
      HStack(spacing: 8) {
        Image(systemName: "hand.point.up.left.fill").font(.system(size: 13))
        Text(p.label).font(Fonts.ui(14)).lineLimit(1)
        Button { host.point(false); host.point(true) } label: { Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).frame(width: 28, height: 28) }
          .buttonStyle(.plain).accessibilityLabel("Stop pointing at \(p.label)")
      }
      .foregroundStyle(Palette.accent).padding(.leading, 14).padding(.trailing, 4).frame(height: 34)
      .background(Palette.hot, in: .capsule)
    } else if !host.trying {
      Text("Tap a part of the screen to point at it, or just say.").font(Fonts.body(14)).foregroundStyle(Palette.ink4)
    }
    Composer(placeholder: host.pointed == nil ? "Bigger numbers, add my calendar…" : "What about it?", sendLabel: "Change", draft: "view-\(host.id)") { text, files in
      try await host.change(text, files: files)
      again = false
      await host.load()
    }
    .accessibilityIdentifier("changeBox")
  }

  @ViewBuilder private func review(_ draft: ViewPage) -> some View {
    if host.detail?.current != nil {
      Picker("", selection: Binding(get: { host.trying }, set: { host.trying = $0; host.present() })) {
        Text("Before").tag(false)
        Text("After").tag(true)
      }
      .pickerStyle(.segmented)
    }
    ScrollView {
      VStack(alignment: .leading, spacing: 6) {
        ForEach(said(draft), id: \.self) { c in
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle().fill(Palette.accent).frame(width: 5, height: 5).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 3 }
            Text(c).font(Fonts.body(15)).foregroundStyle(Palette.ink2).fixedSize(horizontal: false, vertical: true)
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(maxHeight: 110).fixedSize(horizontal: false, vertical: true)
    Text("Have a go. Nothing is sent until you keep it.").font(Fonts.body(14)).foregroundStyle(Palette.ink4)
    HStack(spacing: 10) {
      WideButton(label: "Change more", quiet: true) { again = true }
      WideButton(label: "Keep", busy: busy) { settle("keep") }.accessibilityIdentifier("changeKeep")
    }
    if host.detail?.current != nil {
      Button("Drop this change") { settle("drop") }
        .font(Fonts.ui(15)).foregroundStyle(Palette.ink3).frame(maxWidth: .infinity).frame(height: 36).buttonStyle(.plain)
    }
  }

  /// What the agent says it did, then what the view can newly see or do (worked out by LifeOS, not the agent).
  private func said(_ d: ViewPage) -> [String] {
    let all = [d.note].compactMap(\.self).filter { !$0.isEmpty } + (d.changes ?? [])
    return all.isEmpty ? ["Ready to try."] : all
  }

  private func settle(_ verb: String) {
    busy = true
    error = nil
    Task {
      do {
        try await host.settle(verb)
        if verb == "keep" { UINotificationFeedbackGenerator().notificationOccurred(.success) }
        onClose()
        host.say(verb == "keep" ? "Kept" : "Back as it was")
      } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}

/// LifeOS's own question before something that matters. The page can't draw or press this.
private struct ConfirmSheet: View {
  let ask: ViewHost.Confirm
  @Environment(\.dismiss) private var dismiss
  @State private var height: CGFloat = 320

  var body: some View {
    let s = ask.sheet
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 5) {
        Text(s.app).font(Fonts.ui(14)).foregroundStyle(Palette.ink3)
        Text(s.title).font(Fonts.head(24)).tracking(-0.4).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
      }
      if !s.rows.isEmpty {
        VStack(spacing: 0) {
          ForEach(Array(s.rows.enumerated()), id: \.offset) { i, r in
            HStack(alignment: .firstTextBaseline, spacing: 16) {
              Text(r.first ?? "").font(Fonts.body(15)).foregroundStyle(Palette.ink3)
              Spacer(minLength: 0)
              Text(r.count > 1 ? r[1] : "").font(Fonts.medium(16)).foregroundStyle(Palette.ink).multilineTextAlignment(.trailing)
            }
            .padding(.vertical, 11)
            if i < s.rows.count - 1 { Rectangle().fill(Palette.rule).frame(height: 0.5) }
          }
        }
      }
      HStack(spacing: 10) {
        WideButton(label: "Not now", quiet: true) { ask.answer(false); dismiss() }.accessibilityIdentifier("confirmNo")
        WideButton(label: "Confirm") { ask.answer(true); dismiss() }.accessibilityIdentifier("confirmYes")
      }
    }
    .padding(.horizontal, 22).padding(.top, 28).padding(.bottom, 8)
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    .frame(maxHeight: .infinity, alignment: .top)
    .background(Palette.surface)
    .presentationDetents([.height(height)])
    .presentationDragIndicator(.visible)
  }
}

/// What this view can see and do, what it has learned, and the way back.
private struct AboutView: View {
  let host: ViewHost
  let onGone: () -> Void
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var deleting = false
  @State private var error: String?

  var body: some View {
    let d = host.detail
    ScrollView {
      VStack(alignment: .leading, spacing: 26) {
        if let v = d?.view {
          VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
              Phosphor(glyph: v.glyph, size: 24).foregroundStyle(v.color)
              Text(v.name).font(Fonts.head(24)).tracking(-0.4).foregroundStyle(Palette.ink)
            }
            Text(v.job).font(Fonts.body(16)).lineSpacing(3).foregroundStyle(Palette.ink2)
          }
        }
        if let error { Text(error).font(Fonts.ui(14, .regular)).foregroundStyle(Palette.red) }
        if let can = host.page?.can {
          if !can.actions.isEmpty {
            SectionBlock("It can do") { list(can.actions) { how($0.level) } }
          }
          if !can.reads.isEmpty {
            SectionBlock("It can see") { list(can.reads) { _ in nil } }
          }
          Dim("Nothing else. It has no internet of its own: LifeOS fetches these for it and does what you tap.")
        }
        if let prefs = d?.prefs, !prefs.isEmpty {
          SectionBlock("It has learned") {
            VStack(spacing: 0) {
              ForEach(prefs) { p in
                HStack(spacing: 12) {
                  Text(p.text).font(Fonts.body(16)).foregroundStyle(Palette.ink).frame(maxWidth: .infinity, alignment: .leading)
                  Button("Forget") { Task { await host.forget(p) } }.font(Fonts.ui(14, .semibold)).foregroundStyle(Palette.ink3).frame(minHeight: 44)
                }
                .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
              }
            }
          }
        }
        VStack(spacing: 0) {
          if d?.canUndo == true, d?.draft == nil {
            row("Go back to the version before", "arrow.uturn.backward") {
              do { try await host.settle("undo"); dismiss(); host.say("Back a version") } catch { self.error = error.localizedDescription }
            }
          }
          if let c = d?.view.chatId {
            row("Open its chat", "bubble.left") {
              dismiss()
              try? await Task.sleep(for: .milliseconds(500))
              await host.saw(c)
              host.chats = .init(start: .chat(c))
            }
          }
          row("Delete this view", "trash", red: true) { deleting = true }
        }
      }
      .padding(.horizontal, 22).padding(.top, 30).padding(.bottom, 30)
    }
    .background(Palette.surface)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .confirmationDialog("Delete \(d?.view.name ?? "this view")?", isPresented: $deleting, titleVisibility: .visible) {
      Button("Delete", role: .destructive) {
        Task {
          do { try await host.remove(); dismiss(); onGone() } catch { self.error = error.localizedDescription }
        }
      }
    } message: { Text("The screen and what it remembers go. Your apps and their data stay as they are.") }
  }

  private func how(_ level: String) -> String? {
    switch level {
    case "instant": "When you tap"
    case "confirm": "Asks you first"
    case "app": "Waits for your approval"
    default: nil
    }
  }

  private func list(_ all: [ViewAbility], note: @escaping (ViewAbility) -> String?) -> some View {
    VStack(spacing: 0) {
      ForEach(all) { a in
        VStack(alignment: .leading, spacing: 2) {
          Text(a.label).font(Fonts.body(16)).foregroundStyle(Palette.ink)
          Text([a.app, note(a)].compactMap(\.self).joined(separator: " · ")).font(Fonts.body(14)).foregroundStyle(Palette.ink4)
        }
        .padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.rule).frame(height: 0.5) }
      }
    }
  }

  private func row(_ label: String, _ icon: String, red: Bool = false, _ act: @escaping () async -> Void) -> some View {
    Button { Task { await act() } } label: {
      HStack(spacing: 14) {
        Image(systemName: icon).font(.system(size: 17)).frame(width: 24)
        Text(label).font(Fonts.body(16))
        Spacer()
      }
      .foregroundStyle(red ? Palette.red : Palette.ink).frame(minHeight: 50).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}
