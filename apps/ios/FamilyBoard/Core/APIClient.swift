import Foundation

nonisolated enum TaskAction: String, Sendable {
    case complete, block, unblock, reopen, cancel, assign
}

nonisolated struct BoardError: LocalizedError, Sendable {
    let status: Int
    let message: String
    var errorDescription: String? { message }

    static let signedOut = BoardError(status: 401, message: "Your session has ended. Sign in again.")
}

/// Everything the app asks of the board. The live client talks to the server; the mock one
/// serves sample data so the UI can be built and screenshotted with no server.
protocol BoardService: Sendable {
    func signIn(email: String, password: String) async throws -> (token: String, user: SessionUser)
    func currentUser() async throws -> SessionUser
    func signOut() async
    func channels() async throws -> [Channel]
    func openDirectMessage(memberID: String) async throws -> Channel
    func threads(channel: String, inline: Bool) async throws -> [Message]
    func thread(id: String) async throws -> ThreadDetail
    func post(channel: String, text: String, attachments: [String]) async throws -> String
    func reply(to id: String, text: String, attachments: [String]) async throws -> String
    func edit(id: String, text: String, revision: Int) async throws
    func tasks() async throws -> [Message]
    func react(to id: String, emoji: String, remove: Bool) async throws
    func createTask(channel: String, text: String) async throws -> String
    func makeTask(threadID: String) async throws -> String
    func taskAction(_ action: TaskAction, id: String, reason: String?) async throws
    func people() async throws -> [Person]
    func upload(data: Data, name: String, type: String, channel: String) async throws -> MessageAttachment
    func imageData(path: String) async throws -> Data
    /// The live event stream (SSE), line by line.
    func eventLines(lastEventID: String?) async throws -> AsyncThrowingStream<String, any Error>
}

