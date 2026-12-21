import SwiftUI

/// Tasks organized by status with channel filtering, quick swipe actions, and a new-task sheet.
struct TasksScreen: View {
    @Environment(BoardStore.self) private var store
    @State private var path: [Route] = []
    @State private var selectedChannel: String?
    @State private var filter: StatusFilter = .open
    @State private var showingNewTask = false
    @State private var blockingTask: Message?
    @State private var blockReason = ""
    @State private var actionError: String?

    enum StatusFilter: String, CaseIterable, Identifiable {
        case open = "Open"
        case all = "All"
        case done = "Done"

        var id: String { rawValue }
    }

    private enum Column: String, CaseIterable, Identifiable {
        case inProgress = "In Progress"
        case todo = "To Do"
        case blocked = "Blocked"
        case done = "Done"

        var id: String { rawValue }

        var icon: String {
            switch self {
            case .inProgress: "circle.dotted.circle"
            case .todo: "circle.dashed"
            case .blocked: "hand.raised.fill"
            case .done: "checkmark.circle.fill"
            }
        }

        var tint: Color {
            switch self {
            case .inProgress: TaskState.claimed.color
            case .todo: TaskState.ready.color
            case .blocked: TaskState.blocked.color
            case .done: TaskState.completed.color
            }
        }

        func matches(_ state: TaskState) -> Bool {
            switch self {
            case .inProgress: state == .claimed
            case .todo: state == .ready || state == .waiting
            case .blocked: state == .blocked || state == .failed
            case .done: state == .completed || state == .canceled
            }
        }
    }

    private var channelNames: [String] {
        let fromChannels = (store.channels.value ?? []).map(\.path)
        let fromTasks = (store.tasks.value ?? []).map(\.channel)
        return Array(Set(fromChannels + fromTasks)).sorted()
    }

    private var filteredTasks: [Message] {
        (store.tasks.value ?? []).filter { message in
            guard let state = message.task?.state else { return false }
            if let selectedChannel, message.channel != selectedChannel { return false }
            switch filter {
            case .open: return state != .completed && state != .canceled
            case .all: return true
            case .done: return state == .completed || state == .canceled
            }
        }
    }

    private var visibleColumns: [Column] {
        switch filter {
        case .open: [.inProgress, .todo, .blocked]
        case .all: Column.allCases
        case .done: [.done]
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    Picker("Status", selection: $filter) {
                        ForEach(StatusFilter.allCases) { item in
                            Text(item.rawValue).tag(item)
                        }
                    }
                    .pickerStyle(.segmented)
                    .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                    .listRowBackground(Color.clear)
                }

                if let actionError {
                    Section {
                        Label(actionError, systemImage: "exclamationmark.triangle")
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                }

                ForEach(visibleColumns) { column in
                    let items = filteredTasks.filter { message in
                        message.task.map { column.matches($0.state) } ?? false
                    }
                    if !items.isEmpty {
                        Section {
                            ForEach(items) { message in
                                NavigationLink(value: Route.thread(id: message.id, channel: message.channel)) {
                                    TaskRow(message: message)
                                }
                                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                    if let state = message.task?.state {
                                        if state == .ready || state == .blocked {
                                            Button("Done", systemImage: "checkmark") {
                                                run(.complete, on: message)
                                            }
                                            .tint(.green)
                                        }
                                        if state == .blocked {
                                            Button("Unblock", systemImage: "play.fill") {
                                                run(.unblock, on: message)
                                            }
                                            .tint(Brand.primary)
                                        } else if state == .failed {
                                            Button("Reopen", systemImage: "arrow.uturn.backward") {
                                                run(.reopen, on: message)
                                            }
                                            .tint(Brand.primary)
                                        }
                                    }
                                }
                                .swipeActions(edge: .leading, allowsFullSwipe: false) {
                                    if let state = message.task?.state, state == .ready || state == .waiting {
                                        Button("Block", systemImage: "hand.raised.fill") {
                                            blockingTask = message
                                        }
                                        .tint(.orange)
                                    }
                                }
                                .contextMenu {
                                    taskContextMenu(for: message)
                                }
                            }
                        } header: {
                            HStack(spacing: 6) {
                                Image(systemName: column.icon).foregroundStyle(column.tint)
                                Text(column.rawValue)
                                Spacer()
                                Text("\(items.count)")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .overlay {
                if store.tasks.value == nil {
                    if let error = store.tasks.error {
                        ContentUnavailableView("Couldn't Load Tasks", systemImage: "wifi.exclamationmark", description: Text(error))
                    } else {
                        ProgressView()
                    }
                } else if filteredTasks.isEmpty {
                    ContentUnavailableView {
                        Label(emptyTitle, systemImage: "checklist")
                    } description: {
                        Text(selectedChannel.map { "No matching tasks in \(store.conversationLabel($0))." } ?? "Tap + to add a task for the family or an agent.")
                    } actions: {
                        Button("New Task") { showingNewTask = true }
                            .buttonStyle(.glassProminent)
                            .tint(Brand.fill)
                            .foregroundStyle(Brand.onFill)
                    }
                }
            }
            .refreshable { await store.loadTasks() }
            .navigationTitle("Tasks")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Button {
                            selectedChannel = nil
                        } label: {
                            if selectedChannel == nil {
                                Label("All Channels", systemImage: "checkmark")
                            } else {
                                Text("All Channels")
                            }
                        }
                        Divider()
                        ForEach(channelNames, id: \.self) { name in
                            Button {
                                selectedChannel = name
                            } label: {
                                if selectedChannel == name {
                                    Label(store.conversationLabel(name), systemImage: "checkmark")
                                } else {
                                    Text(store.conversationLabel(name))
                                }
                            }
                        }
                    } label: {
                        Label(selectedChannel.map { store.conversationLabel($0) } ?? "All Channels", systemImage: "line.3.horizontal.decrease")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("New Task", systemImage: "plus") { showingNewTask = true }
                }
            }
            .sheet(isPresented: $showingNewTask) {
                NewTaskSheet(
                    channels: channelNames.isEmpty ? ["general"] : channelNames,
                    initialChannel: selectedChannel ?? "general"
                )
            }
            .alert("Block Task", isPresented: Binding(
                get: { blockingTask != nil },
                set: { if !$0 { blockingTask = nil; blockReason = "" } }
            )) {
                TextField("Why is it blocked?", text: $blockReason)
                Button("Cancel", role: .cancel) {
                    blockingTask = nil
                    blockReason = ""
                }
                Button("Block", role: .destructive) {
                    if let target = blockingTask {
                        let reason = blockReason.trimmingCharacters(in: .whitespacesAndNewlines)
                        blockingTask = nil
                        blockReason = ""
                        run(.block, on: target, reason: reason.isEmpty ? "Blocked" : reason)
                    }
                }
            } message: {
                Text("Add a short note so everyone knows what's holding it up.")
            }
            .navigationDestination(for: Route.self) { route in
                switch route {
                case let .channel(channel):
                    ChannelView(channel: channel, path: $path)
                case let .thread(id, channel):
                    ThreadView(threadID: id, channel: channel)
                }
            }
        }
    }

    private var emptyTitle: String {
        switch filter {
        case .open: "All Caught Up"
        case .all: "No Tasks Yet"
        case .done: "No Completed Tasks"
        }
    }

    @ViewBuilder
    private func taskContextMenu(for message: Message) -> some View {
        if let state = message.task?.state {
            if state == .ready || state == .blocked {
                Button("Mark Done", systemImage: "checkmark") { run(.complete, on: message) }
            }
            if state == .ready || state == .waiting {
                Button("Block…", systemImage: "hand.raised") { blockingTask = message }
            }
            if state == .blocked {
                Button("Unblock", systemImage: "play.fill") { run(.unblock, on: message) }
            }
            if state == .failed {
                Button("Reopen", systemImage: "arrow.uturn.backward") { run(.reopen, on: message) }
            }
            if state == .ready || state == .waiting || state == .blocked || state == .failed {
                Button("Cancel Task", systemImage: "xmark", role: .destructive) { run(.cancel, on: message) }
            }
        }
    }

    private func run(_ action: TaskAction, on message: Message, reason: String? = nil) {
        actionError = nil
        Task {
            do {
                try await store.taskAction(action, on: message, reason: reason)
            } catch {
                actionError = error.localizedDescription
            }
        }
    }
}

private struct TaskRow: View {
    @Environment(BoardStore.self) private var store
    let message: Message

