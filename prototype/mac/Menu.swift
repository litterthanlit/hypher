import AppKit
import SwiftUI
import UserNotifications

private func notify(_ kind: String) {
    let message = UNMutableNotificationContent()
    message.title = "Hypher"
    message.body =
        [
            "decision": "A review needs your next step.", "result": "Your review is ready.",
            "ask": "An agent wants a second opinion. Open Hypher to approve it.",
            "pickup": "Findings are ready. Open your agent’s app so it can continue.",
        ][kind] ?? "Review paused. Open Hypher for details."
    UNUserNotificationCenter.current().add(
        UNNotificationRequest(identifier: UUID().uuidString, content: message, trigger: nil))
}

@main
struct HypherPilot: App {
    @StateObject private var desk = Desk(
        bridge: Bridge(resources: Bundle.main.resourceURL!, home: NSHomeDirectory()), notify: notify,
        listening: true)

    var body: some Scene {
        MenuBarExtra {
            Panel(desk: desk)
        } label: {
            let waiting = desk.record?.notice != nil || !desk.asks.isEmpty
            Label(
                waiting ? "Hypher Pilot, waiting for you" : "Hypher Pilot",
                systemImage: waiting ? "square.stack.3d.up.fill" : "square.stack.3d.up")
        }
        .menuBarExtraStyle(.window)
    }
}

