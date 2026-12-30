import Foundation
import CryptoKit
import Security

// Everything except the screen: signing in, staying signed in, and finding Axis emails.
// There is no server. The phone talks only to Google, and email text is never saved.

let bundleID = "com.moneytreeapp.gmailtest"
let gmailScope = "https://www.googleapis.com/auth/gmail.readonly"

struct TestError: LocalizedError, Equatable {
    enum Kind { case signInEnded, offline, other }
    var kind: Kind
    var text: String
    var errorDescription: String? { text }
}

// MARK: - The long-lived key, kept in the iPhone's Keychain

protocol KeyStore: AnyObject {
    func read() -> String?
    func save(_ value: String) throws
    func clear()
}

final class Keychain: KeyStore {
    private var base: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: bundleID,
         kSecAttrAccount as String: "google-refresh-token"]
    }
    func read() -> String? {
        var q = base
        q[kSecReturnData as String] = true
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    func save(_ value: String) throws {
        clear()
        var q = base
        q[kSecValueData as String] = Data(value.utf8)
        // Stays on this phone only: it isn't copied to iCloud or to a new phone.
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(q as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw TestError(kind: .other, text: "The iPhone could not store the sign-in (code \(status)).")
        }
    }
    func clear() { SecItemDelete(base as CFDictionary) }
}

// MARK: - Google

struct Tokens: Decodable {
    var access_token: String
    var refresh_token: String?
    var refresh_token_expires_in: Double?   // only sent when Google has put an end date on the sign-in
    var scope: String?
}

struct MailResult: Codable, Equatable {
    var found: Int
    var newest: Date?
    var sampled: Int
    var amountsRead: Int
}

struct Google {
    var clientID: String
    var session: URLSession = .shared

    static func validClientID(_ s: String) -> Bool {
        s.range(of: #"^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$"#, options: .regularExpression) != nil
    }
    /// The client ID backwards. Google uses it as the address that leads back into this app.
    var scheme: String { "com.googleusercontent.apps." + clientID.replacingOccurrences(of: ".apps.googleusercontent.com", with: "") }
    var redirect: String { scheme + ":/oauth2redirect" }

    static func randomText() -> String {
        var g = SystemRandomNumberGenerator()
        return base64url(Data((0..<32).map { _ in UInt8.random(in: 0...255, using: &g) }))
    }
    static func base64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    func signInURL(state: String, verifier: String) -> URL {
        var c = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        c.queryItems = [
            .init(name: "client_id", value: clientID),
            .init(name: "redirect_uri", value: redirect),
            .init(name: "response_type", value: "code"),
            .init(name: "scope", value: gmailScope),
            .init(name: "state", value: state),
            .init(name: "code_challenge", value: Self.base64url(Data(SHA256.hash(data: Data(verifier.utf8))))),
            .init(name: "code_challenge_method", value: "S256"),
            .init(name: "prompt", value: "select_account")
        ]
        return c.url!
    }

    func code(from url: URL, state: String) throws -> String {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func v(_ n: String) -> String? { items.first { $0.name == n }?.value }
        guard v("state") == state else { throw TestError(kind: .other, text: "That reply did not match this sign-in. Try again.") }
        if let e = v("error") {
            throw TestError(kind: .other, text: e == "access_denied" ? "Gmail access was not allowed. Try again and tap Allow." : "Google said: \(e)")
        }
        guard let code = v("code") else { throw TestError(kind: .other, text: "Google sent no sign-in code.") }
        return code
    }

    /// Swaps the one-time code for a one-hour pass and a long-lived key.
    func exchange(code: String, verifier: String) async throws -> Tokens {
        try await token(["grant_type": "authorization_code", "code": code, "code_verifier": verifier, "redirect_uri": redirect])
    }
    /// Uses the long-lived key to get a new one-hour pass, with nothing for the person to do.
    func refresh(_ key: String) async throws -> Tokens {
        try await token(["grant_type": "refresh_token", "refresh_token": key])
    }
    func revoke(_ key: String) async throws {
        _ = try await send(form("https://oauth2.googleapis.com/revoke", ["token": key]))
    }

    private func token(_ fields: [String: String]) async throws -> Tokens {
        let data = try await send(form("https://oauth2.googleapis.com/token", fields.merging(["client_id": clientID]) { a, _ in a }))
        return try JSONDecoder().decode(Tokens.self, from: data)
    }

    private func form(_ address: String, _ fields: [String: String]) -> URLRequest {
        var ok = CharacterSet.alphanumerics
        ok.insert(charactersIn: "-._~")
        var r = URLRequest(url: URL(string: address)!)
        r.httpMethod = "POST"
        r.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        r.httpBody = Data(fields.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: ok)!)" }.joined(separator: "&").utf8)
        return r
    }

    private func send(_ r: URLRequest) async throws -> Data {
        let data: Data, reply: URLResponse
        do { (data, reply) = try await session.data(for: r) }
        catch { throw TestError(kind: .offline, text: "Could not reach Google. Check your connection.") }
        let status = (reply as? HTTPURLResponse)?.statusCode ?? 0
        if status == 200 { return data }
        let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        if let e = body?["error"] as? String {
            if e == "invalid_grant" { throw TestError(kind: .signInEnded, text: "Google ended this sign-in. Please sign in again.") }
            throw TestError(kind: .other, text: "Google said: \(body?["error_description"] as? String ?? e)")
        }
        let said = (body?["error"] as? [String: Any])?["message"] as? String
        throw TestError(kind: status >= 500 ? .offline : .other, text: "Gmail said: \(said ?? "error \(status)")")
    }

