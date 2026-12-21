// Offline macOS harness. Link the production view model and pause meter only.
// Capture, permissions, playback and the BobCore service are all in-memory doubles.
import Foundation

@MainActor
final class BobCoreConfiguration {
    var connection = WorkspaceConnection()
    var isConfigured = true
    var workspaceTitle = "Test"
    var requests: [[ConversationMessage]] = []
    var beforeReply: (() -> Void)?
    var response: String?
    var simulateFailure = false
}

@MainActor
protocol BobServiceProtocol {
    func reply(to messages: [ConversationMessage]) async throws -> ConversationMessage
}

@MainActor
final class BobServiceRouter: BobServiceProtocol {
    private let configuration: BobCoreConfiguration

    init(configuration: BobCoreConfiguration) {
        self.configuration = configuration
    }

    func reply(to messages: [ConversationMessage]) async throws -> ConversationMessage {
        configuration.requests.append(messages)
        await Task.yield()
        configuration.beforeReply?()
        if configuration.simulateFailure { throw URLError(.notConnectedToInternet) }
        return ConversationMessage(role: .assistant, text: configuration.response ?? "Reply \(configuration.requests.count)",
                                   origin: .bobCore(nil))
    }
}

@MainActor
final class SpeechRecognizer {
    // Keep old callbacks callable to model queued results after cancellation.
    struct Callbacks {
        let result: @MainActor (String, Bool) -> Void
        let error: @MainActor (String) -> Void
    }

    var granted = true
    var preparing: (() async -> Void)?
    var failToStart = false
    var pause = false
    private(set) var permissions = 0
    private(set) var starts = 0
    private(set) var finishes = 0
    private(set) var capturing = false
    private(set) var callbacks: Callbacks!

    func requestPermissions() async -> Bool {
        permissions += 1
        let hook = preparing
        preparing = nil
        await hook?()
        return granted
    }

    func startListening(onResult: @escaping @MainActor (String, Bool) -> Void,
                        onError: @escaping @MainActor (String) -> Void) throws {
        precondition(!capturing, "Capture started twice")
        starts += 1
        if failToStart { throw NSError(domain: "Test input unavailable", code: 1) }
        capturing = true
        pause = false
        callbacks = Callbacks(result: onResult, error: onError)
    }

    func finishListening() {
        finishes += 1
        capturing = false
    }

    func cancel() { capturing = false }
    func hasPause(at: TimeInterval) -> Bool { pause }
}

@MainActor
final class SpeechSynthesizer {
    var onSpeakingChanged: ((Bool) -> Void)?
    var onSpeakingFinished: (() -> Void)?
    var onPlaybackError: ((String) -> Void)?
    static var spoken: [String] = []
    static var stopSucceeds = true
    private var speaking = false

    func speak(_ text: String) {
        Self.spoken.append(text)
        speaking = true
        onSpeakingChanged?(true)
    }

    func stop() -> Bool {
        guard speaking else { return true }
        speaking = false
        onSpeakingChanged?(false)
        return Self.stopSucceeds
    }
}

@main
@MainActor
private struct VoiceConversationTests {
    static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    static func check(_ condition: Bool, _ explanation: String, line: Int = #line) {
        guard condition else {
            print("FAIL  VoiceConversationTests.swift:\(line) \(explanation)")
            exit(1)
        }
    }

    static func eventually(_ condition: () -> Bool, line: Int = #line) async {
        let deadline = now + 2
        while !condition(), now < deadline { await Task.yield() }
        check(condition(), "Expected callback did not complete", line: line)
    }

    static func permissionAndStartup() async {
        let config = BobCoreConfiguration()
        let vm = ConversationViewModel(configuration: config)
        let input = vm.speech
        input.granted = false
        await vm.toggleListening()
        check(vm.voiceDenied && vm.voicePhase == .idle && vm.errorMessage != nil && input.starts == 0,
              "Denied microphone access")
        input.granted = true
        input.failToStart = true
        await vm.toggleListening()
        check(vm.voicePhase == .idle && vm.errorMessage != nil && !input.capturing, "Startup error")
        input.failToStart = false
        let count = input.permissions
        input.preparing = {
            check(vm.voicePhase == .preparing, "Show pending permissions")
            await vm.toggleListening()
        }
        await vm.toggleListening()
        check(!vm.voiceDenied && input.permissions == count + 1 && input.starts == 2 && input.capturing,
              "Ignore duplicate tap")
        vm.cancelVoice()
        input.preparing = { vm.cancelVoice() }
        await vm.toggleListening()
        check(vm.voicePhase == .idle && !input.capturing && config.requests.isEmpty, "Late permission grant")
        input.preparing = { vm.setInactive() }
        await vm.toggleListening()
        check(vm.voicePhase == .idle && !input.capturing && input.starts == 2, "Inactive permission grant")
        vm.setBackgrounded(false)
        check(!input.capturing, "No implicit restart on reactivation")
        print("PASS  Permission denial, startup recovery, duplicate taps and late grants")
    }

