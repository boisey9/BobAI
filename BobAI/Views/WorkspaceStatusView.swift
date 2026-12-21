import SwiftUI

/// Always describes the saved selection, never the text being edited in Settings.
struct WorkspaceStatusView: View {
    @ObservedObject var configuration: BobCoreConfiguration
    var openSettings: (() -> Void)? = nil

    var body: some View {
        // Refresh the display locally. Only the Check button makes a request.
        TimelineView(.periodic(from: .now, by: 15)) { _ in
            let state = configuration.connection.state(configured: configuration.isConfigured)
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Workspace · \(configuration.workspaceTitle)")
                        .font(.subheadline.weight(.semibold))
                        .fixedSize(horizontal: false, vertical: true)
                    Label(state.label, systemImage: icon(for: state))
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(color(for: state))
                    detail(for: state)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
                Spacer(minLength: 0)

                if let openSettings {
                    if state == .demo {
                        Button("Connect", action: openSettings)
                            .frame(minHeight: 44)
                    } else {
                        Button {
                            Task {
                                // The client publishes the outcome on the saved configuration.
                                try? await BobCoreClient(configuration: configuration).checkWorkspace()
                            }
                        } label: {
                            Text("Check").frame(minWidth: 48, minHeight: 44)
                        }
                        .disabled(state == .checking)
                        .accessibilityLabel("Check \(configuration.workspaceTitle) workspace access")
                        .accessibilityHint("BobCore may log the check. No chat message will be sent.")
                    }
                }
            }
            .buttonStyle(.borderless)
            .font(.footnote.weight(.semibold))
            .tint(.cyan)
        }
    }

    @ViewBuilder
    private func detail(for state: WorkspaceConnection.State) -> some View {
        if state == .demo {
            Text("Sample replies only")
        } else if state == .unchecked {
            Text("BobCore may log a workspace check.")
        } else if let date = configuration.connection.finishedAt {
            let recent = state == .connected || state == .partial || state == .noDetails
            let short = openSettings != nil && recent && Calendar.current.isDateInToday(date)
            let time = date.formatted(date: short ? .omitted : .abbreviated, time: .standard)
            let method = configuration.connection.method == .reply
                ? (recent ? "Last reply" : "Chat attempt") : "Workspace check"
            Text("\(method) · \(time)")
        }
    }

    private func icon(for state: WorkspaceConnection.State) -> String {
        switch state {
        case .connected: return "checkmark.circle.fill"
        case .checking, .recheck: return "clock"
        case .unchecked, .demo: return "circle.dashed"
        case .disconnected: return "wifi.slash"
        case .denied: return "lock.fill"
        default: return "exclamationmark.triangle.fill"
        }
    }

    private func color(for state: WorkspaceConnection.State) -> Color {
        switch state {
        case .connected: return .green
        case .partial, .noDetails, .recheck: return .orange
        case .unchecked, .checking, .demo: return .cyan
        default: return .red
        }
    }
}
