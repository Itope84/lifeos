import XCTest

/// Walks every screen against a real server and keeps a screenshot of each (scripts/ios.sh check).
/// Signs in with LIFEOS_CODE when the app is signed out.
final class Walkthrough: XCTestCase {
  override func setUp() { continueAfterFailure = true }

  func testScreens() throws {
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_CODE"] = ProcessInfo.processInfo.environment["LIFEOS_CODE"] ?? ""
    app.launch()

    let home = app.buttons["Home"]
    XCTAssertTrue(home.waitForExistence(timeout: 60), "Signed in and showing the nav")
    sleep(5)
    shot(app, "1-home")
    app.swipeUp()
    sleep(1)
    shot(app, "1b-home-lower")

    app.buttons["Chat"].firstMatch.tap()
    sleep(5)
    shot(app, "2-agent")
    app.buttons["Close"].firstMatch.tap()
    sleep(2)

    app.buttons["Chats"].tap()
    sleep(3)
    shot(app, "3-chats")
    let chat = app.buttons.matching(identifier: "chatRow").firstMatch
    if chat.waitForExistence(timeout: 10) {
      chat.tap()
      sleep(5)
      shot(app, "4-chat")
      let options = app.buttons["Chat options"].firstMatch
      if options.waitForExistence(timeout: 5) {
        options.tap()
        sleep(1)
        shot(app, "4b-chat-menu")
        let model = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Model:'")).firstMatch
        if model.waitForExistence(timeout: 3) {
          model.tap()
          sleep(3)
          shot(app, "4c-model-sheet")
          app.swipeDown(velocity: .fast)
          sleep(1)
        }
      }
      app.buttons["Back"].firstMatch.tap()
    }
    let cards = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Cards test'")).firstMatch
    if cards.waitForExistence(timeout: 5) {
      cards.tap()
      sleep(8)
      shot(app, "4d-cards")
      app.swipeUp()
      sleep(2)
      shot(app, "4e-cards-lower")
      app.buttons["Back"].firstMatch.tap()
    }

    app.buttons["Learn"].tap()
    sleep(3)
    shot(app, "5-learn")
    let topic = app.buttons.matching(identifier: "topicRow").element(boundBy: 2)
    if topic.waitForExistence(timeout: 10) {
      topic.tap()
      sleep(5)
      shot(app, "6-page")
      app.buttons["Back"].firstMatch.tap()
    }

    app.buttons["Notebooks"].tap()
    sleep(3)
    shot(app, "7-notebooks")
    let note = app.buttons.matching(identifier: "noteRow").firstMatch
    if note.waitForExistence(timeout: 10) {
      note.tap()
      sleep(3)
      shot(app, "8-note")
      app.buttons["Back"].firstMatch.tap()
    }

    app.buttons["Home"].tap()
    sleep(2)
    app.buttons["Search"].tap()
    sleep(1)
    app.typeText("lights")
    sleep(3)
    shot(app, "9-search")
  }

  /// Settings: the list, then each page.
  func testSettings() throws {
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_CODE"] = ProcessInfo.processInfo.environment["LIFEOS_CODE"] ?? ""
    app.launch()
    XCTAssertTrue(app.buttons["Home"].waitForExistence(timeout: 30))
    app.buttons["Settings"].firstMatch.tap()
    sleep(2)
    shot(app, "s0-settings")
    for (n, title) in ["This device", "Models", "Briefing", "Apps", "Browsers", "Notebooks and blocks", "People and devices"].enumerated() {
      let row = app.buttons.containing(.staticText, identifier: title).firstMatch
      guard row.waitForExistence(timeout: 5) else { continue }
      row.tap()
      sleep(3)
      shot(app, "s\(n + 1)-\(title)")
      app.swipeUp()
      sleep(1)
      shot(app, "s\(n + 1)b-\(title)")
      app.buttons["Back"].firstMatch.tap()
      sleep(1)
    }
  }

  private func shot(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }
}
