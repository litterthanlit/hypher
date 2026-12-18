import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { findSecret } from '../../packages/hypher-cli/vendor/secretScan.mjs';

function plain(value, limit = 500) {
  assert.ok(typeof value === 'string' && value.trim() && value.length <= limit);
  assert.ok(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) && !findSecret(value));
  return value.trim();
}

export function briefFor(request, constraints, implementer) {
  return {
    version: 1,
    request: plain(request, 1200),
    constraints: plain(constraints, 1200),
    implementer: plain(implementer, 80),
  };
}

function changedLine(file, side, line) {
  return (
    file.before === null ||
    file.after === null ||
    file.changed[side].some(([lo, hi]) => lo <= line && line <= hi)
  );
}

export function snapshotText(files) {
  return JSON.stringify(
    files.map((file) => {
      const numbered = (side) =>
        file[side] === null
          ? null
          : file[side]
              .replace(/\n$/, '')
              .split('\n')
              .map((s, i) => (changedLine(file, side, i + 1) ? '*' : ' ') + (i + 1) + ' ' + s)
              .join('\n');
      return { path: file.path, before: numbered('before'), after: numbered('after') };
    }),
  );
}

export function currentText(files) {
  return JSON.stringify(
    files.map(({ path, after }) => ({
      path,
      after:
        after === null
          ? null
          : after
              .replace(/\n$/, '')
              .split('\n')
              .map((line, i) => i + 1 + ' ' + line)
              .join('\n'),
    })),
  );
}

// A small complete read fits in one tool result. Never present a partial snapshot as reviewed.
export function checkScope(pin, source) {
  assert.ok(source.files.length && !findSecret(JSON.stringify(pin)));
  const text = snapshotText(source.files);
  assert.ok(Buffer.byteLength(text) <= 32000 && !findSecret(text));
}

export function proseFor(source) {
  const snippets = source.files
    .flatMap((f) => [f.before, f.after])
    .filter(Boolean)
    .flatMap((s) => s.split('\n'))
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);
  return function prose(value) {
    const text = plain(value);
    assert.ok(
      !text.includes('~~~') && !text.includes('\x60') && !snippets.some((s) => text.includes(s)),
    );
    return text;
  };
}

export function assess(report, source) {
  const prose = proseFor(source);
  assert.ok(Array.isArray(report.findings) && report.findings.length <= 10);
  const findings = report.findings.map((item, index) => {
    const { requirement, file, side, line, severity } = item;
    assert.ok([1, 2].includes(requirement) && ['important', 'nit'].includes(severity));
    assert.ok(Number.isInteger(file) && file > 0 && file <= source.files.length);
    assert.ok(['before', 'after'].includes(side));
    const selected = source.files[file - 1];
    const content = selected[side];
    assert.ok(
      content &&
        Number.isInteger(line) &&
        line > 0 &&
        line <= content.replace(/\n$/, '').split('\n').length &&
        changedLine(selected, side, line),
    );
    return {
      id: 'F' + (index + 1),
      kind: 'source',
      requirement,
      path: selected.path,
      side,
      line,
      severity,
      behavior: prose(item.behavior),
      reproduce: prose(item.reproduce),
    };
  });
  return { findings, limitation: prose(report.limitation) };
}

export function freshness(record, inspect) {
  try {
    const current = inspect();
    return ['repo', 'number', 'head', 'base', 'baseBranch', 'headBranch'].every(
      (k) => current[k] === record.pin[k],
    )
      ? 'current'
      : 'stale';
  } catch {
    return 'unknown';
  }
}

// Detect a changed assignment across a restart. The private local store remains
// the trust boundary. This checksum is not authorization from another machine.
export function assignment(record) {
  const {
    id,
    pin,
    ancestor,
    files,
    brief,
    watch,
    reviewer,
    actions,
    expires,
    turnBudget,
    turn,
    evidence,
    delivery,
  } = record;
  return createHash('sha256')
    .update(
      JSON.stringify([
        id,
        pin,
        ancestor,
        files,
        brief,
        watch,
        reviewer,
        actions,
        expires,
        turnBudget,
        turn,
        evidence,
        delivery,
      ]),
    )
    .digest('hex');
}

export async function start({
  pin,
  source,
  brief,
  store,
  inspect,
  review,
  watch,
  ci,
  announce = () => {},
}) {
  checkScope(pin, source);
  const approved = briefFor(brief.request, brief.constraints, brief.implementer);
  const reviewer = { provider: 'Codex', role: 'read-only', thread: null };
  const { id, expires } = store.create({
    pin,
    ancestor: source.ancestor,
    files: source.files.map((f) => f.path),
    brief: approved,
    reviewer,
    actions: watch ? ['static review', 'one static recheck'] : ['static review'],
    expires: Date.now() + (watch ? 15 * 60000 : 180000),
    turnBudget: watch ? 2 : 1,
    ...(watch && { watch, claim: { operation: 'review', head: pin.head }, recheck: null }),
    owner: 'Codex',
    delivery: 'assisted',
    receipt: false,
    received: false,
    revision: 'unknown',
    evidence: null,
  });
  announce(id);
  const active = () =>
    Date.now() < expires && ['requested', 'reviewing'].includes(store.get(id).status);
  let reason = 'PR moved or could not be verified';
  try {
    assert.ok(freshness({ pin }, inspect) === 'current' && active());
    reason = 'Reviewer unavailable, interrupted or response could not be verified';
    const checks = watch ? ci(pin) : undefined;
    const result = await review({
      id,
      source,
      brief: approved,
      active,
      watch,
      current: () => freshness({ pin }, inspect) === 'current',
      bind(thread) {
        assert.ok(active());
        store.update(id, 'requested', {
          status: 'reviewing',
          reviewer: { ...reviewer, thread: plain(thread, 80) },
          received: true,
        });
      },
    });
    const evidence = assess(watch ? result.report : result, source);
    assert.ok(active());
    // Freeze the blind assessment before any later comparison or delivery.
    const receipt = watch ? { turn: plain(result.turn, 80), ci: checks } : {};
    // Keep Stop available during the final network lookup. A cancelled row
    // must lose neither its cancellation nor its saved assessment to a watch.
    const saved = store.update(id, 'reviewing', { evidence, ...receipt });
    const revision = freshness({ pin }, inspect);
    if (watch && evidence.findings.length) {
      if (revision !== 'current')
        return store.update(id, 'reviewing', {
          revision,
          status: 'paused',
          owner: 'builder',
          reason: 'PR changed or unavailable during the first review',
        });
      return store.update(id, 'reviewing', {
        revision,
        status: 'waiting',
        owner: 'Hypher',
        assignment: assignment(saved),
      });
    }
    return store.update(id, 'reviewing', { revision, status: 'reviewed', owner: 'builder' });
  } catch {
    const current = store.get(id);
    if (current.status === 'cancelled') return current;
    try {
      return store.update(id, current.status, { status: 'paused', owner: 'builder', reason });
    } catch {
      return store.get(id);
    }
  }
}
