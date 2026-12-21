// Offline macOS executable. Compile only with the files listed in scripts/test_reply_context.sh.
import Foundation

// Compile this stand-in instead of the app's KeychainStore. Configuration is production code.
@MainActor
enum KeychainStore {
    private static var value: String?
    static func save(_ token: String, service: String, account: String) throws { value = token }
    static func read(service: String, account: String) throws -> String? { value }
    static func delete(service: String, account: String) throws { value = nil }
}

private typealias Object = [String: Any]

// All calls on this ephemeral session are intercepted, including the context preflight.
private final class Fixture: URLProtocol {
    static var response: Object = [:]
    static var sent: Object = [:]
    static var context: Object = [:]
    static var status = 200
    static var offline = false
    static var selectedProject = "bobai"
    static var beforeContextReturns: (@MainActor () async -> Void)?
    static var beforeChatReturns: (@MainActor () -> Void)?
    static var gets = 0
    static var posts = 0

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        Task { @MainActor in await respond() }
    }

    @MainActor
    private func respond() async {
        let url = request.url!
        precondition(url.host == "fixture.invalid")
        let status = Self.status
        let result: Object
        switch url.path {
        case "/v1/context":
            precondition(request.httpMethod == "GET" && request.httpBody == nil && request.httpBodyStream == nil)
            precondition(request.value(forHTTPHeaderField: "Cache-Control") == "no-cache")
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!
            precondition(Set(items) == [URLQueryItem(name: "project", value: Self.selectedProject),
                                        URLQueryItem(name: "surface", value: "bobai")])
            Self.gets += 1
            if Self.offline {
                client!.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
                return
            }
            result = ["context": Self.context]
            if let hook = Self.beforeContextReturns {
                Self.beforeContextReturns = nil
                await hook()
            }
        case "/v1/chat":
            precondition(request.httpMethod == "POST")
            Self.posts += 1
            var data = request.httpBody ?? Data()
            if let stream = request.httpBodyStream {
                stream.open()
                defer { stream.close() }
                var buffer = [UInt8](repeating: 0, count: 4096)
                while true {
                    let count = stream.read(&buffer, maxLength: buffer.count)
                    precondition(count >= 0)
                    if count == 0 { break }
                    data.append(contentsOf: buffer.prefix(count))
                }
            }
            precondition(data.count <= 32_768)
            Self.sent = try! JSONSerialization.jsonObject(with: data) as! Object
            var reply = Self.response
            if reply["conversationId"] == nil { reply["conversationId"] = Self.sent["conversationId"] }
            result = reply
            if let hook = Self.beforeChatReturns {
                Self.beforeChatReturns = nil
                hook()
            }
        default:
            fatalError("Unexpected endpoint")
        }
        let http = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        client!.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
        client!.urlProtocol(self, didLoad: try! JSONSerialization.data(withJSONObject: result))
        client!.urlProtocolDidFinishLoading(self)
    }
}