/// The real server, with the session token sent as `Authorization: Bearer`.
nonisolated struct LiveBoardService: BoardService {
    let baseURL: URL
    let token: String?

    private func request(_ path: String, method: String = "GET", json: (any Encodable)? = nil) throws -> URLRequest {
        guard let url = URL(string: path, relativeTo: baseURL) else {
            throw BoardError(status: 0, message: "Bad URL: \(path)")
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let json {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(json)
        }
        return request
    }

    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw BoardError(status: 0, message: "Couldn't reach the board. Check your connection.")
        }
        guard let http = response as? HTTPURLResponse else {
            throw BoardError(status: 0, message: "Unexpected response from the board.")
        }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 401 { throw BoardError.signedOut }
            let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            let message = (body?["error"] as? String)
                ?? ((body?["error"] as? [String: Any])?["message"] as? String)
                ?? (body?["message"] as? String)
                ?? "The board couldn't complete that (\(http.statusCode))."
            throw BoardError(status: http.statusCode, message: message)
        }
        return (data, http)
    }

    private func get<T: Decodable>(_ path: String, as: T.Type) async throws -> T {
        let (data, _) = try await send(try request(path))
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func post<T: Decodable>(_ path: String, _ body: some Encodable, as: T.Type) async throws -> T {
        let (data, _) = try await send(try request(path, method: "POST", json: body))
        return try JSONDecoder().decode(T.self, from: data)
    }

    private static func encode(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? value
    }

    func signIn(email: String, password: String) async throws -> (token: String, user: SessionUser) {
        let (data, http) = try await send(
            try request("/api/auth/sign-in/email", method: "POST", json: ["email": email, "password": password])
        )
        guard let token = http.value(forHTTPHeaderField: "set-auth-token"), !token.isEmpty else {
            throw BoardError(status: 0, message: "The server didn't return a session token.")
        }
        let user = try JSONDecoder().decode(SessionResponse.self, from: data).user
        return (token, user)
    }

    func currentUser() async throws -> SessionUser {
        let (data, _) = try await send(try request("/api/auth/get-session"))
        // A signed-out session decodes as `null`.
        guard let session = try? JSONDecoder().decode(SessionResponse.self, from: data) else {
            throw BoardError.signedOut
        }
        return session.user
    }

    func signOut() async {
        _ = try? await send(try request("/api/auth/sign-out", method: "POST", json: [String: String]()))
    }

    func channels() async throws -> [Channel] {
        try await get("/api/family/channels", as: ChannelsResponse.self).channels
    }

    func openDirectMessage(memberID: String) async throws -> Channel {
        try await post("/api/family/channels", ["directMemberId": memberID], as: Channel.self)
    }

    func threads(channel: String, inline: Bool) async throws -> [Message] {
        let query = inline ? "&replies=inline" : ""
        return try await get("/api/family/threads?channel=\(Self.encode(channel))\(query)", as: ThreadsResponse.self).threads
    }

    func thread(id: String) async throws -> ThreadDetail {
        try await get("/api/family/threads/\(Self.encode(id))", as: ThreadDetail.self)
    }

    private struct PostBody: Encodable { let channel: String?; let text: String; let attachments: [String] }

    func post(channel: String, text: String, attachments: [String]) async throws -> String {
        try await post("/api/family/threads", PostBody(channel: channel, text: text, attachments: attachments), as: CreatedResponse.self).id
    }

    func reply(to id: String, text: String, attachments: [String]) async throws -> String {
        try await post("/api/family/threads/\(Self.encode(id))", PostBody(channel: nil, text: text, attachments: attachments), as: CreatedResponse.self).id
    }

    private struct EditBody: Encodable {
        let text: String
        let revision: Int
    }

    func edit(id: String, text: String, revision: Int) async throws {
        _ = try await send(try request(
            "/api/family/threads/\(Self.encode(id))", method: "PATCH",
            json: EditBody(text: text, revision: revision)
        ))
    }

    private struct ReactionBody: Encodable {
        let emoji: String
        let remove: Bool
    }

    func react(to id: String, emoji: String, remove: Bool) async throws {
        _ = try await send(try request(
            "/api/family/threads/\(Self.encode(id))/reactions", method: "POST",
            json: ReactionBody(emoji: emoji, remove: remove)
        ))
    }

    func tasks() async throws -> [Message] {
        try await get("/api/family/tasks", as: TasksResponse.self).tasks
    }

    func createTask(channel: String, text: String) async throws -> String {
        try await post("/api/family/tasks", ["channel": channel, "text": text], as: CreatedResponse.self).id
    }

    func makeTask(threadID: String) async throws -> String {
        try await post("/api/family/tasks", ["re": threadID], as: CreatedResponse.self).id
    }

    private struct ActionBody: Encodable { let action: String; let reason: String? }
    private struct OK: Decodable {}

    func taskAction(_ action: TaskAction, id: String, reason: String?) async throws {
        _ = try await send(try request(
            "/api/family/tasks/\(Self.encode(id))", method: "POST",
            json: ActionBody(action: action.rawValue, reason: reason)
        ))
    }

    func people() async throws -> [Person] {
        try await get("/api/family/people", as: PeopleResponse.self).people
    }

    func upload(data: Data, name: String, type: String, channel: String) async throws -> MessageAttachment {
        var request = try request("/api/family/attachments", method: "POST")
        request.setValue(type, forHTTPHeaderField: "Content-Type")
        request.setValue(Self.encode(name), forHTTPHeaderField: "X-Filename")
        request.setValue(channel, forHTTPHeaderField: "X-Family-Channel")
        request.httpBody = data
        let (body, _) = try await send(request)
        return try JSONDecoder().decode(MessageAttachment.self, from: body)
    }

    func imageData(path: String) async throws -> Data {
        try await send(try request(path)).0
    }

    func eventLines(lastEventID: String?) async throws -> AsyncThrowingStream<String, any Error> {
        var request = try request("/api/family/events?push=2")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 600
        if let lastEventID { request.setValue(lastEventID, forHTTPHeaderField: "Last-Event-ID") }
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw BoardError(status: (response as? HTTPURLResponse)?.statusCode ?? 0, message: "Live updates unavailable.")
        }
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    for try await line in bytes.lines { continuation.yield(line) }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel(); bytes.task.cancel() }
        }
    }
}
