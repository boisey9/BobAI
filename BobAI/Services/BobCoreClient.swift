import Foundation

@MainActor
final class BobCoreClient {
    struct CoreStatus: Decodable {
        struct MemoryStatus: Decodable {
            let enabled: Bool
            let storage: String
            let capture: String
            let retrieval: String
        }

        struct SharedContextStatus: Decodable {
            let enabled: Bool
            let version: String
            let storage: String
        }

        let status: String
        let version: String
        let provider: String?
        let model: String
        let memory: MemoryStatus?
        let sharedContext: SharedContextStatus?
    }

    struct ActivityItem: Decodable, Identifiable {
        let id: String
        let projectKey: String?
        let projectName: String?
        let eventType: String
        let summary: String
        let source: String
        let createdAt: String
    }

    enum ClientError: LocalizedError {
        case invalidResponse
        case workspaceMismatch
        case staleContext
        case unauthorized
        case server(
            statusCode: Int,
            code: String?,
            message: String,
            requestId: String?
        )
        case emptyResponse

        var errorDescription: String? {
            switch self {
            case .invalidResponse:
                return "Bob Core returned an invalid response."
            case .workspaceMismatch:
                return "BobCore could not verify the selected workspace. Check the workspace and server in Settings."
            case .staleContext:
                return "BobCore returned an outdated check. Verify the device clock and try again."
            case .unauthorized:
                return "Bob Core rejected this device token."
            case .server(
                let statusCode,
                let code,
                let message,
                let requestId
            ):
                var details: [String] = [message]

                if let code, !code.isEmpty {
                    details.append("Code: \(code)")
                } else {
                    details.append("HTTP: \(statusCode)")
                }

                if let requestId, !requestId.isEmpty {
                    details.append("Request: \(requestId)")
                }

                return details.joined(separator: "\n")
            case .emptyResponse:
                return "Bob Core returned an empty response."
            }
        }
    }

    private struct APIMessage: Codable {
        let role: String
        let content: String
    }

    private struct ChatRequest: Encodable {
        let projectKey: String
        let conversationId: String
        let messages: [APIMessage]
    }

    private struct ChatResponse: Decodable {
        struct Message: Decodable {
            let role: String
            let content: String
        }

        let conversationId: String
        let message: Message
        let model: String
        let requestId: String
        let context: ReplyContext?
    }

    private struct ActivityResponse: Decodable {
        let activity: [ActivityItem]
        let requestId: String
    }

    private struct ContextResponse: Decodable {
        struct Context: Decodable {
            struct Project: Decodable {
                let id: UUID
                let projectKey: String
                let repository: String?
                let status: String
            }
            struct Authority: Decodable { let source, version: String }
            struct Request: Decodable { let projectKey, surface: String }
            let project: Project
            let authority: Authority
            let request: Request
            let generatedAt: String
        }
        let context: Context
        let snapshot: ReplyContext.Snapshot