    // MARK: Gmail

    /// The same search as the live app, for payments in and out.
    static let query = #"(from:alerts@axis.bank.in OR "Axis Bank") (subject:"was debited" OR subject:"spent on credit card" OR subject:"Credit Transaction Alert" OR "has been credited with INR" OR "has been debited with INR") -in:spam"#

    private struct Page: Decodable { struct Ref: Decodable { var id: String }; var messages: [Ref]?; var nextPageToken: String? }
    private struct Message: Decodable {
        struct Payload: Decodable { struct Header: Decodable { var name, value: String }; var headers: [Header]? }
        var internalDate: String; var snippet: String?; var payload: Payload?
    }

    /// Counts the last 30 days of Axis alerts, then reads the newest few to check an amount can be found.
    func checkMail(pass: String) async throws -> MailResult {
        var ids: [String] = [], next: String?
        repeat {
            var q = [URLQueryItem(name: "maxResults", value: "500"), .init(name: "q", value: Self.query + " newer_than:30d")]
            if let next { q.append(.init(name: "pageToken", value: next)) }
            let page = try JSONDecoder().decode(Page.self, from: await gmail("messages", q, pass))
            ids += (page.messages ?? []).map(\.id)
            next = page.nextPageToken
        } while next != nil
        var newest: Date?, read = 0
        let sample = ids.prefix(5)
        for id in sample {
            let m = try JSONDecoder().decode(Message.self, from: await gmail("messages/\(id)", [.init(name: "format", value: "metadata"), .init(name: "metadataHeaders", value: "Subject")], pass))
            let when = Date(timeIntervalSince1970: (Double(m.internalDate) ?? 0) / 1000)
            newest = max(newest ?? when, when)
            let subject = m.payload?.headers?.first { $0.name.lowercased() == "subject" }?.value ?? ""
            if Self.amount(in: subject + " " + (m.snippet ?? "")) != nil { read += 1 }
        }
        return MailResult(found: ids.count, newest: newest, sampled: sample.count, amountsRead: read)
    }

    private func gmail(_ path: String, _ q: [URLQueryItem], _ pass: String) async throws -> Data {
        var c = URLComponents(string: "https://gmail.googleapis.com/gmail/v1/users/me/" + path)!
        c.queryItems = q
        var r = URLRequest(url: c.url!)
        r.setValue("Bearer " + pass, forHTTPHeaderField: "Authorization")
        return try await send(r)
    }

    static func amount(in text: String) -> Double? {
        guard let r = text.range(of: #"INR\s*[\d,]+(\.\d+)?"#, options: .regularExpression) else { return nil }
        return Double(text[r].filter { $0.isNumber || $0 == "." })
    }
}

// MARK: - The test's own diary. No shops, amounts or email addresses go in here.

struct Entry: Codable, Equatable, Identifiable {
    enum Kind: String, Codable { case signedIn, stayedIn, ended, offline, problem }
    var id = UUID()
    var at: Date
    var kind: Kind
    var note = ""
}

struct Diary: Codable, Equatable {
    var entries: [Entry] = []
    var endDateFromGoogle: Date?
    var mail: MailResult?

    var signedInAt: Date? { entries.last { $0.kind == .signedIn }?.at }
    var current: [Entry] {
        guard let i = entries.lastIndex(where: { $0.kind == .signedIn }) else { return [] }
        return Array(entries[i...])
    }
    /// How long the newest sign-in is proven to have lasted.
    var provenFor: TimeInterval {
        guard let start = signedInAt, let last = current.last(where: { $0.kind == .stayedIn })?.at else { return 0 }
        return last.timeIntervalSince(start)
    }
    var quietOpens: Int { entries.filter { $0.kind == .stayedIn }.count }
    var timesEnded: Int { entries.filter { $0.kind == .ended }.count }
    /// Google's own limit in Testing mode is 7 days, so the test has to pass that, not just reach it.
    static let goal: TimeInterval = 8 * 86400
    var passed: Bool { provenFor >= Self.goal }

    static func span(_ t: TimeInterval) -> String {
        let h = Int(t / 3600)
        if h < 1 { return "under an hour" }
        if h < 48 { return h == 1 ? "1 hour" : "\(h) hours" }
        return "\(h / 24) days"
    }

    func report() -> [(String, String)] {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_IN"); f.dateFormat = "d MMM, h:mm a"
        var r: [(String, String)] = []
        r.append(("Signed in", signedInAt.map(f.string) ?? "not yet"))
        r.append(("Lasted so far", quietOpens == 0 ? "open again later to see" : Self.span(provenFor)))
        r.append(("Checks with nothing to do", "\(quietOpens)"))
        r.append(("Times Google ended it", "\(timesEnded)"))
        if signedInAt != nil { r.append(("End date set by Google", endDateFromGoogle.map(f.string) ?? "none")) }
        if let mail {
            r.append(("Axis emails, last 30 days", "\(mail.found)"))
            if let n = mail.newest { r.append(("Newest one", f.string(from: n))) }
            if mail.sampled > 0 { r.append(("Amount found", "\(mail.amountsRead) of \(mail.sampled) checked")) }
        }
        return r
    }
}
