import XCTest
@testable import GmailTest

final class FakeKeys: KeyStore {
    var value: String?
    func read() -> String? { value }
    func save(_ v: String) throws { value = v }
    func clear() { value = nil }
}

/// Stands in for Google, so no test touches a real account.
final class FakeGoogle: URLProtocol {
    static var answer: (URLRequest, String) -> (Int, String)? = { _, _ in nil }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        var body = Data()
        if let s = request.httpBodyStream {
            s.open(); var buf = [UInt8](repeating: 0, count: 4096)
            while case let n = s.read(&buf, maxLength: 4096), n > 0 { body.append(contentsOf: buf[0..<n]) }
        }
        if body.isEmpty, let b = request.httpBody { body = b }
        guard let (code, text) = Self.answer(request, String(data: body, encoding: .utf8)!) else {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet)); return
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor
final class Tests: XCTestCase {
    let id = "123456-abcdef.apps.googleusercontent.com"
    var keys = FakeKeys()
    var defaults: UserDefaults!

    override func setUp() async throws {
        keys = FakeKeys()
        UserDefaults().removePersistentDomain(forName: "tests")
        defaults = UserDefaults(suiteName: "tests")
    }
    func model() -> Model {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [FakeGoogle.self]
        let m = Model(keys: keys, defaults: defaults, session: URLSession(configuration: c))
        m.setClientID("  \(id)\n")
        return m
    }
    func mail(_ r: URLRequest) -> (Int, String)? {
        let u = r.url!.absoluteString
        XCTAssertEqual(r.value(forHTTPHeaderField: "Authorization"), "Bearer pass")
        if u.contains("/messages/") { return (200, #"{"internalDate":"1798600000000","snippet":"Dear Customer","payload":{"headers":[{"name":"Subject","value":"INR 1,250.50 was debited"}]}}"#) }
        if u.contains("pageToken=p2") { return (200, #"{"messages":[{"id":"c"}]}"#) }
        return (200, #"{"messages":[{"id":"a"},{"id":"b"}],"nextPageToken":"p2"}"#)
    }
    func ok(_ extra: String = "") -> (Int, String) {
        (200, #"{"access_token":"pass","expires_in":3599,"scope":"\#(gmailScope)","token_type":"Bearer"\#(extra)}"#)
    }

    func testSignInAddress() throws {
        let g = Google(clientID: id)
        XCTAssertEqual(g.redirect, "com.googleusercontent.apps.123456-abcdef:/oauth2redirect")
        let u = g.signInURL(state: "s", verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk").absoluteString
        XCTAssertTrue(u.contains("code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")) // example from RFC 7636
        XCTAssertEqual(try g.code(from: URL(string: g.redirect + "?state=s&code=4%2Fxyz")!, state: "s"), "4/xyz")
        XCTAssertThrowsError(try g.code(from: URL(string: g.redirect + "?state=other&code=x")!, state: "s"))
        XCTAssertThrowsError(try g.code(from: URL(string: g.redirect + "?state=s&error=access_denied")!, state: "s"))
        XCTAssertFalse(Google.validClientID("GOCSPX-secret"))
    }

    func testSignInThenStaysSignedInAfterRestart() async throws {
        FakeGoogle.answer = { r, body in
            if r.url!.host == "oauth2.googleapis.com" {
                if body.contains("grant_type=authorization_code") {
                    XCTAssertTrue(body.contains("code=4%2Fxyz") && body.contains("code_verifier=v"))
                    return self.ok(#","refresh_token":"key""#)
                }
                XCTAssertTrue(body.contains("refresh_token=key"))
                return self.ok()
            }
            return self.mail(r)
        }
        let first = model()
        try await first.finish(code: "4/xyz", verifier: "v")
        XCTAssertEqual(keys.value, "key")
        XCTAssertEqual(first.diary.mail?.found, 3)
        XCTAssertEqual(first.diary.mail?.amountsRead, 3)
        XCTAssertNil(first.diary.endDateFromGoogle)

        let reopened = model()
        XCTAssertTrue(reopened.signedIn)
        await reopened.check()
        XCTAssertEqual(reopened.diary.entries.map(\.kind), [.signedIn, .stayedIn])
        await reopened.check() // straight away again: not counted twice
        XCTAssertEqual(reopened.diary.quietOpens, 1)
    }

    func testGoogleEndDateIsShown() async throws {
        FakeGoogle.answer = { r, _ in r.url!.host == "oauth2.googleapis.com" ? self.ok(#","refresh_token":"key","refresh_token_expires_in":604799"#) : self.mail(r) }
        let m = model()
        try await m.finish(code: "x", verifier: "v")
        XCTAssertEqual(m.diary.endDateFromGoogle!.timeIntervalSinceNow, 604799, accuracy: 30)
    }

    func testEndedSignInIsRecordedAndCleared() async {
        keys.value = "key"
        FakeGoogle.answer = { _, _ in (400, #"{"error":"invalid_grant","error_description":"Token has been expired or revoked."}"#) }
        let m = model()
        await m.check()
        XCTAssertEqual(m.diary.timesEnded, 1)
        XCTAssertFalse(m.signedIn)
        XCTAssertNil(keys.value)
    }

    func testNoConnectionKeepsTheSignIn() async {
        keys.value = "key"
        FakeGoogle.answer = { _, _ in nil }
        let m = model()
        await m.check()
        XCTAssertEqual(m.diary.entries.map(\.kind), [.offline])
        XCTAssertTrue(m.signedIn)
        XCTAssertEqual(keys.value, "key")
    }

    func testGmailTurnedOffStillCountsAsSignedIn() async {
        keys.value = "key"
        FakeGoogle.answer = { r, _ in r.url!.host == "oauth2.googleapis.com" ? self.ok() : (403, #"{"error":{"message":"Gmail API has not been used"}}"#) }
        let m = model()
        await m.check()
        XCTAssertEqual(m.diary.quietOpens, 1)
        XCTAssertTrue(m.status.contains("Gmail API has not been used"))
    }

    func testRefusedGmailBoxIsNotASignIn() async {
        FakeGoogle.answer = { _, _ in (200, #"{"access_token":"pass","refresh_token":"key","scope":"openid"}"#) }
        let m = model()
        do { try await m.finish(code: "x", verifier: "v"); XCTFail() } catch {}
        XCTAssertNil(keys.value)
    }

    func testPassNeedsMoreThanSevenDays() {
        let t = Date()
        var d = Diary(entries: [Entry(at: t, kind: .signedIn), Entry(at: t + 7 * 86400, kind: .stayedIn)])
        XCTAssertFalse(d.passed)
        d.entries.append(Entry(at: t + 8 * 86400, kind: .stayedIn))
        XCTAssertTrue(d.passed)
        d.entries.append(Entry(at: t + 9 * 86400, kind: .signedIn)) // signing in again starts the count over
        XCTAssertFalse(d.passed)
    }

    func testRealKeychain() throws {
        let k = Keychain()
        try k.save("one"); try k.save("two")
        XCTAssertEqual(k.read(), "two")
        k.clear()
        XCTAssertNil(k.read())
    }
}
