import AppKit
import SwiftUI
import UserNotifications

private func notify(_ kind: String) {
    let message = UNMutableNotificationContent()
    message.title = "Hypher"
    message.body =
        ["decision": "A review needs your next step.", "result": "Your review is ready."][kind]
        ?? "Review paused. Open Hypher for details."
    UNUserNotificationCenter.current().add(
        UNNotificationRequest(identifier: UUID().uuidString, content: message, trigger: nil))
}

@main
struct HypherPilot: App {
    @StateObject private var desk = Desk(
        bridge: Bridge(resources: Bundle.main.resourceURL!, home: NSHomeDirectory()), notify: notify)

    var body: some Scene {
        MenuBarExtra {
            Panel(desk: desk)
        } label: {
            Label(
                "Hypher Pilot",
                systemImage: desk.record?.notice == nil ? "square.stack.3d.up" : "square.stack.3d.up.fill")
        }
        .menuBarExtraStyle(.window)
    }
}

struct Panel: View {
    @ObservedObject var desk: Desk
    @State private var removing = false
    @State private var showSetup = false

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
            } else if desk.checkout != nil {
                assignment.disabled(desk.busy)
            } else {
                Text("Get a second opinion").font(.title2.bold())
                Text(
                    "Choose a trusted GitHub checkout. Hypher will list open pull requests using your GitHub CLI sign-in."
                )
                setup
                Button("Choose folder…", action: choose).buttonStyle(.borderedProminent).controlSize(.large)
                    .disabled(desk.busy || !desk.ready)
                footnote("Preview fetches missing commits. Use non-sensitive changes only.")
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

    // Status commands only. Hypher never signs in for you, so a failed row
    // names the exact command to run in Terminal. Once every row passes the
    // card folds to one line; it rechecks quietly each time the panel opens.
    private var setup: some View {
        VStack(alignment: .leading, spacing: 10) {
            if desk.ready && !showSetup {
                HStack(spacing: 8) {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
                        .accessibilityHidden(true)
                    Text("Ready").fontWeight(.medium)
                    if let account {
                        Text(verbatim: account).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer()
                    Button("Details") { showSetup = true }.buttonStyle(.borderless)
                        .accessibilityLabel("Show setup details")
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel(
                    "Setup ready" + (account.map { ", GitHub \($0)" } ?? "") + ". Codex signed in with ChatGPT.")
            } else {
                HStack {
                    Text("Setup").font(.headline)
                    Spacer()
                    if desk.ready {
                        Button("Hide") { showSetup = false }.buttonStyle(.borderless)
                    }
                    Button("Check again") { desk.checkSetup() }.buttonStyle(.borderless)
                        .disabled(desk.checking)
                }
                if let checks = desk.checks {
                    ForEach(checks) { check in setupRow(check) }
                    if checks.contains(where: { !$0.ok && $0.fix != nil }) {
                        Text("Run each command in Terminal, then choose Check again.").font(.caption)
                            .foregroundStyle(.secondary)
                    }
                } else if desk.setupFailed {
                    Text("Couldn’t check your setup. Choose Check again.").foregroundStyle(.secondary)
                } else {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text("Checking Git, Node, GitHub and Codex…").foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .padding(12)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 10))
        .onAppear { desk.checkSetup() }
    }

    private var account: String? {
        guard let detail = desk.checks?.first(where: { $0.id == "github" })?.detail,
            detail.hasPrefix("Signed in as ")
        else { return nil }
        return String(detail.dropFirst("Signed in as ".count))
    }

    private func setupRow(_ check: Check) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: check.ok ? "checkmark.circle.fill" : "xmark.circle.fill")
                .foregroundStyle(check.ok ? .green : .red)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(check.label).fontWeight(.medium).fixedSize()
                    Spacer()
                    Text(check.detail).font(.callout).foregroundStyle(.secondary)
                        .multilineTextAlignment(.trailing)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(check.label), \(check.ok ? "ready" : "not ready"). \(check.detail)")
                if let fix = check.fix {
                    HStack(spacing: 6) {
                        Text(verbatim: fix).font(.callout.monospaced()).textSelection(.enabled)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(.background, in: RoundedRectangle(cornerRadius: 5))
                        Button("Copy") {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(fix, forType: .string)
                        }
                        .buttonStyle(.borderless).font(.callout)
                        .accessibilityLabel("Copy \(fix)")
                    }
                }
            }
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
            Toggle("Notify me for a decision, blocker or result", isOn: $desk.alerts)
                .onChange(of: desk.alerts) { _, enabled in
                    if enabled {
                        UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) {
                            granted, _ in
                            if !granted {
                                Task { @MainActor in
                                    desk.alerts = false
                                    desk.problem = "Alerts unavailable. Check the menu bar for updates."
                                }
                            }
                        }
                    }
                }
            HStack {
                Button("Back") { desk.preview = nil }
                Spacer()
                Button("Start review") { desk.perform("start") }.buttonStyle(.borderedProminent)
            }
        }.disabled(desk.busy)
    }

    // Built from the saved status log. Hypher's own hops carry a time; the
    // hand-off to the implementer is manual, so it has none and says so.
    private func involved(_ route: Route) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Who’s involved").font(.headline)
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 4) {
                GridRow {
                    Text("Project").foregroundStyle(.secondary)
                    Text(verbatim: route.project).textSelection(.enabled)
                }
                GridRow {
                    Text("Reviewer").foregroundStyle(.secondary)
                    Text(verbatim: route.reviewer)
                }
                GridRow {
                    Text("Implementer").foregroundStyle(.secondary)
                    Text(verbatim: route.implementer)
                }
            }
            .font(.callout)
            Text("Messages").font(.subheadline.weight(.semibold)).padding(.top, 2)
            ForEach(Array(route.messages.enumerated()), id: \.offset) { _, message in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(clock(message.at)).monospacedDigit().foregroundStyle(.secondary)
                        .frame(width: 44, alignment: .leading)
                    Text(verbatim: "\(message.from) → \(message.to)").fontWeight(.medium).fixedSize()
                    // Manual lines read in full contrast and italics, in light and dark mode.
                    Text(verbatim: message.text).italic(message.manual)
                        .foregroundStyle(message.manual ? AnyShapeStyle(.primary) : AnyShapeStyle(.secondary))
                }
                .font(.callout)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(
                    "\(message.at == nil ? "Not tracked" : clock(message.at)), \(message.from) to \(message.to). \(message.text)")
            }
        }
        .padding(12)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 10))
    }

    private func clock(_ iso: String?) -> String {
        guard let iso, let date = ISO8601DateFormatter.withFractions.date(from: iso) else { return "—" }
        return date.formatted(date: .omitted, time: .shortened)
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
                    Text(row.activity).monospacedDigit()
                }
            }.font(.callout).foregroundStyle(.secondary)
            if let route = row.route { involved(route) }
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
            footnote(row.delivery)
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
                    if desk.checkout != nil {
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
                                    Text(row.activity).font(.caption).foregroundStyle(.secondary)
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

extension ISO8601DateFormatter {
    static let withFractions: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
}
