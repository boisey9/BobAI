import Foundation

/// One per capture. Keep timing only, never buffers. A stalled input is not a pause.
final class VoicePauseMeter: @unchecked Sendable {
    static let pause: TimeInterval = 2.5
    private let lock = NSLock()
    private var heardSound = false
    private var quiet: TimeInterval = 0
    private var lastBuffer: TimeInterval?

    func record(rms: Float, duration: TimeInterval, at time: TimeInterval) {
        lock.withLock {
            if let lastBuffer, !(0...0.5).contains(time - lastBuffer) {
                quiet = 0
                heardSound = false
            }
            lastBuffer = time
            guard rms.isFinite, rms >= 0, duration > 0, duration <= 0.5 else {
                quiet = 0
                heardSound = false
                return
            }
            // About -50 dBFS. Background sound errs toward waiting for a tap.
            if rms >= 0.0032 {
                heardSound = true
                quiet = 0
            } else if heardSound {
                quiet += duration
            }
        }
    }

    func hasPause(at time: TimeInterval) -> Bool {
        lock.withLock {
            guard let lastBuffer, (0...0.5).contains(time - lastBuffer) else { return false }
            return heardSound && quiet >= Self.pause
        }
    }
}
