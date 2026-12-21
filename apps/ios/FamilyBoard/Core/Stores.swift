import Foundation
import Observation

/// Who's signed in, and the service talking to the board on their behalf.
@Observable
final class SessionStore {
    enum Phase { case restoring, signedOut, signedIn(SessionUser) }

    private(set) var phase: Phase = .restoring
    private(set) var service: any BoardService
    let isMock: Bool

    /// Where the board lives. Editable on the sign-in screen and in Settings.
    var baseURL: String {
        didSet { UserDefaults.standard.set(baseURL, forKey: "baseURL") }
    }

    init(mock: Bool) {
        isMock = mock
        baseURL = UserDefaults.standard.string(forKey: "baseURL") ?? "http://localhost:3000"
        service = mock ? MockBoardService() : LiveBoardService(baseURL: URL(string: "http://localhost:3000")!, token: nil)
        if !mock { service = makeService(token: TokenStore.load()) }
    }

    var user: SessionUser? {
        if case let .signedIn(user) = phase { user } else { nil }
    }

    private func makeService(token: String?) -> any BoardService {
        if isMock { return MockBoardService() }
        let url = URL(string: baseURL) ?? URL(string: "http://localhost:3000")!
        return LiveBoardService(baseURL: url, token: token)
    }

    func restore() async {
        if isMock { phase = .signedIn(MockBoardService.me); return }
        guard TokenStore.load() != nil else { phase = .signedOut; return }
        do {
            phase = .signedIn(try await service.currentUser())
        } catch let error as BoardError where error.status == 401 {
            TokenStore.clear()
            phase = .signedOut
        } catch {
            // Offline: keep the saved token and try again on the next launch.
            phase = .signedOut
        }
    }

    func signIn(email: String, password: String) async throws {
        let signer = makeService(token: nil)
        let (token, user) = try await signer.signIn(email: email, password: password)
        if !isMock { TokenStore.save(token) }
        service = makeService(token: token)
        phase = .signedIn(user)
    }

    func signOut() async {
        await service.signOut()
        TokenStore.clear()
        service = makeService(token: nil)
        phase = .signedOut
    }
}

/// A value the UI shows, its last error, and whether a load is in flight.
struct Loadable<Value> {
    var value: Value?
    var error: String?
    var isLoading = false
}

/// The board's data for the signed-in member, kept fresh by live events (stale-while-revalidate:
/// cached values show immediately while a reload runs).
@Observable
final class BoardStore {
    enum LiveState { case connecting, live, offline }

    private let service: any BoardService
    let me: SessionUser

    var channels = Loadable<[Channel]>()
    private(set) var feeds: [String: Loadable<[Message]>] = [:]
    private(set) var threads: [String: Loadable<ThreadDetail>] = [:]
    var tasks = Loadable<[Message]>()
    private(set) var people: [Person] = []
    private(set) var peopleError: String?
    private(set) var liveState: LiveState = .connecting

    private var liveTask: Task<Void, Never>?
    private var lastEventID: String?

    init(service: any BoardService, me: SessionUser) {
        self.service = service
        self.me = me
    }

    func isDirectMessage(_ path: String) -> Bool {
        channels.value?.first(where: { $0.path == path })?.directMemberId != nil
    }

    func people(in path: String) -> [Person] {
        guard let peer = channels.value?.first(where: { $0.path == path })?.directMemberId else { return people }
        let participants = ["family:member:\(me.id)", peer]
        return people.filter { person in
            participants.contains(String(person.id.prefix { $0 != "+" }))
        }
    }

    func conversationLabel(_ path: String) -> String {
        // Private channels have ordinary names, not #slugs.
        isDirectMessage(path) || path.hasPrefix("private/") ? channelName(path) : "#\(channelName(path))"
    }

    func channelName(_ path: String) -> String {
        channels.value?.first(where: { $0.path == path })?.displayName ?? Channel.fallbackName(for: path)
    }

    func feed(_ channel: String) -> Loadable<[Message]> { feeds[channel] ?? Loadable() }
    func thread(_ id: String) -> Loadable<ThreadDetail> { threads[id] ?? Loadable() }

