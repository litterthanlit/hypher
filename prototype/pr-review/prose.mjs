import assert from 'node:assert/strict';
import { findSecret } from '../../packages/hypher-cli/vendor/secretScan.mjs';

const inlineReference = /^[\w$./-]+(?:\[\d+\]|\(\))?$/;

export function plain(value, limit = 500) {
  assert.ok(typeof value === 'string' && value.trim() && value.length <= limit);
  assert.ok(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) && !findSecret(value));
  return value.trim();
}

// Compare without whitespace and terminal punctuation. Match offsets are mapped
// back to the original reply, so redaction never changes adjacent prose.
function redact(text, snippets) {
  const positions = [];
  let compact = '';
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue;
    positions.push(i);
    compact += text[i];
  }
  const spans = [];
  for (const snippet of snippets) {
    let start = 0;
    while ((start = compact.indexOf(snippet, start)) !== -1) {
      spans.push([positions[start], positions[start + snippet.length - 1] + 1]);
      start += snippet.length;
    }
  }
  if (!spans.length) return text;
  let out = '',
    cursor = 0;
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    if (start >= cursor) out += text.slice(cursor, start) + '[redacted]';
    cursor = Math.max(cursor, end);
  }
  out += text.slice(cursor);
  const remainder = out.replaceAll('[redacted]', '');
  assert.ok((remainder.match(/[\p{L}\p{N}]+/gu) || []).length >= 2);
  return out;
}

export function proseFor(source) {
  const snippets = new Set();
  for (const file of source.files) {
    for (const body of [file.before, file.after]) {
      if (!body) continue;
      for (const row of body.split('\n')) {
        const line = row.trim();
        if (line.length < 16 && !/[=;(){}]/.test(line)) continue;
        // A bare "return;" must not redact "returns". Keep short expressions
        // such as "x += fee" and check token boundaries before removing spaces.
        const statement = line.replace(/[;,.\s]+$/, '');
        if (statement.length < 16 && inlineReference.test(statement)) continue;
        const compact = statement.replace(/\s/g, '');
        if (compact.length >= 5 && compact.length <= 500) snippets.add(compact);
      }
    }
  }
  return function prose(value) {
    assert.ok(typeof value === 'string' && value.trim() && value.length <= 500);
    assert.ok(!findSecret(value) && !/[\p{Cf}\p{Zl}\p{Zp}]/u.test(value));
    assert.ok(!/[\p{Cc}]/u.test(value.replace(/\r?\n/g, '')) && !value.includes('~~~'));
    const unwrapped = value.replace(/`([^`\r\n]+)`/g, (_, identifier) => {
      assert.ok(identifier.length <= 100 && inlineReference.test(identifier));
      return identifier;
    });
    assert.ok(!unwrapped.includes('`'));
    const text = plain(unwrapped.replace(/\s*\r?\n\s*/g, ' '));
    // A standard, content-free status may also appear verbatim in a test or doc.
    if (/^(?:Limitation: )?(?:Static (?:source )?review only|No runtime tests?)\.?$/i.test(text))
      return text;
    return plain(redact(text, snippets));
  };
}
