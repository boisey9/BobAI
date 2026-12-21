// Offline macOS executable. Run with sh scripts/test_reply_presentation.sh.
import Foundation

@main
private struct ReplyPresentationTests {
    static func main() {
        func check(_ input: String, _ expected: String, line: UInt = #line) {
            precondition(ReplyPresentation.plainText(input) == expected,
                         "Unexpected reply presentation at test line \(line)")
        }

        check("""
        ## **Work**
        - **Status:** *not* done
          * Version `1.3.9`, checked at 08:30
        • **No** due date.

        1. Review _before_ release.
        2. __Do not__ publish.
        """, """
        Work
        Status: not done
        Version 1.3.9, checked at 08:30
        No due date.

        1. Review before release.
        2. Do not publish.
        """)
        check("~~Approved~~ **Blocked**", "Crossed out (Approved) Blocked")
        check("**Status:** ~~**complete**~~, *pending*.", "Status: Crossed out (complete), pending.")
        check("See [**proof**](https://example.invalid/a_(b)?v=3).",
              "See proof (https://example.invalid/a_(b)?v=3).")
        check("### **Révision**\r\n+ *À vérifier* 🐦", "Révision\nÀ vérifier 🐦")
        print("PASS  Headings, lists, emphasis, corrections, links and Unicode")

        let code = "    # keep\n- **flag**\nlet path = \"_a_/\"\n\n    value *= 2"
        check("```swift\n\(code)\n```\n**Done**", code + "\nDone")
        check("~~~\n\(code)\n~~~", code)
        check("Use `**literal**` and ```x * 2```.", "Use **literal** and x * 2.")
        for value in ["", "   ", "#123", "-2.75", "- 3.5", "+ $9", "10 * 3 = 30",
                      "a*b*c, 2**3**4, tax_id_v1", "v1.2.3 • 6.75% ≤ 9%", "**** 1234",
                      "1.2 ** 3", "résumé 👩🏽‍💻 普通话", "A **partial update", "Only `one",
                      "value.__init__()", "a/**/b/**/c", "[partial](https://example.invalid",
                      "Earlier answer\n```not confirmed", "Status\n~~~ NOT approved",
                      "https://example.invalid/_draft_/file", #"C:\Work\*.pdf"#, #"\*literal\*"#] {
            check(value, value)
        }
        print("PASS  Code, literal operators, numbers, identifiers and incomplete markup")

        let many = String(repeating: "- **Open**\n", count: 1_000)
        let expected = String(repeating: "Open\n", count: 1_000)
        check(many + "**Not approved.**", expected + "Not approved.")
        let unmatched = String(repeating: "[", count: 10_000)
        check(unmatched, unmatched)
        print("PASS  Long lists preserve the final caveat and unmatched delimiters")
    }
}
