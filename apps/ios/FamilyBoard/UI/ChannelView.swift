import SwiftUI

/// A channel's conversation, newest at the bottom, with the glass composer pinned below.
struct ChannelView: View {
    @Environment(BoardStore.self) private var store
    let channel: String
    @Binding var path: [Route]

    var body: some View {
        let title = store.channels.value?.first(where: { $0.path == channel })?.displayName ?? channel
        let feed = store.feed(channel)
        let messages = feed.value ?? []
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ChannelIntro(channel: title)
                ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                    let previous = index > 0 ? messages[index - 1] : nil
                    if previous == nil || !Calendar.current.isDate(previous!.date, inSameDayAs: message.date) {
                        DaySeparator(date: message.date)
                    }
                    MessageRow(
                        message: message,
                        compact: isContinuation(message, after: previous),
                        onOpenThread: { path.append(.thread(id: message.id, channel: channel)) }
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
            Composer(channel: channel, placeholder: "Message #\(title)") { text, attachments in
                try await store.send(text, channel: channel, attachments: attachments)
            }
        }
        .navigationTitle("#\(title)")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { LiveIndicator().padding(.horizontal, 6) }
        }
        .refreshable { await store.loadFeed(channel) }
        .task { await store.loadFeed(channel) }
    }

    /// Back-to-back messages from the same sender within 5 minutes share one header.
    private func isContinuation(_ message: Message, after previous: Message?) -> Bool {
        guard let previous, previous.author == message.author, (previous.replyCount ?? 0) == 0,
              previous.task == nil, message.task == nil else { return false }
        return message.date.timeIntervalSince(previous.date) < 5 * 60
    }
}

private struct ChannelIntro: View {
    let channel: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("#\(channel)").font(.title.bold())
            Text("This is the very beginning of the #\(channel) channel.")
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
