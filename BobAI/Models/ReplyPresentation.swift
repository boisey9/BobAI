import Foundation

/// Render an assistant reply once for reading and speaking. Keep the original for chat history.
enum ReplyPresentation {
    static func plainText(_ raw: String) -> String {
        var lines = [String]()
        var fence: (marker: Substring, index: Int)?
        for line in raw.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) {
            let start = line.drop(while: \.isWhitespace)
            let run = start.prefix { $0 == start.first }
            if let block = fence {
                if run.hasPrefix(block.marker) && start.dropFirst(run.count).allSatisfy(\.isWhitespace) {
                    lines.remove(at: block.index)
                    fence = nil
                } else {
                    lines.append(String(line))
                }
            } else if let mark = start.first, mark == "`" || mark == "~", run.count >= 3,
                      !start.dropFirst(run.count).contains(mark) {
                // Keep an unmatched opening line, which may contain an unfinished answer.
                fence = (run, lines.count)
                lines.append(String(line))
            } else {
                lines.append(inline(removingPrefix(line)))
            }
        }
        let result = lines.joined(separator: "\n")
        return result.allSatisfy(\.isWhitespace) ? raw : result
    }

    // Preserve ordered steps, issue numbers, and signs on stand-alone numeric values.
    private static func removingPrefix(_ line: Substring) -> Substring {
        let start = line.drop(while: \.isWhitespace)
        guard let first = start.first, "#-*+•".contains(first) else { return line }
        let marker = start.prefix { $0 == first }
        let rest = start.dropFirst(marker.count)
        guard marker.count <= (first == "#" ? 6 : 1), rest.first?.isWhitespace == true,
              let content = rest.firstIndex(where: { !$0.isWhitespace }) else { return line }
        if "-+*".contains(first), rest[content].isNumber || "$€£¥".contains(rest[content]) {
            return line
        }
        return rest[content...]
    }

    // Scan delimiter runs once. Unmatched markers stay literal. Never parse inside code or URLs.
    private static func inline(_ line: Substring) -> String {
        guard line.contains(where: { "*_~`[".contains($0) }) else { return String(line) }
        let text = Array(line)
        var output = text.map(String.init)
        var open = [String: Int]()
        var code: Range<Int>?
        var label: Int?
        var link: (opening: Int, closing: Int, depth: Int)?
        var i = 0
        while i < text.count {
            let start = i
            let mark = text[i]
            i += 1
            if var destination = link {
                if mark == "(" { destination.depth += 1 }
                if mark == ")" { destination.depth -= 1 }
                if destination.depth == 0 {
                    output[destination.opening] = ""
                    output[destination.closing] = " "
                    link = nil
                } else {
                    link = destination
                }
                continue
            }
            if mark == "`" {
                while i < text.count && text[i] == mark { i += 1 }
                if let span = code {
                    if span.count == i - start {
                        for index in span { output[index] = "" }
                        for index in start..<i { output[index] = "" }
                        code = nil
                    }
                } else {
                    code = start..<i
                }
                continue
            }
            guard code == nil else { continue }
            // A backslash may be a path separator. Preserve it and the next literal marker.
            if mark == "\\", i < text.count, "*_~`[]".contains(text[i]) {
                i += 1
                continue
            }
            if mark == "[" { label = start }
            if mark == "]", let opening = label {
                label = nil
                if i < text.count, text[i] == "(" {
                    link = (opening, start, 1)
                    i += 1
                }
                continue
            }
            guard "*_~".contains(mark) else { continue }
            while i < text.count && text[i] == mark { i += 1 }
            let width = i - start
            guard mark == "~" ? width == 2 : width <= 3 else { continue }
            let marker = String(text[start..<i])
            let left = start > 0 ? text[start - 1] : " "
            let right = i < text.count ? text[i] : " "
            if !left.isWhitespace, right.isWhitespace || ".,:;!?)]}\"'”’—*_~".contains(right),
               let opening = open.removeValue(forKey: marker) {
                for offset in 0..<width {
                    output[opening + offset] = ""
                    output[start + offset] = ""
                }
                if mark == "~" {
                    output[opening] = "Crossed out ("
                    output[start] = ")"
                }
            } else if !right.isWhitespace, left.isWhitespace || ":([{\"'“‘—*_~".contains(left) {
                open[marker] = start
            }
        }
        return output.joined()
    }
}
