import XCTest

// Use an empty, disposable simulator only. No recording, sign-in or send.
final class HomeTests: XCTestCase {
    @MainActor func testDemoHomeAndRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let connect = app.buttons["Connect"]
        let send = app.buttons["Send message"]
        let demo = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS 'Demo mode' AND label CONTAINS 'Personal'")
        ).firstMatch
        func checkHome() {
            XCTAssertTrue(connect.waitForExistence(timeout: 60))
            XCTAssertTrue(demo.waitForExistence(timeout: 12))
            XCTAssertTrue(app.buttons["Voice input"].isHittable)
            XCTAssertTrue(send.exists && !send.isEnabled)
            XCTAssertFalse(app.buttons["Sources"].exists)
            XCTAssertFalse(app.buttons["Sources · Partial"].exists)
            XCTAssertEqual(app.state, .runningForeground)
        }
        app.launch()
        checkHome()
        let home = XCTAttachment(screenshot: app.screenshot())
        home.lifetime = .keepAlways
        home.name = "BobAI Demo Home"
        add(home)
        connect.tap()
        let settings = app.navigationBars["Bob Core"]
        XCTAssertTrue(settings.waitForExistence(timeout: 20))
        for button in ["Save & Check Workspace", "Save & Test Live Reply"] {
            XCTAssertTrue(app.buttons[button].exists && !app.buttons[button].isEnabled)
        }
        settings.buttons["Done"].tap()
        XCTAssertTrue(connect.waitForExistence(timeout: 12))
        let field = app.textFields.firstMatch.exists ? app.textFields.firstMatch : app.textViews.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("Unsent local draft")
        XCTAssertTrue(send.isEnabled)
        app.terminate()
        app.launch()
        checkHome()
    }
}
