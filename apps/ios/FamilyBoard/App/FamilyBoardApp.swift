import SwiftUI

@main
struct FamilyBoardApp: App {
    /// `-mockData` runs on sample data with no server (for previews and screenshots).
    @State private var session = SessionStore(mock: CommandLine.arguments.contains("-mockData"))

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .tint(Brand.primary)
        }
    }
}

struct RootView: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Group {
            switch session.phase {
            case .restoring:
                ProgressView().controlSize(.large)
            case .signedOut:
                SignInView()
            case let .signedIn(user):
                MainView(store: BoardStore(service: session.service, me: user))
                    .id(user.id)
            }
        }
        .task { await session.restore() }
        .animation(.smooth, value: session.user?.id)
    }
}
