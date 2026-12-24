import Combine
import Foundation

@MainActor
final class Desk: ObservableObject {
    @Published var draft = Request(action: "preview")
    @Published var checkout: URL?
    @Published var pulls = [Pull]()
    @Published var paths = [String]()
    @Published var link = "missing"
    @Published var showMessage = false
    @Published var showFiles = false
    @Published var preview: Preview? {
        didSet { if preview == nil { prepared = nil } }
    }
    // Keep the exact edited draft through approval, even if a different
    // request arrives while the preview is open.
    private var prepared: (input: Request, folder: URL)?
    private var reviewFolder: URL?
    var previewIsNeon: Bool { prepared != nil || draft.original }
    var hasReviewFolder: Bool { reviewFolder != nil || checkout != nil }
    var showingNeon: Bool {
        if let record { return record.neon == true }
        if preview != nil { return previewIsNeon }
        if let ask = asks.first { return ask.neon == true }
        return draft.original
    }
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
    @Published var alerts = false {
        didSet { if listening { UserDefaults.standard.set(alerts, forKey: "alerts") } }
    }
    // Requests from agents, oldest first. Only the first one is on screen.
    @Published var asks = [Ask]() {
        didSet {
            guard let ask = asks.first, ask.id != oldValue.first?.id else { return }
            answer = Request(action: "approve", request: ask.request, constraints: ask.constraints)
        }
    }
    // The user's own words, filled in by the agent and open to correction.
    @Published var answer = Request(action: "approve")
    @Published var invite: String?
    @Published var neonInvite: String?
    // Whether Hypher may wake a Claude Code chat. Lives in Claude Code's settings.
    @Published private var pickup = false
    var wakes: Bool {
        get { pickup }
        set { setPickup(newValue) }
    }
    // An agent often hears the result after its review has left the helper.
    @Published private var delivered = [String: String]()
    func delivery(of row: Review) -> String {
        row.pending ? row.delivery : delivered[row.id] ?? row.delivery
    }
    private var answering: Ask?
    private var lastLook: [String]?
    private var disconnectAfterStop = false
    private let listening: Bool
    private let bridge: Bridge
    private let notify: (String) -> Void

