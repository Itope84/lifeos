import XCTest

/// Making a private notebook, attaching a photo, making it open and private again, and searching from each page.
/// Only against a test server on this Mac (LIFEOS_SERVER=http://localhost:…).
@MainActor final class NotesWalk: XCTestCase {
  private func shot(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }

  func testNotes() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"]
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launch()
    XCTAssertTrue(app.buttons["Notebooks"].waitForExistence(timeout: 40))
    app.buttons["Notebooks"].tap()
    XCTAssertTrue(app.buttons["New"].waitForExistence(timeout: 10))
    app.buttons["New"].tap()
    XCTAssertTrue(app.buttons["whose-private"].waitForExistence(timeout: 5))
    app.buttons["whose-private"].tap()
    app.textFields["newName"].tap()
    app.typeText("Saffron cake")
    shot(app, "n1-new")
    app.buttons["Create"].tap()
    let words = app.textViews["noteText"]
    XCTAssertTrue(words.waitForExistence(timeout: 10), "It opens ready to write")
    sleep(1)
    app.typeText("Order a lighthouse candle.")
    sleep(2)
    shot(app, "n2-write")

    app.buttons["Attach photos or files"].tap()
    app.buttons["Attach photos"].tap()
    let photo = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Photo'")).firstMatch
    if photo.waitForExistence(timeout: 15) {
      sleep(1)
      photo.tap()
      app.buttons["Add"].firstMatch.tap()
      // Read, sent and drawn.
      XCTAssertTrue(app.buttons["More"].waitForExistence(timeout: 60), "The note shows the photo")
      sleep(2)
    } else {
      app.buttons["Cancel"].firstMatch.tap()
      app.buttons["Done"].tap()
    }
    shot(app, "n3-photo")

    app.buttons["More"].tap()
    sleep(1)
    shot(app, "n4-menu")
    app.buttons["Let the AI read it"].firstMatch.tap()
    sleep(1)
    shot(app, "n5-open")
    app.alerts.buttons["Let the AI read it"].tap()
    sleep(3)
    shot(app, "n6-opened")
    app.buttons["More"].tap()
    app.buttons["Make private"].firstMatch.tap()
    sleep(1)
    shot(app, "n7-private")
    app.alerts.buttons["Make private"].tap()
    sleep(3)
    XCTAssertTrue(app.staticTexts["Private"].exists)

    app.buttons["More"].tap()
    app.buttons["Add a note inside"].tap()
    XCTAssertTrue(words.waitForExistence(timeout: 10))
    sleep(1)
    app.typeText("Typed just before leaving")
    // Back straight away: the last words must still be kept.
    app.buttons["Back"].firstMatch.tap()
    sleep(3)
    shot(app, "n8-inside")
    app.buttons["subNote"].firstMatch.tap()
    XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'before leaving'")).firstMatch.waitForExistence(timeout: 8))
    app.buttons["Back"].firstMatch.tap()
    sleep(1)
    app.buttons["Back"].firstMatch.tap()
    sleep(2)
    shot(app, "n9-list")

    app.buttons["Search"].tap()
    sleep(1)
    app.typeText("lighthouse")
    XCTAssertTrue(app.buttons["searchHit"].firstMatch.waitForExistence(timeout: 8))
    shot(app, "n10-search")
    app.buttons["searchHit"].firstMatch.tap()
    XCTAssertTrue(app.buttons["More"].waitForExistence(timeout: 10), "The hit opens the note")
    app.buttons["Chats"].tap()
    sleep(2)
    let search = app.buttons.matching(identifier: "Search").allElementsBoundByIndex.first { $0.isHittable }
    search?.tap()
    let box = app.textFields["Search chats"]
    XCTAssertTrue(box.waitForExistence(timeout: 5), "Chats searches chats")
    sleep(1)
    shot(app, "n10b-chats")
    app.typeText("lighthouse")
    sleep(3)
    shot(app, "n11-chats")
    app.buttons.matching(NSPredicate(format: "label ENDSWITH 'in your notes'")).firstMatch.tap()
    app.buttons["searchHit"].firstMatch.tap()
    XCTAssertTrue(app.buttons["More"].waitForExistence(timeout: 10), "The hit opens the note")
  }
}
