import SwiftUI

@main
struct GmailTestApp: App {
    @StateObject private var model = GmailTestApp.makeModel()
    var body: some Scene { WindowGroup { Screen(model: model) } }

    static func makeModel() -> Model {
        #if DEBUG
        // Made-up results, only for taking a picture of the screen: launch with "-demo".
        if ProcessInfo.processInfo.arguments.contains("-demo") {
            let m = Model(defaults: UserDefaults(suiteName: "demo")!)
            m.clientID = "123-abc.apps.googleusercontent.com"
            let now = Date()
            m.diary.entries = [Entry(at: now - 5 * 86400, kind: .signedIn)] + (0..<5).map { Entry(at: now - Double(4 - $0) * 86400, kind: .stayedIn) }
            m.diary.mail = MailResult(found: 42, newest: now - 7200, sampled: 5, amountsRead: 5)
            m.status = "Still signed in. Found 42 Axis emails."
            m.signedIn = true
            m.demo = true
            return m
        }
        #endif
        return Model()
    }
}

struct Screen: View {
    @ObservedObject var model: Model
    @Environment(\.scenePhase) private var phase
    @State private var typed = ""
    @State private var copied = false
    @State private var asking = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if !model.ready { setup }
                    else if model.signedIn { signedIn }
                    else { signedOut }
                    if !model.status.isEmpty { Text(model.status).font(.callout).foregroundStyle(.secondary) }
                }
                Section {
                    ForEach(model.diary.report(), id: \.0) { row in LabeledContent(row.0, value: row.1) }
                    Button(copied ? "Copied" : "Copy results") {
                        UIPasteboard.general.string = model.diary.report().map { "\($0.0): \($0.1)" }.joined(separator: "\n")
                        copied = true
                    }
                } header: { Text("Results") } footer: {
                    Text("No shops, amounts or email addresses are shown here, so a screenshot is safe to share.")
                }
                if !model.diary.entries.isEmpty {
                    Section("Every check") {
                        ForEach(model.diary.entries.suffix(20).reversed()) { e in
                            HStack {
                                Label(label(e), systemImage: icon(e.kind))
                                Spacer()
                                Text(e.at, format: .dateTime.day().month().hour().minute()).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                if model.signedIn {
                    Button("Disconnect Gmail and start over", role: .destructive) { asking = true }
                        .confirmationDialog("This clears the results too.", isPresented: $asking, titleVisibility: .visible) {
                            Button("Disconnect", role: .destructive) { Task { await model.disconnect() } }
                        }
                }
            }
            .navigationTitle("Gmail test")
        }
        .task { await model.check() }
        .onChange(of: phase) { p in
            if p == .active { copied = false; Task { await model.check() } }
        }
    }

    @ViewBuilder private var setup: some View {
        Text("Paste the client ID from Google Cloud.")
        TextField("Ends in .apps.googleusercontent.com", text: $typed)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
        Button("Save client ID") {
            model.setClientID(typed)
            model.status = model.ready ? "" : "That doesn't look like a client ID. It ends in .apps.googleusercontent.com"
        }
    }
    @ViewBuilder private var signedOut: some View {
        Text("Sign in with your Money Tree Gmail, not your main one.")
        Button("Sign in with Google") { Task { await model.signIn() } }.font(.headline).disabled(model.busy)
        Button("Change client ID") { typed = model.clientID; model.clientID = "" }.font(.footnote).disabled(model.busy)
    }
    @ViewBuilder private var signedIn: some View {
        if model.diary.passed {
            Label("Passed: signed in for \(Diary.span(model.diary.provenFor))", systemImage: "checkmark.seal.fill").font(.headline).foregroundStyle(.green)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Text("Open this once a day").font(.headline)
                ProgressView(value: min(1, model.diary.provenFor / Diary.goal))
                Text("The test passes after 8 days without signing in again.").font(.footnote).foregroundStyle(.secondary)
            }
        }
        Button("Check now") { Task { await model.check(force: true) } }.disabled(model.busy)
    }

    private func label(_ e: Entry) -> String {
        switch e.kind {
        case .signedIn: return "You signed in"
        case .stayedIn: return "Still signed in"
        case .ended: return "Google ended it " + e.note
        case .offline: return "No connection"
        case .problem: return e.note
        }
    }
    private func icon(_ k: Entry.Kind) -> String {
        switch k {
        case .signedIn: return "person.crop.circle.badge.checkmark"
        case .stayedIn: return "checkmark.circle"
        case .ended: return "xmark.circle"
        case .offline: return "wifi.slash"
        case .problem: return "exclamationmark.triangle"
        }
    }
}