@main
private struct ReplyContextTests {
    @MainActor
    static func checkWorkspace(client: BobCoreClient, configuration: BobCoreConfiguration, workspace: Object) async throws {
        func state() -> WorkspaceConnection.State {
            configuration.connection.state(configured: configuration.isConfigured)
        }
        func expectRejection(_ expected: WorkspaceConnection.State) async {
            do {
                try await client.checkWorkspace()
                fatalError("Workspace unexpectedly accepted")
            } catch {
                precondition(state() == expected, "Expected \(expected), got \(state())")
            }
        }

        Fixture.context = workspace
        Fixture.beforeContextReturns = { precondition(state() == .checking) }
        try await client.checkWorkspace()
        precondition(Fixture.gets == 1 && Fixture.posts == 0)
        precondition(configuration.connection.method == .workspace && state() == .connected)
        let checked = configuration.connection.finishedAt!
        let expires = checked.addingTimeInterval(WorkspaceConnection.displayWindow)
        precondition(configuration.connection.state(configured: true, at: expires.addingTimeInterval(-1)) == .connected)
        precondition(configuration.connection.state(configured: true, at: expires) == .recheck)
        precondition(configuration.connection.state(configured: true, at: checked.addingTimeInterval(-1)) == .recheck)
        Fixture.context["partial"] = true
        try await client.checkWorkspace()
        precondition(state() == .partial)
        print("PASS  Demo and unchecked states, explicit workspace GET, partial coverage and expiry")

        for (section, field, invalid) in [
            ("project", "projectKey", "other"), ("project", "repository", "another/project"),
            ("project", "id", UUID().uuidString), ("project", "status", "archived"),
            ("request", "surface", "codex"), ("request", "projectKey", "other"),
            ("authority", "source", "unknown"), ("authority", "version", "0.0")
        ] {
            Fixture.context = workspace
            var row = workspace[section] as! [String: String]
            row[field] = invalid
            Fixture.context[section] = row
            await expectRejection(.invalid)
        }
        Fixture.context = workspace
        for offset in [-600.0, 600.0] {
            Fixture.context["generatedAt"] = Date().addingTimeInterval(offset).ISO8601Format()
            await expectRejection(.recheck)
        }
        Fixture.context = workspace
        for code in [401, 403, 503] {
            Fixture.status = code
            await expectRejection(code == 503 ? .failed : .denied)
        }
        Fixture.status = 200
        Fixture.offline = true
        await expectRejection(.disconnected)
        Fixture.offline = false
        print("PASS  Workspace binding, authority, stale or future checks, denial, server and transport errors")

        // Complete an older, successful read after a newer denial without racing timers.
        Fixture.beforeContextReturns = {
            Fixture.status = 403
            await expectRejection(.denied)
            Fixture.status = 200
        }
        try await client.checkWorkspace()
        precondition(state() == .denied)
        try await client.checkWorkspace()
        precondition(state() == .connected && Fixture.posts == 0)
        print("PASS  An older successful check cannot overwrite a newer denial")

        let server = configuration.baseURLString
        let original = configuration.connection.sessionID
        try configuration.save(baseURL: server + "/", deviceToken: "", projectKey: "BobAI")
        precondition(configuration.connection.sessionID == original && state() == .connected)
        for (url, project, token) in [(server, "personal", ""), (server, "bobai", ""),
                                     (server + "/other", "bobai", ""), (server, "bobai", ""),
                                     (server, "bobai", UUID().uuidString)] {
            let previous = configuration.connection.sessionID
            try configuration.save(baseURL: url, deviceToken: token, projectKey: project)
            precondition(configuration.connection.sessionID != previous && state() == .unchecked)
            precondition(configuration.connection.method == nil && configuration.connection.finishedAt == nil)
        }
        print("PASS  Unchanged settings retain state, workspace, server and token changes reset it")

        try configuration.save(baseURL: server, deviceToken: "", projectKey: "personal")
        Fixture.selectedProject = "personal"
        await expectRejection(.invalid) // BobAI must never verify a Personal selection.
        Fixture.context["project"] = ["projectKey": "personal", "status": "active",
                                      "id": UUID().uuidString, "repository": NSNull()] as Object
        Fixture.context["request"] = ["projectKey": "personal", "surface": "bobai"]
        try await client.checkWorkspace()
        precondition(state() == .connected && configuration.workspaceTitle == "Personal")
        try configuration.save(baseURL: server, deviceToken: "", projectKey: "bobai")
        Fixture.selectedProject = "bobai"
        Fixture.context = workspace
        precondition(state() == .unchecked && configuration.workspaceTitle == "BobAI" && Fixture.posts == 0)
        print("PASS  Personal requires its own response and cannot inherit BobAI access")
    }