    // MARK: Loading

    func loadChannels() async {
        channels.isLoading = true
        do {
            var list = try await service.channels()
            if !list.contains(where: { $0.path == "general" }) { list.insert(Channel(path: "general"), at: 0) }
            setChannels(list)
            channels.error = nil
        } catch { channels.error = error.localizedDescription }
        channels.isLoading = false
    }

    func loadFeed(_ channel: String) async {
        feeds[channel, default: Loadable()].isLoading = true
        do {
            let inline = UserDefaults.standard.object(forKey: "familyBoard.inlineReplies") as? Bool ?? true
            let messages = try await service.threads(channel: channel, inline: inline).sorted { $0.date < $1.date }
            guard inline == (UserDefaults.standard.object(forKey: "familyBoard.inlineReplies") as? Bool ?? true) else { return }
            feeds[channel] = Loadable(value: messages, error: nil, isLoading: false)
        } catch {
            feeds[channel]?.error = error.localizedDescription
            feeds[channel]?.isLoading = false
        }
    }

    func loadThread(_ id: String) async {
        threads[id, default: Loadable()].isLoading = true
        do {
            threads[id] = Loadable(value: try await service.thread(id: id), error: nil, isLoading: false)
        } catch {
            threads[id]?.error = error.localizedDescription
            threads[id]?.isLoading = false
        }
    }

    func loadTasks() async {
        tasks.isLoading = true
        do {
            tasks.value = try await service.tasks()
            tasks.error = nil
        } catch { tasks.error = error.localizedDescription }
        tasks.isLoading = false
    }

    func loadPeople() async {
        do {
            people = try await service.people()
            peopleError = nil
        } catch { peopleError = error.localizedDescription }
    }

    func openDirectMessage(with person: Person) async throws -> String {
        let channel = try await service.openDirectMessage(memberID: person.id)
        var list = channels.value ?? []
        list.removeAll { $0.id == channel.id }
        list.append(channel)
        setChannels(list)
        return channel.path
    }

    private func setChannels(_ list: [Channel]) {
        // Event streams only cover the private paths known at connection time.
        let old = channels.value?.compactMap(\.directMemberId) ?? []
        let added = !Set(list.compactMap(\.directMemberId)).isSubset(of: old)
        channels.value = list
        if added, liveTask != nil {
            stopLive()
            startLive()
        }
    }

    // MARK: Writing

    /// Posts a new thread (or, with `thread`, a reply). Mentions typed as `@handle` are settled
    /// to exact `@[actor-id]` tokens first, so they work for anyone.
    func send(_ text: String, channel: String, thread: String? = nil, attachments: [MessageAttachment] = []) async throws {
        let settled = Mentions.settle(text, people: people(in: channel))
        let ids = attachments.map(\.id)
        if let thread {
            _ = try await service.reply(to: thread, text: settled, attachments: ids)
            await loadThread(thread)
        } else {
            _ = try await service.post(channel: channel, text: settled, attachments: ids)
        }
        await loadFeed(channel)
    }

    func react(_ emoji: String, to message: Message, remove: Bool, threadID: String?) async throws {
        try await service.react(to: message.id, emoji: emoji, remove: remove)
        let rootID = threadID ?? message.id
        async let refreshFeed: Void = loadFeed(message.channel)
        if threadID != nil || threads[rootID] != nil {
            await loadThread(rootID)
        }
        await refreshFeed
    }

    func edit(_ text: String, message: Message, revision: Int, threadID: String?) async throws {
        let settled = Mentions.settle(text, people: people(in: message.channel))
        let rootID = threadID ?? message.id
        do {
            try await service.edit(id: message.id, text: settled, revision: revision)
        } catch let error as BoardError where error.status == 409 {
            // Refresh the underlying message, but leave the editor and its draft intact.
            await refreshEditedMessage(message, rootID: rootID)
            throw BoardError(status: 409, message: "This message changed while you were editing. Copy your draft, then reopen Edit Message to try again.")
        }
        await refreshEditedMessage(message, rootID: rootID)
    }

