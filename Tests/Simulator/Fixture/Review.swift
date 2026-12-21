import SwiftUI

// A separate build target. No network, keychain, speech framework or device input.
@main
struct Review: App {
    @StateObject private var configuration = BobCoreConfiguration()
    var body: some Scene { WindowGroup { HomeView(configuration: configuration) } }
}
@MainActor
final class BobCoreConfiguration: ObservableObject {
    let workspaceTitle = "Local example"
    let isConfigured = true
    @Published var connection = WorkspaceConnection()
}

struct CoreSettingsView: View {
    let configuration: BobCoreConfiguration
    var body: some View { Text("Offline example") }
}
struct BobControlCenterView: View {
    let configuration: BobCoreConfiguration
    var body: some View { Text("Offline example") }
}
struct BobCoreClient {
    let configuration: BobCoreConfiguration
    func checkWorkspace() async throws { preconditionFailure("No network in this target") }
}
@MainActor protocol BobServiceProtocol {
    func reply(to messages: [ConversationMessage]) async throws -> ConversationMessage
}

@MainActor
struct BobServiceRouter: BobServiceProtocol {
    let configuration: BobCoreConfiguration

    func reply(to messages: [ConversationMessage]) async throws -> ConversationMessage {
        let first = messages.count == 1
        let original = "**Two turns** passed. The device used to sign in is still **unknown**."
        if first { precondition(messages.first?.role == .user) }
        else { precondition(messages.count == 3 && messages[1].text == original) }
        let id = configuration.connection.begin(.reply)
        let rows = Dictionary(uniqueKeysWithValues: ["decisions","tasks","handoffs","events","memories"].map { key -> (String,[String:Any]) in
            (key, ["status":"available","truncated":key == "events","checkedAt":"2026-12-21T17:00:00.123Z","latestChangeAt":"2026-12-20T17:05:22Z"])
        })
        let payload: [String: Any] = ["sources":rows, "revision":String(repeating:first ? "ab12cd34" : "ef56ab78",count:8), "partial":true, "projectKey":"local-example"]
        let snapshot = try JSONDecoder().decode(ReplyContext.self, from: JSONSerialization.data(withJSONObject: payload))
        configuration.connection.finish(id, with:.partial)
        return ConversationMessage(role: .assistant,
           text: first ? original : "The sign-in was confirmed. I **can’t tell** which device was used.",
           origin: .bobCore(snapshot))
    }
}
@MainActor
final class SpeechRecognizer {
    private var reply: ((String, Bool) -> Void)?
    func requestPermissions() async -> Bool { true }
    func startListening(onResult: @escaping @MainActor (String, Bool) -> Void,
                        onError: @escaping @MainActor (String) -> Void) throws {
        reply = onResult
        // Match a recognizer that reports partial input promptly, even on a slow UI runner.
        // Capture still finishes only when the user taps B again.
        Task { @MainActor [weak self] in
            await Task.yield()
            self?.reply?("Which device", false)
        }
    }
    func finishListening() { reply?("Which device was it?", true) }
    func cancel() { reply = nil }
    func hasPause(at: TimeInterval) -> Bool { false }
}
@MainActor
final class SpeechSynthesizer {
    var onSpeakingChanged: ((Bool) -> Void)?
    var onSpeakingFinished: (() -> Void)?
    var onPlaybackError: ((String) -> Void)?
    func speak(_ text: String) {
        precondition(!text.contains("**"))
        onSpeakingChanged?(true)
    }
    func stop() -> Bool { onSpeakingChanged?(false); return true }
}
