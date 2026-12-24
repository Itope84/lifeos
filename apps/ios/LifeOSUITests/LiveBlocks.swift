import XCTest

/// Uses the live blocks in a chat on a test server (never a real one): drags, ticks, types and sends, then comes back to
/// see it kept. LIFEOS_CHATS names the chats to open; each is photographed, and the first one is used.
@MainActor final class LiveBlocks: XCTestCase {
  func testBlocks() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"), "Only against a test server")
    continueAfterFailure = true
    let chats = (env["LIFEOS_CHATS"] ?? "").split(separator: ",").map(String.init)
    for (i, chat) in chats.enumerated() {
      let app = open(chat, env)
      sleep(14)
      shot(app, "\(i)-chat")
      // LIFEOS_PRESS: a block's own button that sends to the chat (needs a real agent to answer).
      if let press = env["LIFEOS_PRESS"] {
        let button = app.webViews.buttons[press].firstMatch
        for _ in 0..<5 where !button.exists || button.frame.maxY > app.frame.height * 0.7 { app.swipeUp(velocity: .slow) }
        shot(app, "\(i)-end")
        button.tap()
        sleep(25)
        shot(app, "\(i)-sent")
      }
      guard i == 0, env["LIFEOS_USE"] != nil else { continue }
      let hotel = app.webViews.otherElements["Hotel"].firstMatch
      let slider = hotel.exists ? hotel : app.sliders["Hotel"].firstMatch
      XCTAssertTrue(slider.waitForExistence(timeout: 10), "The block is there to touch")
      slider.coordinate(withNormalizedOffset: .init(dx: 0.3, dy: 0.5))
        .press(forDuration: 0.05, thenDragTo: slider.coordinate(withNormalizedOffset: .init(dx: 0.75, dy: 0.5)))
      app.webViews.descendants(matching: .any)["Tuesday"].firstMatch.tap()
      let tick = app.webViews.descendants(matching: .any)["Passport"].firstMatch
      if tick.exists { tick.tap() }
      sleep(2)
      shot(app, "\(i)-used")
      app.webViews.buttons["Add to my list"].firstMatch.tap()
      sleep(2)
      shot(app, "\(i)-added")
      app.terminate()
      let again = open(chat, env)
      sleep(14)
      shot(again, "\(i)-back")
      // A finger that lands on a block still scrolls the chat.
      let from = again.webViews.descendants(matching: .any)["Charger"].firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
      from.press(forDuration: 0.02, thenDragTo: from.withOffset(.init(dx: 0, dy: 260)))
      sleep(1)
      shot(again, "\(i)-scrolled")
    }
  }

  /// A view's own chat, opened over it: LIFEOS_VIEW names the view, LIFEOS_ASK what to ask (needs a real agent).
  func testViewChat() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"), "Only against a test server")
    guard let view = env["LIFEOS_VIEW"] else { throw XCTSkip("No view named") }
    let app = open("x", env, url: "lifeos://view/\(view)")
    let button = app.buttons["viewChat"]
    XCTAssertTrue(button.waitForExistence(timeout: 30))
    sleep(5)
    shot(app, "view-0")
    button.tap()
    sleep(3)
    shot(app, "view-1-chat")
    guard let ask = env["LIFEOS_ASK"] else { return }
    let box = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
    box.tap()
    box.typeText(ask)
    app.buttons["Send"].firstMatch.tap()
    sleep(45)
    shot(app, "view-2-answer")
  }

  private func open(_ chat: String, _ env: [String: String], url: String? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"] ?? ""
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launchEnvironment["LIFEOS_OPEN"] = url ?? "lifeos://chat/\(chat)"
    app.launch()
    return app
  }

  private func shot(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }
}
