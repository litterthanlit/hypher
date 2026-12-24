// Separate from the normal smoke home. No AppKit, remote services or real user settings.
import Foundation
import Combine

@main
struct NeonSmoke {
    @MainActor static func main() async throws {
        alarm(45)
        setbuf(stdout, nil)
        let resources = URL(fileURLWithPath: CommandLine.arguments[1])
        let home = URL(fileURLWithPath: CommandLine.arguments[2])
        let bridge = Bridge(resources: resources, home: home.path)
        var notifications = [String]()
        let desk = Desk(bridge: bridge, notify: { notifications.append($0) })
        let config = home.appendingPathComponent(".gemini/config/config.json")
        let stub = home.appendingPathComponent("sent")
        let manifest = home.appendingPathComponent(".gemini/config/sidecars/hypher-pilot-neon/sidecar.json")
        let exists = { (url: URL) in FileManager.default.fileExists(atPath: url.path) }
        func run(_ action: String) async {
            print("CHECK Neon \(action)")
            desk.perform(action)
            for await _ in desk.$activity.first(where: { $0 == nil }).values { break }
            precondition(desk.problem == nil, desk.problem ?? "")
        }
        desk.checkout = home.appendingPathComponent("repo")
        desk.alerts = true
        desk.draft = Request(action: "preview", url: "https://github.com/demo/app/pull/4",
            request: "Check a guest price", constraints: "Keep guests", original: true)
        await run("paths")
        precondition(desk.draft.paths == ["price.txt"])
        precondition(desk.previewBlock != nil)
        await run("install")
        precondition(desk.link == "waiting" && exists(manifest))
        // A pre-upgrade installation did not write an ownership receipt.
        let installed = try Data(contentsOf: manifest)
        let finder = manifest.deletingLastPathComponent().appendingPathComponent(".DS_Store")
        try Data("Finder".utf8).write(to: finder)
        await run("uninstall")
        precondition(desk.link == "missing" && exists(finder), "Finder metadata prevented clean removal")
        await run("install")
        precondition(desk.link == "waiting" && exists(finder))
        await run("uninstall")
        try FileManager.default.createDirectory(at: manifest.deletingLastPathComponent(), withIntermediateDirectories: true)
        let old = String(decoding: installed, as: UTF8.self)
            .replacingOccurrences(of: resources.path, with: "/Applications/Old.app/Contents/Resources")
        precondition(Data(old.utf8) != installed)
        try Data(old.utf8).write(to: manifest)
        await desk.checkLink()
        precondition(desk.link == "stale", "An old app path needs a repair option")
        await run("repair")
        let repaired = try Data(contentsOf: manifest)
        precondition(desk.link == "waiting" && repaired == installed)
        // Simulate the builder enabling the dedicated manifest in Antigravity.
        struct Manifest: Decodable { let command: String; let args: [String] }
        let spec = try JSONDecoder().decode(Manifest.self, from: Data(contentsOf: manifest))
        let helper = Process()
        helper.executableURL = URL(fileURLWithPath: spec.command)
        helper.arguments = spec.args
        helper.currentDirectoryURL = manifest.deletingLastPathComponent()
        helper.environment = ["HOME": home.path, "PATH": home.path + "/.local/bin:/usr/bin:/bin"]
        try Data(#"{"sidecars":{"hypher-pilot-neon":{"enabled":true}}}"#.utf8).write(to: config, options: .atomic)
        try helper.run()
        defer { if helper.isRunning { helper.terminate() } }
        while desk.link != "ready" {
            precondition(helper.isRunning)
            await desk.checkLink()
        }
        desk.draft.constraints = ""
        desk.draft.request = " "
        precondition(desk.previewBlock?.contains("check") == true)
        desk.draft.request = "Check a guest price"
        precondition(desk.previewBlock == nil)
        await run("preview")
        precondition(desk.preview?.text.contains("Constraints · none") == true)
        precondition(desk.preview?.text.contains("Original Neon") == true)
        await run("start")
        precondition(desk.canSend && desk.record?.offer?.message.contains("Guests see") == true)
        precondition(!exists(stub) && notifications == ["decision"])
        // Stop reached the store first. Apply its reply after Send starts but
        // before the rejected send returns, without racing two real timers.
        let cancelled = try await bridge.run(Request(action: "stop", id: desk.record!.id), in: nil) { _ in }
        precondition(cancelled.record?.pending == false && cancelled.record?.status.contains("Cancelled") == true)
        desk.perform("send")
        precondition(desk.reviewing)
        desk.record = cancelled.record
        for await _ in desk.$activity.first(where: { $0 == nil }).values { break }
        precondition(desk.problem == nil && notifications == ["decision"], "Stop was reported as a send error")
        precondition(!exists(stub))
        let original = desk.draft
        await run("remove")
        desk.draft = original
        notifications.removeAll()
        await run("preview")
        await run("start")
        precondition(desk.canSend && !exists(stub))
        desk.stop()
        for await _ in desk.$stopping.first(where: { !$0 }).values { break }
        precondition(desk.record?.pending == false && !exists(stub))
        await run("remove")
        // Exercise the shipped agent command in a disposable checkout. A Neon
        // request returns immediately, before any chat match or review.
        let submit = Process()
        submit.executableURL = home.appendingPathComponent(".local/bin/node")
        submit.arguments = [resources.appendingPathComponent("prototype/mac/ask.mjs").path, "neon"]
        submit.currentDirectoryURL = home.appendingPathComponent("repo")
        submit.environment = ["HOME": home.path, "PATH": home.path + "/.local/bin:/usr/bin:/bin"]
        let input = Pipe()
        submit.standardInput = input
        try submit.run()
        let brief = #"{"pr":"https://github.com/demo/app/pull/4","request":"Keep guest pricing"}"#
        try input.fileHandleForWriting.write(contentsOf: Data(brief.utf8))
        try input.fileHandleForWriting.close()
        submit.waitUntilExit()
        precondition(submit.terminationStatus == 0)
        desk.disconnect()
        desk.alerts = true
        await desk.checkAsks()
        guard let ask = desk.asks.first else { fatalError("Missing request") }
        precondition(ask.neon == true && desk.answer.request == "Keep guest pricing")
        precondition(desk.checkout == nil && !exists(stub))
        desk.answer.request = "Check a guest price"
        desk.answer.constraints = ""
        desk.previewNeon(ask)
        for await _ in desk.$activity.first(where: { $0 == nil }).values { break }
        precondition(desk.preview?.text.contains("Original Neon") == true, desk.problem ?? "No preview")
        precondition(!exists(stub) && desk.record == nil)
        notifications.removeAll()
        await run("start")
        precondition(desk.canSend && !exists(stub) && notifications == ["decision"])
        desk.link = "waiting"
        precondition(!desk.canSend, "Disconnected helper must block Send")
        await desk.checkLink()
        desk.problem = "Delivery unconfirmed"
        precondition(!desk.canSend, "Unconfirmed delivery must block Send")
        desk.problem = nil
        precondition(desk.canSend)
        await run("send")
        precondition(!desk.canSend && exists(stub))
        guard let row = desk.record else { fatalError("Missing receipt") }
        precondition(!row.pending && row.status.contains("fixed") && row.status.contains("failed"), row.status)
        precondition(row.action.contains("merge conflicts") && row.delivery.contains("accepted"), row.action)
        precondition(notifications == ["decision","result"])
        try Data("{}".utf8).write(to: config, options: .atomic)
        helper.waitUntilExit()
        precondition(helper.terminationStatus == 0)
        await run("remove")
        await run("uninstall")
        precondition(!exists(manifest) && desk.link == "missing")
        print("PASS  Mac → original Neon → one simulated fix → same Astra recheck, separate CI and conflicts")
    }
}