    static func conversation() async {
        let config = BobCoreConfiguration()
        let vm = ConversationViewModel(configuration: config)
        let input = vm.speech
        await vm.toggleListening()
        let first = input.callbacks!
        vm.draft = "Text in progress"
        first.result("Where did we leave", false)
        check(vm.voicePhase == .listening && vm.transcript == "Where did we leave", "Live partial")
        vm.pollVoice(at: now + 4)
        check(input.capturing && input.finishes == 0 && config.requests.isEmpty, "Text stability is not silence")
        await vm.toggleListening()
        check(vm.voicePhase == .finishing && !input.capturing && input.finishes == 1, "Manual end of input")
        check(config.requests.isEmpty, "Do not submit partial text")
        let corrected = "Where did we leave off?"
        first.result(corrected, true)
        first.result(corrected, true)
        first.error("Stale cancellation")
        await eventually { vm.isSpeaking }
        check(vm.draft == "Text in progress" && vm.errorMessage == nil, "Voice keeps a typed draft intact")
        check(vm.voicePhase == .idle && config.requests.count == 1, "One submission for a corrected final")
        check(config.requests[0].last?.text == corrected && vm.messages.last?.text == "Reply 1", "Corrected conversation")
        check(SpeechSynthesizer.spoken == ["Reply 1"], "Only the answer should be spoken")

        await vm.toggleListening()
        check(input.capturing && !vm.isSpeaking, "Interrupt playback and capture the next question")
        let second = input.callbacks!
        let followUp = "What's still open on that?"
        second.result(followUp, false)
        first.result("Late first turn", true)
        first.error("Late error")
        check(vm.transcript == followUp && input.capturing && vm.errorMessage == nil, "Ignore stale callbacks")
        input.pause = true
        vm.pollVoice(at: now + 1)
        check(input.capturing && input.finishes == 1, "Allow a recent transcript update to settle")
        vm.pollVoice(at: now + 3)
        check(vm.voicePhase == .finishing && input.finishes == 2, "Pause requests finalization")
        second.result(followUp, true)
        await eventually { config.requests.count == 2 && vm.isSpeaking }
        check(config.requests[1].suffix(3).map(\.text) == [corrected, "Reply 1", followUp], "Follow-up history")
        check(SpeechSynthesizer.spoken == ["Reply 1", "Reply 2"], "One spoken reply per turn")
        SpeechSynthesizer.stopSucceeds = false
        await vm.toggleListening()
        SpeechSynthesizer.stopSucceeds = true
        check(!input.capturing && vm.errorMessage != nil && input.starts == 2, "Do not record after a failed stop")
        print("PASS  Partial text, manual finish, corrected final, interrupted playback and contextual follow-up")
    }

    static func recognitionFailure() async {
        let config = BobCoreConfiguration()
        let vm = ConversationViewModel(configuration: config)
        let input = vm.speech
        await vm.toggleListening()
        input.callbacks.result("Half a question", false)
        input.callbacks.error("Recording interrupted")
        check(vm.errorMessage != nil && vm.voicePhase == .idle && !input.capturing, "Report recognition errors")
        check(config.requests.isEmpty, "Never send an error")

        vm.draft = ""
        await vm.toggleListening()
        let partial = "Unfinished thought"
        let turn = input.callbacks!
        turn.result(partial, false)
        await vm.toggleListening()
        vm.pollVoice(at: now + 1)
        check(vm.voicePhase == .finishing && vm.draft.isEmpty, "Allow time for a corrected final")
        vm.pollVoice(at: now + 2.1)
        check(vm.voicePhase == .idle && vm.draft == partial && vm.errorMessage != nil, "Recover the timed-out partial")
        turn.result("Unwanted late result", true)
        await Task.yield()
        check(config.requests.isEmpty && vm.draft == partial, "No automatic send after timeout")
        vm.draft = "Edited follow-up"
        await vm.sendDraft()
        check(config.requests.count == 1 && config.requests.first?.last?.text == "Edited follow-up",
              "Submit only the explicitly edited text")
        print("PASS  Recognition errors, unsent timeout recovery and explicit typed submission")
    }

