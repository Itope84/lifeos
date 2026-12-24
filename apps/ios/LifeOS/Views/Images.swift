import SwiftUI

/// Pictures in replies and pages, as the web's Images.tsx: a single markdown image (![caption](src)), the
/// `images` card (a row or a grid), and the full-screen viewer both open.

struct Pic: Hashable, Identifiable {
  let src: String
  var title = ""
  var sub = ""
  var id: String { src + title }
}

/// Pictures already loaded, by where they came from.
@MainActor enum PicCache {
  static let images = NSCache<NSString, UIImage>()
}

/// A picture from a web address, a data: URL, or a file in the chat's folder (fetched through LifeOS, which needs
/// the token and, outside home, the client certificate).
struct PicImage: View {
  let src: String
  var mode: ContentMode = .fill
  /// Told the picture's size once it loads (for a single image to take its own shape).
  var loaded: ((CGSize) -> Void)?
  @Environment(Store.self) private var store
  @Environment(\.richChat) private var chat
  @Environment(\.richNote) private var note
  /// A note's notebook: its pictures may be named from its own folder.
  @Environment(\.richHome) private var home
  @State private var image: UIImage?
  @State private var failed = false

  var body: some View {
    ZStack {
      if let image {
        Image(uiImage: image).resizable().aspectRatio(contentMode: mode)
      } else {
        Rectangle().fill(Palette.tint)
        if failed { Image(systemName: "photo").font(.system(size: 22)).foregroundStyle(Palette.ink4) }
      }
    }
    .task(id: src) { await load() }
  }

  private func load() async {
    let key = "\(chat ?? home ?? note.map { "note:\($0)" } ?? "")|\(src)" as NSString
    if let hit = PicCache.images.object(forKey: key) { show(hit); return }
    guard let data = await fetch(), let img = await Self.decode(data) else { failed = true; return }
    PicCache.images.setObject(img, forKey: key)
    show(img)
  }

  private func show(_ img: UIImage) {
    image = img
    loaded?(img.size)
  }

  private func fetch() async -> Data? {
    if src.hasPrefix("data:image/"), let comma = src.firstIndex(of: ",") {
      return Data(base64Encoded: String(src[src.index(after: comma)...]))
    }
    if src.hasPrefix("https://") || src.hasPrefix("http://") {
      guard let u = URL(string: src) else { return nil }
      return try? await URLSession.shared.data(from: u).0
    }
    guard chat != nil || note != nil, !src.isEmpty else { return nil }
    let clean = src.hasPrefix("./") ? String(src.dropFirst(2)) : src
    let path = clean.split(separator: "/").map {
      String($0).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(.init(charactersIn: "/"))) ?? String($0)
    }.joined(separator: "/")
    let base = (chat ?? home).map { "/api/chats/\($0)/file" } ?? "/api/notebooks/\(note ?? "")/file"
    return try? await store.net.send(store.net.request("GET", "\(base)/\(path)"))
  }

  /// Decoded off the main thread and scaled down to what a phone shows.
  private static func decode(_ data: Data) async -> UIImage? {
    await Task.detached(priority: .userInitiated) {
      guard let img = UIImage(data: data) else { return nil }
      let longest = max(img.size.width, img.size.height)
      guard longest > 2000 else { return img.preparingForDisplay() ?? img }
      let k = 2000 / longest
      return img.preparingThumbnail(of: CGSize(width: img.size.width * k, height: img.size.height * k)) ?? img
    }.value
  }
}

/// ![caption](src): the picture at its own shape, rounded, the caption under it; tap for full screen.
struct PictureBlock: View {
  let src: String
  let alt: String
  @State private var ratio: CGFloat = 1.5
  @State private var viewing: Int?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Button { viewing = 0 } label: {
        Color.clear
          .aspectRatio(ratio, contentMode: .fit)
          .overlay { PicImage(src: src) { s in if s.height > 0 { ratio = min(3, max(0.5, s.width / s.height)) } } }
          .clipShape(.rect(cornerRadius: 14))
      }
      .buttonStyle(.plain)
      .accessibilityLabel(alt.isEmpty ? "Picture" : alt)
      .accessibilityHint("Shows it full screen")
      if !alt.isEmpty {
        Text(alt).font(Fonts.body(13)).lineSpacing(2).foregroundStyle(Palette.ink4)
      }
    }
    .picViewer(pics: [Pic(src: src, title: alt)], at: $viewing)
  }
}

/// The `images` card: {"kind":"images","layout":"row"|"grid","items":[{src,title,sub,say,url}]}. A row scrolls
/// sideways (posters, 2:3); a grid shows two across (4:3). Tapping one sends its `say`, opens its `url`, or else
/// opens it full screen; a long press always opens it full screen.
struct ImagesKind: View {
  let d: JSON
  let say: (String) -> Void
  @Environment(\.openURL) private var openURL
  @State private var viewing: Int?

