import Combine
// Headless check of the actual Swift process boundary against disposable fixtures.
import Foundation

@main
struct Smoke {
    @MainActor static func main() async throws {
        alarm(45)
        let args = CommandLine.arguments
        let helper = Bridge(resources: URL(fileURLWithPath: args[1]), home: args[2])
        let checkout = URL(fileURLWithPath: args[3])
        func call(_ request: Request) async throws -> Event {
            try await helper.run(request, in: checkout) { _ in fatalError("Unexpected launch") }
        }
        let list = try await call(Request(action: "list"))
        precondition(list.pulls?.count == 1)
        var input = Request(
            action: "preview", url: list.pulls![0].url, request: "Show a price", constraints: "Keep guests",
            implementer: "Example")
        let preview = try await call(input)
        precondition(preview.preview!.text.contains("price.txt"))
        input.action = "start"
        input.token = preview.preview!.token
        input.request = "Different scope"
        do {
            _ = try await call(input)
            fatalError("Accepted changed scope")
        } catch BridgeError.incomplete {}
        let history = try await call(Request(action: "history"))
        precondition(history.records?.isEmpty == true)
        print("PASS  Swift → bundled helper → simulated PR → changed approval rejected")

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
            desk.perform(action)
            await finish()
            precondition(desk.problem == nil)
        }
        input.request = "Show a price"
        desk.draft = input
        await run("preview")
        await run("start")
        precondition(desk.record?.pending == false && desk.record!.detail.contains("No runtime test"))
        precondition(notices == ["result"])
        let settled = try await call(Request(action: "stop", id: desk.record!.id))
        precondition(settled.record?.pending == false && settled.record!.status.contains("No findings"))
        await run("remove")
        desk.draft = input
        desk.draft.request = "Stop this review"
        await run("preview")
        desk.perform("start")
        let reviewing = desk.$record.first { row in
            row?.status.contains("in progress") == true || row?.pending == false
        }
        for await _ in reviewing.values { break }
        precondition(desk.record?.pending == true)
        desk.disconnect()
        await finish()
        precondition(desk.checkout == nil && desk.record == nil && desk.draft.request.isEmpty)
        let damaged = URL(fileURLWithPath: args[2]).appendingPathComponent(
            ".hypher/pilot-reviews/" + String(repeating: "b", count: 32) + ".json")
        try Data("broken".utf8).write(to: damaged, options: .withoutOverwriting)
        desk.perform("history")
        await finish()
        precondition(desk.historySummary.contains("Unreadable"))
        precondition(desk.history?.count == 1 && desk.history![0].status.contains("Cancelled"))
        desk.record = desk.history![0]
        await run("remove")
        precondition(desk.history?.count == 0 && notices == ["result"])
        precondition(desk.historySummary.contains("Unreadable"))
        precondition(FileManager.default.fileExists(atPath: damaged.path))
        print("PASS  Offline simulated Codex result, notification, stop on disconnect and removal")
    }
}
