import AVFoundation
import SwiftUI

struct HomeView: View {
    @ObservedObject private var configuration: BobCoreConfiguration
    @StateObject private var viewModel: ConversationViewModel
    @State private var isShowingCoreSettings = false
    @State private var isShowingControlCenter = false
    @FocusState private var isComposerFocused: Bool

    init(configuration: BobCoreConfiguration) {
        self.configuration = configuration
        _viewModel = StateObject(
            wrappedValue: ConversationViewModel(
                configuration: configuration
            )
        )
    }

    var body: some View {
        ZStack {
            LinearGradient(
                colors: [
                    Color(red: 0.01, green: 0.02, blue: 0.045),
                    Color(red: 0.025, green: 0.055, blue: 0.105),
                    Color(red: 0.015, green: 0.025, blue: 0.055)
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            .ignoresSafeArea()

            VStack(spacing: 0) {
                header
                    .padding(.horizontal, 20)
                    .padding(.top, 10)
                    .padding(.bottom, 8)

                WorkspaceStatusView(configuration: configuration, openSettings: {
                    viewModel.cancelVoice()
                    isComposerFocused = false
                    isShowingCoreSettings = true
                })
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(Color.cyan.opacity(0.07), in: RoundedRectangle(cornerRadius: 16))
                .padding(.horizontal, 20)

                if isComposerFocused {
                    Button(action: toggleVoice) {
                        Label("Voice input", systemImage: "mic")
                            .font(.footnote.weight(.semibold))
                            .frame(minHeight: 44)
                    }
                    .disabled(voiceButtonDisabled)
                } else if !viewModel.messages.isEmpty {
                    HStack(spacing: 4) {
                        BobCoreView(
                            state: coreState,
                            transcript: viewModel.transcript,
                            isEnabled: !voiceButtonDisabled,
                            compact: true,
                            canFollowUp: viewModel.messages.last.map { $0.role == .assistant && $0.fitsInChat } ?? false,
                            action: toggleVoice
                        )
                        stopControl
                    }
                    .padding(.horizontal, 14)
                } else {
                    BobCoreView(
                        state: coreState,
                        transcript: viewModel.transcript,
                        isEnabled: !voiceButtonDisabled,
                        action: toggleVoice
                    )
                    .padding(.top, 4)
                    .padding(.bottom, 8)
                    stopControl
                }

                conversation

                composer
                    .padding(20)
            }
        }
        .preferredColorScheme(.dark)
        .modifier(VoiceLifecycle(model: viewModel))
        .onAppear {
            #if DEBUG
            print("[BobAI] HomeView appeared")
            #endif
        }
        .onChange(of: configuration.connection.sessionID) { _, _ in
            viewModel.resetForWorkspace()
        }
        .onChange(of: viewModel.isThinking) { _, isThinking in
            if isThinking {
                isComposerFocused = false
            }
        }
        .onChange(of: isComposerFocused) { _, focused in
            if focused { viewModel.beginTyping() }
        }
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") {
                    isComposerFocused = false
                }
            }
        }
        .sheet(isPresented: $isShowingCoreSettings) {
            CoreSettingsView(configuration: configuration)
        }
        .sheet(isPresented: $isShowingControlCenter) {
            BobControlCenterView(configuration: configuration)
        }
        .alert(
            "BobAI",
            isPresented: Binding(
                get: { viewModel.errorMessage != nil },
                set: { if !$0 { viewModel.errorMessage = nil } }
            )
        ) {
            Button("OK", role: .cancel) {
                viewModel.errorMessage = nil
            }
        } message: {
            Text(viewModel.errorMessage ?? "")
        }
    }

    @ViewBuilder
    private var stopControl: some View {
        if viewModel.voicePhase != .idle || viewModel.isSpeaking {
            Button(action: viewModel.cancelVoice) {
                Label(viewModel.isSpeaking ? "Stop" : "Cancel", systemImage: "stop.circle")
                    .font(.footnote.weight(.semibold))
                    .frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel(viewModel.isSpeaking ? "Stop speaking" : "Cancel voice input")
            .tint(.cyan)
        }
    }

    private var voiceButtonDisabled: Bool {
        viewModel.isThinking || viewModel.voicePhase == .preparing || viewModel.voicePhase == .finishing
    }

    private func toggleVoice() {
        isComposerFocused = false
        Task { await viewModel.toggleListening() }
    }

    private var coreState: BobCoreState {
        if viewModel.isThinking { return .thinking }
        switch viewModel.voicePhase {
        case .preparing: return .preparing
        case .listening: return .listening
        case .finishing: return .finishing
        case .idle: break
        }
        if viewModel.isSpeaking { return .speaking }
        if viewModel.isComplete { return .complete }
        return .idle
    }

    private var header: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle()
                    .fill(Color.cyan.opacity(0.12))
                    .frame(width: 42, height: 42)

                Circle()
                    .stroke(Color.cyan.opacity(0.55), lineWidth: 1.2)
                    .frame(width: 31, height: 31)

                Text("B")
                    .font(
                        .system(
                            size: 17,
                            weight: .bold,
                            design: .rounded
                        )
                    )
                    .foregroundStyle(.cyan)
            }

            Text("BOB")
                .font(.headline.weight(.bold))
                .tracking(1.4)

            Spacer()

            StatusPill(state: coreState, voiceDenied: viewModel.voiceDenied)

            Button {
                viewModel.cancelVoice()
                isComposerFocused = false
                isShowingControlCenter = true
            } label: {
                Image(systemName: "waveform.path.ecg")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(.cyan)
                    .frame(width: 34, height: 34)
                    .background(
                        Circle().fill(Color.cyan.opacity(0.09))
                    )
            }
            .accessibilityLabel("Bob Control Center")

            Button {
                viewModel.cancelVoice()
                isComposerFocused = false
                isShowingCoreSettings = true
            } label: {
                Image(systemName: "gearshape.fill")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 34, height: 34)
                    .background(
                        Circle().fill(Color.white.opacity(0.08))
                    )
            }
            .accessibilityLabel("Bob Core Settings")
        }
    }

    private var conversation: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 12) {
                    ForEach(viewModel.messages) { message in
                        MessageBubble(message: message, onOpenSources: viewModel.cancelVoice)
                            .id(message.id)
                    }

                }
                .padding(.horizontal, 20)
                .padding(.vertical, 8)
            }
            .scrollDismissesKeyboard(.interactively)
            .contentShape(Rectangle())
            .onTapGesture {
                isComposerFocused = false
            }
            .onChange(of: viewModel.messages.count) { _, _ in
                guard let last = viewModel.messages.last else {
                    return
                }

                withAnimation {
                    // Read a long answer from the beginning, not the last line.
                    proxy.scrollTo(last.id, anchor: last.role == .assistant ? .top : .bottom)
                }
            }
        }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 10) {
            TextField(
                "Ask Bob anything…",
                text: $viewModel.draft,
                axis: .vertical
            )
            .focused($isComposerFocused)
            .lineLimit(1...4)
            .textFieldStyle(.plain)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .fill(Color.white.opacity(0.075))
                    .overlay(
                        RoundedRectangle(
                            cornerRadius: 18,
                            style: .continuous
                        )
                        .stroke(Color.cyan.opacity(0.08), lineWidth: 1)
                    )
            )
            .submitLabel(.send)
            .onSubmit {
                isComposerFocused = false
                Task { await viewModel.sendDraft() }
            }

            Button {
                isComposerFocused = false
                Task { await viewModel.sendDraft() }
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 44, height: 44)
                    .background(
                        Circle().fill(
                            LinearGradient(
                                colors: [.cyan, .blue],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                    )
            }
            .disabled(
                viewModel.draft.trimmingCharacters(
                    in: .whitespacesAndNewlines
                ).isEmpty || viewModel.isThinking
            )
            .opacity(
                viewModel.draft.trimmingCharacters(
                    in: .whitespacesAndNewlines
                ).isEmpty ? 0.45 : 1
            )
            .accessibilityLabel("Send message")
        }
    }
}

