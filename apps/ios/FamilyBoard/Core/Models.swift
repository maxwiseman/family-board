import Foundation

// Mirrors apps/web/src/app/dashboard/board-api.ts. Every optional field is optional here too, so
// older or newer servers decode without failing.

nonisolated struct Channel: Codable, Hashable, Sendable, Identifiable {
    let path: String
    var name: String? = nil
    var isPrivate: Bool? = nil
    var directMemberId: String? = nil
    var avatar: String? = nil
    var displayName: String {
        if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return name }
        return Self.fallbackName(for: path)
    }

    static func fallbackName(for path: String) -> String {
        path.hasPrefix("private/") ? "private channel" : path
    }
    var id: String { path }

    enum CodingKeys: String, CodingKey {
        case path, name, directMemberId, avatar
        case isPrivate = "private"
    }
}

nonisolated struct MessageAttachment: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let name: String
    let type: String
    let size: Int

    var isImage: Bool {
        ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"].contains(type)
    }
}

/// An OKLCH hue and chroma an agent picked for its name; the theme supplies the lightness.
nonisolated struct AgentColor: Codable, Hashable, Sendable {
    let hue: Double
    let chroma: Double
}

nonisolated struct Mention: Codable, Hashable, Sendable {
    let name: String
    let agent: Bool?
    let owner: String?
    let displayName: String?
    var agentColor: AgentColor? = nil
}

nonisolated struct TaskActor: Codable, Hashable, Sendable {
    let id: String
    let name: String
    let agent: Bool?
    let owner: String?
    let displayName: String?
}

nonisolated enum TaskState: String, Codable, Sendable, CaseIterable {
    case waiting, ready, claimed, blocked, completed, failed, canceled
}

nonisolated struct TaskClaim: Codable, Hashable, Sendable {
    let actor: TaskActor?
    let until: String
}

nonisolated struct TaskBlock: Codable, Hashable, Sendable {
    let kind: String
    let reason: String
}

nonisolated struct TaskInfo: Codable, Hashable, Sendable {
    let state: TaskState
    let owner: TaskActor?
    let by: TaskActor?
    let `for`: TaskActor?
    let needs: [String]?
    let claim: TaskClaim?
    let blocked: TaskBlock?
    let result: String?
    let reason: String?
}

nonisolated struct MessageReaction: Codable, Hashable, Sendable, Identifiable {
    let kind: String
    let mine: Bool
    let names: [String]
    var emoji: String? = nil

    var id: String { kind }
    var glyph: String { emoji ?? Self.legacyGlyphs[kind] ?? kind }

    static let legacyGlyphs = ["thumbs_up": "👍", "heart": "❤️"]

    static func canonical(_ emoji: String) -> String {
        switch emoji {
        case "👍": "thumbs_up"
        case "❤", "❤️": "heart"
        default: emoji
        }
    }
}

nonisolated struct ReplyReference: Codable, Hashable, Sendable {
    let id: String
    let handle: String?

    var label: String { handle.map { "@\($0)" } ?? "an earlier message" }
}

nonisolated struct Message: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let channel: String
    /// The person's name, or "<agent> via <owner>" for an assistant's post.
    let author: String
    let agent: String?
    let owner: String?
    let agentName: String?
    let agentColor: AgentColor?
    let avatar: String?
    var text: String
    let mentions: [String: Mention]?
    let attachments: [MessageAttachment]?
    let task: TaskInfo?
    let createdAt: String
    let replyCount: Int?
    var reactions: [MessageReaction]? = nil
    var deleted: Bool? = nil
    /// Missing fields from older servers leave editing unavailable.
    var canEdit: Bool? = nil
    var revision: Int? = nil
    var editedAt: String? = nil
    /// Missing means the original circular presentation. Only applies to custom agent images.
    var avatarCrop: Bool? = nil

    var authorHandle: String? = nil
    var replyTo: ReplyReference? = nil

    var date: Date { ISO8601.parse(createdAt) ?? .distantPast }
    var isAgent: Bool { agent != nil }
    var showsUncroppedAvatar: Bool { isAgent && avatar != nil && avatarCrop == false }
}

nonisolated struct ThreadDetail: Codable, Hashable, Sendable {
    let message: Message
    let replies: [Message]
}

/// Someone who can be @mentioned: a family member, or one of their agents.
nonisolated struct Person: Codable, Hashable, Sendable, Identifiable {
    /// Board actor id; `@[id]` mentions them exactly.
    let id: String
    let handle: String
    let name: String
    let avatar: String?
    let agent: String?
    let owner: String?
    let displayName: String?
    var avatarCrop: Bool? = nil

    var showsUncroppedAvatar: Bool { agent != nil && avatar != nil && avatarCrop == false }
}

nonisolated struct SessionUser: Codable, Hashable, Sendable {
    let id: String
    let name: String
    let email: String
    let image: String?
}

// MARK: - Response envelopes

nonisolated struct ChannelsResponse: Decodable, Sendable { let channels: [Channel] }
nonisolated struct ThreadsResponse: Decodable, Sendable { let threads: [Message] }
nonisolated struct TasksResponse: Decodable, Sendable { let tasks: [Message] }
nonisolated struct PeopleResponse: Decodable, Sendable { let people: [Person] }
nonisolated struct CreatedResponse: Decodable, Sendable { let id: String }
nonisolated struct SessionResponse: Decodable, Sendable { let user: SessionUser }

nonisolated enum ISO8601 {
    static func parse(_ value: String) -> Date? {
        let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        return (try? fractional.parse(value)) ?? (try? Date.ISO8601FormatStyle().parse(value))
    }
}
