import PhotosUI
import SwiftUI

/// The Liquid Glass message bar: attach, type (with @mention suggestions), send.
struct Composer: View {
    @Environment(BoardStore.self) private var store
    let channel: String
    let placeholder: String
    var focusRequest = 0
    let send: (String, [MessageAttachment]) async throws -> Void

    @State private var text = ""
    @State private var attachments: [MessageAttachment] = []
    @State private var uploading = 0
    @State private var picked: [PhotosPickerItem] = []
    @State private var sending = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private var canSend: Bool {
        !sending && uploading == 0 && (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty)
    }

    /// The `@query` being typed at the end of the text, if any.
    private var mentionQuery: String? {
        guard let match = text.firstMatch(of: /(?:^|\s)@([\p{L}\p{N}._\/-]*)$/) else { return nil }
        return String(match.output.1)
    }

    private var suggestions: [Person] {
        guard let query = mentionQuery?.lowercased() else { return [] }
        return store.people(in: channel).filter {
            query.isEmpty || "\($0.name) \($0.handle) \($0.agent.map(Agents.label) ?? "")".lowercased().contains(query)
        }
        .prefix(6).map { $0 }
    }

    var body: some View {
        VStack(spacing: 8) {
            if !suggestions.isEmpty { mentionBar }
            if !attachments.isEmpty || uploading > 0 { attachmentBar }
            if let error {
                Text(error).font(.footnote).foregroundStyle(.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 6)
            }
            GlassEffectContainer(spacing: 10) {
                HStack(alignment: .bottom, spacing: 10) {
                    PhotosPicker(selection: $picked, maxSelectionCount: 10, matching: .images) {
                        Image(systemName: "plus")
                            .font(.title3.weight(.medium))
                            .frame(width: 44, height: 44)
                    }
                    .glassEffect(.regular.interactive(), in: .circle)
                    .accessibilityLabel("Attach photos")

                    HStack(alignment: .bottom, spacing: 6) {
                        TextField(placeholder, text: $text, axis: .vertical)
                            .lineLimit(1...6)
                            .tint(.primary)
                            .focused($focused)
                            .padding(.vertical, 11)
                            .padding(.leading, 16)
                        Button(action: submit) {
                            Group {
                                if sending {
                                    ProgressView().controlSize(.small).tint(Brand.onFill)
                                } else {
                                    Image(systemName: "arrow.up")
                                        .font(.subheadline.weight(.bold))
                                }
                            }
                            .foregroundStyle(canSend ? Brand.onFill : .secondary)
                            .frame(width: 32, height: 32)
                            .background(
                                Circle().fill(canSend ? Brand.fill : Color.secondary.opacity(0.18))
                            )
                        }
                        .buttonStyle(.plain)
                        .disabled(!canSend)
                        .padding(.trailing, 6)
                        .padding(.vertical, 6)
                        .accessibilityLabel("Send")
                    }
                    .frame(minHeight: 44)
                    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 22))
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
        .onChange(of: focusRequest) { _, _ in focused = true }
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            for item in items { upload(item) }
        }
    }

    private var mentionBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            GlassEffectContainer(spacing: 8) {
                HStack(spacing: 8) {
                    ForEach(suggestions) { person in
                        Button { insert(person) } label: {
                            HStack(spacing: 6) {
                                Text(person.agent != nil ? (person.displayName ?? Agents.label(person.agent!)) : person.name)
                                    .fontWeight(.semibold)
                                if let owner = person.owner {
                                    Text("via \(owner)").foregroundStyle(.secondary)
                                }
                            }
                            .font(.subheadline)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                        }
                        .buttonStyle(.plain)
                        .glassEffect(.regular.interactive(), in: .capsule)
                    }
                }
                .padding(.horizontal, 4)
            }
        }
        .scrollClipDisabled()
    }

    private var attachmentBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(attachments) { file in
                    HStack(spacing: 6) {
                        Image(systemName: file.isImage ? "photo" : "doc")
                        Text(file.name).lineLimit(1).frame(maxWidth: 120)
                        Button("Remove", systemImage: "xmark.circle.fill") {
                            attachments.removeAll { $0.id == file.id }
                        }
                        .labelStyle(.iconOnly)
                        .foregroundStyle(.secondary)
                    }
                    .font(.footnote)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .glassEffect(in: .capsule)
                }
                if uploading > 0 {
                    ProgressView().padding(.horizontal, 10)
                }
            }
            .padding(.horizontal, 4)
        }
        .scrollClipDisabled()
    }

    private func insert(_ person: Person) {
        guard let query = mentionQuery else { return }
        text.removeLast(query.count + 1)
        text += "@\(person.handle) "
    }

    private func upload(_ item: PhotosPickerItem) {
        uploading += 1
        Task {
            defer { uploading -= 1 }
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else { return }
                let type = item.supportedContentTypes.first?.preferredMIMEType ?? "image/jpeg"
                let ext = item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
                guard data.count <= 4 * 1024 * 1024 else {
                    error = "Photos can be up to 4 MB."
                    return
                }
                attachments.append(try await store.upload(data, name: "photo.\(ext)", type: type, channel: channel))
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func submit() {
        guard canSend else { return }
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        sending = true
        error = nil
        Task {
            do {
                try await send(body, attachments)
                text = ""
                attachments = []
            } catch {
                self.error = error.localizedDescription
            }
            sending = false
        }
    }
}
