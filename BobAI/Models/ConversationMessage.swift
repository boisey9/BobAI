import Foundation

struct ConversationMessage: Identifiable, Equatable {
    // Core/src/contracts.ts uses JavaScript string length (UTF-16 code units).
    static let chatLimit = 4_000
    var fitsInChat: Bool { text.utf16.count <= Self.chatLimit }

    enum Role: String {
        case user
        case assistant
    }

    enum Origin: Equatable {
        case local
        // A live memory reply can legitimately omit shared context.
        case bobCore(ReplyContext?)
    }

    let id: UUID
    let role: Role
    let text: String
    // Keep the server's words intact for history. All user-facing channels
    // share the same rendering, including VoiceOver and spoken playback.
    let presentedText: String
    let createdAt: Date
    let origin: Origin

    init(
        id: UUID = UUID(),
        role: Role,
        text: String,
        createdAt: Date = Date(),
        origin: Origin = .local
    ) {
        self.id = id
        self.role = role
        self.text = text
        self.presentedText = role == .assistant ? ReplyPresentation.plainText(text) : text
        self.createdAt = createdAt
        self.origin = origin
    }
}
