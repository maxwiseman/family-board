import SwiftUI

enum AppTab: String { case chats, tasks, settings }

/// The signed-in app: chats, tasks, and settings in a Liquid Glass tab bar.
struct MainView: View {
    @State var store: BoardStore
    @State private var selectedTab: AppTab = {
        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "-tab"), args.indices.contains(i + 1),
           let tab = AppTab(rawValue: args[i + 1]) { return tab }
        return .chats
    }()
    @Environment(\.scenePhase) private var scenePhase

    private var openTasks: Int {
        (store.tasks.value ?? []).filter { [.waiting, .ready, .claimed, .blocked].contains($0.task?.state) }.count
    }

    var body: some View {
        TabView(selection: $selectedTab) {
            Tab("Chats", systemImage: "bubble.left.and.bubble.right.fill", value: AppTab.chats) {
                ChannelsScreen()
            }
            Tab("Tasks", systemImage: "checklist", value: AppTab.tasks) {
                TasksScreen()
            }
            .badge(openTasks)
            Tab("Settings", systemImage: "gearshape.fill", value: AppTab.settings) {
                SettingsScreen()
            }
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        .environment(store)
        .task {
            async let channels: Void = store.loadChannels()
            async let tasks: Void = store.loadTasks()
            async let people: Void = store.loadPeople()
            _ = await (channels, tasks, people)
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            // Hold the live connection only while the app is on screen.
            if phase == .active { store.startLive() } else if phase == .background { store.stopLive() }
        }
    }
}

/// A small dot showing whether live updates are flowing.
struct LiveIndicator: View {
    @Environment(BoardStore.self) private var store

    var body: some View {
        let (color, label): (Color, String) = switch store.liveState {
        case .live: (.green, "Live")
        case .connecting: (.orange, "Connecting")
        case .offline: (.secondary, "Offline")
        }
        Circle().fill(color).frame(width: 8, height: 8)
            .accessibilityLabel(label)
            .help(label)
    }
}
