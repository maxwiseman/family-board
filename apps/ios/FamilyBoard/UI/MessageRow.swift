import SwiftUI

struct MessageRow: View {
    @Environment(BoardStore.self) private var store
    let message: Message
    var compact = false
    var onOpenThread: (() -> Void)?
    var threadID: String?
    var inlineReplyAction = false
    /// Off where something else beside the message already says the task's state.
    var showsTaskBadge = true
    @State private var error: String?
    @State private var reactionBusy = false
    @State private var askingForEmoji = false
    @State private var editingMessage: Message?
    @State private var customEmoji = ""

    private let quickReactions = ["👍", "❤️", "😂", "🎉", "👀", "🙏"]
    @State private var swipeOffset: CGFloat = 0
    @State private var swipeTriggered = false

    private let replyThreshold: CGFloat = 54

    var body: some View {
        ZStack(alignment: .leading) {
            if onOpenThread != nil && swipeOffset > 4 {
                let progress = min(swipeOffset / replyThreshold, 1)
                Image(systemName: "arrowshape.turn.up.left.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(swipeTriggered ? Brand.onFill : Brand.primary)
                    .frame(width: 32, height: 32)
                    .background(
                        Circle().fill(swipeTriggered ? Brand.fill : Brand.primary.opacity(0.14))
                    )
                    .scaleEffect(0.65 + 0.35 * progress)
                    .opacity(Double(progress))
                    .padding(.leading, 16)
            }

            rowContent
                .offset(x: swipeOffset)
                .gesture(swipeReplyGesture)
        }
    }

    private var swipeReplyGesture: some Gesture {
        DragGesture(minimumDistance: 16, coordinateSpace: .local)
            .onChanged { value in
                guard onOpenThread != nil else { return }
                let dx = value.translation.width
                let dy = value.translation.height
                // Only engage on clearly horizontal right-swipes so vertical scrolling stays smooth.
                guard dx > 0, abs(dx) > abs(dy) * 1.4 else { return }
                // Rubber-band past the threshold.
                let clamped = dx <= replyThreshold
                    ? dx
                    : replyThreshold + (dx - replyThreshold) * 0.25
                swipeOffset = min(clamped, 84)
                let crossed = swipeOffset >= replyThreshold
                if crossed && !swipeTriggered {
                    swipeTriggered = true
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                } else if !crossed && swipeTriggered {
                    swipeTriggered = false
                }
            }
            .onEnded { _ in
                let shouldOpen = swipeTriggered
                withAnimation(.spring(duration: 0.28, bounce: 0.2)) {
                    swipeOffset = 0
                }
                swipeTriggered = false
                if shouldOpen {
                    onOpenThread?()
                }
            }
    }

    private var rowContent: some View {
        HStack(alignment: .top, spacing: 10) {
            if compact {
                Color.clear.frame(width: 36, height: 1)
            } else {
                SenderAvatar(message: message, size: 36)
            }
            VStack(alignment: .leading, spacing: 3) {
                if let parent = message.replyTo {
                    Label("In reply to \(parent.label)", systemImage: "arrowshape.turn.up.left")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if !compact { header }
                if message.deleted == true {
                    Text(message.text.isEmpty ? "This message was deleted." : message.text)
                        .italic()
                        .foregroundStyle(.secondary)
                } else if !message.text.isEmpty {
                    BoardMessageText(text: message.text, mentions: message.mentions)
                        .font(.body)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if message.editedAt != nil && message.deleted != true {
                    Text("edited")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .accessibilityLabel("Edited message")
                }
                if let attachments = message.attachments, !attachments.isEmpty {
                    AttachmentsView(attachments: attachments)
                }
                if message.deleted != true, let reactions = message.reactions, !reactions.isEmpty {
                    reactionBadges(reactions)
                }
                if let error {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
                if let replies = message.replyCount, replies > 0, let onOpenThread {
                    Button(action: onOpenThread) {
                        Text(replies == 1 ? "1 reply" : "\(replies) replies")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Brand.primary)
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if message.deleted != true {
                reactionPicker
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, compact ? 2 : 10)
        .padding(.bottom, 2)
        .contentShape(.rect)
        .contentShape(.contextMenuPreview, .rect(cornerRadius: 14))
        .onTapGesture { if !inlineReplyAction { onOpenThread?() } }
        .alert("Add a reaction", isPresented: $askingForEmoji) {
            TextField("One emoji", text: $customEmoji)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
            Button("Cancel", role: .cancel) {}
            Button("Add") {
                toggleReaction(MessageReaction.canonical(enteredEmoji), remove: false)
            }
            .disabled(enteredEmoji.count != 1)
        } message: {
            Text("Choose one emoji using your keyboard, or paste it here.")
        }
        .sheet(item: $editingMessage) { original in
            if let revision = original.revision {
                MessageEditSheet(message: original) { text in
                    try await store.edit(text, message: original, revision: revision, threadID: threadID)
                }
            }
        }
        .contextMenu {
            if message.canEdit == true, message.revision != nil, message.deleted != true {
                Button("Edit Message", systemImage: "pencil") { editingMessage = message }
            }
            if message.deleted != true {
                Button("Add Reaction…", systemImage: "face.smiling") {
                    showEmojiEntry()
                }
                .disabled(reactionBusy)
            }
            if let onOpenThread {
                Button(inlineReplyAction ? "Reply" : "Reply in Thread", systemImage: "arrowshape.turn.up.left", action: onOpenThread)
            }
            if message.task == nil && threadID == nil && message.deleted != true {
                Button("Make Task", systemImage: "checklist") {
                    makeTask()
                }
            }
            Button("Copy Text", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.text }
        }
    }

    private func makeTask() {
        error = nil
        Task {
            do {
                try await store.makeTask(message)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private var enteredEmoji: String {
        customEmoji.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func showEmojiEntry() {
        customEmoji = ""
        askingForEmoji = true
    }

    private func hasMine(_ kind: String) -> Bool {
        message.reactions?.contains { $0.kind == kind && $0.mine } == true
    }

    private func reactionBadges(_ reactions: [MessageReaction]) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 5) {
                ForEach(reactions) { reaction in
                    Button {
                        toggleReaction(reaction.kind)
                    } label: {
                        Text("\(reaction.glyph) \(reaction.names.count)")
                            .font(.footnote)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(
                                reaction.mine ? Brand.primary.opacity(0.12) : Color.secondary.opacity(0.1),
                                in: .capsule
                            )
                            .overlay {
                                Capsule().strokeBorder(
                                    reaction.mine ? Brand.primary : Color.clear,
                                    lineWidth: 1
                                )
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(reaction.mine ? [.isSelected] : [])
                    .accessibilityLabel("\(reaction.glyph): \(reaction.names.joined(separator: ", "))")
                    .accessibilityHint(reaction.mine ? "Remove your reaction" : "Add your reaction")
                }
            }
        }
        .scrollIndicators(.hidden)
        .disabled(reactionBusy)
    }

    private var reactionPicker: some View {
        Menu {
            Section("Quick reactions") {
                ForEach(quickReactions, id: \.self) { emoji in
                    let kind = MessageReaction.canonical(emoji)
                    Button("\(emoji) \(hasMine(kind) ? "Remove" : "Add")") {
                        toggleReaction(kind)
                    }
                }
                Button("Other Emoji…", systemImage: "face.smiling") {
                    showEmojiEntry()
                }
            }
            if let reactions = message.reactions, !reactions.isEmpty {
                Section("Who reacted") {
                    ForEach(reactions) { reaction in
                        Text("\(reaction.glyph) \(reaction.names.joined(separator: ", "))")
                    }
                }
            }
        } label: {
            Image(systemName: "face.smiling")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(width: 30, height: 30)
                .contentShape(.rect)
        }
        // Menus take the app's accent otherwise, putting a blue smiley on every message.
        .tint(.secondary)
        .accessibilityLabel("Reactions")
        .disabled(reactionBusy)
    }

    private func toggleReaction(_ kind: String, remove: Bool? = nil) {
        guard !reactionBusy else { return }
        let remove = remove ?? hasMine(kind)
        reactionBusy = true
        error = nil
        Task {
            defer { reactionBusy = false }
            do {
                try await store.react(kind, to: message, remove: remove, threadID: threadID)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(message.senderName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(message.senderColor ?? .primary)
                .lineLimit(1)
            if let owner = message.owner {
                Text("via \(owner)")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Text(message.date, format: .dateTime.hour().minute())
                .font(.caption)
                .foregroundStyle(.secondary)
                .layoutPriority(1)
            if showsTaskBadge, let task = message.task {
                TaskBadge(state: task.state)
                    .layoutPriority(1)
            }
        }
        // A named agent says what it is on long-press, like the web app's tooltip.
        .accessibilityElement(children: .combine)
        .accessibilityHint(message.agentName.map { "\($0) from \(Agents.label(message.agent ?? ""))" } ?? "")
    }
}

private struct MessageEditSheet: View {
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool
    @State private var draft: String
    @State private var saving = false
    @State private var conflicted = false
    @State private var error: String?
    private let original: Message
    private let save: (String) async throws -> Void

    init(message: Message, save: @escaping (String) async throws -> Void) {
        original = message
        _draft = State(initialValue: message.text)
        self.save = save
    }

    private var text: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var tooLong: Bool { text.utf16.count > 10_000 }
    private var canSave: Bool {
        !saving && !conflicted && !tooLong && !text.isEmpty && text != original.text
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                TextEditor(text: $draft)
                    .focused($focused)
                    .accessibilityLabel("Message text")
                    .disabled(saving)
                if tooLong {
                    Text("Messages can be up to 10,000 characters.")
                        .font(.footnote)
                        .foregroundStyle(.red)
                } else if let error {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
                if conflicted {
                    Button("Copy Draft", systemImage: "doc.on.doc") {
                        UIPasteboard.general.string = draft
                    }
                    .font(.footnote)
                }
            }
            .padding()
            .navigationTitle("Edit Message")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }.disabled(saving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { submit() }.disabled(!canSave)
                }
            }
            .task { focused = true }
        }
        .interactiveDismissDisabled(saving)
    }

    private func submit() {
        guard canSave else { return }
        let submitted = text
        saving = true
        error = nil
        Task {
            defer { saving = false }
            do {
                try await save(submitted)
                dismiss()
            } catch let failure {
                error = failure.localizedDescription
                conflicted = (failure as? BoardError)?.status == 409
            }
        }
    }
}

/// A person's picture or initials, or an agent's logo (or its own picture).
struct SenderAvatar: View {
    let message: Message
    var size: CGFloat = 36

    var body: some View {
        AvatarFrame(size: size, uncropped: message.showsUncroppedAvatar, outlined: true) {
            if let agent = message.agent {
                if let avatar = message.avatar {
                    RemoteImage(path: avatar, contentMode: message.showsUncroppedAvatar ? .fit : .fill) {
                        AvatarFrame(size: size, uncropped: false, outlined: message.showsUncroppedAvatar) {
                            bundledAgentLogo(agent)
                        }
                    }
                } else if let bundled = Agents.bundledLogo(agent, agentName: message.agentName) {
                    Image(uiImage: bundled)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                } else if let path = Agents.logoPath(agent) {
                    RemoteImage(path: path) { botIcon }
                        .padding(Agents.logoNeedsPadding(path) ? size * 0.15 : 0)
                        .background(.background.secondary)
                } else {
                    botIcon
                }
            } else if let avatar = message.avatar {
                RemoteImage(path: avatar) { initialsView }
            } else {
                initialsView
            }
        }
    }

    private var initialsView: some View {
        Text(initials(message.author))
            .font(.system(size: size * 0.36, weight: .semibold))
            .foregroundStyle(.secondary)
            .frame(width: size, height: size)
            .background(.fill.secondary)
    }

    private var botIcon: some View {
        Image(systemName: "sparkles")
            .font(.system(size: size * 0.42, weight: .semibold))
            .foregroundStyle(message.senderColor ?? .secondary)
            .frame(width: size, height: size)
            .background(.fill.secondary)
    }

    @ViewBuilder
    private func bundledAgentLogo(_ agent: String) -> some View {
        if let bundled = Agents.bundledLogo(agent, agentName: message.agentName) {
            Image(uiImage: bundled).resizable().aspectRatio(contentMode: .fill)
        } else {
            botIcon
        }
    }
}

/// Someone from the people list: a member's photo or initials, or an assistant's picture or logo.
struct PersonAvatar: View {
    let person: Person
    var size: CGFloat = 28

    var body: some View {
        if let agent = person.agent {
            AvatarFrame(size: size, uncropped: person.showsUncroppedAvatar, outlined: false) {
                if let path = person.avatar {
                    RemoteImage(path: path, contentMode: person.showsUncroppedAvatar ? .fit : .fill) {
                        agentFallback(agent)
                    }
                } else {
                    agentFallback(agent)
                }
            }
        } else {
            MemberAvatar(name: person.name, avatar: person.avatar, size: size)
        }
    }

    @ViewBuilder
    private func agentFallback(_ agent: String) -> some View {
        if let logo = Agents.bundledLogo(agent, agentName: person.displayName) {
            Image(uiImage: logo).resizable().aspectRatio(contentMode: .fill)
                .frame(width: size, height: size)
                .clipShape(.circle)
        } else {
            let tint = Agents.color(agent, chosen: nil)
            Image(systemName: "sparkles")
                .font(.system(size: size * 0.42, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: size, height: size)
                .background(tint.opacity(0.14), in: .circle)
        }
    }
}

struct MemberAvatar: View {
    let name: String
    let avatar: String?
    var size: CGFloat = 36

    var body: some View {
        AvatarFrame(size: size, uncropped: false, outlined: true) {
            if let avatar {
                RemoteImage(path: avatar) { fallback }
            } else {
                fallback
            }
        }
        .accessibilityHidden(true)
    }

    private var fallback: some View {
        Text(initials(name))
            .font(.system(size: size * 0.36, weight: .semibold))
            .foregroundStyle(.secondary)
            .frame(width: size, height: size)
            .background(.fill.secondary)
    }
}

/// Keep avatar layout stable without applying a circular mask or border to a transparent image.
struct AvatarFrame<Content: View>: View {
    let size: CGFloat
    let uncropped: Bool
    let outlined: Bool
    @ViewBuilder var content: () -> Content

    var body: some View {
        let framed = content().frame(width: size, height: size)
        if uncropped {
            framed
        } else {
            framed.clipShape(.circle)
                .overlay {
                    if outlined { Circle().strokeBorder(.separator, lineWidth: 0.5) }
                }
        }
    }
}

struct AttachmentsView: View {
    let attachments: [MessageAttachment]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(attachments) { file in
                if file.isImage {
                    RemoteImage(path: "/api/family/attachments/\(file.id)", contentMode: .fit) {
                        RoundedRectangle(cornerRadius: 14).fill(.fill.tertiary).frame(height: 160)
                    }
                    .frame(maxWidth: 260, maxHeight: 260, alignment: .leading)
                    .clipShape(.rect(cornerRadius: 14))
                } else {
                    HStack(spacing: 10) {
                        Image(systemName: "doc.text").foregroundStyle(.secondary)
                        VStack(alignment: .leading) {
                            Text(file.name).font(.subheadline.weight(.medium)).lineLimit(1)
                            Text(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .padding(10)
                    .background(.fill.tertiary, in: .rect(cornerRadius: 14))
                }
            }
        }
        .padding(.top, 4)
    }
}

struct TaskBadge: View {
    let state: TaskState

    var body: some View {
        let (label, icon): (String, String) = switch state {
        case .waiting: ("Waiting", "clock")
        case .ready: ("To do", "circle.dashed")
        case .claimed: ("In progress", "circle.dotted.circle")
        case .blocked: ("Blocked", "hand.raised.fill")
        case .completed: ("Done", "checkmark")
        case .failed: ("Failed", "xmark")
        case .canceled: ("Canceled", "slash.circle")
        }
        HStack(spacing: 3) {
            Image(systemName: icon).accessibilityHidden(true)
            Text(label)
        }
        .font(.caption2.weight(.semibold))
        .lineLimit(1)
        .foregroundStyle(state.color)
        .padding(.horizontal, 7)
        .padding(.vertical, 3)
        .background(state.color.opacity(0.14), in: .capsule)
    }
}
