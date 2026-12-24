import XCTest

/// Reading aloud: a reply, the player carrying on over other screens, a page with its chat, a note, and trying a voice.
/// Only against a test server on this Mac (LIFEOS_SERVER=http://localhost:…) with a chat, a chat with a page, and a
/// note; the Mac's own voice does the reading.
@MainActor final class ReadingWalk: XCTestCase {
  private func shot(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }

  func testReading() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"]
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launch()
    let title = app.buttons["readingTitle"]
    func says(_ words: String, _ wait: TimeInterval = 30) -> Bool {
      app.buttons.matching(NSPredicate(format: "identifier == 'readingTitle' AND label CONTAINS %@", words)).firstMatch.waitForExistence(timeout: wait)
    }
    func row(_ name: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label CONTAINS %@", name)).firstMatch
    }

    // A reply.
    XCTAssertTrue(app.buttons["Chats"].waitForExistence(timeout: 40))
    app.buttons["Chats"].tap()
    let chat = app.buttons.matching(identifier: "chatRow").matching(NSPredicate(format: "NOT (label CONTAINS[c] 'garden')")).firstMatch
    XCTAssertTrue(chat.waitForExistence(timeout: 10))
    chat.tap()
    let speaker = app.buttons.matching(identifier: "Read aloud")
    XCTAssertTrue(speaker.firstMatch.waitForExistence(timeout: 10), "The reply has a speaker")
    sleep(1)
    shot(app, "r1-chat")
    // The long one: the last reply is a line.
    speaker.firstMatch.tap()
    // The Mac may be building the voice again first.
    XCTAssertTrue(says("Paragraph 1 of", 90), "It starts")
    XCTAssertTrue(app.buttons["Pause"].exists)
    shot(app, "r2-playing")
    app.buttons["Next paragraph"].tap()
    XCTAssertTrue(says("Paragraph 2 of"), "On a paragraph")
    // It's remembered, so what it starts on depends on the last run.
    let speed = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Speed'")).firstMatch
    let was = speed.label
    speed.tap()
    XCTAssertNotEqual(speed.label, was, "Another speed")
    app.buttons["Pause"].tap()
    XCTAssertTrue(app.buttons["Play"].waitForExistence(timeout: 3))
    shot(app, "r3-paused")
    app.buttons["Play"].tap()
    XCTAssertTrue(app.buttons["Pause"].waitForExistence(timeout: 3))

    // It carries on over the other tabs, and its title goes back to the reply.
    app.buttons["Home"].tap()
    XCTAssertTrue(title.waitForExistence(timeout: 3))
    sleep(1)
    shot(app, "r4-home")
    title.tap()
    sleep(1)
    shot(app, "r5-back")

    // A page, with the chat over it.
    app.buttons["Chats"].tap()
    sleep(1)
    if app.buttons["Back"].firstMatch.exists, app.buttons["Back"].firstMatch.isHittable { app.buttons["Back"].firstMatch.tap() }
    XCTAssertTrue(row("Garden").waitForExistence(timeout: 5))
    row("Garden").tap()
    XCTAssertTrue(speaker.firstMatch.waitForExistence(timeout: 10), "The page has a speaker")
    speaker.firstMatch.tap()
    XCTAssertTrue(says("Garden"), "The page takes over")
    XCTAssertTrue(says("Paragraph 1 of"))
    sleep(1)
    shot(app, "r6-page")
    app.buttons["Chat"].firstMatch.tap()
    sleep(2)
    shot(app, "r7-panel")
    app.swipeDown(velocity: .fast)
    sleep(1)

    // A note.
    app.buttons["Notebooks"].tap()
    XCTAssertTrue(row("Car").waitForExistence(timeout: 5))
    row("Car").tap()
    XCTAssertTrue(speaker.firstMatch.waitForExistence(timeout: 10), "The note has a speaker")
    speaker.firstMatch.tap()
    XCTAssertTrue(says("Car"))
    XCTAssertTrue(app.buttons["Pause"].waitForExistence(timeout: 30))
    sleep(1)
    shot(app, "r8-note")
    app.buttons["Stop reading"].tap()
    sleep(1)
    XCTAssertFalse(title.exists, "Closed")