    init(bridge: Bridge, notify: @escaping (String) -> Void, listening: Bool = false) {
        self.bridge = bridge
        self.notify = notify
        self.listening = listening
        guard listening else { return }
        // An agent can ask at any time, so this choice has to outlast a restart.
        alerts = UserDefaults.standard.bool(forKey: "alerts")
        Task {
            while true {
                await checkAsks()
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    // Start the helper only when the folder changed. Looking costs almost nothing.
    func checkAsks() async {
        let folder = URL(fileURLWithPath: bridge.home + "/.hypher/pilot-requests")
        let files =
            (try? FileManager.default.contentsOfDirectory(
                at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        let look = files.filter { $0.pathExtension == "json" }.map { file in
            let saved = try? file.resourceValues(forKeys: [.contentModificationDateKey])
            let time = saved?.contentModificationDate?.timeIntervalSince1970 ?? 0
            return "\(file.lastPathComponent) \(time)"
        }.sorted()
        let shown = record?.id
        guard look != lastLook,
            let result = try? await bridge.run(
                Request(action: "asks", id: shown), in: nil, progress: { _ in }),
            let found = result.asks
        else { return }
        if let shown, let text = result.delivery { delivered[shown] = text }
        lastLook = look
        invite = result.invite
        neonInvite = result.neonInvite
        pickup = result.pickup == true
        let known = Set(asks.map(\.id))
        asks = found
        if alerts && found.contains(where: { !known.contains($0.id) }) { notify("ask") }
    }

    private func setPickup(_ on: Bool) {
        guard !busy else { return }
        activity = "pickup"
        problem = nil
        Task {
            defer { activity = nil }
            do {
                let result = try await bridge.run(Request(action: "pickup", on: on), in: nil) { _ in }
                guard let pickup = result.pickup else { throw BridgeError.incomplete }
                self.pickup = pickup
                if pickup != on {
                    problem = "Hooks are turned off in your Claude Code settings, so Hypher can’t wake it."
                }
            } catch BridgeError.blocked(let message) {
                problem = message
            } catch {
                problem = "Couldn’t change your Claude Code settings. Try again."
            }
        }
    }

    func approve(_ ask: Ask) { settle(ask, "start") }
    func previewNeon(_ ask: Ask) {
        guard !busy, ask.neon == true, asks.first?.id == ask.id else { return }
        var input = answer
        input.original = true
        input.watching = true
        input.neonId = ask.id
        input.neonToken = ask.token
        prepared = (input, URL(fileURLWithPath: ask.folder))
        perform("preview")
    }
    func decline(_ ask: Ask) { settle(ask, "decline") }
    private func settle(_ ask: Ask, _ action: String) {
        guard !busy else { return }
        answering = ask
        perform(action)
    }

    var busy: Bool { activity != nil || stopping }
    var reviewing: Bool { activity == "start" || activity == "send" }
    var canSend: Bool {
        guard let offer = record?.offer else { return false }
        return !busy && link == "ready" && problem == nil
            && history == nil && hasReviewFolder && record?.pending == true
            && Date() < offer.deadline
    }

    var previewBlock: String? {
        if draft.url.isEmpty { return "Choose the pull request to check." }
        if draft.request.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "Describe what Codex should check."
        }
        if draft.original {
            if link != "ready" { return "Connect Antigravity to continue." }
            if !(1...32).contains(draft.paths?.count ?? 0) { return "Select 1–32 files to check." }
        }
        return nil
    }

    func selectFiles() {
        guard !busy else { return }
        paths = []
        draft.paths = nil
        showFiles = false
        if draft.original && !draft.url.isEmpty { perform("paths") }
    }

    func checkLink() async {
        guard !busy, let result = try? await bridge.run(
            Request(action: "link"), in: nil, progress: { _ in }),
            let state = result.link, !busy else { return }
        link = state
    }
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
        reviewFolder = nil
        record = nil
        showMessage = false
        showFiles = false
        paths = []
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

    func perform(_ action: String) {
        guard !busy else { return }
        var input = Request(action: action, id: record?.id)
        if action == "send" {
            guard canSend, let offer = record?.offer else { return }
            input.token = offer.token
            showMessage = false
            showEvidence = false
        }
        if action == "paths" { input.url = draft.url }
        let ask = answering
        answering = nil
        if let ask {
            input.id = ask.id
            if action == "start" {
                input = answer
                input.id = ask.id
                input.token = ask.token
            }
        } else if action == "preview" || action == "start" {
            input = prepared?.input ?? draft
            input.action = action
            if input.original { input.watching = true }
            if action == "start" {
                guard let preview else { return }
                input.token = preview.token
                reviewFolder = prepared?.folder
            }
        }
        // The helper opens the folder of an agent's request itself.
        let asked = ask != nil || input.neonId != nil || (action == "refresh" && record?.asked == true)
        let local = ["send", "refresh"].contains(action) ? reviewFolder ?? checkout : checkout
        let folder = asked || ["history", "remove", "install", "repair", "uninstall"].contains(action) ? nil : local
        activity = action
        problem = nil
        Task {
            defer {
                if action == "start" { preview = nil }
                if action == "preview" && preview == nil { prepared = nil }
                activity = nil
                finishStop()
            }
            do {
                let result = try await bridge.run(input, in: folder) { row in
                    self.present(row)
                }
                switch action {
                case "paths":
                    guard let files = result.paths, let connection = result.link else {
                        throw BridgeError.incomplete
                    }
                    paths = files
                    draft.paths = files.count <= 32 ? files : []
                    showFiles = files.count > 32
                    link = connection
                case "install", "repair", "uninstall":
                    guard let state = result.link else { throw BridgeError.incomplete }
                    link = state
                case "list":
                    pulls = result.pulls ?? []
                    if pulls.isEmpty { problem = "No open same-repository PRs found in the first 50." }
                case "preview": preview = result.preview
                case "start", "send":
                    guard let row = result.record else { throw BridgeError.incomplete }
                    present(row)
                    asks.removeAll { $0.id == ask?.id || $0.id == input.neonId }
                case "decline":
                    guard result.removed == ask?.id else { throw BridgeError.incomplete }
                    asks.removeAll { $0.id == ask?.id }
                case "refresh": record = result.record
                case "history":
                    history = result.records
                    unreadable = result.unreadable ?? 0
                case "remove":
                    guard result.removed == record?.id else { throw BridgeError.incomplete }
                    history?.removeAll { $0.id == result.removed }
                    record = nil
                    reviewFolder = nil
                    showEvidence = false
                    draft = Request(action: "preview")
                default: break
                }
            } catch {
                // Stop can settle the review on its own pipe before the
                // original request reports that it could no longer proceed.
                if reviewing && (disconnectAfterStop || record?.pending == false) { return }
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
                    case "send":
                        problem = "Delivery unconfirmed. Stop and check the Neon chat before any new request."
                    case "start":
                        problem =
                            "Review unconfirmed. Check saved evidence and Codex before approving again. The PR or model may have changed."
                    default:
                        problem =
                            "Couldn’t confirm the change. Check the private review folder and try again."
                    }
                }
                if alerts && reviewing { notify("blocked") }
            }
        }
    }
}