    static func captureLimits() async {
        let config = BobCoreConfiguration()
        let vm = ConversationViewModel(configuration: config)
        let input = vm.speech
        await vm.toggleListening()
        vm.pollVoice(at: now + 11)
        check(input.capturing, "Do not stop before the initial timeout")
        vm.pollVoice(at: now + 12.1)
        check(!input.capturing && vm.errorMessage != nil && vm.draft.isEmpty, "No speech timeout")
        await vm.toggleListening()
        input.callbacks.result("Too early", true)
        check(vm.voicePhase == .idle && vm.draft == "Too early", "Unrequested final is held for review")
        vm.draft = "Saved typing"
        await vm.toggleListening()
        input.callbacks.result("Long question", false)
        vm.pollVoice(at: now + 54)
        check(input.capturing, "Do not stop ongoing speech")
        vm.pollVoice(at: now + 55.1)
        check(vm.voicePhase == .idle && vm.draft == "Saved typing" && config.requests.isEmpty,
              "Overall timeout keeps existing typed draft")
        print("PASS  Initial silence, premature recognition final and total input limit")
    }

    static func interruptions() async {
        let config = BobCoreConfiguration()
        let vm = ConversationViewModel(configuration: config)
        let input = vm.speech
        let stops: [() -> Void] = [
            { vm.cancelVoice() },
            { vm.handleAudioInterruption() },
            { vm.setBackgrounded(true) },
            { config.connection = WorkspaceConnection(); vm.resetForWorkspace() }
        ]
        for stop in stops {
            await vm.toggleListening()
            check(vm.voicePhase == .listening, "Must be able to restart after an interruption")
            let turn = input.callbacks!
            turn.result("Do not send", false)
            stop()
            turn.result("Already cancelled", true)
            turn.error("Late failure")
            vm.pollVoice(at: now + 10)
            vm.setBackgrounded(false)
            await Task.yield()
            check(!input.capturing && vm.voicePhase == .idle && config.requests.isEmpty, "Abort pending voice")
        }
        check(vm.draft.isEmpty && vm.messages.isEmpty, "Workspace clears pending text and old replies")
        await vm.toggleListening()
        input.callbacks.result("Wait for final", false)
        await vm.toggleListening()
        vm.cancelVoice()
        input.callbacks.result("Cancelled while finishing", true)
        await Task.yield()
        check(vm.voicePhase == .idle && config.requests.isEmpty, "Cancel finalization")
        await vm.toggleListening()
        await vm.toggleListening()
        input.callbacks.result("Cancel before dispatch", true)
        vm.cancelVoice()
        await Task.yield()
        check(vm.voicePhase == .idle && config.requests.isEmpty, "Cancel queued final before send")
        await vm.toggleListening()
        let oldWorkspace = input.callbacks!
        oldWorkspace.result("Old workspace", false)
        await vm.toggleListening()
        config.connection = WorkspaceConnection()
        oldWorkspace.result("Stale permission", true)
        await Task.yield()
        check(config.requests.isEmpty, "Reject stale final even before the UI delivers its workspace reset")
        vm.resetForWorkspace()
        print("PASS  Cancel, interruption, background, workspace reset and restart")
    }

    static func inFlightReply() async {
        let config = BobCoreConfiguration()
        let vm = ConversationViewModel(configuration: config)
        let baseline = SpeechSynthesizer.spoken.count
        config.beforeReply = { vm.setBackgrounded(true) }
        vm.draft = "Do not play while backgrounded"
        await vm.sendDraft()
        check(config.requests.count == 1 && !vm.isSpeaking && SpeechSynthesizer.spoken.count == baseline,
              "A late response in the background cannot start playback")
        vm.setBackgrounded(false)
        config.beforeReply = {
            vm.setBackgrounded(true)
            vm.setBackgrounded(false)
        }
        vm.draft = "Keep a late answer silent"
        await vm.sendDraft()
        check(vm.messages.last?.text == "Reply 2" && SpeechSynthesizer.spoken.count == baseline,
              "A late reply in the same workspace stays visible without resuming playback")
        config.beforeReply = {
            config.connection = WorkspaceConnection()
            vm.resetForWorkspace()
        }
        vm.draft = "Previous workspace"
        await vm.sendDraft()
        config.beforeReply = nil
        check(config.requests.count == 3 && vm.messages.isEmpty && !vm.isSpeaking,
              "Reject a late response from a previous workspace")
        check(SpeechSynthesizer.spoken.count == baseline, "Never speak a previous workspace's answer")
        print("PASS  Pending replies blocked from playback in the background or a different workspace")
    }