struct Panel: View {
    @ObservedObject var desk: Desk
    @State private var removing = false
    @State private var invited = false
    @State private var showScope = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label("Hypher", systemImage: "square.stack.3d.up").font(.headline)
                Spacer()
                if desk.busy {
                    ProgressView().controlSize(.small)
                    Text(desk.stopping ? "Stopping…" : (desk.reviewing ? "Review active" : "Checking…"))
                        .font(.caption)
                } else {
                    Text("READ ONLY").font(.caption2.weight(.semibold)).tracking(1).foregroundStyle(
                        .secondary)
                }
            }
            Divider()
            if let row = desk.record {
                receipt(row)
            } else if let rows = desk.history {
                history(rows)
            } else if let preview = desk.preview {
                approval(preview)
            } else if let ask = desk.asks.first {
                asking(ask).disabled(desk.busy)
            } else if desk.checkout != nil {
                assignment.disabled(desk.busy)
            } else {
                Text("Get a second opinion").font(.title2.bold())
                Text(
                    "Choose a trusted GitHub checkout. Hypher will list open pull requests using your GitHub CLI sign-in."
                )
                Button("Choose folder…", action: choose).buttonStyle(.borderedProminent).controlSize(.large)
                    .disabled(desk.busy)
                footnote(
                    "Requires Git, Node 22 and signed-in GitHub and Codex tools. Preview fetches missing commits. Use non-sensitive changes only."
                )
                if let invite = desk.invite { inviting(invite) }
            }
            if let problem = desk.problem {
                Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).font(
                    .callout)
            }
            Divider()
            HStack {
                if desk.history == nil && desk.record == nil && desk.preview == nil {
                    Button("Saved reviews") { desk.perform("history") }.disabled(desk.busy)
                }
                if desk.checkout != nil {
                    Button("Disconnect") { desk.disconnect() }
                        .disabled(
                            desk.busy && (!desk.reviewing || desk.record?.pending != true || desk.stopping))
                }
                Spacer()
                Button("Quit") { NSApplication.shared.terminate(nil) }.disabled(desk.busy)
            }.buttonStyle(.borderless)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(18).frame(width: 400)
        .confirmationDialog("Delete this local review?", isPresented: $removing) {
            Button("Delete review", role: .destructive) { desk.perform("remove") }
        } message: {
            Text(
                "This removes its local brief and evidence. Codex history and account settings stay in place."
            )
        }
    }

    private func choose() {
        let picker = NSOpenPanel()
        picker.canChooseFiles = false
        picker.canChooseDirectories = true
        picker.allowsMultipleSelection = false
        picker.prompt = "List pull requests"
        NSApp.activate()
        if picker.runModal() == .OK, let url = picker.url {
            desk.checkout = url
            desk.perform("list")
        }
    }

    private func footnote(_ message: String) -> some View {
        Text(message).font(.callout).foregroundStyle(.secondary).fixedSize(
            horizontal: false, vertical: true)
    }

    private func inviting(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Divider()
            Text("Let your agent ask").font(.headline)
            Text("Paste these instructions once into your agent. When it finishes a change, you only approve.")
                .fixedSize(horizontal: false, vertical: true)
            Button(invited ? "Copied" : "Copy instructions") {
                NSPasteboard.general.clearContents()
                invited = NSPasteboard.general.setString(text, forType: .string)
            }
            Toggle("Wake Claude Code when there’s an answer", isOn: $desk.wakes)
            footnote(
                "Claude Code then continues by itself, even after you close and reopen its app. This adds Hypher to your Claude Code settings. Turn it off to remove it."
            )
            alertsToggle("Notify me when an agent asks or a result is ready")
        }.disabled(desk.busy)
    }

    private func asking(_ ask: Ask) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: ask.agent + " wants a second opinion").font(.title3.bold())
                Text(verbatim: ask.pr).foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("What you asked for").font(.callout.weight(.medium))
                TextField("What you asked for", text: $desk.answer.request, axis: .vertical)
                    .lineLimit(2...5)
                Text("Your limits").font(.callout.weight(.medium))
                TextField("Your limits, or none", text: $desk.answer.constraints, axis: .vertical)
                    .lineLimit(1...4)
                footnote("Codex checks the work against this. Correct anything that’s wrong.")
            }.textFieldStyle(.roundedBorder)
            Text(verbatim: ask.summary).font(.callout).fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("Not now") { desk.decline(ask) }
                Spacer()
                if desk.asks.count > 1 {
                    Text("\(desk.asks.count - 1) more waiting").font(.callout).foregroundStyle(.secondary)
                }
                Button("Approve") { desk.approve(ask) }.buttonStyle(.borderedProminent)
                    .disabled(
                        [desk.answer.request, desk.answer.constraints]
                            .contains(where: { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }))
            }
            Button(showScope ? "Hide details" : "Details") { showScope.toggle() }
                .buttonStyle(.borderless).font(.callout)
            if showScope {
                details(
                    [ask.folder, ask.disclosure, "Keep this Mac awake and Hypher running.", ask.text]
                        .joined(separator: "\n"), height: 175)
            }
        }
    }

    private func alertsToggle(_ title: String) -> some View {
        Toggle(title, isOn: $desk.alerts)
            .onChange(of: desk.alerts) { _, enabled in
                if enabled {
                    UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) {
                        granted, _ in
                        if !granted {
                            Task { @MainActor in
                                desk.alerts = false
                                desk.problem =
                                    "macOS didn’t allow alerts. If System Settings › Notifications lists Hypher, turn it on there. The menu bar icon also fills in when Hypher needs you."
                            }
                        }
                    }
                }
            }
    }

    private var assignment: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label(desk.checkout?.lastPathComponent ?? "", systemImage: "folder").lineLimit(1)
                Spacer()
                Button("Refresh") {
                    desk.draft.url = ""
                    desk.perform("list")
                }
            }
            Picker("Pull request", selection: $desk.draft.url) {
                Text("Choose a PR").tag("")
                ForEach(desk.pulls) { pull in Text(verbatim: pull.label).tag(pull.url) }
            }
            TextField("Original request", text: $desk.draft.request)
            TextField("Constraints or “none”", text: $desk.draft.constraints)
            TextField("Implementer label, e.g. Neon 1", text: $desk.draft.implementer)
            footnote(
                "Preview fetches missing commits. You share the result manually. The label doesn’t connect a chat."
            )
            Toggle("Watch for one fix for 15 minutes", isOn: $desk.draft.watching)
            Button("Preview access") { desk.perform("preview") }
                .buttonStyle(.borderedProminent)
                .disabled(
                    [desk.draft.url, desk.draft.request, desk.draft.constraints, desk.draft.implementer]
                        .contains(where: { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }))
        }.textFieldStyle(.roundedBorder)
    }

    private func approval(_ preview: Preview) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Review access").font(.title3.bold())
            Text(verbatim: preview.disclosure)
                .font(.callout).fixedSize(horizontal: false, vertical: true)
            details(preview.text, height: desk.draft.watching ? 120 : 170)
            Label("Keep this Mac awake and Hypher running.", systemImage: "laptopcomputer")
            alertsToggle("Notify me for a decision, blocker or result")
            HStack {
                Button("Back") { desk.preview = nil }
                Spacer()
                Button("Start review") { desk.perform("start") }.buttonStyle(.borderedProminent)
            }
        }.disabled(desk.busy)
    }

    @ViewBuilder
    private func copyAction(_ state: Desk.CopyState) -> some View {
        if state != .hidden {
            HStack {
                Button("Copy Findings") {
                    desk.copyFindings { text in
                        let clipboard = NSPasteboard.general
                        clipboard.prepareForNewContents(with: .currentHostOnly)
                        return clipboard.setString(text, forType: .string)
                    }
                }
                .disabled(state != .ready)
                footnote(desk.copyFeedback ?? "Review before sharing")
            }
        }
    }

    private func receipt(_ row: Review) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(verbatim: row.pr).font(.headline).textSelection(.enabled)
            Text(row.status).font(.title3.bold())
            if row.findingsText == nil || (!row.pending && desk.problem == nil) {
                Text(row.action)
            }
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 6) {
                GridRow {
                    Text("Revision")
                    Text(String(row.head.prefix(12))).monospaced()
                }
                GridRow {
                    Text("Owner")
                    Text(row.owner)
                }
                GridRow {
                    Text("Budget")
                    Text(row.remaining)
                }
                GridRow {
                    Text("Last activity")
                    Text(row.when).monospacedDigit()
                }
            }.font(.callout).foregroundStyle(.secondary)
            if row.pending, let deadline = row.copyDeadline {
                TimelineView(.explicit([.distantPast, deadline])) { _ in
                    let state = desk.copyState()
                    if state == .ready {
                        Text(row.action)
                    } else if desk.reviewing && !desk.stopping && desk.problem == nil {
                        footnote("Watch expired. Wait for confirmation or stop this review.")
                    }
                    copyAction(state)
                }
            } else {
                copyAction(desk.copyState())
            }
            footnote(desk.delivery(of: row))
            if !row.pending && !desk.asks.isEmpty {
                footnote("Another agent is waiting. Choose Done to see its request.")
            }
            if row.pending && !desk.reviewing {
                footnote("Saved state only. Check Codex and stop this assignment before starting another.")
            } else if desk.reviewing {
                footnote("Stop or disconnect ends pending work. Usage already submitted can’t be recalled.")
            } else {
                footnote("Point-in-time evidence. Check the PR again before acting.")
            }
            if desk.showEvidence { details(row.detail, height: 175) }
            HStack {
                Button(desk.showEvidence ? "Hide evidence" : "View evidence") { desk.showEvidence.toggle() }
                Spacer()
                if row.pending {
                    Button("Stop", role: .destructive) { desk.stop() }.disabled(
                        desk.stopping || (desk.busy && !desk.reviewing))
                } else {
                    if desk.checkout != nil || row.asked == true {
                        Button("Check PR") { desk.perform("refresh") }.disabled(desk.busy)
                    }
                    Button("Delete…", role: .destructive) { removing = true }.disabled(desk.busy)
                }
                if !desk.busy {
                    Button(desk.history == nil ? "Done" : "Back") {
                        if desk.history == nil {
                            desk.clear()
                        } else {
                            desk.record = nil
                            desk.showEvidence = false
                            desk.perform("history")
                        }
                    }
                }
            }
        }
    }

    private func history(_ rows: [Review]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Saved reviews").font(.title3.bold())
            footnote(desk.historySummary)
            if !rows.isEmpty {
                ScrollView {
                    LazyVStack(alignment: .leading) {
                        ForEach(rows) { row in
                            Button {
                                desk.record = row
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(verbatim: row.pr + " · " + row.head.prefix(10)).fontWeight(.medium)
                                    Text(row.status).font(.callout)
                                    Text(row.when).font(.caption).foregroundStyle(.secondary)
                                }.frame(maxWidth: .infinity, alignment: .leading).padding(7).contentShape(
                                    Rectangle())
                            }.buttonStyle(.plain)
                            Divider()
                        }
                    }
                }.frame(height: 260)
            }
            Button("Back") { desk.clear() }
        }.disabled(desk.busy)
    }

    private func details(_ body: String, height: CGFloat) -> some View {
        ScrollView {
            Text(verbatim: body).textSelection(.enabled).font(.callout)
                .frame(maxWidth: .infinity, alignment: .leading).padding(12)
        }.frame(height: height).background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
    }
}
