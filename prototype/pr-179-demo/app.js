(function () {
  "use strict";

  const DATA = window.HYPHER_DEMO_DATA;
  if (!DATA) return;

  const state = {
    revision: "merged", // "merged" | "initial"
    revisionEpoch: 0,
    copySeq: 0,
    expandedFindings: new Set(["finding-playwright-list"]),
    recheckResult: null,
    copyStatus: "",
    copyPanelOpen: true,
    theme: window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
  };

  const TONE_GLYPH = {
    ok: "✓",
    warn: "!",
    fail: "×",
    unknown: "?",
  };

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderInlineCode(text) {
    return escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
  }

  function pillHtml(tone, label) {
    const glyph = TONE_GLYPH[tone] || "•";
    return `<span class="pill" data-tone="${escapeHtml(tone)}"><span class="pill-icon" aria-hidden="true">${glyph}</span><span>${escapeHtml(label)}</span></span>`;
  }

  function sourceLinkHtml(sourceKey) {
    const src = DATA.SOURCES[sourceKey];
    if (!src) return "";
    return `<a class="source-link" href="${escapeHtml(src.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(src.label)} ↗</a>`;
  }

  function announce(message) {
    const live = document.getElementById("live-status");
    if (live) live.textContent = message;
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      btn.textContent = state.theme === "dark" ? "Light" : "Dark";
      btn.setAttribute("aria-pressed", String(state.theme === "dark"));
    }
  }

  function revisionCopyLabel(rev) {
    return rev.id === "merged" ? `Merged (${rev.shortSha})` : `Initial (${rev.shortSha})`;
  }

  function copyTextWithFallback(text, originRevision, originLabel) {
    const mySeq = ++state.copySeq;
    const myEpoch = state.revisionEpoch;
    const isCurrent = () =>
      mySeq === state.copySeq &&
      myEpoch === state.revisionEpoch &&
      state.revision === originRevision;

    const done = (msg) => {
      if (!isCurrent()) return;
      state.copyStatus = msg;
      const statusEl = document.getElementById("copy-status");
      if (statusEl) statusEl.textContent = msg;
      announce(msg);
    };

    const runFallback = () => {
      if (!isCurrent()) return;
      const textarea = document.getElementById("next-instructions-box");
      if (textarea) {
        textarea.focus();
        textarea.select();
        try {
          const ok = typeof document.execCommand === "function" && document.execCommand("copy");
          done(
            ok
              ? `Copied ${originLabel} instructions to clipboard`
              : `Selected ${originLabel} instructions below — press Cmd+C to copy`
          );
        } catch {
          done(`Selected ${originLabel} instructions below — press Cmd+C to copy`);
        }
      } else {
        done(`Copy ${originLabel} instructions manually from the box below`);
      }
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(text).then(
        () => done(`Copied ${originLabel} instructions to clipboard`),
        () => runFallback()
      );
      return;
    }

    runFallback();
  }

  function render() {
    const rev = DATA.REVISIONS[state.revision];
    const checks = DATA.CHECKS_BY_REVISION[state.revision];
    const rel = DATA.RELEASE_FACT;

    const btnInitial = document.getElementById("rev-initial");
    const btnMerged = document.getElementById("rev-merged");
    if (btnInitial) btnInitial.setAttribute("aria-pressed", String(state.revision === "initial"));
    if (btnMerged) btnMerged.setAttribute("aria-pressed", String(state.revision === "merged"));

    const main = document.getElementById("demo-root");
    if (!main) return;

    const stagesHtml = rev.stages
      .map(
        (stage) => `
          <button type="button" class="stage-step" data-tone="${escapeHtml(stage.tone)}" data-jump="${escapeHtml(stage.target)}">
            <span class="stage-step-name">${escapeHtml(stage.label)}</span>
            <span class="stage-step-state">${escapeHtml(stage.state)}</span>
          </button>`
      )
      .join("");

    const recheckHtml = state.recheckResult
      ? `
        <div class="recheck-result" data-tone="${escapeHtml(state.recheckResult.tone)}" role="status">
          <div class="recheck-head">
            <h3 class="recheck-title">${escapeHtml(state.recheckResult.headline)}</h3>
            ${pillHtml(state.recheckResult.tone, state.recheckResult.badge)}
          </div>
          <p class="recheck-summary">${escapeHtml(state.recheckResult.summary)}</p>
          <ul class="recheck-list">
            ${state.recheckResult.missing.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
          </ul>
          <p class="recheck-note">Simulated locally against fixed December 14, 2026 facts. No merge, publish, network request, or agent launch occurred.</p>
        </div>`
      : "";

    const reqsHtml = DATA.ORIGINAL_REQUIREMENTS.map((req) => {
      const status = req.statusByRevision[state.revision];
      const evidence = req.evidenceByRevision[state.revision];
      return `
        <article class="row-card">
          <div class="row-top">
            <h3 class="row-title">${escapeHtml(req.title)}</h3>
            ${pillHtml(status.tone, status.label)}
          </div>
          <p class="row-body">${escapeHtml(req.plain)}</p>
          <p class="row-body"><strong>Observed on ${escapeHtml(rev.shortSha)}:</strong> ${renderInlineCode(evidence)}</p>
        </article>`;
    }).join("");

    const findingsHtml = DATA.FINDINGS.map((finding) => {
      const status = finding.statusByRevision[state.revision];
      const isOpen = state.expandedFindings.has(finding.id);
      const isSeparate = finding.scope === "separate-issue";
      const isClosedHere = state.revision === "merged" && !isSeparate;
      const reasonHeading = isClosedHere ? "Why this closed on 4281f17:" : "Why this remains open:";
      const reasonText = isClosedHere ? finding.closureReason : finding.openReason;
      const observedText = isClosedHere ? finding.supportingCheck.observed : finding.supportingCheck.initialObserved;
      const activeSourceKey = isClosedHere ? finding.sourceKey : finding.initialSourceKey;

      const drawerHtml = isOpen
        ? `<div class="evidence-drawer" id="drawer-${escapeHtml(finding.id)}">
            <p><strong>${escapeHtml(reasonHeading)}</strong> ${renderInlineCode(reasonText)}</p>
            <div class="code-block"><div class="diff-file">${escapeHtml(finding.codeSnippet.file)}</div><span class="diff-del">${escapeHtml(finding.codeSnippet.before)}</span>${isClosedHere || isSeparate ? `<span class="diff-add">${escapeHtml(finding.codeSnippet.after)}</span>` : ""}</div>
            <p><strong>Supporting check:</strong> <code>${escapeHtml(finding.supportingCheck.command)}</code></p>
            <p>${renderInlineCode(observedText)}</p>
          </div>`
        : "";

      return `
        <article class="row-card ${isSeparate ? "is-separate" : ""}">
          <div class="row-top">
            <div>
              <span class="row-kicker">${escapeHtml(finding.scopeLabel)}</span>
              <h3 class="row-title">${renderInlineCode(finding.title)}</h3>
            </div>
            ${pillHtml(status.tone, status.label)}
          </div>
          <p class="row-body">${renderInlineCode(finding.summary)}</p>
          <div class="row-footer">
            <button type="button" class="expand-btn" data-toggle-finding="${escapeHtml(finding.id)}" aria-expanded="${String(isOpen)}" aria-controls="drawer-${escapeHtml(finding.id)}">
              ${isOpen ? "Hide supporting check & diff" : "Inspect supporting check & diff"}
            </button>
            ${sourceLinkHtml(activeSourceKey)}
          </div>
          ${drawerHtml}
        </article>`;
    }).join("");

    const checksHtml = checks
      .map(
        (chk) => `
          <article class="row-card">
            <div class="row-top">
              <div>
                <span class="row-kicker">${escapeHtml(chk.provenance)}</span>
                <h3 class="row-title">${renderInlineCode(chk.name)}</h3>
              </div>
              ${pillHtml(chk.tone, chk.status)}
            </div>
            <p class="row-body">${renderInlineCode(chk.detail)}</p>
            <p class="row-body"><strong>Limit:</strong> ${renderInlineCode(chk.limit)}</p>
            <div class="row-footer">
              ${sourceLinkHtml(chk.sourceKey)}
            </div>
          </article>`
      )
      .join("");

    const sourceStateCard =
      state.revision === "merged"
        ? `
          <div class="release-card">
            <div class="release-label">Merged on GitHub main</div>
            <div class="release-main">Contains PR #179</div>
            <div class="release-meta">merge: ${escapeHtml(rel.mainCommit)}</div>
            <div class="release-meta">PR head: ${escapeHtml(rel.prHeadShort)} (tested by CI #49044511796)</div>
            <p class="release-explain">The merge commit and PR head have different SHAs; CI ran on <code>${escapeHtml(rel.prHeadShort)}</code> before merge into <code>${escapeHtml(rel.mainShort)}</code>.</p>
            <div class="row-footer">
              ${sourceLinkHtml("mergeCommit")}
            </div>
          </div>`
        : `
          <div class="release-card">
            <div class="release-label">PR #179 branch (not merged yet)</div>
            <div class="release-main">Initial patch · aba905b</div>
            <div class="release-meta">head: aba905be23607f47808c8006186fc8a66891389d</div>
            <p class="release-explain">Holding before merge until the three review findings are fixed and re-checked. Switch to <strong>Corrected &amp; merged · 0c7181c</strong> to inspect the merged state.</p>
            <div class="row-footer">
              ${sourceLinkHtml("initialPatch")}
            </div>
          </div>`;

    main.innerHTML = `
      <header class="verdict-header">
        <div class="verdict-meta-row">
          <span class="pr-kicker">PR #${DATA.PR_NUMBER} · <code>${escapeHtml(rev.shortSha)}</code> · ${escapeHtml(rev.date)}</span>
          ${pillHtml(rev.verdictTone, rev.verdictBadge)}
        </div>
        <h1 class="verdict-title">${escapeHtml(rev.headline)}</h1>
        <p class="verdict-subhead">${escapeHtml(rev.subhead)}</p>
        <div class="delivery-rail" aria-label="Delivery stages">
          ${stagesHtml}
        </div>
      </header>

      <section class="report-section decision-section" id="section-decision" aria-labelledby="heading-decision">
        <div class="section-head">
          <h2 class="section-title" id="heading-decision">What needs your decision</h2>
          <span class="section-note">No automatic merge, publish, or agent launch</span>
        </div>
        <p class="decision-title">${escapeHtml(rev.decision.title)}</p>
        <p class="decision-copy">${escapeHtml(rev.decision.explanation)}</p>
        <div class="action-row">
          <button type="button" class="btn-primary" id="btn-copy-instructions">Copy next instructions</button>
          <button type="button" class="btn-secondary" id="btn-simulate-recheck">${escapeHtml(rev.decision.recheckButtonLabel)}</button>
          ${state.revision === "merged" ? `<button type="button" class="btn-ghost" id="btn-simulate-bg">Simulate uncompleted test launch</button>` : ""}
        </div>

        <div class="copy-panel">
          <div class="copy-panel-head">
            <span>Next instruction for your AI engineer (visible copy fallback)</span>
            <span class="copy-status" id="copy-status">${escapeHtml(state.copyStatus)}</span>
          </div>
          <label class="sr-only" for="next-instructions-box">Next instructions text</label>
          <textarea id="next-instructions-box" class="instruction-box" readonly>${escapeHtml(rev.decision.nextInstructions)}</textarea>
        </div>

        ${recheckHtml}
      </section>

      <section class="report-section" id="section-request" aria-labelledby="heading-request">
        <div class="section-head">
          <h2 class="section-title" id="heading-request">What you asked for (before PR #179)</h2>
          ${sourceLinkHtml("originalItem01")}
        </div>
        <div class="item-list">${reqsHtml}</div>
        <div class="scope-banner">${escapeHtml(DATA.SCOPE_NOTE)}</div>
      </section>

      <section class="report-section" id="section-findings" aria-labelledby="heading-findings">
        <div class="section-head">
          <h2 class="section-title" id="heading-findings">Review findings &amp; revision comparison</h2>
          <span class="section-note">A code edit alone never closes a finding</span>
        </div>
        <div class="item-list">${findingsHtml}</div>
      </section>

      <section class="report-section" id="section-checks" aria-labelledby="heading-checks">
        <div class="section-head">
          <h2 class="section-title" id="heading-checks">What actually ran vs. what remains unknown</h2>
          <span class="section-note">Observed CI separated from agent claims</span>
        </div>
        <div class="item-list">${checksHtml}</div>
      </section>

      <section class="report-section" id="section-release" aria-labelledby="heading-release">
        <div class="section-head">
          <h2 class="section-title" id="heading-release">What reached users (observed ${escapeHtml(rel.observedDate)})</h2>
          ${sourceLinkHtml("npmRelease")}
        </div>
        <div class="release-grid">
          ${sourceStateCard}

          <div class="release-card" data-tone="warn">
            <div class="release-label">Published npm latest (${escapeHtml(rel.observedDate)})</div>
            <div class="release-main">${escapeHtml(rel.npmPackage)}@${escapeHtml(rel.npmVersion)} — predates #179</div>
            <div class="release-meta">gitHead: ${escapeHtml(rel.npmGitHead)}</div>
            <div class="release-meta">digest: ${escapeHtml(rel.npmIntegrity)}</div>
            <p class="release-explain">${escapeHtml(rel.npmPublishedNote)}. Compare source ancestry and artifact digest, never just the version string <code>${escapeHtml(rel.npmVersion)}</code>.</p>
            <div class="row-footer">
              ${sourceLinkHtml("npmCommit")}
            </div>
          </div>
        </div>

        <div class="code-block"><pre class="code-pre">Recheck command before making a live release claim:
${escapeHtml(rel.recheckCommand)}</pre></div>

        <div class="row-card">
          <div class="row-top">
            <h3 class="row-title">Available to users</h3>
            ${pillHtml("unknown", "Unverified")}
          </div>
          <p class="row-body">Clean installed client, deployed hosted service behavior, real Claude Code / Codex sessions, and external customer use are all unverified in this historical example. Hypher never infers a live result from a merged PR.</p>
        </div>
      </section>
    `;

    bindDynamicEvents(rev);
  }

  function bindDynamicEvents(rev) {
    const copyBtn = document.getElementById("btn-copy-instructions");
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        copyTextWithFallback(rev.decision.nextInstructions, rev.id, revisionCopyLabel(rev));
      });
    }

    const recheckBtn = document.getElementById("btn-simulate-recheck");
    if (recheckBtn) {
      recheckBtn.addEventListener("click", () => {
        state.recheckResult = DATA.runSimulatedRecheck(state.revision, "missing-release");
        render();
        announce(state.recheckResult.headline);
      });
    }

    const bgBtn = document.getElementById("btn-simulate-bg");
    if (bgBtn) {
      bgBtn.addEventListener("click", () => {
        state.recheckResult = DATA.runSimulatedRecheck(state.revision, "background-launch");
        render();
        announce(state.recheckResult.headline);
      });
    }

    document.querySelectorAll("[data-toggle-finding]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-toggle-finding");
        if (!id) return;
        if (state.expandedFindings.has(id)) {
          state.expandedFindings.delete(id);
        } else {
          state.expandedFindings.add(id);
        }
        render();
        const updatedBtn = Array.from(document.querySelectorAll("[data-toggle-finding]")).find(
          (el) => el.getAttribute("data-toggle-finding") === id
        );
        if (updatedBtn && typeof updatedBtn.focus === "function") {
          updatedBtn.focus();
        }
      });
    });

    document.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.getAttribute("data-jump");
        const el = targetId ? document.getElementById(targetId) : null;
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  function init() {
    applyTheme();

    const btnInitial = document.getElementById("rev-initial");
    const btnMerged = document.getElementById("rev-merged");
    const themeBtn = document.getElementById("theme-toggle");

    if (btnInitial) {
      btnInitial.addEventListener("click", () => {
        if (state.revision === "initial") return;
        state.revision = "initial";
        state.revisionEpoch += 1;
        state.copySeq += 1;
        state.recheckResult = null;
        state.copyStatus = "";
        render();
        announce("Switched to initial PR #179 patch aba905b: 3 review findings open.");
      });
    }

    if (btnMerged) {
      btnMerged.addEventListener("click", () => {
        if (state.revision === "merged") return;
        state.revision = "merged";
        state.revisionEpoch += 1;
        state.copySeq += 1;
        state.recheckResult = null;
        state.copyStatus = "";
        render();
        announce("Switched to corrected and merged revision 0c7181c: privacy fix merged, published CLI still predates it.");
      });
    }

    if (themeBtn) {
      themeBtn.addEventListener("click", () => {
        state.theme = state.theme === "dark" ? "light" : "dark";
        applyTheme();
      });
    }

    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
