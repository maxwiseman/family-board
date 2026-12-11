import SwiftUI

enum Route: Hashable {
    case channel(String)
    case thread(id: String, channel: String)
}

struct ChannelsScreen: View {
    @Environment(BoardStore.self) private var store
    @State private var path: [Route] = {
        let args = CommandLine.arguments
        var routes: [Route] = []
        if let i = args.firstIndex(of: "-channel"), args.indices.contains(i + 1) {
            routes.append(.channel(args[i + 1]))
            if let t = args.firstIndex(of: "-thread"), args.indices.contains(t + 1) {
                routes.append(.thread(id: args[t + 1], channel: args[i + 1]))
            }
        }
        return routes
    }()
    @State private var newChannel = ""
    @State private var askingForChannel = false

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    ForEach(store.channels.value ?? []) { channel in
                        NavigationLink(value: Route.channel(channel.path)) {
                            ChannelRow(channel: channel)
                        }
                    }
                } footer: {
                    if let error = store.channels.error {
                        Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
                    }
                }
            }
            .overlay {
                if store.channels.value == nil, store.channels.isLoading {
                    ProgressView()
                }
            }
            .refreshable { await store.loadChannels() }
            .navigationTitle("Family Board")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    LiveIndicator().padding(.horizontal, 6)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("New Channel", systemImage: "plus") { askingForChannel = true }
                }
            }
            .alert("New Channel", isPresented: $askingForChannel) {
                TextField("weekend-plans", text: $newChannel)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Cancel", role: .cancel) { newChannel = "" }
                Button("Open") {
                    let name = newChannel.lowercased()
                        .replacingOccurrences(of: " ", with: "-")
                        .filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "/" }
                    newChannel = ""
                    if !name.isEmpty { path.append(.channel(name)) }
                }
            } message: {
                Text("It appears for everyone once you post the first message.")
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
}

private struct ChannelRow: View {
    @Environment(BoardStore.self) private var store
    let channel: Channel

    var body: some View {
        let last = store.feed(channel.path).value?.last
        HStack(spacing: 12) {
            Image(systemName: channel.isPrivate == true ? "lock" : "number")
                .font(.body.weight(.semibold))
                .foregroundStyle(.secondary)
                .frame(width: 36, height: 36)
                .background(.fill.tertiary, in: .rect(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 2) {
                Text(channel.displayName).font(.body.weight(.semibold))
                if let last {
                    Text("\(last.senderName): \(Mentions.attributed(last.text, mentions: last.mentions, tint: .secondary))")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
        }
        .padding(.vertical, 2)
        // Warm the cache so opening the channel is instant.
        .task { if store.feed(channel.path).value == nil { await store.loadFeed(channel.path) } }
    }
}