    /// Whoever is working on it, else whoever it's for. Otherwise the row shows who posted it.
    private var holder: Person? {
        guard let actor = message.task?.claim?.actor ?? message.task?.for else { return nil }
        return store.people.first { $0.id == actor.id }
    }

    private func holderName(_ person: Person) -> String {
        person.agent.map { person.displayName ?? Agents.label($0) } ?? person.name
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(Mentions.attributed(message.text, mentions: message.mentions, tint: Brand.primary))
                .font(.body)
                .lineLimit(3)

            if let blocked = message.task?.blocked {
                HStack(spacing: 5) {
                    Image(systemName: "hand.raised.fill")
                    Text(blocked.reason).lineLimit(2)
                }
                .font(.caption)
                .foregroundStyle(TaskState.blocked.color)
            } else if let result = message.task?.result, !result.isEmpty {
                HStack(spacing: 5) {
                    Image(systemName: "checkmark")
                    Text(result).lineLimit(2)
                }
                .font(.caption)
                .foregroundStyle(TaskState.completed.color)
            }

            HStack(spacing: 8) {
                Text(store.conversationLabel(message.channel))
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)

                if let replies = message.replyCount, replies > 0 {
                    HStack(spacing: 3) {
                        Image(systemName: "bubble.left")
                        Text("\(replies)")
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }

                Spacer()

                HStack(spacing: 5) {
                    if let holder {
                        PersonAvatar(person: holder, size: 18)
                    } else {
                        SenderAvatar(message: message, size: 18)
                    }
                    Text(holder.map(holderName) ?? message.senderName)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
        }
        .padding(.vertical, 3)
    }
}

private struct NewTaskSheet: View {
    @Environment(BoardStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let channels: [String]
    @State private var channel: String
    @State private var text = ""
    @State private var saving = false
    @State private var error: String?
    @FocusState private var focused: Bool

    init(channels: [String], initialChannel: String) {
        self.channels = channels
        _channel = State(initialValue: channels.contains(initialChannel) ? initialChannel : (channels.first ?? "general"))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Channel") {
                    Picker("Channel", selection: $channel) {
                        ForEach(channels, id: \.self) { name in
                            Text(store.conversationLabel(name)).tag(name)
                        }
                    }
                    .pickerStyle(.menu)
                }

                Section("Task") {
                    TextField("What needs to get done?", text: $text, axis: .vertical)
                        .lineLimit(3...8)
                        .focused($focused)
                }

                if let error {
                    Section {
                        Text(error).foregroundStyle(.red).font(.footnote)
                    }
                }
            }
            .navigationTitle("New Task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") { submit() }
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving)
                }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium, .large])
    }

    private func submit() {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, !saving else { return }
        saving = true
        error = nil
        Task {
            do {
                try await store.createTask(channel: channel, text: body)
                dismiss()
            } catch {
                self.error = error.localizedDescription
                saving = false
            }
        }
    }
}
