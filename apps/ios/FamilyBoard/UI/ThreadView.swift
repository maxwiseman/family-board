import SwiftUI

/// A message thread with its replies, task controls, and a Liquid Glass reply composer.
struct ThreadView: View {
    @Environment(BoardStore.self) private var store
    let threadID: String
    let channel: String
    var embedded = false

    @State private var actionBusy = false
    @State private var actionError: String?
    @State private var askingBlockReason = false
    @State private var blockReason = ""

    private var detail: Loadable<ThreadDetail> { store.thread(threadID) }

    var body: some View {
        if embedded {
            conversation
        } else {
            conversation
                .navigationTitle("Thread")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar(.hidden, for: .tabBar)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        LiveIndicator().padding(.horizontal, 4)
                    }
                    .sharedBackgroundVisibility(.hidden)
                    if let root = detail.value?.message, root.task == nil {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Make Task", systemImage: "checklist") { makeTask(root) }
                                .disabled(actionBusy)
                        }
                    }
                }
        }
    }

    private var conversation: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if let thread = detail.value {
                    MessageRow(message: thread.message, threadID: threadID, showsTaskBadge: false)

                    if let task = thread.message.task {
                        TaskDetailCard(
                            message: thread.message,
                            task: task,
                            busy: actionBusy,
                            error: actionError,
                            onAction: { action in runTaskAction(action, on: thread.message) },
                            onRequestBlock: { askingBlockReason = true }
                        )
                        .padding(.horizontal, 16)
                        .padding(.top, 10)
                    } else if let actionError {
                        Text(actionError)
                            .font(.footnote)
                            .foregroundStyle(.red)
                            .padding(.horizontal, 16)
                            .padding(.top, 8)
                    }

                    repliesDivider(count: thread.replies.count)

                    ForEach(Array(thread.replies.enumerated()), id: \.element.id) { index, reply in
                        let previous = index > 0 ? thread.replies[index - 1] : nil
                        MessageRow(message: reply, compact: isContinuation(reply, after: previous), threadID: threadID)
                            .id(reply.id)
                    }
                }
            }
            .padding(.bottom, 12)
        }
        .followChatBottom(lastMessageID: detail.value?.replies.last?.id ?? detail.value?.message.id, loaded: detail.value != nil)
        .scrollDismissesKeyboard(.interactively)
        .overlay {
            if detail.value == nil {
                if let error = detail.error {
                    ContentUnavailableView("Couldn't Load Thread", systemImage: "wifi.exclamationmark", description: Text(error))
                } else {
                    ProgressView()
                }
            }
        }
        .safeAreaBar(edge: .bottom) {
            Composer(channel: channel, placeholder: "Reply in thread") { text, attachments in
                try await store.send(text, channel: channel, thread: threadID, attachments: attachments)
            }
        }
        .alert("Block Task", isPresented: $askingBlockReason) {
            TextField("Why is it blocked?", text: $blockReason)
            Button("Cancel", role: .cancel) { blockReason = "" }
            Button("Block", role: .destructive) {
                let reason = blockReason.trimmingCharacters(in: .whitespacesAndNewlines)
                blockReason = ""
                if let root = detail.value?.message {
                    runTaskAction(.block, on: root, reason: reason.isEmpty ? "Blocked" : reason)
                }
            }
        } message: {
            Text("Add a short note so everyone knows what's holding it up.")
        }
        .refreshable { await store.loadThread(threadID) }
        .task { await store.loadThread(threadID) }
    }

    private func repliesDivider(count: Int) -> some View {
        HStack(spacing: 10) {
            Text(count == 0 ? "No replies yet" : count == 1 ? "1 reply" : "\(count) replies")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Rectangle().fill(.separator).frame(height: 0.5)
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 6)
    }

    private func isContinuation(_ message: Message, after previous: Message?) -> Bool {
        guard let previous, previous.author == message.author else { return false }
        return message.date.timeIntervalSince(previous.date) < 5 * 60
    }

    private func makeTask(_ message: Message) {
        guard !actionBusy else { return }
        actionBusy = true
        actionError = nil
        Task {
            defer { actionBusy = false }
            do {
                try await store.makeTask(message)
            } catch {
                actionError = error.localizedDescription
            }
        }
    }

    private func runTaskAction(_ action: TaskAction, on message: Message, reason: String? = nil) {
        guard !actionBusy else { return }
        actionBusy = true
        actionError = nil
        Task {
            defer { actionBusy = false }
            do {
                try await store.taskAction(action, on: message, reason: reason)
            } catch {
                actionError = error.localizedDescription
            }
        }
    }
}

