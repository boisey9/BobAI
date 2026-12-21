import Foundation

/// Last observed access for one saved server, credential and workspace.
/// No tokens, conversation contents or network timers belong here.
struct WorkspaceConnection {
    enum Check { case workspace, reply }

    enum State: Equatable {
        case demo, unchecked, checking, connected, partial, noDetails, recheck
        case disconnected, denied, invalid, failed

        var label: String {
            switch self {
            case .demo: return "Demo mode"
            case .unchecked: return "Connection not checked"
            case .checking: return "Checking BobCore…"
            case .connected: return "BobCore connected"
            case .partial: return "BobCore connected · Partial context"
            case .noDetails: return "Reply received · Sources unverified"
            case .recheck: return "Check again for current status"
            case .disconnected: return "BobCore unreachable"
            case .denied: return "Access denied"
            case .invalid: return "Workspace unverified"
            case .failed: return "BobCore request failed"
            }
        }
    }

    // This display window measures time since a response, never the age of the records.
    static let displayWindow: TimeInterval = 300
    let sessionID = UUID()
    private var attempt: UUID?
    private var result: State = .unchecked
    private(set) var method: Check?
    private(set) var finishedAt: Date?

    mutating func begin(_ method: Check) -> UUID {
        let id = UUID()
        attempt = id
        self.method = method
        finishedAt = nil
        result = .checking
        return id
    }

    mutating func finish(_ id: UUID, with state: State, at date: Date = Date()) {
        guard attempt == id else { return }
        attempt = nil
        result = state
        finishedAt = date
    }

    func state(configured: Bool, at date: Date = Date()) -> State {
        guard configured else { return .demo }
        if let finishedAt, [.connected, .partial, .noDetails].contains(result) {
            let age = date.timeIntervalSince(finishedAt)
            if age < 0 || age >= Self.displayWindow { return .recheck }
        }
        return result
    }
}
