import Foundation

@MainActor
final class ConversationViewModel: ObservableObject {
    enum VoicePhase { case idle, preparing, listening, finishing }

    @Published private(set) var messages: [ConversationMessage] = []
    @Published var draft = ""
    @Published private(set) var isThinking = false
    @Published private(set) var isSpeaking = false
    @Published private(set) var isComplete = false
    @Published var errorMessage: String?
    @Published private(set) var voicePhase: VoicePhase = .idle
    @Published private(set) var transcript = ""
    @Published private(set) var voiceDenied = false

    let speech = SpeechRecognizer()
    private var conversationSession: UUID
    private let configuration: BobCoreConfiguration
    private let bobService: BobServiceProtocol
    private let speechSynthesizer = SpeechSynthesizer()
    private var completionTask: Task<Void, Never>?
    private var voiceTimer: Task<Void, Never>?
    private var turn: UUID?
    private var playbackGeneration = UUID()
    private var backgrounded = false
    private var started: TimeInterval = 0
    private var lastChange: TimeInterval = 0
    private var stopped: TimeInterval = 0
    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    init(configuration: BobCoreConfiguration) {
        self.configuration = configuration
        conversationSession = configuration.connection.sessionID
        bobService = BobServiceRouter(configuration: configuration)

        speechSynthesizer.onSpeakingChanged = { [weak self] isSpeaking in
            self?.isSpeaking = isSpeaking
            if isSpeaking { self?.resetCompletion() }
        }
        speechSynthesizer.onSpeakingFinished = { [weak self] in
            self?.showCompletionBriefly()
        }
        speechSynthesizer.onPlaybackError = { [weak self] message in
            self?.errorMessage = message
        }
    }

    func resetForWorkspace() {
        conversationSession = configuration.connection.sessionID
        cancelVoice()
        draft = ""
        errorMessage = nil
        isThinking = false
        messages.removeAll()
    }

