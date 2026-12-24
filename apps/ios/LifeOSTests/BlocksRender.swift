import SwiftUI
import XCTest
@testable import LifeOS

/// Draws each block fixture page (packages/shared/fixtures/blocks) the way a page shows it and saves it full
/// length to /tmp/lifeos-blocks-check/ios/<n>.png, for comparing with the web's (scripts/blocks-check.sh).
/// Blocks still drawn by a web view (mermaid, math, unknown card kinds) show as empty boxes here.
@MainActor
final class BlocksRender: XCTestCase {
  func testRenderFixtures() throws {
    let dir = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appending(path: "packages/shared/fixtures/blocks")
    let out = URL(fileURLWithPath: "/tmp/lifeos-blocks-check/ios")
    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let files = try FileManager.default.contentsOfDirectory(atPath: dir.path).filter { $0.first?.isNumber == true }.sorted()
    XCTAssertFalse(files.isEmpty, "Fixtures found in \(dir.path)")
    let store = Store(session: Session())
    for f in files {
      let text = try String(contentsOf: dir.appending(path: f), encoding: .utf8)
      let view = MarkdownView(text: text)
        .padding(18)
        .frame(width: 390, alignment: .topLeading)
        .background(Palette.canvas)
        .environment(store)
        .environment(Panel())
        .environment(Router())
        .environment(\.colorScheme, .light)
        .environment(\.pageEdit, PageEditor(chatId: "fixture", page: "page.md", editing: false,
                                             reload: {}, openSection: { _, _ in }))
      let r = ImageRenderer(content: view)
      r.scale = 2
      r.proposedSize = ProposedViewSize(width: 390, height: nil)
      let png = try XCTUnwrap(r.uiImage?.pngData(), "Rendered \(f)")
      try png.write(to: out.appending(path: f.replacingOccurrences(of: ".md", with: ".png")))
    }
  }
}
