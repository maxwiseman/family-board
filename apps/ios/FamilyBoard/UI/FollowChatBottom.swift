import SwiftUI

/// The previous layout is what tells us whether to follow. After a new message is
/// laid out, even a reader who was at the very bottom can appear to be far above it.
struct ChatBottomSnapshot: Equatable {
    let loaded: Bool
    let lastMessageID: String?
    let distanceFromBottom: CGFloat

    static let tolerance: CGFloat = 56

    func shouldFollow(after previous: Self, opensAtBottom: Bool) -> Bool {
        guard loaded, distanceFromBottom > 1 else { return false }
        if !previous.loaded { return opensAtBottom }
        return lastMessageID != nil
            && lastMessageID != previous.lastMessageID
            && previous.distanceFromBottom <= Self.tolerance
    }
}

private struct FollowChatBottom: ViewModifier {
    let lastMessageID: String?
    let loaded: Bool
    let opensAtBottom: Bool

    @State private var position = ScrollPosition()

    func body(content: Content) -> some View {
        content
            .defaultScrollAnchor(opensAtBottom ? .bottom : .top, for: .initialOffset)
            .defaultScrollAnchor(opensAtBottom ? .bottom : .top, for: .alignment)
            .scrollPosition($position)
            .onScrollGeometryChange(for: ChatBottomSnapshot.self) { geometry in
                let distance = geometry.contentSize.height + geometry.contentInsets.bottom
                    - geometry.contentOffset.y - geometry.containerSize.height
                return ChatBottomSnapshot(
                    loaded: loaded,
                    lastMessageID: lastMessageID,
                    distanceFromBottom: max(0, distance)
                )
            } action: { previous, current in
                if current.shouldFollow(after: previous, opensAtBottom: opensAtBottom) {
                    position.scrollTo(edge: .bottom)
                }
            }
    }
}

extension View {
    func followChatBottom(lastMessageID: String?, loaded: Bool, opensAtBottom: Bool = false) -> some View {
        modifier(FollowChatBottom(lastMessageID: lastMessageID, loaded: loaded, opensAtBottom: opensAtBottom))
    }
}