private struct StatusPill: View {
    let state: BobCoreState
    let voiceDenied: Bool

    private var label: String {
        state == .idle ? (voiceDenied ? "Text only" : "Idle") : state.label
    }

    private var indicatorColor: Color {
        switch state {
        case .idle: return voiceDenied ? .yellow : .secondary
        case .preparing, .finishing, .thinking: return .orange
        case .listening: return .cyan
        case .speaking: return .blue
        case .complete: return .green
        }
    }

    var body: some View {
        HStack(spacing: 7) {
            Circle()
                .fill(indicatorColor)
                .frame(width: 8, height: 8)
            Text(label)
                .font(.caption.weight(.semibold))
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 7)
        .background(Capsule().fill(Color.white.opacity(0.08)))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Bob status: \(label)")
    }
}

private struct VoiceLifecycle: ViewModifier {
    let model: ConversationViewModel
    @Environment(\.scenePhase) private var scene

    func body(content: Content) -> some View {
        content
            .onAppear { model.setBackgrounded(scene != .active) }
            .onDisappear { model.setBackgrounded(true) }
            .onChange(of: scene) { _, phase in
                if phase == .inactive {
                    model.setInactive()
                } else {
                    model.setBackgrounded(phase != .active)
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.mediaServicesWereLostNotification)) { _ in
                model.handleAudioInterruption()
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.mediaServicesWereResetNotification)) { _ in
                model.handleAudioInterruption()
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { note in
                if let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                   AVAudioSession.InterruptionType(rawValue: raw) == .began {
                    model.handleAudioInterruption()
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)
                .receive(on: RunLoop.main)) { note in
                guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                      let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
                switch reason {
                case .oldDeviceUnavailable, .newDeviceAvailable, .noSuitableRouteForCategory:
                    model.handleAudioInterruption()
                default: break // Includes our own recording and playback category changes.
                }
            }
    }
}

#Preview {
    HomeView(configuration: BobCoreConfiguration())
}
