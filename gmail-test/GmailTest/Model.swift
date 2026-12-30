import Foundation
import AuthenticationServices
import UIKit

@MainActor
final class Model: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
    @Published var clientID: String
    @Published var diary: Diary
    @Published var status = ""
    @Published var busy = false
    @Published var signedIn: Bool

    private let keys: KeyStore
    private let defaults: UserDefaults
    private let session: URLSession
    private var web: ASWebAuthenticationSession?
    private var lastCheck: Date?
    var demo = false

    init(keys: KeyStore = Keychain(), defaults: UserDefaults = .standard, session: URLSession = .shared) {
        self.keys = keys; self.defaults = defaults; self.session = session
        clientID = defaults.string(forKey: "clientID") ?? ""
        diary = defaults.data(forKey: "diary").flatMap { try? JSONDecoder().decode(Diary.self, from: $0) } ?? Diary()
        signedIn = keys.read() != nil
        super.init()
    }

    var google: Google { Google(clientID: clientID, session: session) }
    var ready: Bool { Google.validClientID(clientID) }

    func setClientID(_ s: String) {
        clientID = s.trimmingCharacters(in: .whitespacesAndNewlines)
        if ready { defaults.set(clientID, forKey: "clientID") }
    }

    private func note(_ kind: Entry.Kind, _ text: String = "", at: Date = Date()) {
        diary.entries.append(Entry(at: at, kind: kind, note: text))
        save()
    }
    private func save() { defaults.set(try? JSONEncoder().encode(diary), forKey: "diary") }

    // MARK: Signing in

    func signIn() async {
        guard ready, !busy else { return }
        busy = true; defer { busy = false }
        status = "Waiting for Google..."
        let g = google, state = Google.randomText(), verifier = Google.randomText()
        do {
            let back = try await openGoogle(g.signInURL(state: state, verifier: verifier), scheme: g.scheme)
            try await finish(code: g.code(from: back, state: state), verifier: verifier)
        } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
            status = "The Google page was closed before it finished."
        } catch {
            status = error.localizedDescription
        }
    }

    func finish(code: String, verifier: String) async throws {
        let t = try await google.exchange(code: code, verifier: verifier)
        guard (t.scope ?? "").split(separator: " ").contains(Substring(gmailScope)) else {
            throw TestError(kind: .other, text: "Gmail access was not ticked. Sign in again and tick it.")
        }
        guard let key = t.refresh_token else { throw TestError(kind: .other, text: "Google gave no long-lived key, so the app can't stay signed in.") }
        try keys.save(key)
        signedIn = true
        diary.endDateFromGoogle = t.refresh_token_expires_in.map { Date().addingTimeInterval($0) }
        note(.signedIn)
        lastCheck = Date()
        await readMail(t.access_token)
    }

    private func openGoogle(_ url: URL, scheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { done in
            let s = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { back, error in
                if let back { done.resume(returning: back) } else { done.resume(throwing: error ?? TestError(kind: .other, text: "Google sent nothing back.")) }
            }
            s.presentationContextProvider = self
            web = s
            s.start()
        }
    }
    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first ?? ASPresentationAnchor()
        }
    }

    // MARK: The actual test: is the sign-in still good?

    /// Runs whenever the app opens. Always asks Google for a new pass, so every open is a real check.
    func check(force: Bool = false) async {
        guard !demo, signedIn, !busy, let key = keys.read() else { return }
        if !force, let lastCheck, Date().timeIntervalSince(lastCheck) < 60 { return }
        busy = true; defer { busy = false }
        lastCheck = Date()
        status = "Checking with Google..."
        do {
            let t = try await google.refresh(key)
            if let new = t.refresh_token { try keys.save(new) }
            if let left = t.refresh_token_expires_in { diary.endDateFromGoogle = Date().addingTimeInterval(left) }
            note(.stayedIn)
            await readMail(t.access_token)
        } catch let e as TestError {
            status = e.text
            switch e.kind {
            case .signInEnded:
                note(.ended, "after " + Diary.span(Date().timeIntervalSince(diary.signedInAt ?? Date())))
                keys.clear(); signedIn = false
            case .offline: note(.offline)
            case .other: note(.problem, e.text)
            }
        } catch { status = error.localizedDescription; note(.problem, status) }
    }

    private func readMail(_ pass: String) async {
        status = "Looking for Axis emails..."
        do {
            let m = try await google.checkMail(pass: pass)
            diary.mail = m; save()
            status = m.found == 0 ? "Signed in, but this Gmail has no Axis emails from the last 30 days. Is it the right account?" : "Still signed in. Found \(m.found) Axis emails."
        } catch { status = "Signed in, but could not read email. " + error.localizedDescription }
    }

    func disconnect() async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        if let key = keys.read() {
            do { try await google.revoke(key); status = "Disconnected. The app can no longer read this Gmail." }
            catch { status = "Signed out here, but Google was not told. Remove it at myaccount.google.com/connections." }
        }
        keys.clear(); signedIn = false
        diary = Diary(); save()
    }
}
