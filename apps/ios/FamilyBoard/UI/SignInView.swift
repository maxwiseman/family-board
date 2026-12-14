import SwiftUI

struct SignInView: View {
    @Environment(SessionStore.self) private var session
    @State private var email = ""
    @State private var password = ""
    @State private var error: String?
    @State private var working = false
    @State private var showServer = false
    @FocusState private var focus: Field?

    private enum Field { case email, password }

    var body: some View {
        @Bindable var session = session
        NavigationStack {
            ScrollView {
                VStack(spacing: 28) {
                    VStack(spacing: 14) {
                        Image(systemName: "house.fill")
                            .font(.system(size: 30, weight: .semibold))
                            .foregroundStyle(Brand.onFill)
                            .frame(width: 68, height: 68)
                            .background(Brand.fill.gradient, in: .rect(cornerRadius: 18))
                        Text("Family Board").font(.largeTitle.bold())
                        Text("Sign in to your family's board")
                            .foregroundStyle(.secondary)
                    }
                    .padding(.top, 48)

                    VStack(spacing: 12) {
                        TextField("Email", text: $email)
                            .textContentType(.username)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .focused($focus, equals: .email)
                            .submitLabel(.next)
                            .onSubmit { focus = .password }
                            .padding(14)
                            .background(.fill.tertiary, in: .rect(cornerRadius: 14))
                        SecureField("Password", text: $password)
                            .textContentType(.password)
                            .focused($focus, equals: .password)
                            .submitLabel(.go)
                            .onSubmit(signIn)
                            .padding(14)
                            .background(.fill.tertiary, in: .rect(cornerRadius: 14))
                    }

                    if let error {
                        Label(error, systemImage: "exclamationmark.circle.fill")
                            .font(.callout)
                            .foregroundStyle(.red)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }

                    Button(action: signIn) {
                        Group {
                            if working { ProgressView() } else { Text("Sign In").fontWeight(.semibold) }
                        }
                        .frame(maxWidth: .infinity, minHeight: 28)
                    }
                    .buttonStyle(.glassProminent)
                    .tint(Brand.fill)
                    .foregroundStyle(Brand.onFill)
                    .controlSize(.large)
                    .disabled(email.isEmpty || password.isEmpty || working)

                    DisclosureGroup("Server", isExpanded: $showServer) {
                        TextField("https://board.example.com", text: $session.baseURL)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .padding(12)
                            .background(.fill.tertiary, in: .rect(cornerRadius: 12))
                            .padding(.top, 8)
                    }
                    .font(.callout)
                    .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 24)
                .frame(maxWidth: 440)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
    }

    private func signIn() {
        guard !email.isEmpty, !password.isEmpty, !working else { return }
        working = true
        error = nil
        Task {
            do {
                try await session.signIn(email: email.trimmingCharacters(in: .whitespaces), password: password)
            } catch {
                self.error = error.localizedDescription
            }
            working = false
        }
    }
}

#Preview {
    SignInView().environment(SessionStore(mock: true))
}
