import Combine
import Foundation

@MainActor
final class Desk: ObservableObject {
    @Published var checks: [Check]?
    @Published var checking = false
    @Published var setupFailed = false
    @Published var draft = Request(action: "preview")
    @Published var checkout: URL?
    @Published var pulls = [Pull]()
    @Published var preview: Preview?
    @Published var record: Review? {
        didSet { copyFeedback = nil }
    }
    @Published private(set) var copyFeedback: String?
    @Published var history: [Review]?
    @Published private var unreadable = 0
    @Published var activity: String?
    @Published var stopping = false
    @Published var problem: String? {
        didSet { copyFeedback = nil }
    }
    @Published var showEvidence = false
    @Published var alerts = false
    private var disconnectAfterStop = false
    private let bridge: Bridge
    private let notify: (String) -> Void

    init(bridge: Bridge, notify: @escaping (String) -> Void) {
        self.bridge = bridge
        self.notify = notify
    }

    var busy: Bool { activity != nil || stopping }
    var ready: Bool { checks?.allSatisfy(\.ok) == true }
    var reviewing: Bool { activity == "start" }
    enum CopyState { case hidden, disabled, ready }

    func copyState(at now: Date = Date()) -> CopyState {
        guard problem == nil, let row = record, row.findingsText?.isEmpty == false else { return .hidden }
        // Only a live Watch can offer pending findings, even if its helper stalls.
        if row.pending {
            guard reviewing, let deadline = row.copyDeadline, now < deadline else { return .hidden }
        }
        return stopping || (!row.pending && busy) ? .disabled : .ready
    }

    var canCopy: Bool { copyState() == .ready }

    func copyFindings(at now: Date = Date(), using write: (String) -> Bool) {
        guard copyState(at: now) == .ready, let text = record?.findingsText else {
            copyFeedback = nil
            return
        }
        copyFeedback = write(text) ? "Copied" : "Copy failed"
    }

    var historySummary: String {
        if unreadable > 0 {
            return "Unreadable records left untouched in ~/.hypher/pilot-reviews (\(unreadable))."
        }
        return history?.isEmpty == true
            ? "No local reviews yet." : "Offline history. Opening a record never resumes work."
    }

    func clear() {
        guard !busy else { return }
        preview = nil
        record = nil
        showEvidence = false
        draft = Request(action: "preview")
        history = nil
        unreadable = 0
        problem = nil
    }

    func disconnect() {
        if record?.pending == true {
            stop(disconnect: true)
        } else if !busy {
            clear()
            checkout = nil
            pulls = []
            alerts = false
        }
    }

    // Stop travels over a separate pipe so it can cancel a blocked reviewer.
    // Wait for the original process as well before releasing its workspace.
    func stop(disconnect: Bool = false) {
        guard !stopping, let row = record, row.pending else { return }
        stopping = true
        problem = nil
        Task {
            do {
                let result = try await bridge.run(Request(action: "stop", id: row.id), in: nil) { _ in }
                guard let final = result.record, final.id == row.id, !final.pending else {
                    throw BridgeError.incomplete
                }
                record = final
                disconnectAfterStop = disconnect
            } catch {
                problem = "Stop unconfirmed. Inspect saved evidence before disconnecting."
            }
            stopping = false
            finishStop()
        }
    }

    private func finishStop() {
        if !busy && disconnectAfterStop {
            disconnectAfterStop = false
            disconnect()
        }
    }

    private func present(_ row: Review) {
        // A final result may arrive on the first pipe while Stop is in flight.
        guard !disconnectAfterStop && record?.pending != false else { return }
        record = row
        if let notice = row.notice, alerts, !stopping { notify(notice) }
    }

    // Runs beside any other work and never marks the panel busy. Earlier
    // results stay on screen until a new answer replaces them, so a quiet
    // recheck on each open catches a sign-out without a flash of "Checking".
    func checkSetup() {
        guard !checking else { return }
        checking = true
        Task {
            defer { checking = false }
            do {
                let result = try await bridge.run(Request(action: "setup"), in: nil) { _ in }
                guard let rows = result.checks else { throw BridgeError.incomplete }
                checks = rows
                setupFailed = false
            } catch BridgeError.missingNode {
                checks = [
                    Check(
                        id: "node", label: "Node",
                        detail: "Not found in ~/.local/bin, /opt/homebrew/bin or /usr/local/bin",
                        ok: false, fix: "brew install node@22")
                ]
                setupFailed = false
            } catch {
                setupFailed = true
            }
        }
    }

    func perform(_ action: String) {
        guard !busy else { return }
        var input = Request(action: action, id: record?.id)
        if action == "preview" || action == "start" {
            input = draft
            input.action = action
            if action == "start" {
                guard let preview else { return }
                input.token = preview.token
            }
        }
        let folder = ["history", "remove"].contains(action) ? nil : checkout
        activity = action
        problem = nil
        Task {
            defer {
                if action == "start" { preview = nil }
                activity = nil
                finishStop()
            }
            do {
                let result = try await bridge.run(input, in: folder) { row in
                    self.present(row)
                }
                switch action {
                case "list":
                    pulls = result.pulls ?? []
                    if pulls.isEmpty { problem = "No open same-repository PRs found in the first 50." }
                case "preview": preview = result.preview
                case "start":
                    guard let row = result.record else { throw BridgeError.incomplete }
                    present(row)
                case "refresh": record = result.record
                case "history":
                    history = result.records
                    unreadable = result.unreadable ?? 0
                case "remove":
                    guard result.removed == record?.id else { throw BridgeError.incomplete }
                    history?.removeAll { $0.id == result.removed }
                    record = nil
                    showEvidence = false
                    draft = Request(action: "preview")
                default: break
                }
            } catch {
                if case BridgeError.missingNode = error {
                    problem = "Install Node 22 in a supported location. See the pilot setup guide."
                } else if case BridgeError.blocked(let message) = error {
                    problem = message
                } else {
                    switch action {
                    case "list": problem = "Check your GitHub CLI sign-in and the folder’s GitHub origin."
                    case "preview":
                        problem =
                            "Check the brief and the GitHub and Codex sign-ins."
                    case "start":
                        problem =
                            "Review unconfirmed. Check saved evidence and Codex before approving again. The PR or model may have changed."
                    default:
                        problem =
                            "Couldn’t confirm the change. Check the private review folder and try again."
                    }
                }
                if alerts && action == "start" { notify("blocked") }
            }
        }
    }
}
