import SwiftUI

struct CoreSettingsView: View {
    private enum TestResult {
        case success(String)
        case failure(String)

        var message: String {
            switch self {
            case .success(let message), .failure(let message):
                return message
            }
        }

        var color: Color {
            switch self {
            case .success:
                return .secondary
            case .failure:
                return .red
            }
        }

        var systemImage: String {
            switch self {
            case .success:
                return "checkmark.circle.fill"
            case .failure:
                return "exclamationmark.triangle.fill"
            }
        }
    }

    @ObservedObject var configuration: BobCoreConfiguration

    @Environment(\.dismiss) private var dismiss
    @State private var serverURL: String
    @State private var workspace: String
    @State private var deviceToken = ""
    @State private var isTesting = false
    @State private var testResult: TestResult?

    private var canSave: Bool {
        !isTesting && !serverURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    init(configuration: BobCoreConfiguration) {
        self.configuration = configuration
        _serverURL = State(initialValue: configuration.baseURLString)
        _workspace = State(initialValue: configuration.projectKey)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Saved selection") {
                    WorkspaceStatusView(configuration: configuration)
                    if let host = URL(string: configuration.baseURLString)?.host {
                        LabeledContent("Server", value: host)
                    }
                }

                Section {
                    TextField(
                        "https://your-bob-core.vercel.app",
                        text: $serverURL
                    )
                    .textInputAutocapitalization(.never)
                    .keyboardType(.URL)
                    .autocorrectionDisabled()

                    SecureField(
                        configuration.hasDeviceToken
                            ? "Stored securely — leave blank to keep"
                            : "Device token",
                        text: $deviceToken
                    )
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                } header: {
                    Text("Connection")
                } footer: {
                    Text(
                        "The AI provider and database credentials stay on Bob Core. This phone stores only the device token in the iOS Keychain."
                    )
                }

                Section {
                    TextField("personal", text: $workspace)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Conversation workspace")
                } footer: {
                    Text("Use personal for your inbox or a project key such as bobai. Changing the workspace, server or token clears this conversation. Changes apply when you save.")
                }

                Section {
                    Button("Save & Check Workspace") {
                        Task { await saveAndTest(liveReply: false) }
                    }
                    .disabled(!canSave)

                    Button("Save & Test Live Reply") {
                        Task { await saveAndTest(liveReply: true) }
                    }
                    .disabled(!canSave)

                    if isTesting { ProgressView("Checking saved settings…") }

                    if let testResult {
                        Label(
                            testResult.message,
                            systemImage: testResult.systemImage
                        )
                        .foregroundStyle(testResult.color)
                    }
                } footer: {
                    Text(
                        "Check Workspace verifies access without a chat message. BobCore may log the check. Test Live Reply sends one message to the AI. Settings stay saved if a test fails."
                    )
                }

                if configuration.isConfigured {
                    Section {
                        Button(
                            "Remove Bob Core Configuration",
                            role: .destructive
                        ) {
                            do {
                                try configuration.clear()
                                serverURL = ""
                                deviceToken = ""
                                workspace = configuration.projectKey
                                testResult = nil
                            } catch {
                                testResult = .failure(
                                    error.localizedDescription
                                )
                            }
                        }
                    }
                }
            }
            .disabled(isTesting)
            .onChange(of: workspace) { if !isTesting { testResult = nil } }
            .onChange(of: serverURL) { if !isTesting { testResult = nil } }
            .onChange(of: deviceToken) { if !isTesting { testResult = nil } }
            .navigationTitle("Bob Core")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") {
                        dismiss()
                    }
                }
            }
        }
    }

    private func saveAndTest(liveReply: Bool) async {
        guard canSave else { return }
        isTesting = true
        testResult = nil

        defer {
            isTesting = false
        }

        do {
            try configuration.save(
                baseURL: serverURL,
                deviceToken: deviceToken,
                projectKey: workspace
            )
            deviceToken = ""
        } catch {
            testResult = .failure(error.localizedDescription)
            return
        }

        let session = configuration.connection.sessionID
        do {
            let client = BobCoreClient(configuration: configuration)
            guard liveReply else {
                try await client.checkWorkspace()
                let result = configuration.connection
                guard session == result.sessionID, result.method == .workspace,
                      let date = result.finishedAt else { return }
                let outcome = result.state(configured: configuration.isConfigured)
                guard outcome == .connected || outcome == .partial else { return }
                let coverage = outcome == .partial ? " · Partial context" : ""
                testResult = .success("Checked \(configuration.workspaceTitle) at \(date.formatted(date: .omitted, time: .standard))\(coverage). No chat sent.")
                return
            }

            let answer = try await client.probe()
            guard session == configuration.connection.sessionID else { return }
            let time = Date().formatted(date: .omitted, time: .standard)
            // Status access is independent of chat permission.
            let status = try? await client.status()
            guard session == configuration.connection.sessionID else { return }
            var summary = "Test reply at \(time) · \(configuration.workspaceTitle)\n\(answer.prefix(80))"
            if let status {
                let provider = status.provider?.uppercased() ?? "AI"
                summary += "\nBobCore \(status.version) · \(provider) / \(status.model)"
                if let memory = status.memory {
                    summary += memory.enabled ? " · Memory on" : " · Memory off"
                }
            }
            testResult = .success(summary)
        } catch {
            guard session == configuration.connection.sessionID else { return }
            testResult = .failure("Settings saved. \(error.localizedDescription)")
        }
    }
}
