import SwiftUI

/// A channel's conversation, newest at the bottom, with the glass composer pinned below.
struct ChannelView: View {
    @Environment(BoardStore.self) private var store
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @State private var panelThread: String?
    @State private var focusRequest = 0
    @AppStorage("familyBoard.inlineReplies") private var inlineReplies = true
    @State private var replyTarget: (id: String, label: String)?
    let channel: String
    @Binding var path: [Route]

    var body: some View {
        HStack(spacing: 0) {
            channelConversation
                .frame(maxWidth: .infinity)
            if !inlineReplies, horizontalSizeClass == .regular, let panelThread {
                Divider()
                VStack(spacing: 0) {
                    HStack {
                        Text("Thread").font(.headline)
                        Spacer()
                        Button { self.panelThread = nil } label: {
                            Image(systemName: "xmark")
                        }
                        .accessibilityLabel("Close thread")
                    }
                    .padding()
                    ThreadView(threadID: panelThread, channel: channel, embedded: true)
                        .id(panelThread)
                }
                .frame(idealWidth: 345, maxWidth: 380)
            }
        }
        .navigationTitle(store.conversationLabel(channel))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { LiveIndicator().padding(.horizontal, 6) }
                .sharedBackgroundVisibility(.hidden)
        }
    }

    private var channelConversation: some View {
        let title = store.conversationLabel(channel)
        let feed = store.feed(channel)
        let messages = feed.value ?? []
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ChannelIntro(channel: title, direct: store.isDirectMessage(channel))
                ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                    let previous = index > 0 ? messages[index - 1] : nil
                    if previous == nil || !Calendar.current.isDate(previous!.date, inSameDayAs: message.date) {
                        DaySeparator(date: message.date)
                    }
                    MessageRow(
                        message: message,
                        compact: isContinuation(message, after: previous),
                        onOpenThread: message.deleted == true ? nil : {
                            if inlineReplies {
                                replyTarget = (
                                    message.replyTo?.id ?? message.id,
                                    message.replyTo?.label ?? message.authorHandle.map { "@\($0)" } ?? message.author
                                )
                                focusRequest += 1
                            } else if horizontalSizeClass == .regular {
                                panelThread = message.id
                            } else {
                                path.append(.thread(id: message.id, channel: channel))
                            }
                        },
                        threadID: message.replyTo?.id,
                        inlineReplyAction: inlineReplies
                    )
                    .id(message.id)
                }
            }
            .padding(.bottom, 8)
        }
        .followChatBottom(lastMessageID: messages.last?.id, loaded: feed.value != nil, opensAtBottom: true)
        .scrollDismissesKeyboard(.interactively)
        .overlay {
            if feed.value == nil {
                if let error = feed.error {
                    ContentUnavailableView("Couldn't Load", systemImage: "wifi.exclamationmark", description: Text(error))
                } else {
                    ProgressView()
                }
            }
        }
        .safeAreaBar(edge: .bottom) {
            VStack(spacing: 3) {
                if let replyTarget {
                    HStack {
                        Text("Replying to \(replyTarget.label)")
                            .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            .lineLimit(1)
                        Spacer()
                        Button { self.replyTarget = nil; focusRequest += 1 } label: {
                            Image(systemName: "xmark").font(.caption.weight(.semibold)).padding(6)
                        }
                        .accessibilityLabel("Cancel reply")
                    }
                    .padding(.horizontal, 20)
                }
                Composer(channel: channel, placeholder: "Message \(title)", focusRequest: focusRequest) { text, attachments in
                    let target = replyTarget?.id
                    try await store.send(text, channel: channel, thread: target, attachments: attachments)
                    if replyTarget?.id == target { replyTarget = nil }
                }
            }
        }
        .refreshable { await store.loadFeed(channel) }
        .task(id: inlineReplies) {
            replyTarget = nil
            panelThread = nil
            await store.loadFeed(channel)
        }
    }

    /// Back-to-back messages from the same sender within 5 minutes share one header.
    private func isContinuation(_ message: Message, after previous: Message?) -> Bool {
        guard let previous, previous.author == message.author, (previous.replyCount ?? 0) == 0,
              previous.replyTo == nil, message.replyTo == nil,
              previous.task == nil, message.task == nil else { return false }
        return message.date.timeIntervalSince(previous.date) < 5 * 60
    }
}

private struct ChannelIntro: View {
    let channel: String
    let direct: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(channel).font(.title.bold())
            Text(direct
                 ? "Only you, \(channel), and the assistants connected to either account can read and reply."
                 : "This is the very beginning of the \(channel) channel.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 16)
        .padding(.top, 24)
        .padding(.bottom, 8)
    }
}

struct DaySeparator: View {
    let date: Date

    var body: some View {
        HStack(spacing: 10) {
            Rectangle().fill(.separator).frame(height: 0.5)
            Text(label).font(.caption.weight(.medium)).foregroundStyle(.secondary)
            Rectangle().fill(.separator).frame(height: 0.5)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private var label: String {
        if Calendar.current.isDateInToday(date) { return "Today" }
        if Calendar.current.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.weekday(.wide).month(.wide).day())
    }
}
