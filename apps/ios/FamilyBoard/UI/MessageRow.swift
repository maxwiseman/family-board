import SwiftUI

struct MessageRow: View {
    @Environment(BoardStore.self) private var store
    let message: Message
    var compact = false
    var onOpenThread: (() -> Void)?
    var threadID: String?
    @State private var error: String?
    @State private var reactionBusy = false
    @State private var swipeOffset: CGFloat = 0
    @State private var swipeTriggered = false

    private let replyThreshold: CGFloat = 54

    var body: some View {
        ZStack(alignment: .leading) {
            if onOpenThread != nil && swipeOffset > 4 {
                let progress = min(swipeOffset / replyThreshold, 1)
                Image(systemName: "arrowshape.turn.up.left.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(swipeTriggered ? .white : Brand.primary)
                    .frame(width: 32, height: 32)
                    .background(
                        Circle().fill(swipeTriggered ? Brand.primary : Brand.primary.opacity(0.14))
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
                if !compact { header }
                if !message.text.isEmpty {
                    Text(Mentions.attributed(message.text, mentions: message.mentions, tint: .accentColor))
                        .font(.body)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let attachments = message.attachments, !attachments.isEmpty {
                    AttachmentsView(attachments: attachments)
                }
                if message.deleted != true {
                    reactionBar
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
        }
        .padding(.horizontal, 16)
        .padding(.top, compact ? 2 : 10)
        .padding(.bottom, 2)
        .contentShape(.rect)
        .contentShape(.contextMenuPreview, .rect(cornerRadius: 14))
        .onTapGesture { onOpenThread?() }
        .contextMenu {
            if let onOpenThread {
                Button("Reply in Thread", systemImage: "arrowshape.turn.up.left", action: onOpenThread)
            }
            if message.task == nil {
                Button("Make Task", systemImage: "checklist") {
                    Task { try? await store.makeTask(message) }
                }
            }
            Button("Copy Text", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.text }
        }
    }

    private func reaction(_ kind: ReactionKind) -> MessageReaction? {
        message.reactions?.first { $0.kind == kind.rawValue }
    }

    private var reactionBar: some View {
        HStack(spacing: 5) {
            ForEach(ReactionKind.allCases, id: \.self) { kind in
                if let reaction = reaction(kind), !reaction.names.isEmpty {
                    Button {
                        toggleReaction(kind)
                    } label: {
                        Text("\(kind.emoji) \(reaction.names.count)")
                            .font(.footnote)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(
                                reaction.mine ? Brand.primary.opacity(0.17) : Color.secondary.opacity(0.1),
                                in: .capsule
                            )
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(kind.label): \(reaction.names.joined(separator: ", "))")
                    .accessibilityHint(reaction.mine ? "Remove your reaction" : "Add your reaction")
                }
            }
            Menu {
                ForEach(ReactionKind.allCases, id: \.self) { kind in
                    let summary = reaction(kind)
                    Section {
                        Button("\(kind.emoji) \(summary?.mine == true ? "Remove" : "Add") \(kind.label.lowercased())") {
                            toggleReaction(kind)
                        }
                    } header: {
                        if let names = summary?.names, !names.isEmpty {
                            Text(names.joined(separator: ", "))
                        }
                    }
                }
            } label: {
                Image(systemName: "face.smiling")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .frame(width: 34, height: 30)
                    .contentShape(.rect)
            }
            .accessibilityLabel("Reactions")
        }
        .disabled(reactionBusy)
    }

    private func toggleReaction(_ kind: ReactionKind) {
        guard !reactionBusy else { return }
        let remove = reaction(kind)?.mine == true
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
                .foregroundStyle(.tertiary)
            if let task = message.task {
                TaskBadge(state: task.state)
            }
        }
        // A named agent says what it is on long-press, like the web app's tooltip.
        .accessibilityElement(children: .combine)
        .accessibilityHint(message.agentName.map { "\($0) from \(Agents.label(message.agent ?? ""))" } ?? "")
    }
}

/// A person's picture or initials, or an agent's logo (or its own picture).
struct SenderAvatar: View {
    let message: Message
    var size: CGFloat = 36

    var body: some View {
        Group {
            if let agent = message.agent {
                if let avatar = message.avatar {
                    RemoteImage(path: avatar) { bundledAgentLogo(agent) }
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
        .frame(width: size, height: size)
        .clipShape(.circle)
        .overlay(Circle().strokeBorder(.separator, lineWidth: 0.5))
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
        let (label, icon, color): (String, String, Color) = switch state {
        case .waiting: ("Waiting", "clock", .secondary)
        case .ready: ("To do", "circle.dashed", .secondary)
        case .claimed: ("In progress", "circle.dotted.circle", .blue)
        case .blocked: ("Blocked", "hand.raised.fill", .red)
        case .completed: ("Done", "checkmark", .green)
        case .failed: ("Failed", "xmark", .red)
        case .canceled: ("Canceled", "slash.circle", .secondary)
        }
        Label(label, systemImage: icon)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(color.opacity(0.14), in: .capsule)
    }
}