        private enum CodingKeys: String, CodingKey { case context }
        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: CodingKeys.self)
            context = try fields.decode(Context.self, forKey: .context)
            snapshot = try fields.decode(ReplyContext.Snapshot.self, forKey: .context)
        }
    }

    private struct APIErrorResponse: Decodable {
        struct APIError: Decodable {
            let code: String
            let message: String
            let requestId: String?
        }

        let error: APIError
    }

    private let configuration: BobCoreConfiguration
    private let session: URLSession
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    init(
        configuration: BobCoreConfiguration,
        session: URLSession? = nil
    ) {
        self.configuration = configuration

        if let session {
            self.session = session
        } else {
            let sessionConfiguration = URLSessionConfiguration.ephemeral
            sessionConfiguration.waitsForConnectivity = true
            sessionConfiguration.timeoutIntervalForRequest = 45
            sessionConfiguration.timeoutIntervalForResource = 60
            self.session = URLSession(
                configuration: sessionConfiguration
            )
        }
    }

    func status() async throws -> CoreStatus {
        let credentials = try configuration.credentials()
        var request = URLRequest(
            url: endpoint("v1/status", baseURL: credentials.baseURL)
        )
        request.httpMethod = "GET"
        addHeaders(to: &request, token: credentials.deviceToken)

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)

        return try decoder.decode(CoreStatus.self, from: data)
    }

    func activity(
        projectKey: String? = nil,
        limit: Int = 50
    ) async throws -> [ActivityItem] {
        let credentials = try configuration.credentials()
        let baseEndpoint = endpoint(
            "v1/activity",
            baseURL: credentials.baseURL
        )
        var components = URLComponents(
            url: baseEndpoint,
            resolvingAgainstBaseURL: false
        )
        var queryItems = [
            URLQueryItem(
                name: "limit",
                value: String(max(1, min(limit, 100)))
            )
        ]

        let selectedProject = projectKey ?? credentials.projectKey
        if !selectedProject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            queryItems.append(
                URLQueryItem(
                    name: "project",
                    value: selectedProject
                )
            )
        }

        components?.queryItems = queryItems
        guard let url = components?.url else {
            throw ClientError.invalidResponse
        }

        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        addHeaders(to: &request, token: credentials.deviceToken)

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)

        return try decoder.decode(ActivityResponse.self, from: data).activity
    }

    func probe() async throws -> String {
        let answer = try await reply(
            messages: [
                ConversationMessage(
                    role: .user,
                    text: "Connection check. Reply with a very short confirmation that Bob Core is ready."
                )
            ],
            conversationId: UUID().uuidString
        )
        return answer.text
    }

    // One user-initiated workspace read. Core may record a retrieval in activity.
    func checkWorkspace() async throws {
        try await track(.workspace) { credentials, _ in
            let snapshot = try await self.readWorkspace(credentials)
            return ((), snapshot.hasGaps ? .partial : .connected)
        }
    }

    private func readWorkspace(_ credentials: BobCoreCredentials) async throws -> ReplyContext.Snapshot {
        var contextURL = URLComponents(url: endpoint("v1/context", baseURL: credentials.baseURL), resolvingAgainstBaseURL: false)!
        contextURL.queryItems = [URLQueryItem(name: "project", value: credentials.projectKey), URLQueryItem(name: "surface", value: "bobai")]
        guard let workspaceURL = contextURL.url else { throw ClientError.invalidResponse }
        var contextRequest = URLRequest(url: workspaceURL, cachePolicy: .reloadIgnoringLocalCacheData)
        contextRequest.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        addHeaders(to: &contextRequest, token: credentials.deviceToken)
        let (contextData, contextResponse) = try await session.data(for: contextRequest)
        try validate(response: contextResponse, data: contextData)
        let response = try decoder.decode(ContextResponse.self, from: contextData)
        let workspace = response.context
        guard workspace.authority.source == "bob-core", workspace.authority.version == "0.2",
              workspace.request.surface == "bobai", workspace.request.projectKey == credentials.projectKey,
              workspace.project.projectKey == credentials.projectKey, workspace.project.status == "active" else {
            throw ClientError.workspaceMismatch
        }
        if credentials.projectKey == "bobai" {
            guard workspace.project.id.uuidString == "10000000-0000-4000-8000-000000000001",
                  workspace.project.repository == "boisey9/BobAI" else {
                throw ClientError.workspaceMismatch
            }
        }
        let format = Date.ISO8601FormatStyle(includingFractionalSeconds: workspace.generatedAt.contains("."))
        guard let generated = try? format.parse(workspace.generatedAt),
              abs(generated.timeIntervalSinceNow) < WorkspaceConnection.displayWindow else {
            throw ClientError.staleContext
        }
        return response.snapshot
    }

    func reply(
        messages: [ConversationMessage],
        conversationId: String
    ) async throws -> ConversationMessage {
        try await track(.reply) { credentials, sessionID in
            // Verify access before sending conversation content. The reply owns its own evidence.
            _ = try await self.readWorkspace(credentials)
            guard self.configuration.connection.sessionID == sessionID else { throw CancellationError() }
            let answer = try await self.post(messages, conversationId: conversationId, credentials: credentials)
            guard case .bobCore(let context) = answer.origin, let snapshot = context?.snapshot else {
                return (answer, .noDetails)
            }
            return (answer, snapshot.hasGaps ? .partial : .connected)
        }
    }

    private func track<T>(
        _ method: WorkspaceConnection.Check,
        perform: (BobCoreCredentials, UUID) async throws -> (T, WorkspaceConnection.State)
    ) async throws -> T {
        let sessionID = configuration.connection.sessionID
        let id = configuration.connection.begin(method)
        do {
            let (value, result) = try await perform(configuration.credentials(), sessionID)
            try Task.checkCancellation()
            guard configuration.connection.sessionID == sessionID else { throw CancellationError() }
            configuration.connection.finish(id, with: result)
            return value
        } catch {
            guard configuration.connection.sessionID == sessionID else { throw CancellationError() }
            let state: WorkspaceConnection.State
            switch error {
            case is CancellationError: state = .unchecked
            case is URLError: state = .disconnected
            case ClientError.unauthorized, ClientError.server(403, _, _, _): state = .denied
            case ClientError.staleContext: state = .recheck
            case ClientError.workspaceMismatch, ClientError.invalidResponse, is DecodingError:
                state = .invalid
            default: state = .failed
            }
            configuration.connection.finish(id, with: state)
            throw error
        }
    }

    private func post(
        _ messages: [ConversationMessage], conversationId: String, credentials: BobCoreCredentials
    ) async throws -> ConversationMessage {
        var request = URLRequest(
            url: endpoint("v1/chat", baseURL: credentials.baseURL)
        )
        request.httpMethod = "POST"
        request.setValue(
            "application/json",
            forHTTPHeaderField: "Content-Type"
        )
        addHeaders(to: &request, token: credentials.deviceToken)

        var recentMessages = messages.suffix(20).map {
            APIMessage(role: $0.role.rawValue, content: $0.text)
        }

        // The byte limit includes JSON escaping. Drop only whole, oldest
        // turns from the view model's paired history, never clip a fact.
        while true {
            let data = try encoder.encode(ChatRequest(
                projectKey: credentials.projectKey, conversationId: conversationId, messages: recentMessages
            ))
            if data.count <= 32_768 {
                request.httpBody = data
                break
            }
            guard recentMessages.count > 2 else { throw ClientError.invalidResponse }
            recentMessages.removeFirst(2)
        }

        let (data, response) = try await session.data(for: request)
        try validate(response: response, data: data)

        let decoded = try decoder.decode(ChatResponse.self, from: data)
        guard decoded.conversationId == conversationId,
              decoded.message.role == "assistant" else {
            throw ClientError.invalidResponse
        }
        if let context = decoded.context, context.projectKey != credentials.projectKey {
            throw ClientError.workspaceMismatch
        }
        let text = decoded.message.content.trimmingCharacters(
            in: .whitespacesAndNewlines
        )

        guard !text.isEmpty else {
            throw ClientError.emptyResponse
        }

        return ConversationMessage(
            role: .assistant,
            text: text,
            origin: .bobCore(decoded.context)
        )
    }

    private func endpoint(
        _ path: String,
        baseURL: URL
    ) -> URL {
        path.split(separator: "/").reduce(baseURL) { url, component in
            url.appendingPathComponent(String(component))
        }
    }

    private func addHeaders(
        to request: inout URLRequest,
        token: String
    ) {
        request.setValue(
            "Bearer \(token)",
            forHTTPHeaderField: "Authorization"
        )
        request.setValue(
            "BobAI-iOS/0.2",
            forHTTPHeaderField: "User-Agent"
        )
    }

    private func validate(
        response: URLResponse,
        data: Data
    ) throws {
        guard let httpResponse = response as? HTTPURLResponse else {
            throw ClientError.invalidResponse
        }

        guard (200...299).contains(httpResponse.statusCode) else {
            if httpResponse.statusCode == 401 {
                throw ClientError.unauthorized
            }

            let decodedError = try? decoder.decode(
                APIErrorResponse.self,
                from: data
            )
            let apiError = decodedError?.error
            let message = apiError?.message
                ?? "Bob Core returned HTTP \(httpResponse.statusCode)."

            throw ClientError.server(
                statusCode: httpResponse.statusCode,
                code: apiError?.code,
                message: message,
                requestId: apiError?.requestId
            )
        }
    }
}