    // Trying a voice.
    app.buttons["Home"].tap()
    app.buttons["Settings"].firstMatch.tap()
    XCTAssertTrue(row("Models").waitForExistence(timeout: 5))
    row("Models").tap()
    let george = app.buttons["George"]
    XCTAssertTrue(app.staticTexts.firstMatch.waitForExistence(timeout: 5))
    for _ in 0..<6 where !(george.exists && george.isHittable) { app.swipeUp() }
    george.tap()
    XCTAssertTrue(says("George"))
    sleep(2)
    shot(app, "r9-voice")
  }

  /// Highlight › Read from here, on a page (the second of two places with the same words) and in a reply.
  func testReadFromHere() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"]
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launch()
    func bar(_ words: String, _ wait: TimeInterval = 60) -> Bool {
      app.buttons.matching(NSPredicate(format: "identifier == 'readingTitle' AND label CONTAINS %@", words)).firstMatch.waitForExistence(timeout: wait)
    }
    func open(_ name: String) {
      app.buttons["Chats"].tap()
      let row = app.buttons.matching(NSPredicate(format: "identifier == 'chatRow' AND label CONTAINS %@", name)).firstMatch
      if !row.waitForExistence(timeout: 5) { app.buttons["Back"].firstMatch.tap() }
      XCTAssertTrue(row.waitForExistence(timeout: 10))
      row.tap()
    }
    /// Highlights the word this far into the text and picks from its menu.
    func pick(_ words: String, _ x: CGFloat, _ y: CGFloat, _ name: String) {
      let text = app.textViews.matching(NSPredicate(format: "value CONTAINS %@", words)).firstMatch
      XCTAssertTrue(text.waitForExistence(timeout: 10))
      sleep(1)
      text.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).doubleTap()
      let read = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Read from here'")).firstMatch
      XCTAssertTrue(read.waitForExistence(timeout: 5), "In the highlight's menu")
      sleep(1)
      shot(app, name + "-menu")
      read.tap()
    }

    XCTAssertTrue(app.buttons["Chats"].waitForExistence(timeout: 40))
    open("Garden")
    // "The" under Fence: every paragraph on the page starts with it.
    pick("Lighthouse", 0.03, 0.88, "h1-page")
    XCTAssertTrue(bar("Paragraph 4 of 4"), "Part way in")
    shot(app, "h2-page")
    app.buttons["Stop reading"].tap()
    open("Switching")
    pick("Tomorrow", 0.05, 0.76, "h3-reply")
    XCTAssertTrue(bar("Paragraph 3 of 3"), "At the last paragraph")
    shot(app, "h4-reply")
  }

  /// Highlight › Read from here inside a table: that row, told from others with the same words; Next goes past it all.
  /// Wants a chat called "Albums on the shelf" whose reply has a table with "wrong" in several rows, and "Garden shelf"
  /// whose page has a short table and one of 70 rows.
  func testReadTables() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"]
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launch()
    func bar(_ words: String, _ wait: TimeInterval = 60) -> Bool {
      app.buttons.matching(NSPredicate(format: "identifier == 'readingTitle' AND label CONTAINS %@", words)).firstMatch.waitForExistence(timeout: wait)
    }
    func open(_ name: String) {
      app.buttons["Chats"].tap()
      let row = app.buttons.matching(NSPredicate(format: "identifier == 'chatRow' AND label CONTAINS %@", name)).firstMatch
      if !row.waitForExistence(timeout: 5) { app.buttons["Back"].firstMatch.tap() }
      XCTAssertTrue(row.waitForExistence(timeout: 10))
      row.tap()
    }
    XCTAssertTrue(app.buttons["Chats"].waitForExistence(timeout: 40))
    open("Albums")
    let cells = app.textViews.matching(NSPredicate(format: "value == 'wrong'"))
    XCTAssertTrue(cells.firstMatch.waitForExistence(timeout: 10), "Cells can be highlighted")
    sleep(1)
    shot(app, "t1-reply")
    // The second one is in the third row.
    cells.element(boundBy: 1).doubleTap()
    let read = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Read from here'")).firstMatch
    XCTAssertTrue(read.waitForExistence(timeout: 5), "In the highlight's menu")
    sleep(1)
    shot(app, "t2-menu")
    read.tap()
    XCTAssertTrue(bar("Paragraph 3 of 6"), "From that row")
    shot(app, "t3-reading")
    app.buttons["Next paragraph"].tap()
    XCTAssertTrue(bar("Paragraph 4 of 6"), "Past the table")
    app.buttons["Stop reading"].tap()

    open("Garden")
    XCTAssertTrue(app.staticTexts["Album 9"].firstMatch.waitForExistence(timeout: 15), "A long table is there too")
    sleep(1)
    shot(app, "t4-page")
    app.buttons.matching(identifier: "Read aloud").firstMatch.tap()
    XCTAssertTrue(bar("Paragraph 1 of"), "It starts")
    app.buttons["Next paragraph"].tap()
    XCTAssertTrue(bar("Paragraph 2 of"))
    app.buttons["Next paragraph"].tap()
    XCTAssertTrue(bar("Paragraph 3 of"))
    app.buttons["Next paragraph"].tap()
    XCTAssertTrue(bar("Paragraph 11 of 11"), "Past the long table")
    shot(app, "t5-past")
  }
}
