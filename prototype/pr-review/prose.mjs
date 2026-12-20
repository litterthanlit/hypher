import assert from 'node:assert/strict';
import { findSecret } from '../../packages/hypher-cli/vendor/secretScan.mjs';

export function plain(value, limit = 500) {
  assert.ok(typeof value === 'string' && value.trim() && value.length <= limit);
  assert.ok(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) && !findSecret(value));
  return value.trim();
}

export function proseFor(source) {
  const snippets = source.files
    .flatMap((f) => [f.before, f.after])
    .filter(Boolean)
    .flatMap((s) => s.split('\n'))
    .map((s) => s.trim())
    .filter((s) => s.length >= 16)
    .sort((a, b) => b.length - a.length);

  return function prose(value) {
    assert.ok(typeof value === 'string' && value.trim() && value.length <= 500);
    assert.ok(!findSecret(value) && !/[\p{Cf}\p{Zl}\p{Zp}]/u.test(value));
    assert.ok(!/[\p{Cc}]/u.test(value.replace(/\r?\n/g, '')) && !value.includes('~~~'));
    let text = value.replace(/`([^`\r\n]+)`/g, (_, identifier) => {
      assert.ok(/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(identifier));
      return identifier;
    });
    assert.ok(!text.includes('`'));
    text = text.replace(/\s*\r?\n\s*/g, ' ');
    let redacted = false;
    for (const snippet of snippets) {
      if (text.includes(snippet)) {
        text = text.split(snippet).join('[redacted]');
        redacted = true;
      }
    }
    if (redacted) {
      const remainder = text.replaceAll('[redacted]', '');
      assert.ok((remainder.match(/[\p{L}\p{N}]+/gu) || []).length >= 2);
    }
    text = plain(text);
    assert.ok(!snippets.some((snippet) => text.includes(snippet)));
    return text;
  };
}
