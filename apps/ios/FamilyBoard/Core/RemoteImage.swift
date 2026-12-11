import SwiftUI
import UIKit

/// Loads board images with the session's credentials (AsyncImage can't send headers) and keeps
/// them in memory so scrolling doesn't refetch.
@MainActor
final class ImageCache {
    static let shared = ImageCache()
    private let cache = NSCache<NSString, UIImage>()
    private var inflight: [String: Task<UIImage?, Never>] = [:]

    func image(_ path: String, store: BoardStore) async -> UIImage? {
        if let hit = cache.object(forKey: path as NSString) { return hit }
        if let task = inflight[path] { return await task.value }
        let task = Task { () -> UIImage? in
            guard let data = try? await store.imageData(path) else { return nil }
            return UIImage(data: data)
        }
        inflight[path] = task
        let image = await task.value
        inflight[path] = nil
        if let image { cache.setObject(image, forKey: path as NSString) }
        return image
    }

    func cached(_ path: String) -> UIImage? { cache.object(forKey: path as NSString) }
}

struct RemoteImage<Placeholder: View>: View {
    let path: String
    var contentMode: ContentMode = .fill
    @ViewBuilder var placeholder: () -> Placeholder

    @Environment(BoardStore.self) private var store
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image = image ?? ImageCache.shared.cached(path) {
                Image(uiImage: image).resizable().aspectRatio(contentMode: contentMode)
            } else {
                placeholder()
            }
        }
        .task(id: path) { image = await ImageCache.shared.image(path, store: store) }
    }
}
