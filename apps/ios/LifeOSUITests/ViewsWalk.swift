import XCTest

/// Walks Views on a test server (scripts/test-server.sh): adds one, uses it, looks at what it can do, opens the change
/// panel and deletes it. Skipped unless LIFEOS_SERVER names that server, so it never touches real apps.
@MainActor final class ViewsWalk: XCTestCase {
  func testViews() throws {
    let env = ProcessInfo.processInfo.environment
    let server = env["LIFEOS_SERVER"] ?? ""
    try XCTSkipIf(!server.contains("localhost"), "Only against a test server")
    continueAfterFailure = true
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = server
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launch()
    let tab = app.buttons["Views"]
    XCTAssertTrue(tab.waitForExistence(timeout: 60))
    tab.tap()
    let starter = app.buttons["starter-needs"]
    XCTAssertTrue(starter.waitForExistence(timeout: 10))
    sleep(2)
    shot(app, "1-gallery")
    starter.tap()
    sleep(2)
    shot(app, "2-starter")
    app.buttons["addStarter"].tap()
    XCTAssertTrue(app.buttons["viewBack"].waitForExistence(timeout: 10))
    sleep(4)
    shot(app, "3-house")
    app.coordinate(withNormalizedOffset: .init(dx: 0.8, dy: 0.42)).tap()
    usleep(600_000)
    shot(app, "4-tapped")
    sleep(3)
    app.buttons["viewAbout"].tap()
    sleep(2)
    shot(app, "5-about")
    app.swipeDown(velocity: .fast)
    sleep(2)
    app.buttons["viewChange"].tap()
    sleep(2)
    shot(app, "6-change")
    app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.36)).tap()
    sleep(1)
    shot(app, "7-pointed")
    app.buttons["changeClose"].tap()
    sleep(1)
    app.buttons["viewBack"].tap()
    sleep(2)
    shot(app, "8-gallery-after")
    XCTAssertTrue(app.buttons["Views"].isHittable, "Back at the gallery")
  }

  private func shot(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }
}

/// How dependable the bar's buttons are after a sheet: opens and closes each a few times.
@MainActor final class ViewsBar: XCTestCase {
  func testBar() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    continueAfterFailure = true
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_OPEN"] = "lifeos://view/house"
    app.launch()
    XCTAssertTrue(app.buttons["viewBack"].waitForExistence(timeout: 20))
    sleep(3)
    for i in 1...4 {
      app.buttons["viewAbout"].tap()
      sleep(1)
      app.swipeDown(velocity: .fast)
      sleep(2)
      app.buttons["viewChange"].tap()
      let ok = app.buttons["changeClose"].waitForExistence(timeout: 3)
      XCTAssertTrue(ok, "Panel opened, round \(i)")
      if ok { app.buttons["changeClose"].tap(); sleep(1) }
    }
    app.buttons["viewBack"].tap()
    sleep(2)
    XCTAssertTrue(app.buttons["Views"].isHittable)
  }
}

/// The real thing: the agent makes a view, it's tried, kept and changed (takes minutes and uses the engine).
@MainActor final class ViewsMake: XCTestCase {
  func testMake() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_OPEN"] = "lifeos://views"
    app.launch()
    let box = app.textFields["What do you want a screen for?"].firstMatch
    XCTAssertTrue(box.waitForExistence(timeout: 30))
    box.tap()
    app.typeText(env["LIFEOS_ASK"] ?? "Bedtime: everything off in one go, the bedroom lamp low, and what's first tomorrow")
    shot(app, "1-asked")
    app.buttons["Make"].tap()
    sleep(4)
    shot(app, "2-making")
    var n = 3
    let keep = app.buttons["firstKeep"]
    for _ in 0..<24 where !keep.exists {
      _ = keep.waitForExistence(timeout: 30)
      if n < 6 { shot(app, "\(n)-making"); n += 1 }
      if app.staticTexts["It needs a word from you"].exists { break }
    }
    sleep(3)
    shot(app, "6-first")
    XCTAssertTrue(keep.exists, "Something to try")
    keep.tap()
    sleep(4)
    shot(app, "7-kept")
    app.buttons["viewChange"].tap()
    let change = app.textFields["Bigger numbers, add my calendar…"].firstMatch
    XCTAssertTrue(change.waitForExistence(timeout: 5))
    change.tap()
    app.typeText("Add tomorrow's weather at the top")
    shot(app, "8-change-typed")
    app.buttons["Change"].tap()
    sleep(8)
    shot(app, "9-changing")
    let keep2 = app.buttons["changeKeep"]
    XCTAssertTrue(keep2.waitForExistence(timeout: 600))
    sleep(2)
    shot(app, "10-ready")
    if app.buttons["After"].exists { app.buttons["After"].tap(); sleep(3); shot(app, "11-after") }
    keep2.tap()
    sleep(3)
    shot(app, "12-changed")
  }

  private func shot(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }
}

