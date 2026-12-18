import assert from 'node:assert/strict';

export const resolutionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['issues', 'limitation'],
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'state', 'file', 'line', 'reason'],
        properties: {
          id: { type: 'string' },
          state: { type: 'string', enum: ['fixed', 'open', 'unclear'] },
          file: { type: 'integer' },
          line: { type: 'integer' },
          reason: { type: 'string' },
        },
      },
    },
    limitation: { type: 'string' },
  },
};

export function resolveIssues(report, findings, source, prose) {
  assert.ok(typeof prose === 'function' && Array.isArray(findings) && Array.isArray(source?.files));
  assert.ok(Array.isArray(report?.issues) && report.issues.length === findings.length);
  const originals = new Map();
  for (const finding of findings) {
    assert.ok(typeof finding.id === 'string' && /^F[1-9]\d*$/.test(finding.id));
    assert.ok(typeof finding.path === 'string' && finding.path && !originals.has(finding.id));
    originals.set(finding.id, finding);
  }
  const results = new Map();
  for (const item of report.issues) {
    const original = originals.get(item?.id);
    assert.ok(original && !results.has(item.id));
    assert.ok(['fixed', 'open', 'unclear'].includes(item.state));
    assert.ok(Number.isInteger(item.file) && Number.isInteger(item.line));
    if (item.file === 0 || item.line === 0) {
      assert.ok(item.state === 'unclear' && item.file === 0 && item.line === 0);
    } else {
      const selected = source.files[item.file - 1];
      assert.ok(
        item.file > 0 && selected?.path === original.path && typeof selected.after === 'string',
      );
      const lines = selected.after.replace(/\n$/, '').split('\n');
      assert.ok(item.line > 0 && item.line <= lines.length && lines[item.line - 1].trim());
    }
    results.set(item.id, {
      id: item.id,
      state: item.state,
      path: original.path,
      line: item.line,
      reason: prose(item.reason),
      kind: 'source',
    });
  }
  return {
    issues: findings.map(({ id }) => results.get(id)),
    limitation: prose(report.limitation),
  };
}