  var body: some View {
    let items = d["items"].array.filter { !$0["src"].str.isEmpty }
    let pics = items.map { Pic(src: $0["src"].str, title: $0["title"].str, sub: $0["sub"].str) }
    let grid = d["layout"].str == "grid"
    let cols = min(3, max(2, Int(d["columns"].number ?? 2)))
    let ratio = (d["aspect"].number ?? 0) > 0 ? CGFloat(d["aspect"].number!) : grid ? 4.0 / 3 : 2.0 / 3
    Group {
      if grid {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10, alignment: .top), count: cols),
                  alignment: .leading, spacing: 14) {
          ForEach(Array(pics.enumerated()), id: \.offset) { i, p in tile(i, p, items[i], ratio) }
        }
      } else {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(alignment: .top, spacing: 10) {
            ForEach(Array(pics.enumerated()), id: \.offset) { i, p in tile(i, p, items[i], ratio).frame(width: 118) }
          }
        }
        .padding(.trailing, -16)
      }
    }
    .picViewer(pics: pics, at: $viewing)
  }

  private func tile(_ i: Int, _ p: Pic, _ x: JSON, _ ratio: CGFloat) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Color.clear
        .aspectRatio(ratio, contentMode: .fit)
        .overlay { PicImage(src: p.src) }
        .clipShape(.rect(cornerRadius: 10))
        .padding(.bottom, 4)
      if !p.title.isEmpty { Text(p.title).font(Fonts.body(14.5)).foregroundStyle(Palette.ink).lineLimit(2) }
      if !p.sub.isEmpty { Text(p.sub).font(Fonts.body(12.5)).foregroundStyle(Palette.ink4).lineLimit(2) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .contentShape(.rect)
    .onTapGesture {
      if x["say"].truthy { say(x["say"].str) }
      else if let u = URL(string: x["url"].str), u.scheme?.hasPrefix("http") == true { openURL(u) }
      else { viewing = i }
    }
    .onLongPressGesture { viewing = i }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
    .accessibilityAction(named: "Show full screen") { viewing = i }
  }
}

private struct ViewerIndex: Identifiable { let id: Int }

extension View {
  /// Full screen over everything while `at` holds a picture's index.
  func picViewer(pics: [Pic], at: Binding<Int?>) -> some View {
    fullScreenCover(item: Binding(get: { at.wrappedValue.map(ViewerIndex.init) }, set: { at.wrappedValue = $0?.id })) { v in
      PicViewer(pics: pics, start: v.id)
    }
  }
}

/// Black, swipe between pictures, pinch to zoom; ✕ closes.
struct PicViewer: View {
  let pics: [Pic]
  let start: Int
  @Environment(\.dismiss) private var dismiss
  @State private var at = 0

  var body: some View {
    ZStack {
      Color.black.ignoresSafeArea()
      TabView(selection: $at) {
        ForEach(Array(pics.enumerated()), id: \.offset) { i, p in
          Zoomable { PicImage(src: p.src, mode: .fit) }.tag(i)
        }
      }
      .tabViewStyle(.page(indexDisplayMode: .never))
      .ignoresSafeArea()
      VStack(alignment: .leading) {
        HStack {
          Button { dismiss() } label: {
            Image(systemName: "xmark").font(.system(size: 18, weight: .semibold)).foregroundStyle(.white)
              .frame(width: 40, height: 40).background(.white.opacity(0.12), in: Circle())
          }
          .accessibilityLabel("Close")
          Spacer()
          if pics.count > 1 { Text("\(at + 1) of \(pics.count)").font(Fonts.ui(15)).foregroundStyle(.white.opacity(0.8)) }
          Spacer()
          Color.clear.frame(width: 40, height: 40)
        }
        Spacer()
        let p = pics.indices.contains(at) ? pics[at] : nil
        if let p, !p.title.isEmpty { Text(p.title).font(Fonts.head(16)).foregroundStyle(.white) }
        if let p, !p.sub.isEmpty { Text(p.sub).font(Fonts.body(14)).foregroundStyle(.white.opacity(0.65)) }
        if pics.count > 1 {
          HStack(spacing: 6) {
            ForEach(pics.indices, id: \.self) { i in Circle().fill(i == at ? .white : .white.opacity(0.3)).frame(width: 6, height: 6) }
          }
          .frame(maxWidth: .infinity).padding(.top, 10)
        }
      }
      .padding(.horizontal, 20)
      .padding(.vertical, 12)
    }
    .onAppear { at = start }
    .statusBarHidden()
  }
}

/// Pinch to zoom (and drag while zoomed); double tap to zoom in or back out.
private struct Zoomable<Content: View>: View {
  @ViewBuilder let content: Content
  @State private var scale: CGFloat = 1
  @State private var base: CGFloat = 1
  @State private var offset: CGSize = .zero
  @State private var last: CGSize = .zero

  var body: some View {
    content
      .scaleEffect(scale)
      .offset(offset)
      .gesture(
        MagnifyGesture()
          .onChanged { scale = max(1, min(5, base * $0.magnification)) }
          .onEnded { _ in
            base = scale
            if scale == 1 { offset = .zero; last = .zero }
          }
      )
      .simultaneousGesture(
        DragGesture()
          .onChanged { g in
            guard scale > 1 else { return }
            offset = CGSize(width: last.width + g.translation.width, height: last.height + g.translation.height)
          }
          .onEnded { _ in last = offset },
        including: scale > 1 ? .all : .subviews
      )
      .onTapGesture(count: 2) {
        withAnimation(.easeOut(duration: 0.2)) {
          scale = scale > 1 ? 1 : 2.5
          base = scale
          if scale == 1 { offset = .zero; last = .zero }
        }
      }
  }
}