    static func presentationAndHistory() async {
        let config = BobCoreConfiguration()
        let vm = ConversationViewModel(configuration: config)
        check(vm.messages.isEmpty, "No local setup instructions in chat")
        vm.draft = "What is **verified**?"
        config.response = "**Access** was confirmed. The device is **unknown**."
        await vm.sendDraft()
        check(config.requests[0].map(\.text) == ["What is **verified**?"], "Only the question should be sent")
        check(vm.messages.first?.presentedText == "What is **verified**?", "Preserve typed input")
        let expected = "Access was confirmed. The device is unknown."
        check(vm.messages.last?.presentedText == expected && SpeechSynthesizer.spoken.last == expected,
              "Display and speech keep the caveat and omit markup")
        vm.draft = "Tell me more"
        vm.beginTyping()
        check(!vm.isSpeaking && !vm.speech.capturing && vm.draft == "Tell me more", "Interrupt with typing")
        let spoken = SpeechSynthesizer.spoken.count
        config.beforeReply = { vm.beginTyping() }
        await vm.sendDraft()
        check(config.requests[1].map(\.text) == ["What is **verified**?", config.response!, "Tell me more"],
              "Preserve raw context even after stopping playback")
        check(!vm.isSpeaking && SpeechSynthesizer.spoken.count == spoken && vm.messages.count == 4,
              "Keep a late answer visible and quiet when typing")
        config.beforeReply = nil
        config.connection = WorkspaceConnection()
        vm.resetForWorkspace()
        check(vm.messages.isEmpty, "No synthetic reply after switching workspace")
        vm.draft = "New topic"
        await vm.sendDraft()
        check(config.requests.last?.map(\.text) == ["New topic"], "No cross-workspace context")
        vm.cancelVoice()
        print("PASS  One presentation for speech and screen, typed interruption, original history and clean reset")
    }

    static func boundedHistory() async {
        let config = BobCoreConfiguration()
        let vm = ConversationViewModel(configuration: config)
        for i in 1...10 {
            vm.draft = "Question \(i)"
            await vm.sendDraft()
        }
        config.simulateFailure = true
        vm.draft = "Failed question"
        await vm.sendDraft()
        check(vm.errorMessage != nil, "Show failure")
        config.simulateFailure = false
        vm.draft = "Follow-up"
        await vm.sendDraft()
        let sent = config.requests.last!
        check(sent.count == 19 && sent.first?.text == "Question 2" && sent.last?.text == "Follow-up",
              "Nine complete turns and a new question")
        check(sent.dropLast().map(\.text) == (2...10).flatMap { ["Question \($0)", "Reply \($0)"] },
              "No orphan assistant message or repeated failed question")
        check(vm.messages.count == 23 && vm.messages[20].text == "Failed question", "Keep visible history intact")
        let count = config.requests.count
        let oversized = String(repeating: "🌐", count: 2_001)
        vm.draft = oversized
        await vm.sendDraft()
        check(config.requests.count == count && vm.draft == oversized && vm.errorMessage != nil,
              "Hold a question above Core's UTF-16 limit for editing")
        config.response = oversized
        vm.draft = "Detailed explanation"
        await vm.sendDraft()
        check(vm.messages.last?.text == oversized, "Keep the entire long response")
        vm.draft = "New subject"
        config.response = nil
        await vm.sendDraft()
        check(config.requests.last?.map(\.text) == ["New subject"], "A long reply cannot block the next question")
        vm.cancelVoice()
        print("PASS  Long conversations keep complete pairs and never implicitly resend a failed question")
    }

    static func pauseMeter() {
        let meter = VoicePauseMeter()
        var time = 0.0
        func record(_ rms: Float, _ count: Int) {
            for _ in 0..<count {
                time += 0.25
                meter.record(rms: rms, duration: 0.25, at: time)
            }
        }
        record(0, 12)
        check(!meter.hasPause(at: time), "Initial silence cannot submit a turn")
        record(0.01, 1)
        record(0.001, 9)
        check(!meter.hasPause(at: time), "A shorter pause must keep listening")
        record(0.01, 1)
        record(0, 1)
        check(!meter.hasPause(at: time), "Renewed speech resets the quiet period")
        record(0, 9)
        check(meter.hasPause(at: time), "2.5 seconds of quiet after speech")
        check(!meter.hasPause(at: time + 1), "Stalled input is not silence")
        time += 1
        record(0, 12)
        check(!meter.hasPause(at: time), "Do not reuse a previous sound after a route gap")
        record(0.02, 1)
        record(.nan, 1)
        record(0, 12)
        check(!meter.hasPause(at: time), "Ignore invalid input")
        print("PASS  Real pause meter, renewed sound, stalled buffers and missing input")
    }

    static func main() async {
        pauseMeter()
        await permissionAndStartup()
        await conversation()
        await recognitionFailure()
        await captureLimits()
        await interruptions()
        await inFlightReply()
        await presentationAndHistory()
        await boundedHistory()
    }
}
