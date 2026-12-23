import Combine
// Headless check of the actual Swift process boundary against disposable fixtures.
import Foundation

@main
struct Smoke {
    // Two concurrent helpers exercise the same race as start and stop. Each
    // reply and exit pair is checked independently. Any mismatch fails the run.
    static func checkQuickExits(_ bridge: Bridge) async throws {
        print("CHECK rapid helper exits")
        try await withThrowingTaskGroup(of: Void.self) { group in
            for lane in 0..<2 {
                group.addTask {
                    for index in 0..<60 {
                        let action = ["good", "failed", "empty"][(index + lane) % 3]
                        do {
                            let event = try await bridge.run(Request(action: action), in: nil) { _ in
                                fatalError("Unexpected progress")
                            }
                            precondition(action == "good", "Accepted \(action) helper")
                            precondition(event.records?.isEmpty == true)
                        } catch BridgeError.incomplete {
                            precondition(action != "good", "Rejected successful helper")
                        }
                    }
                }
            }
            try await group.waitForAll()
        }
        print("PASS  120 rapid exits including failed exits and missing replies")
    }

    @MainActor static func checkCopyFailures(_ bridge: Bridge, completed: Review) async {
        let desk = Desk(bridge: bridge, notify: { _ in })
        func checkFailure(_ action: String, duringWatch: Bool = false) async {
            let failed = desk.$activity.combineLatest(desk.$stopping)
                .first { activity, stopping in !stopping && (duringWatch || activity == nil) }
            for await _ in failed.values { break }
            precondition(desk.problem != nil, "Expected a failing helper")
            precondition(desk.copyFeedback == nil, "Stale clipboard feedback")
            precondition(desk.copyState() == .hidden)
            desk.copyFindings { _ in fatalError("Copied after failed " + action) }
        }

        desk.preview = Preview(disclosure: "", text: "", token: "fixture")
        desk.perform("start")
        await checkFailure("Watch")
        precondition(desk.record?.pending == true && desk.record?.findingsText == "F1")

        desk.problem = nil
        precondition(!desk.canCopy, "Dismissing an error must not revive a dead Watch")

        // Replay the last pending event with a stalled helper. Advance only the
        // time of the click, so no sleeps or additional server events are needed.
        desk.activity = "start"
        let deadline = desk.record!.copyDeadline!
        desk.copyFindings(at: deadline.addingTimeInterval(-0.001)) { $0 == "F1" }
        precondition(desk.copyFeedback == "Copied")
        for click in [deadline, deadline.addingTimeInterval(1)] {
            precondition(desk.copyState(at: click) == .hidden)
            desk.copyFindings(at: click) { _ in fatalError("Copied after Watch expiry") }
            precondition(desk.copyFeedback == nil)
        }
        print("PASS  Live Watch allows copying only before the deadline")

        // Fail the separate Stop pipe while the original Watch is still active.
        desk.copyFindings { $0 == "F1" }
        precondition(desk.copyFeedback == "Copied")
        desk.stop()
        precondition(desk.stopping)
        desk.copyFindings { _ in fatalError("Copied during Stop") }
        await checkFailure("Stop", duringWatch: true)
        desk.activity = nil

        desk.record = completed
        desk.problem = nil
        desk.copyFindings { _ in true }
        precondition(desk.copyFeedback == "Copied")
        desk.perform("refresh")
        desk.copyFindings { _ in fatalError("Copied during Check PR") }
        await checkFailure("Check PR")
        print("PASS  Interrupted Watch, failed Stop and failed Check PR block copying")
    }

