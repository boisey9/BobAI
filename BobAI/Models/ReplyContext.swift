import Foundation

/// The context returned with this answer. A preflight read can have a different revision.
struct ReplyContext: Decodable, Equatable {
    let projectKey: String
    let snapshot: Snapshot?

    private enum CodingKeys: String, CodingKey { case projectKey }

    init(from decoder: Decoder) throws {
        // Keep the workspace check mandatory even when the evidence is malformed.
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        projectKey = try fields.decode(String.self, forKey: .projectKey)
        snapshot = try? Snapshot(from: decoder)
    }

    static func isValidRevision(_ revision: String) -> Bool {
        revision.wholeMatch(of: #/[0-9a-f]{64}/#) != nil
    }

    struct Snapshot: Decodable, Equatable {
        enum Name: String, CodingKey, CaseIterable {
            case tasks, decisions, handoffs, events, memories
        }

        private enum CodingKeys: String, CodingKey { case revision, partial, sources }

        let revision: String
        let partial: Bool
        let sources: [Name: Source]

        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: CodingKeys.self)
            revision = try fields.decode(String.self, forKey: .revision)
            guard ReplyContext.isValidRevision(revision) else {
                throw DecodingError.dataCorruptedError(
                    forKey: .revision, in: fields, debugDescription: "Invalid BobCore revision"
                )
            }
            partial = try fields.decode(Bool.self, forKey: .partial)
            let rows = try fields.nestedContainer(keyedBy: Name.self, forKey: .sources)
            // One unreadable row must not erase other sources or imply full coverage.
            var decoded = [Name: Source]()
            for key in Name.allCases {
                decoded[key] = try? rows.decode(Source.self, forKey: key)
            }
            sources = decoded
        }

        // Never upgrade a partial snapshot or hide a gap behind a false flag.
        var hasGaps: Bool {
            partial || sources.count != Name.allCases.count
                || sources.values.contains { $0.status == .unavailable || $0.truncated }
        }
    }

    struct Source: Decodable, Equatable {
        enum Status: String, Decodable { case available, unavailable }

        let status: Status
        let checkedAt: Date
        let latestChangeAt: Date?
        let truncated: Bool

        private enum CodingKeys: String, CodingKey {
            case status, checkedAt, latestChangeAt, truncated
        }

        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: CodingKeys.self)
            status = try fields.decode(Status.self, forKey: .status)
            truncated = try fields.decode(Bool.self, forKey: .truncated)
            checkedAt = try Self.timestamp(fields.decode(String.self, forKey: .checkedAt))
            // An explicit null is valid for an empty or unavailable source.
            latestChangeAt = try fields.decode(String?.self, forKey: .latestChangeAt)
                .map(Self.timestamp)
        }

        private static func timestamp(_ value: String) throws -> Date {
            let format = Date.ISO8601FormatStyle(includingFractionalSeconds: value.contains("."))
            return try format.parse(value)
        }
    }
}
