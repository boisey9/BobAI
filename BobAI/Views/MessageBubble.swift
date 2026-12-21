import SwiftUI

struct MessageBubble: View {
    let message: ConversationMessage
    let onOpenSources: () -> Void

    var body: some View {
        HStack {
            if message.role == .user {
                Spacer(minLength: 52)
            }

            VStack(alignment: .leading, spacing: 0) {
                Text(verbatim: message.presentedText)
                    .font(.body)
                    .foregroundStyle(message.role == .user ? Color.white : Color.primary)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .fill(message.role == .user ? Color.blue : Color(.secondarySystemBackground))
                    )
                    .accessibilityLabel(message.role == .user ? "You" : "Bob")
                    .accessibilityValue(message.presentedText)

                if case .bobCore(let context) = message.origin {
                    if !message.fitsInChat {
                        Text("This long reply stays on screen. Please name the topic in your next question.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .padding(8)
                    }
                    ReplySources(context: context, onOpen: onOpenSources)
                }
            }

            if message.role == .assistant {
                Spacer(minLength: 52)
            }
        }
    }
}
