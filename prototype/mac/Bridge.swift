import Foundation

struct Pull: Decodable, Identifiable {
    let url, label: String
    var id: String { url }
}
struct Preview: Decodable {
    let disclosure, text, token: String
    var recipient: String?
}
struct NeonOffer: Decodable {
    let message, token, recipient: String
    let until: Double
    var deadline: Date { Date(timeIntervalSince1970: until / 1000) }
}
// What an agent asked for. The token binds approval to these exact fields.
struct Ask: Decodable, Identifiable {
    let id, agent, folder, pr, request, constraints, summary, disclosure, text, token: String
    let neon: Bool?
}
struct Review: Decodable, Identifiable {
    let id, pr, head, status, owner, activity, remaining, action, delivery, detail: String
    let notice, findingsText: String?
    let pending: Bool
    let asked: Bool?
    let neon: Bool?
    let offer: NeonOffer?
    let copyUntil: Double?

    var copyDeadline: Date? {
        copyUntil.map { Date(timeIntervalSince1970: $0 / 1000) }
    }

    var when: String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return parser.date(from: activity)?.formatted(date: .abbreviated, time: .shortened) ?? activity
    }
}

struct Request: Encodable {
    var action: String
    var id: String?
    var url = ""
    var request = ""
    var constraints = ""
    var implementer = ""
    var watching = false
    var token: String?
    var on: Bool?
    var original = false
    var paths: [String]?
    var neonId, neonToken: String?
}

struct Event: Decodable {
    let pulls: [Pull]?
    let paths: [String]?
    let link: String?
    let asks: [Ask]?
    let invite: String?
    let neonInvite: String?
    let pickup: Bool?
    let delivery: String?
    let records: [Review]?
    let unreadable: Int?
    let preview: Preview?
    let record: Review?
    let done: Bool?
    let removed: String?
    let problem: String?
}

enum BridgeError: Error { case missingNode, incomplete, blocked(String) }

// All scripts come from the signed bundle. The chosen repository is only
// the working directory for Git. Keep the brief off the process command line.
struct Bridge {
    let resources: URL
    let home: String

    func run(
        _ request: Request, in checkout: URL?,
        progress: @escaping @MainActor @Sendable (Review) -> Void
    ) async throws -> Event {
        try await Task.detached {
            let folders = [home + "/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
            guard
                let node = folders.map({ $0 + "/node" }).first(where: FileManager.default.isExecutableFile)
            else {
                throw BridgeError.missingNode
            }
            let process = Process()
            process.executableURL = URL(fileURLWithPath: node)
            process.arguments = [self.resources.appendingPathComponent("prototype/mac/bridge.mjs").path]
            process.currentDirectoryURL = checkout ?? self.resources
            var env = ProcessInfo.processInfo.environment.filter {
                ["USER", "LOGNAME", "LANG", "TMPDIR", "SSH_AUTH_SOCK"].contains($0.key)
            }
            env["HOME"] = self.home
            env["PATH"] = folders.joined(separator: ":")
            process.environment = env
            let input = Pipe()
            let output = Pipe()
            process.standardInput = input
            process.standardOutput = output
            process.standardError = FileHandle.nullDevice
            let payload = try JSONEncoder().encode(request)
            // Register before launch so even a fast exit is buffered while we
            // drain stdout. waitUntilExit() can stall a Swift worker's run loop.
            let exits = AsyncStream<Int32> { continuation in
                process.terminationHandler = { child in
                    continuation.yield(child.terminationStatus)
                    continuation.finish()
                }
            }
            try process.run()
            defer { if process.isRunning { process.terminate() } }
            try input.fileHandleForWriting.write(contentsOf: payload)
            try input.fileHandleForWriting.close()
            var result: Event?
            for try await line in output.fileHandleForReading.bytes.lines {
                guard result == nil else { throw BridgeError.incomplete }
                let event = try JSONDecoder().decode(Event.self, from: Data(line.utf8))
                if event.done == true {
                    result = event
                } else if let record = event.record {
                    await progress(record)
                }
            }
            var status = exits.makeAsyncIterator()
            let code = await status.next()
            if code == 1, let message = result?.problem { throw BridgeError.blocked(message) }
            guard code == 0, let result, result.problem == nil else { throw BridgeError.incomplete }
            return result
        }.value
    }
}