    @MainActor
    static func main() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Fixture.self]
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let suite = "BobAI.reply-tests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let configuration = BobCoreConfiguration(defaults: defaults)
        let client = BobCoreClient(configuration: configuration, session: session)
        let conversation = UUID().uuidString
        let question = ConversationMessage(role: .user, text: "Question")
        func state() -> WorkspaceConnection.State {
            configuration.connection.state(configured: configuration.isConfigured)
        }
        precondition(state() == .demo && configuration.workspaceTitle == "Personal")
        let demo = try await BobServiceRouter(configuration: configuration).reply(to: [question])
        precondition(demo.origin == .local && question.origin == .local && state() == .demo)
        precondition(Fixture.gets == 0 && Fixture.posts == 0)
        try configuration.save(baseURL: "https://fixture.invalid", deviceToken: UUID().uuidString, projectKey: " BobAI ")
        precondition(state() == .unchecked && configuration.workspaceTitle == "BobAI")
        let checked = Date().addingTimeInterval(-1)
        let source: Object = ["status": "available",
                              "checkedAt": String(checked.ISO8601Format().dropLast()) + ".123Z",
                              "latestChangeAt": checked.addingTimeInterval(-86400).ISO8601Format(), "truncated": false]
        let keys = ["tasks", "decisions", "handoffs", "events", "memories"]
        let all = Dictionary(uniqueKeysWithValues: keys.map { ($0, source) })
        let workspace: Object = [
            "project": ["projectKey": "bobai", "status": "active", "repository": "boisey9/BobAI",
                        "id": "10000000-0000-4000-8000-000000000001"],
            "authority": ["source": "bob-core", "version": "0.2"],
            "request": ["projectKey": "bobai", "surface": "bobai"],
            "generatedAt": Date().ISO8601Format(.init(includingFractionalSeconds: true)),
            "revision": String(repeating: "0", count: 64), "partial": false, "sources": all
        ]
        try await checkWorkspace(client: client, configuration: configuration, workspace: workspace)
        let firstRevision = String(repeating: "a", count: 64)
        let secondRevision = String(repeating: "b", count: 64)
        let full: Object = ["projectKey": "bobai", "revision": firstRevision,
                            "partial": false, "sources": all]
        let envelope: Object = ["message": ["role": "assistant", "content": " Answer "],
                                "model": "fixture", "requestId": "test"]
        func send(_ context: Object?, history: [ConversationMessage] = [question],
                  overrides: Object = [:]) async throws -> ConversationMessage {
            Fixture.response = envelope.merging(overrides) { _, new in new }
            Fixture.response["context"] = context
            return try await client.reply(messages: history, conversationId: conversation)
        }
        func snapshot(_ message: ConversationMessage) -> ReplyContext.Snapshot {
            guard case .bobCore(let context?) = message.origin,
                  context.projectKey == "bobai", let value = context.snapshot else {
                fatalError("Expected an answer snapshot")
            }
            return value
        }
        func reject(_ context: Object?, _ overrides: Object = [:]) async {
            do {
                _ = try await send(context, overrides: overrides)
                fatalError("Invalid reply was accepted")
            } catch { /* expected */ }
        }

        let first = try await send(full)
        precondition(state() == .connected && configuration.connection.method == .reply)
        let original = snapshot(first)
        precondition(first.role == .assistant && first.text == "Answer")
        precondition(original.revision == firstRevision && !original.hasGaps)
        precondition(Set(original.sources.keys.map(\.rawValue)) == Set(keys))
        let tasks = original.sources[.tasks]!
        precondition(tasks.checkedAt > tasks.latestChangeAt!)
        precondition(abs(tasks.checkedAt.timeIntervalSince1970.truncatingRemainder(dividingBy: 1) - 0.123) < 0.001)
        print("PASS  Answer revision, five sources, distinct check and change times")

        var sources = all
        sources["events"]!["truncated"] = true
        sources["memories"]!["status"] = "unavailable"
        sources["memories"]!["latestChangeAt"] = NSNull()
        sources["handoffs"]!["latestChangeAt"] = NSNull()
        var secondContext = full
        secondContext["revision"] = secondRevision
        secondContext["partial"] = true
        secondContext["sources"] = sources
        let second = try await send(secondContext, history: Array(repeating: question, count: 22) + [first, question])
        let next = snapshot(second)
        precondition(state() == .partial)
        precondition(next.partial && next.hasGaps && next.revision == secondRevision)
        precondition(next.sources[.events]!.truncated && next.sources[.memories]!.status == .unavailable)
        precondition(next.sources[.handoffs]!.latestChangeAt == nil && next.sources[.handoffs]!.status == .available)
        precondition(first.id != second.id && snapshot(first) == original)
        let sent = Fixture.sent["messages"] as! [[String: String]]
        precondition(sent.count == 20 && sent[18] == ["role": "assistant", "content": "Answer"])
        precondition(sent.allSatisfy { Set($0.keys) == ["role", "content"] })
        precondition(Set(Fixture.sent.keys) == ["projectKey", "conversationId", "messages"])
        print("PASS  Two snapshots, unavailable and truncated sources, null dates, text-only history")

        let longText = String(repeating: "語", count: 3_900)
        let longPair = [ConversationMessage(role: .user, text: longText),
                        ConversationMessage(role: .assistant, text: longText)]
        _ = try await send(full, history: longPair + longPair + [question])
        let trimmed = Fixture.sent["messages"] as! [[String: String]]
        precondition(trimmed.count == 3 && trimmed[0]["role"] == "user" && trimmed[1]["role"] == "assistant")
        precondition(trimmed[1]["content"] == longText && trimmed.last?["content"] == question.text)
        print("PASS  Encoded request fits BobCore byte limit without splitting a turn")

        let memory = try await send(nil, overrides: ["model": "bob-memory-v0.1"])
        precondition(memory.origin == .bobCore(nil) && memory.text == "Answer" && state() == .noDetails)
        let probe = try await client.probe()
        precondition(probe == "Answer")
        print("PASS  Missing context, demo, user and Settings probe stay separate")

        var incomplete = full
        incomplete["partial"] = true
        let serverWarning = try await send(incomplete)
        precondition(snapshot(serverWarning).hasGaps)
        incomplete["partial"] = false
        incomplete["sources"] = sources
        let inconsistent = try await send(incomplete)
        precondition(snapshot(inconsistent).hasGaps)
        incomplete["sources"] = all.filter { $0.key != "tasks" }
        let missing = try await send(incomplete)
        precondition(snapshot(missing).hasGaps)
        var malformed = sources
        malformed["tasks"]!["checkedAt"] = "bad-time"
        var partial = secondContext
        partial["sources"] = malformed
        let retained = try await snapshot(send(partial))
        precondition(retained.partial && retained.hasGaps && retained.sources[.tasks] == nil)
        precondition(retained.sources.count == 4 && retained.sources[.events]!.truncated)
        malformed = all
        malformed["tasks"]!.removeValue(forKey: "latestChangeAt")
        malformed["decisions"]!["status"] = "unexpected"
        incomplete["sources"] = malformed
        let invalidRows = try await snapshot(send(incomplete))
        precondition(invalidRows.hasGaps && invalidRows.sources.count == 3)
        precondition(invalidRows.sources[.tasks] == nil && invalidRows.sources[.decisions] == nil)
        for patch: Object in [["revision": "bad"], ["revision": "   "], ["partial": "false"]] {
            let answer = try await send(full.merging(patch) { _, new in new })
            guard case .bobCore(let c?) = answer.origin else { fatalError("Expected live answer") }
            precondition(c.snapshot == nil && answer.text == "Answer" && state() == .noDetails)
        }
        print("PASS  Missing or inconsistent source flags and malformed evidence never look complete")

        await reject(full.merging(["projectKey": "other"]) { _, new in new })
        precondition(state() == .invalid)
        await reject(["projectKey": "other", "revision": " "])
        await reject([:])
        await reject(full, ["conversationId": UUID().uuidString])
        await reject(full, ["message": ["role": "user", "content": "Unexpected"]])
        await reject(full, ["message": ["role": "assistant", "content": "  "]])
        let before = Fixture.posts
        var wrongProject = workspace["project"] as! [String: String]
        wrongProject["projectKey"] = "other"
        Fixture.context["project"] = wrongProject
        await reject(full)
        Fixture.context = workspace
        Fixture.context["revision"] = "invalid"
        await reject(full)
        precondition(Fixture.posts == before)
        print("PASS  Wrong workspace, conversation, role, empty reply and preflight rejection")

        Fixture.context = workspace
        Fixture.beforeChatReturns = {
            try! configuration.save(baseURL: configuration.baseURLString, deviceToken: UUID().uuidString,
                                    projectKey: configuration.projectKey)
        }
        do {
            _ = try await send(full)
            fatalError("A reply arrived for a replaced credential")
        } catch is CancellationError {}
        precondition(Fixture.posts == before + 1 && state() == .unchecked)
        precondition(configuration.connection.finishedAt == nil)
        print("PASS  Replacing a token during chat discards the previous session's reply")

        Fixture.beforeContextReturns = { try! configuration.clear() }
        do {
            _ = try await send(full)
            fatalError("Former session sent a question")
        } catch is CancellationError {}
        precondition(Fixture.posts == before + 1 && state() == .demo && configuration.workspaceTitle == "Personal")
        precondition(configuration.connection.finishedAt == nil && configuration.connection.method == nil)
        print("PASS  Clearing during preflight drops the former session and prevents a chat post")
    }
}
