import SwiftUI

/// Account details, live connection state, board members/agents, and sign-out.
struct SettingsScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(BoardStore.self) private var store
    @AppStorage("familyBoard.inlineReplies") private var inlineReplies = true
    @State private var confirmingSignOut = false

    private var peopleOnly: [Person] { store.people.filter { $0.agent == nil } }
    private var agentsOnly: [Person] { store.people.filter { $0.agent != nil } }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 14) {
                        Text(initials(store.me.name))
                            .font(.title3.weight(.semibold))
                            .foregroundStyle(Brand.onFill)
                            .frame(width: 52, height: 52)
                            .background(Brand.fill.gradient, in: .circle)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(store.me.name).font(.headline)
                            Text(store.me.email).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }

                Section("Conversations") {
                    Picker("Reply Layout", selection: $inlineReplies) {
                        Text("In the Channel").tag(true)
                        Text("Separate Thread").tag(false)
                    }
                }

                Section("Connection") {
                    LabeledContent("Server") {
                        Text(session.isMock ? "Sample Data" : session.baseURL)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    LabeledContent("Live Updates") {
                        HStack(spacing: 6) {
                            LiveIndicator()
                            Text(liveLabel).foregroundStyle(.secondary)
                        }
                    }
                }

                if !peopleOnly.isEmpty {
                    Section("Family") {
                        ForEach(peopleOnly) { person in
                            HStack(spacing: 10) {
                                Text(initials(person.name))
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .frame(width: 28, height: 28)
                                    .background(.fill.secondary, in: .circle)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(person.name)
                                    Text("@\(person.handle)").font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }

                if !agentsOnly.isEmpty {
                    Section("Agents") {
                        ForEach(agentsOnly) { agent in
                            HStack(spacing: 10) {
                                let name = agent.displayName ?? Agents.label(agent.agent ?? agent.name)
                                let tint = agent.agent.map { Agents.color($0, chosen: nil) } ?? Brand.primary
                                if let path = agent.avatar {
                                    AvatarFrame(size: 28, uncropped: agent.showsUncroppedAvatar, outlined: false) {
                                        RemoteImage(path: path, contentMode: agent.showsUncroppedAvatar ? .fit : .fill) {
                                            agentFallback(agent, tint: tint)
                                        }
                                    }
                                } else {
                                    agentFallback(agent, tint: tint)
                                }
                                VStack(alignment: .leading, spacing: 1) {
                                    HStack(spacing: 4) {
                                        Text(name).fontWeight(.medium)
                                        if let owner = agent.owner {
                                            Text("via \(owner)").font(.footnote).foregroundStyle(.secondary)
                                        }
                                    }
                                    Text("@\(agent.handle)").font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }

                Section {
                    Button("Sign Out", role: .destructive) {
                        confirmingSignOut = true
                    }
                    .frame(maxWidth: .infinity, alignment: .center)
                }
            }
            .navigationTitle("Settings")
            .confirmationDialog("Sign out of Family Board?", isPresented: $confirmingSignOut, titleVisibility: .visible) {
                Button("Sign Out", role: .destructive) {
                    Task { await session.signOut() }
                }
                Button("Cancel", role: .cancel) {}
            }
        }
    }

    @ViewBuilder
    private func agentFallback(_ agent: Person, tint: Color) -> some View {
        if let key = agent.agent, let logo = Agents.bundledLogo(key, agentName: agent.displayName) {
            Image(uiImage: logo)
                .resizable()
                .aspectRatio(contentMode: .fill)
                .frame(width: 28, height: 28)
                .clipShape(.circle)
        } else {
            Image(systemName: "sparkles")
                .font(.caption.weight(.semibold))
                .foregroundStyle(tint)
                .frame(width: 28, height: 28)
                .background(tint.opacity(0.14), in: .circle)
        }
    }

    private var liveLabel: String {
        switch store.liveState {
        case .live: "Connected"
        case .connecting: "Connecting…"
        case .offline: "Offline"
        }
    }
}
