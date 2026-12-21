import AVFoundation
import Foundation

@MainActor
final class SpeechSynthesizer: NSObject, AVSpeechSynthesizerDelegate {
    private var synthesizer: AVSpeechSynthesizer?
    private var audioSession: AVAudioSession { .sharedInstance() }
    private var activeUtterance: AVSpeechUtterance?

    var onSpeakingChanged: ((Bool) -> Void)?
    var onSpeakingFinished: (() -> Void)?
    var onPlaybackError: ((String) -> Void)?

    func speak(_ text: String) {
        let spokenText = text.trimmingCharacters(
            in: .whitespacesAndNewlines
        )
        guard !spokenText.isEmpty else { return }

        guard stop() else {
            onPlaybackError?("Playback could not stop. The answer is available in the conversation.")
            return
        }

        do {
            try audioSession.setCategory(
                .playback,
                mode: .voicePrompt,
                options: [
                    .duckOthers,
                    .interruptSpokenAudioAndMixWithOthers
                ]
            )
            try audioSession.setActive(true)
        } catch {
            activeUtterance = nil
            onSpeakingChanged?(false)
            onPlaybackError?(
                "Bob could not start audio playback. Check the iPhone media volume and current audio output, then try again."
            )
            return
        }

        let utterance = AVSpeechUtterance(string: spokenText)
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate
        utterance.volume = 1

        if let preferredLanguage = Locale.preferredLanguages.first,
           let voice = AVSpeechSynthesisVoice(
               language: preferredLanguage
           ) {
            utterance.voice = voice
        }

        let synthesizer = AVSpeechSynthesizer()
        self.synthesizer = synthesizer
        synthesizer.delegate = self
        synthesizer.usesApplicationAudioSession = true
        activeUtterance = utterance
        onSpeakingChanged?(true)
        synthesizer.speak(utterance)
    }

    func stop() -> Bool {
        guard let synthesizer else { return true }
        // Retire this utterance before stopping. A delayed delegate callback
        // must never deactivate the next recording on the shared session.
        activeUtterance = nil
        synthesizer.delegate = nil
        let stopped = synthesizer.stopSpeaking(at: .immediate)
        self.synthesizer = nil
        onSpeakingChanged?(false)
        deactivatePlaybackSession()
        return stopped
    }

    nonisolated func speechSynthesizer(
        _ synthesizer: AVSpeechSynthesizer,
        didStart utterance: AVSpeechUtterance
    ) {
        Task { @MainActor [weak self] in
            guard let self, self.activeUtterance === utterance else {
                return
            }
            self.onSpeakingChanged?(true)
        }
    }

    nonisolated func speechSynthesizer(
        _ synthesizer: AVSpeechSynthesizer,
        didFinish utterance: AVSpeechUtterance
    ) {
        Task { @MainActor [weak self] in
            guard let self, self.activeUtterance === utterance else {
                return
            }

            self.activeUtterance = nil
            self.synthesizer = nil
            self.onSpeakingChanged?(false)
            self.deactivatePlaybackSession()
            self.onSpeakingFinished?()
        }
    }

    nonisolated func speechSynthesizer(
        _ synthesizer: AVSpeechSynthesizer,
        didCancel utterance: AVSpeechUtterance
    ) {
        Task { @MainActor [weak self] in
            guard let self, self.activeUtterance === utterance else {
                return
            }

            self.activeUtterance = nil
            self.synthesizer = nil
            self.onSpeakingChanged?(false)
            self.deactivatePlaybackSession()
        }
    }

    private func deactivatePlaybackSession() {
        try? audioSession.setActive(
            false,
            options: .notifyOthersOnDeactivation
        )
    }
}
