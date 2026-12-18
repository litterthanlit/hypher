import assert from 'node:assert/strict';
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

// A small complete read fits in one tool result. Never present a partial snapshot as reviewed.
export function checkScope(pin, source) {
  assert.ok(source.files.length && !findSecret(JSON.stringify(pin)));
  const text = snapshotText(source.files);
  assert.ok(Buffer.byteLength(text) <= 32000 && !findSecret(text));
}

export function assess(report, source) {
  const snippets = source.files
    .flatMap((f) => [f.before, f.after])
    .filter(Boolean)
    .flatMap((s) => s.split('\n'))
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);
  function prose(value) {
    const text = plain(value);
    assert.ok(
      !text.includes('~~~') && !text.includes('\x60') && !snippets.some((s) => text.includes(s)),
    );
    return text;
  }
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

export async function start({ pin, source, brief, store, inspect, review, announce = () => {} }) {
  checkScope(pin, source);
  const approved = briefFor(brief.request, brief.constraints, brief.implementer);
  const reviewer = { provider: 'Codex', role: 'read-only', thread: null };
  const { id, expires } = store.create({
    pin,
    ancestor: source.ancestor,
    files: source.files.map((f) => f.path),
    brief: approved,
    reviewer,
    actions: ['static review'],
    expires: Date.now() + 180000,
    turnBudget: 1,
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
    const report = await review({
      id,
      source,
      brief: approved,
      active,
      bind(thread) {
        assert.ok(active());
        store.update(id, 'requested', {
          status: 'reviewing',
          reviewer: { ...reviewer, thread: plain(thread, 80) },
          received: true,
        });
      },
    });
    const evidence = assess(report, source);
    assert.ok(active());
    // Freeze the blind assessment before any later comparison or delivery.
    store.update(id, 'reviewing', { evidence, status: 'reviewed', owner: 'builder' });
  } catch {
    const current = store.get(id);
    if (current.status === 'cancelled') return current;
    try {
      return store.update(id, current.status, { status: 'paused', owner: 'builder', reason });
    } catch {
      return store.get(id);
    }
  }
  return store.update(id, 'reviewed', { revision: freshness({ pin }, inspect) });
}