/// Opens each view added on the test server (LIFEOS_VIEWS=a,b,c) and keeps a picture.
@MainActor final class ViewsTour: XCTestCase {
  func testTour() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    for id in (env["LIFEOS_VIEWS"] ?? "needs").split(separator: ",") {
      let app = XCUIApplication()
      app.launchEnvironment["LIFEOS_OPEN"] = "lifeos://view/\(id)"
      app.launch()
      XCTAssertTrue(app.buttons["viewBack"].waitForExistence(timeout: 20))
      sleep(4)
      let a = XCTAttachment(screenshot: app.screenshot())
      a.name = "v-\(id)"
      a.lifetime = .keepAlways
      add(a)
    }
  }
}

/// A view's chats: a button in the view opens one, the list starts another, and a chat leads back to its view.
/// Needs a view `jobs` on the test server with buttons "Prepare the pack" (sends) and "Ask about it" (waits in the box),
/// nothing in its notebook yet.
@MainActor final class ViewsChats: XCTestCase {
  func testChats() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    continueAfterFailure = true
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"]
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launchEnvironment["LIFEOS_OPEN"] = "lifeos://view/jobs"
    app.launch()
    XCTAssertTrue(app.buttons["viewBack"].waitForExistence(timeout: 60))
    let ask = app.webViews.buttons.matching(identifier: "Ask about it")
    XCTAssertTrue(ask.firstMatch.waitForExistence(timeout: 20))
    sleep(2)
    shot(app, "1-view")
    ask.element(boundBy: 1).tap()
    XCTAssertTrue(app.buttons["All chats"].waitForExistence(timeout: 10) || app.buttons["Back"].exists)
    sleep(2)
    shot(app, "2-draft")
    app.buttons["Close"].firstMatch.tap()
    sleep(2)
    app.buttons["viewChat"].tap()
    XCTAssertTrue(app.buttons["viewNotebook"].waitForExistence(timeout: 10))
    app.buttons["viewNotebook"].tap()
    XCTAssertTrue(app.staticTexts["Nothing in here yet."].waitForExistence(timeout: 10), "A notebook opens before anything is in it")
    shot(app, "2b-empty")
    app.buttons["Close"].firstMatch.tap()
    sleep(2)
    let pack = app.webViews.buttons["Prepare the pack"].firstMatch
    XCTAssertTrue(pack.exists)
    pack.doubleTap()
    sleep(4)
    shot(app, "3-sent")
    app.buttons["Close"].firstMatch.tap()
    sleep(2)
    shot(app, "4-busy")
    app.buttons["viewChat"].tap()
    sleep(2)
    shot(app, "5-list")
    let box = app.textFields["Start a chat"].firstMatch
    XCTAssertTrue(box.waitForExistence(timeout: 5))
    box.tap()
    app.typeText("Which closes last? One line.")
    app.buttons["Send"].firstMatch.tap()
    sleep(5)
    shot(app, "6-new")
    XCTAssertTrue(app.buttons["Chat options"].exists)
    // Over the view, so its own Back is under the sheet: the sheet's comes last.
    app.buttons.matching(identifier: "All chats").firstMatch.tap()
    sleep(2)
    shot(app, "7-list")
    app.buttons["viewThread"].firstMatch.tap()
    sleep(12)
    shot(app, "8-chat")
    app.buttons["Close"].firstMatch.tap()
    XCTAssertTrue(app.buttons["viewBack"].waitForExistence(timeout: 10), "Back at the view")
  }

  /// A chat's link (a notification's) lands on that chat from anywhere, a view open or not; and "Open its chat" stays
  /// over the view. Needs the view "trips" with a chat "bergen-bb22", and "jobs" with the chat that made it.
  func testLinks() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    continueAfterFailure = true
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"]
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launchEnvironment["LIFEOS_OPEN"] = "lifeos://chat/bergen-bb22"
    app.launch()
    let said = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Here is a first idea' OR value CONTAINS 'Here is a first idea'")).firstMatch
    XCTAssertTrue(said.waitForExistence(timeout: 60), "From a cold start")
    for (n, from) in ["lifeos://view/trips", "lifeos://home", "lifeos://chat/lisbon-aa11", "lifeos://note/mine/garden", "lifeos://view/jobs"].enumerated() {
      app.open(URL(string: from)!)
      sleep(3)
      app.open(URL(string: "lifeos://chat/bergen-bb22")!)
      XCTAssertTrue(said.waitForExistence(timeout: 10), "From \(from)")
      sleep(1)
      XCTAssertTrue(app.buttons["Chat options"].firstMatch.isHittable, "From \(from)")
      shot(app, "40-link-\(n)")
    }
    app.open(URL(string: "lifeos://view/jobs")!)
    XCTAssertTrue(app.buttons["viewAbout"].waitForExistence(timeout: 10))
    sleep(2)
    app.buttons["viewAbout"].tap()
    sleep(1)
    app.swipeUp()
    app.buttons["Open its chat"].firstMatch.tap()
    XCTAssertTrue(app.staticTexts["Changes to this view"].waitForExistence(timeout: 10))
    sleep(1)
    shot(app, "41-its-chat")
    app.buttons["Close"].firstMatch.tap()
    sleep(1)
    XCTAssertTrue(app.buttons["viewBack"].isHittable, "Still in the view")
  }

  /// The notebook a view's chats share, all over the view. Needs a view "trips" with two chats, a notebook with
  /// sub-notes (one called Lisbon plan, holding a live block and a file) and a link to one.
  func testNotebook() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    continueAfterFailure = true
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"]
    app.launchEnvironment["LIFEOS_CODE"] = env["LIFEOS_CODE"] ?? ""
    app.launchEnvironment["LIFEOS_OPEN"] = "lifeos://view/trips"
    app.launch()
    XCTAssertTrue(app.buttons["viewChat"].waitForExistence(timeout: 60))
    sleep(2)
    app.buttons["viewChat"].tap()
    XCTAssertTrue(app.buttons["viewNotebook"].waitForExistence(timeout: 10))
    sleep(1)
    shot(app, "30-list")
    app.buttons["viewNotebook"].tap()
    XCTAssertTrue(app.buttons["subNote"].firstMatch.waitForExistence(timeout: 10))
    sleep(1)
    shot(app, "31-notebook")
    app.buttons.matching(NSPredicate(format: "identifier == 'subNote' AND label CONTAINS 'Lisbon'")).firstMatch.tap()
    XCTAssertTrue(app.buttons["noteParent"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["fileCard"].waitForExistence(timeout: 10))
    sleep(4)
    shot(app, "32-note")
    back(app)
    sleep(1)
    back(app)
    XCTAssertTrue(app.buttons["viewNotebook"].waitForExistence(timeout: 5), "Back at the list")
    app.buttons.matching(NSPredicate(format: "identifier == 'viewThread' AND label CONTAINS 'Lisbon'")).firstMatch.tap()
    let link = app.links["Lisbon plan"].firstMatch
    XCTAssertTrue(app.buttons["Chat options"].waitForExistence(timeout: 10))
    sleep(2)
    shot(app, "33-chat")
    app.buttons["Chat options"].tap()
    sleep(1)
    shot(app, "34-menu")
    app.buttons["Files"].firstMatch.tap()
    sleep(2)
    shot(app, "35-files")
    back(app)
    sleep(1)
    if link.exists { link.tap() } else { app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Lisbon plan'")).firstMatch.tap() }
    XCTAssertTrue(app.buttons["noteParent"].waitForExistence(timeout: 10), "A link opens over the view")
    sleep(1)
    back(app)
    XCTAssertTrue(app.buttons["Chat options"].waitForExistence(timeout: 5), "Back at the chat")
    app.buttons["Close"].firstMatch.tap()
    sleep(1)
    app.webViews.buttons["Packing list"].firstMatch.tap()
    XCTAssertTrue(app.buttons["noteParent"].waitForExistence(timeout: 10), "The view's own link opens over it")
    sleep(1)
    shot(app, "36-from-view")
    app.buttons["Close"].firstMatch.tap()
    sleep(1)
    app.buttons["viewAbout"].tap()
    sleep(1)
    shot(app, "37-about")
    app.swipeDown(velocity: .fast)
    sleep(1)
    XCTAssertTrue(app.buttons["viewBack"].isHittable, "Still in the view")
    app.buttons["viewBack"].tap()
    app.buttons["Notebooks"].tap()
    sleep(2)
    shot(app, "38-notebooks")
  }

  /// The sheet's Back: the view under it has one too, and comes first.
  private func back(_ app: XCUIApplication) {
    let all = app.buttons.matching(identifier: "Back")
    all.element(boundBy: all.count - 1).tap()
  }

  func testDeleteNote() throws {
    let env = ProcessInfo.processInfo.environment
    try XCTSkipIf(!(env["LIFEOS_SERVER"] ?? "").contains("localhost"))
    let app = XCUIApplication()
    app.launchEnvironment["LIFEOS_SERVER"] = env["LIFEOS_SERVER"]
    app.launchEnvironment["LIFEOS_OPEN"] = "lifeos://note/mine/old-plan"
    app.launch()
    let more = app.buttons["More"]
    XCTAssertTrue(more.waitForExistence(timeout: 30))
    sleep(1)
    shot(app, "20-note")
    more.tap()
    app.buttons["Delete"].firstMatch.tap()
    sleep(1)
    shot(app, "21-ask")
    app.alerts.buttons["Delete"].tap()
    sleep(2)
    shot(app, "22-gone")
    XCTAssertFalse(more.exists)
  }

  private func shot(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }
}
