import Accelerate
import AVFoundation
import Foundation
import Speech

// The tap can finish a callback after the input node starts shutting down.
// Seal the request under the same lock as append, outside any engine operations.
private final class RecognitionInput: @unchecked Sendable {
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private let lock = NSLock()

    init(_ request: SFSpeechAudioBufferRecognitionRequest) { self.request = request }

    func append(_ buffer: AVAudioPCMBuffer) {
        lock.withLock { request?.append(buffer) }
    }

    func close() {
        let ended = lock.withLock {
            defer { request = nil }
            return request
        }
        ended?.endAudio()
    }
}

@MainActor
final class SpeechRecognizer {
    enum SpeechError: LocalizedError {
        case unavailable, noInput, startup

        var errorDescription: String? {
            switch self {
            case .unavailable:
                return "Speech recognition is unavailable. Check your connection or type your question."
            case .noInput:
                return "No working microphone was found. Check your audio input, then tap the Core to retry."
            case .startup:
                return "The microphone could not start. Close any active call or recording and try again. You can still type."
            }
        }
    }

    private var recognizer: SFSpeechRecognizer?
    private var engine: AVAudioEngine?
    private var stream: RecognitionInput?
    private var recognition: SFSpeechRecognitionTask?
    private var captureID: UUID?
    private var meter: VoicePauseMeter?
    private var engineObserver: NSObjectProtocol?
    private var ownsSession = false
    private var tappedNode: AVAudioInputNode?

    func requestPermissions() async -> Bool {
        let intent = UUID()
        captureID = intent
        var status = SFSpeechRecognizer.authorizationStatus()
        if status == .notDetermined {
            status = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
            }
        }
        guard captureID == intent, status == .authorized, !Task.isCancelled else { return false }
        return await withCheckedContinuation { continuation in
            AVAudioApplication.requestRecordPermission { continuation.resume(returning: $0) }
        }
    }

    func startListening(
        onResult: @escaping @MainActor (String, Bool) -> Void,
        onError: @escaping @MainActor (String) -> Void
    ) throws {
        cancel()
        recognizer = SFSpeechRecognizer(locale: Locale.current)
        guard let recognizer, recognizer.isAvailable else { throw SpeechError.unavailable }
        let id = UUID()
        captureID = id
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.record, mode: .measurement, options: [])
            try session.setActive(true)
            ownsSession = true
            guard session.isInputAvailable else { throw SpeechError.noInput }
            let engine = AVAudioEngine()
            self.engine = engine
            let input = engine.inputNode
            let hardware = input.inputFormat(forBus: 0)
            guard hardware.sampleRate.isFinite, hardware.sampleRate > 0, hardware.channelCount > 0 else {
                throw SpeechError.noInput
            }
            let format = input.outputFormat(forBus: 0)
            // Request 125 ms at the current route's rate. Measure actual buffer lengths.
            guard format.channelCount > 0, format.sampleRate.isFinite,
                  let frames = AVAudioFrameCount(exactly: (format.sampleRate / 8).rounded()), frames > 0 else {
                throw SpeechError.noInput
            }

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            let stream = RecognitionInput(request)
            self.stream = stream
            let meter = VoicePauseMeter()
            self.meter = meter
            input.installTap(onBus: 0, bufferSize: frames, format: nil,
                             block: Self.inputTap(stream: stream, meter: meter))
            tappedNode = input
            engine.prepare()
            try engine.start()

            engineObserver = NotificationCenter.default.addObserver(
                forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
            ) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.captureID == id, self.engine?.isRunning == false else { return }
                    onError("The microphone changed. Check your input and tap the Core to retry.")
                }
            }
            recognition = recognizer.recognitionTask(with: request) { [weak self] result, error in
                let text = result?.bestTranscription.formattedString
                let final = result?.isFinal == true
                let failed = error != nil
                Task { @MainActor in
                    guard let self, self.captureID == id else { return }
                    if failed {
                        onError("Speech recognition stopped. Check your connection and try again.")
                    } else if let text {
                        onResult(text, final)
                    }
                }
            }
        } catch {
            cancel()
            throw (error as? SpeechError) ?? SpeechError.startup
        }
    }

    // The audio callback runs outside the main actor. No UI work or retained audio.
    nonisolated private static func inputTap(
        stream: RecognitionInput, meter: VoicePauseMeter
    ) -> AVAudioNodeTapBlock {
        { buffer, _ in
            stream.append(buffer)
            guard let channels = buffer.floatChannelData, buffer.frameLength > 0,
                  buffer.format.channelCount > 0, buffer.format.sampleRate.isFinite,
                  buffer.format.sampleRate > 0 else { return }
            var level: Float = 0
            for index in 0..<Int(buffer.format.channelCount) {
                var rms: Float = 0
                vDSP_rmsqv(channels[index], vDSP_Stride(buffer.stride), &rms, vDSP_Length(buffer.frameLength))
                if !rms.isFinite {
                    level = rms
                    break
                }
                level = max(level, rms)
            }
            meter.record(rms: level, duration: Double(buffer.frameLength) / buffer.format.sampleRate,
                         at: ProcessInfo.processInfo.systemUptime)
        }
    }

    func hasPause(at time: TimeInterval) -> Bool {
        meter?.hasPause(at: time) == true
    }

    func finishListening() {
        // Stop hardware immediately but let Speech finish the already accepted audio.
        releaseMicrophone()
        recognition?.finish()
    }

    func cancel() {
        captureID = nil
        releaseMicrophone()
        recognition?.cancel()
        recognition = nil
        recognizer = nil
    }

    private func releaseMicrophone() {
        if let engineObserver { NotificationCenter.default.removeObserver(engineObserver) }
        engineObserver = nil
        engine?.stop()
        tappedNode?.removeTap(onBus: 0)
        tappedNode = nil
        stream?.close()
        stream = nil
        engine = nil
        meter = nil
        if ownsSession {
            ownsSession = false
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }
}