/// Shows task metadata (status, assignee/claim, blocker, result) and quick actions.
struct TaskDetailCard: View {
    @Environment(BoardStore.self) private var store
    let message: Message
    let task: TaskInfo
    let busy: Bool
    let error: String?
    let onAction: (TaskAction) -> Void
    let onRequestBlock: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                TaskBadge(state: task.state)
                Text(store.conversationLabel(message.channel))
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
                Spacer()
                if busy { ProgressView().controlSize(.small) }
            }

            if let claim = task.claim, let actor = claim.actor {
                Label("\(actorLabel(actor)) is working on this", systemImage: "bolt.fill")
                    .font(.footnote)
                    .foregroundStyle(TaskState.claimed.color)
            }

            if let blocked = task.blocked {
                Label(blocked.reason, systemImage: "hand.raised.fill")
                    .font(.footnote)
                    .foregroundStyle(TaskState.blocked.color)
            }

            if let result = task.result, !result.isEmpty {
                Label(result, systemImage: "checkmark.circle.fill")
                    .font(.footnote)
                    .foregroundStyle(TaskState.completed.color)
            }

            if let reason = task.reason, !reason.isEmpty, task.blocked == nil {
                Text(reason)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }

            if let error {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(.red)
            }

            actionButtons
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.fill.quaternary, in: .rect(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(.separator, lineWidth: 0.5))
    }

    @ViewBuilder
    private var actionButtons: some View {
        let buttons = availableActions
        if !buttons.isEmpty {
            GlassEffectContainer(spacing: 8) {
                HStack(spacing: 8) {
                    ForEach(buttons, id: \.self) { action in
                        switch action {
                        case .complete:
                            Button("Done", systemImage: "checkmark") { onAction(.complete) }
                                .buttonStyle(.glassProminent)
                                .tint(.green)
                                .controlSize(.small)
                                .disabled(busy)
                        case .block:
                            Button("Block", systemImage: "hand.raised") { onRequestBlock() }
                                .buttonStyle(.glass)
                                .controlSize(.small)
                                .disabled(busy)
                        case .unblock:
                            Button("Unblock", systemImage: "play.fill") { onAction(.unblock) }
                                .buttonStyle(.glassProminent)
                                .tint(Brand.fill)
                                .foregroundStyle(Brand.onFill)
                                .controlSize(.small)
                                .disabled(busy)
                        case .reopen:
                            Button("Reopen", systemImage: "arrow.uturn.backward") { onAction(.reopen) }
                                .buttonStyle(.glass)
                                .controlSize(.small)
                                .disabled(busy)
                        case .cancel:
                            Button("Cancel", systemImage: "xmark") { onAction(.cancel) }
                                .buttonStyle(.glass)
                                .controlSize(.small)
                                .disabled(busy)
                        case .assign:
                            EmptyView()
                        }
                    }
                }
            }
        }
    }

    private var availableActions: [TaskAction] {
        switch task.state {
        case .ready: [.complete, .block, .cancel]
        case .waiting: [.block, .cancel]
        case .blocked: [.unblock, .complete, .cancel]
        case .failed: [.reopen, .cancel]
        case .claimed, .completed, .canceled: []
        }
    }

    private func actorLabel(_ actor: TaskActor) -> String {
        if actor.agent == true {
            let name = actor.displayName ?? Agents.label(actor.name)
            return actor.owner.map { "\(name) via \($0)" } ?? name
        }
        return actor.name
    }
}