    // The agent command runs in its own process, as it does inside an agent.
    @MainActor static func checkAgent(_ bridge: Bridge, checkout: URL) async throws {
        var notices: [String] = []
        let desk = Desk(bridge: bridge, notify: { notices.append($0) })
        desk.alerts = true
        func run(_ words: [String], _ body: [String: String]) throws -> Task<String, Never> {
            let agent = Process()
            agent.executableURL = URL(fileURLWithPath: bridge.home + "/.local/bin/node")
            agent.arguments =
                [bridge.resources.appendingPathComponent("prototype/mac/ask.mjs").path] + words
            agent.currentDirectoryURL = checkout
            let input = Pipe()
            let output = Pipe()
            agent.standardInput = input
            agent.standardOutput = output
            try agent.run()
            try input.fileHandleForWriting.write(contentsOf: JSONEncoder().encode(body))
            try input.fileHandleForWriting.close()
            return Task.detached {
                String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            }
        }
        func ask() async throws -> (Ask, Task<String, Never>) {
            print("CHECK agent request")
            let heard = try run(
                [],
                [
                    "pr": "https://github.com/demo/app/pull/1", "request": "Show a price",
                    "constraints": "Keep guests", "agent": "Claude",
                ])
            while desk.asks.isEmpty {
                try await Task.sleep(nanoseconds: 50_000_000)
                await desk.checkAsks()
            }
            return (desk.asks[0], heard)
        }
        func finish() async {
            let idle = desk.$activity.combineLatest(desk.$stopping)
                .first { activity, stopping in activity == nil && !stopping }
            for await _ in idle.values { return }
        }

        let (refused, refusal) = try await ask()
        precondition(refused.agent == "Claude" && refused.pr == "demo/app #1")
        precondition(refused.text.contains("price.txt") && refused.disclosure.contains("OpenAI"))
        precondition(desk.invite!.contains("/prototype/mac/ask.mjs'"))
        desk.decline(refused)
        await finish()
        precondition(desk.problem == nil && desk.asks.isEmpty)
        let no = await refusal.value
        precondition(no.contains("Not now"))
        print("PASS  Agent request declined and the agent told")

        let (wanted, answer) = try await ask()
        precondition(desk.answer.request == "Show a price")
        desk.answer.request = "Check a guest price"
        print("CHECK approve agent request")
        desk.approve(wanted)
        let delivered = desk.$record.combineLatest(desk.$activity).first { row, activity in
            row?.delivery == "Claude has the findings." || activity == nil
        }
        for await _ in delivered.values { break }
        guard desk.problem == nil, let row = desk.record, row.pending else {
            fatalError("The agent never picked up its findings")
        }
        precondition(row.status.contains("1 problem found · Claude is on it"))
        let findings = await answer.value
        precondition(findings.contains("F1") && findings.contains("Guests see the wrong price."))
        precondition(findings.contains("The request is: Check a guest price"))
        desk.stop()
        await finish()
        guard let ended = desk.record, !ended.pending else { fatalError("Stop left the review open") }
        // The panel stays on this review while the agent hears how it ended.
        precondition(desk.delivery(of: ended).contains("when it checks Hypher"))
        let last = findings.components(separatedBy: " fixed ")[1].prefix(32)
        let told = try await run(["fixed", String(last)], [:]).value
        precondition(told.contains("stopped this review"))
        await desk.checkAsks()
        precondition(desk.delivery(of: ended) == "Claude knows that you stopped this review.")
        desk.perform("remove")
        await finish()
        await desk.checkAsks()
        precondition(desk.problem == nil && desk.record == nil && desk.asks.isEmpty)
        precondition(notices == ["ask", "ask"])
        print("PASS  Agent request approved once and its findings returned to the agent")
    }

