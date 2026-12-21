import XCTest

// This target links the fixture instead of the real client, recorder and speaker.
final class ReviewTests: XCTestCase {
    @MainActor func testTwoTurns() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        func save(_ title: String) {
            let image = XCTAttachment(screenshot: app.screenshot())
            image.name = title
            image.lifetime = .keepAlways
            add(image)
        }
        func has(_ text: String) -> Bool {
            let match = NSPredicate(format: "label CONTAINS[c] %@ OR value CONTAINS[c] %@", text, text)
            return app.descendants(matching: .any).matching(match).firstMatch.waitForExistence(timeout: 15)
        }
        XCTAssertTrue(app.buttons["Voice input"].waitForExistence(timeout: 60))
        XCTAssertTrue(has("Local example"))
        XCTAssertFalse(app.staticTexts["Bob"].exists)
        let field = app.textFields.firstMatch.exists ? app.textFields.firstMatch : app.textViews.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("What did we verify?")
        app.buttons["Send message"].tap()
        let core = app.buttons["Bob is speaking"]
        XCTAssertTrue(core.waitForExistence(timeout: 20))
        XCTAssertTrue(has("Two turns passed. The device used to sign in is still unknown."))
        save("First reply")
        core.tap()
        let listening = app.buttons["Bob is listening"]
        XCTAssertTrue(listening.waitForExistence(timeout: 15))
        listening.tap()
        XCTAssertTrue(core.waitForExistence(timeout: 20))
        XCTAssertTrue(has("I can’t tell which device was used."))
        app.buttons["Stop speaking"].tap()
        XCTAssertTrue(app.buttons["Voice input"].waitForExistence(timeout: 15))
        XCTAssertFalse(listening.exists)
        save("Follow-up")
        let sources = app.buttons.matching(NSPredicate(format: "label == %@", "Sources · Partial"))
        XCTAssertTrue(sources.element(boundBy: 1).waitForExistence(timeout: 15))
        XCTAssertEqual(sources.count, 2)
        let sheet = app.navigationBars["Answer sources"]
        for (index, revision) in [(1, "ef56ab78"), (0, "ab12cd34")] {
            let source = sources.element(boundBy: index)
            if !source.isHittable { app.swipeDown() }
            source.tap()
            XCTAssertTrue(sheet.waitForExistence(timeout: 15))
            XCTAssertTrue(has("local-example"))
            XCTAssertTrue(has(revision))
            XCTAssertTrue(has("Checked ·"))
            XCTAssertTrue(has("Latest change ·"))
            save("Sources for reply \(index + 1)")
            app.swipeUp()
            XCTAssertTrue(has("Only some records were included"))
            XCTAssertTrue(has("Memories"))
            sheet.buttons["Done"].tap()
            let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: sheet)
            XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 15), .completed)
        }
    }
}