    func toggleListening() async {
        guard !backgrounded, !isThinking, conversationSession == configuration.connection.sessionID else { return }
        switch voicePhase {
        case .preparing, .finishing: return
        case .listening:
            finishCapture()
            return
        case .idle: break
        }

        // Stop even a queued utterance whose start callback has not arrived.
        guard relinquishAudio() else {
            errorMessage = "Playback did not stop cleanly. Tap the Core to try again."
            return
        }
        let id = UUID()
        turn = id
        voicePhase = .preparing
        errorMessage = nil
        let allowed = await speech.requestPermissions()
        guard turn == id else { return }
        guard current(id), !isThinking, !Task.isCancelled else {
            clearCapture()
            return
        }
        voiceDenied = !allowed
        guard allowed else {
            failCapture("Allow Microphone and Speech Recognition for BobAI in Settings, or type your question.")
            return
        }

        do {
            try speech.startListening(
                onResult: { [weak self] text, final in
                    self?.receive(text, final: final, for: id)
                },
                onError: { [weak self] message in
                    guard let self, self.current(id) else { return }
                    self.failCapture(message)
                }
            )
        } catch {
            failCapture(error.localizedDescription)
            return
        }

        guard current(id) else { return }
        started = now
        lastChange = started
        voicePhase = .listening
        voiceTimer = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(150)) } catch { return }
                guard let self, self.current(id) else { return }
                self.pollVoice(at: self.now)
            }
        }
    }

    private func current(_ id: UUID) -> Bool {
        turn == id && !backgrounded && configuration.connection.sessionID == conversationSession
    }

    func pollVoice(at time: TimeInterval) {
        guard let turn, current(turn) else { return }
        switch voicePhase {
        case .listening:
            if transcript.isEmpty && time - started >= 12 {
                failCapture("I couldn’t hear a question. Check the microphone and tap the Core to retry.")
            } else if time - started >= 55 {
                failCapture("The recording reached its time limit.")
            } else if !transcript.isEmpty, time - lastChange >= VoicePauseMeter.pause, speech.hasPause(at: time) {
                finishCapture()
            }
        case .finishing:
            if time - stopped >= 2 { failCapture("Speech recognition did not finish in time.") }
        case .preparing, .idle: break
        }
    }

    private func finishCapture() {
        guard voicePhase == .listening else { return }
        voicePhase = .finishing
        stopped = now
        speech.finishListening()
    }

    private func receive(_ text: String, final: Bool, for id: UUID) {
        guard current(id), voicePhase == .listening || voicePhase == .finishing else { return }
        let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned != transcript, !cleaned.isEmpty {
            transcript = cleaned
            lastChange = now
        }
        guard final else { return }
        guard voicePhase == .finishing, !cleaned.isEmpty else {
            failCapture("Recognition ended before Bob could confirm the question.")
            return
        }

        // Invalidate the recognition callbacks now, keeping the turn cancellable until send.
        let pending = UUID()
        turn = pending
        voiceTimer?.cancel()
        speech.cancel()
        Task { @MainActor [weak self] in
            guard let self, self.current(pending), self.voicePhase == .finishing else { return }
            self.clearCapture()
            await self.send(input: cleaned, typed: false)
        }
    }

    private func clearCapture() {
        turn = nil
        voiceTimer?.cancel()
        voiceTimer = nil
        speech.cancel()
        transcript = ""
        voicePhase = .idle
    }

    private func failCapture(_ message: String) {
        let partial = transcript
        clearCapture()
        if !partial.isEmpty && draft.isEmpty {
            draft = partial
            errorMessage = message + " Nothing was sent. Review the text below before sending."
        } else {
            errorMessage = message + " Nothing was sent."
        }
    }

    func cancelVoice() {
        _ = relinquishAudio()
    }

    private func relinquishAudio() -> Bool {
        clearCapture()
        playbackGeneration = UUID()
        resetCompletion()
        return speechSynthesizer.stop()
    }

    func handleAudioInterruption() {
        if voicePhase != .idle { failCapture("Voice input was interrupted.") }
        cancelVoice()
    }

    func setBackgrounded(_ value: Bool) {
        backgrounded = value
        if value { handleAudioInterruption() }
    }

    func setInactive() {
        // Permission prompts can briefly cover Home. Never start capture while covered.
        backgrounded = true
        if voicePhase != .preparing { handleAudioInterruption() }
    }

    func sendDraft() async {
        await send(input: draft, typed: true)
    }

    // A tap on the keyboard is also an interruption. Silence a reply that's
    // still in flight, but never erase a typed draft or start the microphone.
    func beginTyping() {
        if isThinking || isSpeaking || voicePhase != .idle || isComplete {
            cancelVoice()
        }
    }

    // The API accepts 20 messages. Include only whole, answered exchanges
    // preceding this question. Never resubmit a previous failed question.
    private func history(endingWith question: ConversationMessage) -> [ConversationMessage] {
        var reversed = [question]
        for index in messages.indices.reversed() where messages[index].role == .assistant && index > 0 {
            guard messages[index - 1].role == .user else { continue }
            // Never skip the last topic and reconnect a pronoun to an older one.
            guard messages[index].fitsInChat && messages[index - 1].fitsInChat else { break }
            reversed.append(messages[index])
            reversed.append(messages[index - 1])
            if reversed.count == 19 { break }
        }
        return reversed.reversed()
    }

    private func send(input rawInput: String, typed: Bool) async {
        let input = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let session = conversationSession
        guard !backgrounded, !input.isEmpty, !isThinking, session == configuration.connection.sessionID else { return }
        guard input.utf16.count <= ConversationMessage.chatLimit else {
            if !typed && draft.isEmpty { draft = input }
            errorMessage = "That question is too long. Please shorten it or ask in parts. Nothing was sent."
            return
        }

        cancelVoice()
        let playback = playbackGeneration
        if typed { draft = "" }
        errorMessage = nil
        let question = ConversationMessage(role: .user, text: input)
        let request = history(endingWith: question)
        messages.append(question)
        isThinking = true
        defer {
            if session == conversationSession { isThinking = false }
        }
        do {
            let reply = try await bobService.reply(to: request)
            guard session == configuration.connection.sessionID else { return }
            messages.append(reply)
            guard !backgrounded, playback == playbackGeneration else { return }
            speechSynthesizer.speak(reply.presentedText)
        } catch {
            if session == configuration.connection.sessionID { errorMessage = error.localizedDescription }
        }
    }

    private func resetCompletion() {
        completionTask?.cancel()
        completionTask = nil
        isComplete = false
    }

    private func showCompletionBriefly() {
        resetCompletion()
        isComplete = true
        completionTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 900_000_000)
            guard !Task.isCancelled else { return }
            self?.isComplete = false
        }
    }
}