    // Turning this on and off again must leave the user's own settings as they were.
    @MainActor static func checkPickup(_ bridge: Bridge) async throws {
        print("CHECK wake switch")
        let desk = Desk(bridge: bridge, notify: { _ in })
        let folder = URL(fileURLWithPath: bridge.home + "/.claude")
        let settings = folder.appendingPathComponent("settings.json")
        let before = "{\n  \"model\": \"opus\"\n}\n"
        func change(_ on: Bool) async throws -> String {
            desk.wakes = on
            for await activity in desk.$activity.values where activity == nil { break }
            return (try? String(contentsOf: settings, encoding: .utf8)) ?? ""
        }
        _ = try await change(true)
        precondition(!desk.wakes && desk.problem?.contains("Claude Code") == true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try before.write(to: settings, atomically: true, encoding: .utf8)
        let added = try await change(true)
        precondition(desk.wakes && desk.problem == nil)
        precondition(added.contains("opus") && added.contains("/prototype/mac/pickup.mjs"))
        await desk.checkAsks()
        precondition(desk.wakes)
        let removed = try await change(false)
        precondition(!desk.wakes && desk.problem == nil && removed == before)
        print("PASS  Wake switch adds and removes only its own Claude Code settings")
    }

    @MainActor static func main() async throws {
        alarm(60)
        setbuf(stdout, nil)
        let args = CommandLine.arguments
        let home = URL(fileURLWithPath: args[2])
        let helper = Bridge(resources: URL(fileURLWithPath: args[1]), home: args[2])
        let checkout = URL(fileURLWithPath: args[3])
        func call(_ request: Request) async throws -> Event {
            print("CHECK helper \(request.action)")
            return try await helper.run(request, in: checkout) { _ in fatalError("Unexpected launch") }
        }
        let list = try await call(Request(action: "list"))
        precondition(list.pulls?.count == 1)
        var input = Request(
            action: "preview", url: list.pulls![0].url, request: "Show a price", constraints: "Keep guests",
            implementer: "Example")
        let preview = try await call(input)
        precondition(preview.preview!.text.contains("price.txt"))
        precondition(preview.preview!.disclosure.contains("OpenAI"))
        var large = input
        large.url = "https://github.com/demo/app/pull/3"
        let oneOff = try await call(large)
        precondition(oneOff.preview!.disclosure.contains("changed lines"))
        large.watching = true
        do {
            _ = try await call(large)
            fatalError("Watch accepted oversized current files")
        } catch BridgeError.blocked(let message) {
            precondition(message.contains("Turn off Watch"))
        }
        print("PASS  Small edit fits a one-time review but Watch stops before model selection")
        input.action = "start"
        input.token = preview.preview!.token
        input.request = "Different scope"
        do {
            _ = try await call(input)
            fatalError("Accepted changed scope")
        } catch BridgeError.blocked(let message) {
            precondition(message.contains("changed"))
        }
        let history = try await call(Request(action: "history"))
        precondition(history.records?.isEmpty == true)
        print("PASS  Swift → bundled helper → simulated PR → changed approval rejected")

        let exits = Bridge(resources: home.appendingPathComponent("exits"), home: args[2])
        try await checkQuickExits(exits)

        try await checkPickup(helper)
        try await checkAgent(helper, checkout: checkout)

        var notices: [String] = []
        let desk = Desk(bridge: helper, notify: { notices.append($0) })
        desk.checkout = checkout
        desk.alerts = true
        func finish() async {
            // Filter before converting to AsyncSequence. Stop and start can both
            // finish before the consumer is scheduled to read another element.
            let idle = desk.$activity.combineLatest(desk.$stopping)
                .first { activity, stopping in activity == nil && !stopping }
            for await _ in idle.values { return }
        }
        func run(_ action: String) async {
            print("CHECK desk \(action)")
            desk.perform(action)
            await finish()
            precondition(desk.problem == nil)
        }
        desk.draft = input
        desk.draft.url = "https://github.com/demo/app/pull/2"
        desk.perform("preview")
        await finish()
        precondition(desk.preview == nil && desk.problem == "Choose an open pull request.")
        print("PASS  Closed PR gives a specific safe reason")
        input.request = "Show a price"
        desk.draft = input
        await run("preview")
        await run("start")
        precondition(desk.record?.pending == false && desk.record!.detail.contains("No runtime test"))
        precondition(notices == ["result"])
        desk.copyFindings { _ in fatalError("Copied a clean review") }
        let settled = try await call(Request(action: "stop", id: desk.record!.id))
        precondition(settled.record?.pending == false && settled.record!.status.contains("No findings"))
        await run("remove")

        desk.draft = input
        desk.draft.request = "Check a guest price"
        await run("preview")
        await run("start")
        var copied = ""
        desk.copyFindings { _ in false }
        precondition(desk.copyFeedback == "Copy failed")
        desk.copyFindings { text in copied = text; return true }
        precondition(desk.copyFeedback == "Copied")
        precondition(copied.contains("demo/app #1") && copied.contains(desk.record!.head))
        precondition(copied.contains("F1") && copied.contains("price.txt:1 (after)"))
        precondition(copied.contains("Guests see the wrong price."))
        precondition(!copied.contains("Example") && !copied.contains("Keep guests"))
        precondition(!copied.contains("Check a guest price"))
        precondition(desk.record!.delivery.contains("Receipt unknown"))
        precondition(notices == ["result", "result"])
        await checkCopyFailures(exits, completed: desk.record!)
        await run("remove")
        precondition(desk.copyFeedback == nil)
        print("PASS  Copy Findings through the Mac controller with a simulated clipboard")

        func cancelReview(disconnect: Bool) async throws -> String {
            let action = disconnect ? "Disconnect" : "Stop"
            desk.draft = input
            desk.draft.request = "Stop this review"
            await run("preview")
            print("CHECK start reviewer for \(action)")
            desk.perform("start")
            let reviewing = desk.$record.combineLatest(desk.$activity).first { row, activity in
                row?.status.contains("in progress") == true || row?.pending == false || activity == nil
            }
            for await _ in reviewing.values { break }
            guard let row = desk.record, row.pending, row.status.contains("in progress") else {
                fatalError("Reviewer never reached in progress")
            }
            let pidFile = home.appendingPathComponent("reviewer.pid")
            let text = try String(contentsOf: pidFile, encoding: .utf8)
            // Signal zero tests liveness without stopping the child ourselves.
            guard let pid = pid_t(text), pid > 1, kill(pid, 0) == 0 else {
                fatalError("Missing live reviewer before \(action)")
            }
            print("CHECK \(action) reviewer exit")
            // Start the clock before either pipe can finish. Waiting for the
            // acknowledgement first could hide a slow or missed cancellation.
            let requested = ContinuousClock.now
            if disconnect { desk.disconnect() } else { desk.stop() }
            precondition(desk.stopping)
            await finish()
            let elapsed = requested.duration(to: .now)
            precondition(desk.problem == nil)
            if FileManager.default.fileExists(atPath: home.appendingPathComponent("reviewer-expired").path) {
                print("FAIL  \(action) left the reviewer running until its own timeout")
                exit(1)
            }
            guard kill(pid, 0) == -1, errno == ESRCH, elapsed < .seconds(2) else {
                print("FAIL  \(action) did not confirm reviewer exit within 2s (\(elapsed) to idle)")
                exit(1)
            }
            try FileManager.default.removeItem(at: pidFile)
            print("PASS  \(action) reviewer gone (\(elapsed) from request to idle)")
            return row.id
        }
        let stopped = try await cancelReview(disconnect: false)
        precondition(desk.checkout == checkout && desk.record?.id == stopped && desk.record?.pending == false)
        precondition(desk.record!.status.contains("Cancelled"))
        desk.copyFindings { _ in fatalError("Copied a cancelled review") }
        let saved = try await call(Request(action: "history"))
        precondition(saved.records?.count == 1 && saved.records![0].id == stopped)
        precondition(saved.records![0].status.contains("Cancelled"))
        await run("remove")
        let disconnected = try await cancelReview(disconnect: true)
        precondition(desk.checkout == nil && desk.record == nil && desk.draft.request.isEmpty)
        let damaged = home.appendingPathComponent(
            ".hypher/pilot-reviews/" + String(repeating: "b", count: 32) + ".json")
        try Data("broken".utf8).write(to: damaged, options: .withoutOverwriting)
        await run("history")
        precondition(desk.historySummary.contains("Unreadable"))
        precondition(desk.history?.count == 1 && desk.history![0].status.contains("Cancelled"))
        precondition(desk.history![0].id == disconnected)
        desk.record = desk.history![0]
        await run("remove")
        precondition(desk.history?.count == 0 && notices == ["result", "result"])
        precondition(desk.historySummary.contains("Unreadable"))
        precondition(FileManager.default.fileExists(atPath: damaged.path))
        print("PASS  Offline simulated Codex result, notification, stop on disconnect and removal")
    }
}