    private func refreshEditedMessage(_ message: Message, rootID: String) async {
        let hasThread = threads[rootID] != nil
        let hasTasks = tasks.value != nil
        async let refreshFeed: Void = loadFeed(message.channel)
        async let refreshThread: Void = hasThread ? loadThread(rootID) : ()
        async let refreshTasks: Void = hasTasks ? loadTasks() : ()
        _ = await (refreshFeed, refreshThread, refreshTasks)
    }

    func upload(_ data: Data, name: String, type: String, channel: String) async throws -> MessageAttachment {
        try await service.upload(data: data, name: name, type: type, channel: channel)
    }

    func createTask(channel: String, text: String) async throws {
        _ = try await service.createTask(channel: channel, text: text)
        await loadTasks()
        await loadFeed(channel)
    }

    func makeTask(_ message: Message) async throws {
        _ = try await service.makeTask(threadID: message.id)
        await reloadTaskViews(message)
    }

    func taskAction(_ action: TaskAction, on message: Message, reason: String? = nil) async throws {
        try await service.taskAction(action, id: message.id, reason: reason)
        await reloadTaskViews(message)
    }

    private func reloadTaskViews(_ message: Message) async {
        async let a: Void = loadTasks()
        async let b: Void = loadThread(message.id)
        async let c: Void = loadFeed(message.channel)
        _ = await (a, b, c)
    }

    func imageData(_ path: String) async throws -> Data { try await service.imageData(path: path) }

    // MARK: Live updates

    /// Follows the board's event stream, reconnecting with backoff and resuming where it left off.
    func startLive() {
        guard liveTask == nil else { return }
        liveTask = Task { [weak self] in
            var delay: Duration = .seconds(1)
            while !Task.isCancelled {
                guard let self else { return }
                self.liveState = .connecting
                do {
                    let lines = try await self.service.eventLines(lastEventID: self.lastEventID)
                    self.liveState = .live
                    delay = .seconds(1)
                    for try await line in lines {
                        self.handle(line: line)
                    }
                } catch {
                    if Task.isCancelled { return }
                }
                self.liveState = .offline
                try? await Task.sleep(for: delay)
                delay = min(delay * 2, .seconds(30))
            }
        }
    }

    func stopLive() {
        liveTask?.cancel()
        liveTask = nil
        liveState = .offline
    }

    private struct Event: Decodable {
        struct Ref: Decodable { let id: String?; let channel: String?; let re: String? }
        let type: String
        let payload: Ref?
        let message: Ref?
    }

    private func handle(line: String) {
        if line.hasPrefix("id:") {
            let id = line.dropFirst(3).trimmingCharacters(in: .whitespaces)
            if !id.isEmpty { lastEventID = id }
            return
        }
        guard line.hasPrefix("data:"),
              let data = line.dropFirst(5).trimmingCharacters(in: .whitespaces).data(using: .utf8),
              let event = try? JSONDecoder().decode(Event.self, from: data) else { return }
        apply(event)
    }

    /// Reloads exactly what an event touches (same rules as the web app's live.ts).
    private func apply(_ event: Event) {
        let channel = event.message?.channel ?? event.payload?.channel
        let id = event.message?.id ?? event.payload?.id
        let root = event.message?.re ?? event.payload?.re ?? id
        Task {
            if let channel, feeds[channel] != nil { await loadFeed(channel) }
            if let root, threads[root] != nil { await loadThread(root) }
            else if event.type == "message.edited", let channel {
                // Some edit frames carry only a channel or a reply ID. Use the local cache to
                // find the open root without asking for anything outside the event's channel.
                let roots = threads.compactMap { key, cached -> String? in
                    guard let thread = cached.value, thread.message.channel == channel else { return nil }
                    if let id, !thread.replies.contains(where: { $0.id == id }) { return nil }
                    return key
                }
                for key in roots { await loadThread(key) }
            }
            if tasks.value != nil { await loadTasks() }
            if event.type == "channel.created" || (event.type == "message.posted" && event.message?.re == nil) {
                await loadChannels()
            }
        }
    }
}
