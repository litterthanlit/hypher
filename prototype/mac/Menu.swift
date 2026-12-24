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
    @State private var invited: String?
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
                    Text(desk.showingNeon ? "CODEX + NEON" : "READ ONLY").font(.caption2.weight(.semibold)).tracking(1).foregroundStyle(
                        .secondary)
                }
            }
            Divider()
            if let row = desk.record {
                if desk.showMessage, let offer = row.offer {
                    confirmNeon(row, offer)
                } else {
                    receipt(row)
                }
            } else if let rows = desk.history {
                history(rows)
            } else if let preview = desk.preview {
                approval(preview)
            } else if let ask = desk.asks.first {
                asking(ask).disabled(desk.busy)
            } else if desk.checkout != nil {
                assignment.disabled(desk.busy)
            } else {
                if let invite = desk.invite { inviting(invite) }
                Divider()
                Text("Choose a PR manually").font(.headline)
                Text(
                    "Choose a trusted GitHub checkout. Hypher will list open pull requests using your GitHub CLI sign-in."
                )
                Button("Choose folder…", action: choose).buttonStyle(.borderedProminent).controlSize(.large)
                    .disabled(desk.busy)
                footnote(
                    "Requires Git, Node 22 and signed-in GitHub and Codex tools. Preview fetches missing commits. Use non-sensitive changes only."
                )
                if ["stale", "conflict"].contains(desk.link) {
                    helperRecovery.disabled(desk.busy)
                } else if desk.link != "missing" {
                    Button("Remove Neon helper") { desk.perform("uninstall") }.disabled(desk.busy)
                    footnote("Turn off Hypher Pilot in Antigravity › Automations first.")
                }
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
        .task {
            await desk.checkLink()
            while !Task.isCancelled {
                do { try await Task.sleep(nanoseconds: 3_000_000_000) } catch { break }
                if (desk.draft.original || desk.asks.first?.neon == true) && desk.link != "missing"
                    && (desk.record == nil || desk.record?.offer != nil) { await desk.checkLink() }
            }
        }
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
            Text("Let your agent ask").font(.headline)
            Text("Give your agent these instructions once. It brings the PR and your request here for approval.")
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                if let neon = desk.neonInvite {
                    Button(invited == "Neon" ? "Copied" : "Copy for Neon") {
                        copyInvite(neon, for: "Neon")
                    }.buttonStyle(.borderedProminent)
                }
                Button(invited == "Other" ? "Copied" : "Copy for other agents") {
                    copyInvite(text, for: "Other")
                }
            }
            alertsToggle("Notify me when an agent asks or a result is ready")
            DisclosureGroup("Claude Code settings") {
                Toggle("Wake Claude Code when there’s an answer", isOn: $desk.wakes)
                footnote("Adds Hypher hooks to Claude Code so it can pick up answers on restart. Turn this off to remove them.")
            }
        }.disabled(desk.busy)
    }

    private func copyInvite(_ text: String, for agent: String) {
        NSPasteboard.general.clearContents()
        invited = NSPasteboard.general.setString(text, forType: .string) ? agent : nil
    }

    private func asking(_ ask: Ask) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: ask.neon == true ? "Review a Neon change" : ask.agent + " wants a second opinion").font(.title3.bold())
                Text(verbatim: ask.pr).foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("What you asked for").font(.callout.weight(.medium))
                TextField("What you asked for", text: $desk.answer.request, axis: .vertical)
                    .lineLimit(2...5)
                Text("Limits (optional)").font(.callout.weight(.medium))
                TextField("Anything to leave alone?", text: $desk.answer.constraints, axis: .vertical)
                    .lineLimit(1...4)
                footnote("Check the agent’s summary. Edit anything it missed.")
            }.textFieldStyle(.roundedBorder)
            Text(verbatim: ask.summary).font(.callout).fixedSize(horizontal: false, vertical: true)
            if ask.neon == true {
                Text(verbatim: ask.folder).font(.caption).textSelection(.enabled)
                if desk.link != "ready" { neonSetup }
            }
            if desk.answer.request.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                footnote("Describe what Codex should check.")
            }
            HStack {
                Button("Not now") { desk.decline(ask) }
                Spacer()
                if desk.asks.count > 1 {
                    Text("\(desk.asks.count - 1) more waiting").font(.callout).foregroundStyle(.secondary)
                }
                Button(ask.neon == true ? "Preview access" : "Approve") {
                    if ask.neon == true { desk.previewNeon(ask) }
                    else { desk.approve(ask) }
                }.buttonStyle(.borderedProminent)
                    .disabled(desk.answer.request.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        || (ask.neon == true && desk.link != "ready"))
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
            .onChange(of: desk.draft.url) { _, _ in desk.selectFiles() }
            Picker("Review mode", selection: $desk.draft.original) {
                Text("Review only").tag(false)
                Text("Codex + Neon").tag(true)
            }.pickerStyle(.segmented).labelsHidden()
                .onChange(of: desk.draft.original) { _, _ in desk.selectFiles() }
            Text("What should work?").font(.callout.weight(.medium))
            TextField("Example: Orders of $50 or more ship free", text: $desk.draft.request, axis: .vertical)
                .lineLimit(1...3)
            TextField("Limits (optional)", text: $desk.draft.constraints)
            if desk.draft.original {
                neonSetup
                if !desk.paths.isEmpty { fileSelection }
            } else {
                TextField("Agent name (optional)", text: $desk.draft.implementer)
                footnote("Share findings manually. Preview fetches missing commits.")
                Toggle("Watch for one fix for 15 minutes", isOn: $desk.draft.watching)
            }
            if let reason = desk.previewBlock { footnote(reason) }
            Button("Preview access") { desk.perform("preview") }
                .buttonStyle(.borderedProminent)
                .disabled(desk.previewBlock != nil)
        }.textFieldStyle(.roundedBorder)
    }

    @ViewBuilder private var helperRecovery: some View {
        if desk.link == "stale" {
            footnote("The helper moved or setup was interrupted. Turn off Hypher Pilot in Antigravity › Automations before repairing or removing the helper.")
            HStack {
                Button("Repair helper") { desk.perform("repair") }.buttonStyle(.borderedProminent)
                Button("Remove helper") { desk.perform("uninstall") }
            }
        } else {
            footnote("The Neon helper files have changed. Hypher left them untouched. Check the helper folder or use Review only.")
        }
    }

    @ViewBuilder private var neonSetup: some View {
        switch desk.link {
        case "ready":
            Label("Antigravity connected", systemImage: "checkmark.circle").font(.callout.weight(.medium))
            footnote("Preview the reviewer first. Hypher prefers Astra. Sending to the original Neon requires separate approval and starts a fresh 30-minute watch.")
        case "stale", "conflict":
            helperRecovery
        case "waiting":
            Label("Waiting for Antigravity", systemImage: "clock")
            footnote("Open Antigravity › Automations and turn on Hypher Pilot. Leave it running. This panel updates automatically.")
        default:
            footnote("Connect your original Neon chat. This adds a local helper to Antigravity. You turn it on in Automations. No new keys or permissions.")
            Button("Add Neon helper") { desk.perform("install") }
        }
        if desk.asks.first?.neon != true && !desk.draft.url.isEmpty && desk.paths.isEmpty && !desk.busy {
            Button("Load changed files") { desk.selectFiles() }
        }
    }

    private var fileSelection: some View {
        let count = desk.draft.paths?.count ?? 0
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Button { desk.showFiles.toggle() } label: {
                    Label("\(count) of \(desk.paths.count) files selected", systemImage: desk.showFiles ? "chevron.down" : "chevron.right")
                }.buttonStyle(.borderless)
                Spacer()
                if desk.showFiles {
                    Button("Clear") { desk.draft.paths = [] }.buttonStyle(.borderless)
                    if desk.paths.count <= 32 {
                        Button("All") { desk.draft.paths = desk.paths }.buttonStyle(.borderless)
                    }
                }
            }
            if desk.showFiles {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 6) {
                        ForEach(desk.paths, id: \.self) { path in
                            let selected = desk.draft.paths?.contains(path) == true
                            Toggle(isOn: Binding(get: { desk.draft.paths?.contains(path) == true },
                                set: { value in
                                    if value { desk.draft.paths?.append(path) }
                                    else { desk.draft.paths?.removeAll { $0 == path } }
                                })) {
                                Text(verbatim: path).font(.caption.monospaced()).lineLimit(2).help(path)
                            }.toggleStyle(.checkbox).disabled(!selected && count >= 32)
                        }
                    }.padding(6)
                }.frame(maxHeight: 115).background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
                footnote("Choose up to 32 files, including relevant tests.")
            }
        }
    }

    private func confirmNeon(_ row: Review, _ offer: NeonOffer) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Allow one fix and push?").font(.title3.bold())
            Text(verbatim: row.pr + " · " + row.head.prefix(10)).font(.callout)
            Label("Original Neon · " + offer.recipient, systemImage: "bubble.left.and.bubble.right")
            footnote("Exact message to Antigravity")
            details(offer.message, height: 190)
            if desk.link != "ready" { footnote("Reconnect Antigravity to send this request.") }
            footnote("Sending starts a fresh 30-minute window for one push and recheck. Neon uses its existing permissions and plan. File limits are instructions. A push can trigger deployment. Stop can’t undo a send.")
            TimelineView(.explicit([.distantPast, offer.deadline])) { _ in
                HStack {
                    Button("Back") { desk.showMessage = false }
                    Spacer()
                    Button("Send & allow one push") { desk.perform("send") }
                        .buttonStyle(.borderedProminent).disabled(!desk.canSend)
                }
            }
        }
    }

    private func approval(_ preview: Preview) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(desk.previewIsNeon ? "Approve reviewer" : "Review access").font(.title3.bold())
            if desk.previewIsNeon {
                if let recipient = preview.recipient {
                    Text(verbatim: recipient).font(.callout.weight(.medium)).fixedSize(horizontal: false, vertical: true)
                }
                footnote("Only Codex receives the review. You’ll approve the message to Neon separately.")
            }
            Text(verbatim: preview.disclosure)
                .font(.callout).fixedSize(horizontal: false, vertical: true)
            details(preview.text, height: desk.draft.watching || desk.previewIsNeon ? 120 : 170)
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
            if let offer = row.offer, !desk.reviewing {
                TimelineView(.explicit([.distantPast, offer.deadline])) { _ in
                    if Date() >= offer.deadline {
                        footnote("Approval expired. Stop this review to start again.")
                    } else if desk.link != "ready" {
                        footnote("Open Antigravity and enable Hypher Pilot in Automations to continue.")
                    } else {
                        Button("Review message to Neon…") { desk.showMessage = true }
                            .buttonStyle(.borderedProminent).disabled(!desk.canSend)
                    }
                }
            }
            if !row.pending && !desk.asks.isEmpty {
                footnote("Another agent is waiting. Choose Done to see its request.")
            }
            if row.pending && !desk.reviewing && row.offer == nil {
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
                    if desk.hasReviewFolder || row.asked == true {
                        Button("Check PR") { desk.perform("refresh") }.disabled(desk.busy)
                    }
                    Button("Delete…", role: .destructive) { removing = true }.disabled(desk.busy)
                }
                if !desk.busy && row.offer == nil {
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
