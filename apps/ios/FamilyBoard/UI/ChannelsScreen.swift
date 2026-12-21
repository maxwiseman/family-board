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
    @State private var choosingRecipient = false

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    ForEach((store.channels.value ?? []).filter { $0.directMemberId == nil }) { channel in
                        NavigationLink(value: Route.channel(channel.path)) {
                            ChannelRow(channel: channel)
                        }
                    }
                } header: {
                    Text("Channels")
                } footer: {
                    if let error = store.channels.error {
                        Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
                    }
                }
                Section("Direct Messages") {
                    ForEach((store.channels.value ?? []).filter { $0.directMemberId != nil }) { channel in
                        NavigationLink(value: Route.channel(channel.path)) {
                            ChannelRow(channel: channel)
                        }
                    }
                    Button {
                        choosingRecipient = true
                    } label: {
                        // Laid out like the rows above, so its icon and text share their columns.
                        HStack(spacing: 12) {
                            Image(systemName: "square.and.pencil")
                                .font(.body.weight(.semibold))
                                .frame(width: 36, height: 36)
                                .background(Brand.primary.opacity(0.12), in: .circle)
                                .accessibilityHidden(true)
                            Text("New Direct Message")
                        }
                        .foregroundStyle(Brand.primary)
                        .padding(.vertical, 2)
                    }
                }
            }
            .sheet(isPresented: $choosingRecipient) {
                RecipientPicker { channel in path.append(.channel(channel)) }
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
                // A status light, not a button, so no glass behind it.
                .sharedBackgroundVisibility(.hidden)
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
            if channel.directMemberId != nil {
                MemberAvatar(name: channel.displayName, avatar: channel.avatar)
            } else {
                Image(systemName: channel.isPrivate == true ? "lock" : "number")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 36, height: 36)
                    .background(.fill.tertiary, in: .rect(cornerRadius: 10))
            }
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

private struct RecipientPicker: View {
    @Environment(BoardStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var loading = true
    @State private var opening: String?
    @State private var error: String?
    let onOpen: (String) -> Void

    private var matches: [Person] {
        store.people.filter { person in
            person.agent == nil && person.id != "family:member:\(store.me.id)" &&
                (search.isEmpty || "\(person.name) @\(person.handle)".localizedCaseInsensitiveContains(search))
        }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(matches) { person in
                        Button {
                            open(person)
                        } label: {
                            HStack(spacing: 12) {
                                MemberAvatar(name: person.name, avatar: person.avatar)
                                Text(person.name).foregroundStyle(.primary)
                                Spacer()
                                if opening == person.id { ProgressView() }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(opening != nil)
                    }
                    if matches.isEmpty {
                        if loading {
                            ProgressView()
                        } else if store.peopleError == nil {
                            Text(search.isEmpty ? "No other family members yet." : "No matching family members.")
                                .foregroundStyle(.secondary)
                        }
                    }
                } footer: {
                    Text("Assistants connected to either account can read and reply.")
                }
                if let issue = error ?? store.peopleError {
                    Text(issue).foregroundStyle(.red)
                }
            }
            .navigationTitle("New Direct Message")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $search, prompt: "Find a family member")
            .task { await store.loadPeople(); loading = false }
            .refreshable { await store.loadPeople() }
            .interactiveDismissDisabled(opening != nil)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", role: .cancel) { dismiss() }.disabled(opening != nil)
                }
            }
        }
    }

    private func open(_ person: Person) {
        guard opening == nil else { return }
        opening = person.id
        error = nil
        Task {
            do {
                let channel = try await store.openDirectMessage(with: person)
                dismiss()
                onOpen(channel)
            } catch {
                self.error = error.localizedDescription
                opening = nil
            }
        }
    }
}
