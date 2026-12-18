import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create, matches, message, send } from './ping.mjs';
import { launch } from './run.mjs';

const p = create(randomUUID(), randomUUID());
const metadata = JSON.stringify({ response: { metadata: { projectId: p.project } } });
test('only the intended chat and calculated answer match', () => {
  const answer = 'NEON-PONG ' + p.id + ' ' + (p.a + p.b);
  assert.ok(matches(p, p.conversation, answer));
  assert.ok(!matches(p, randomUUID(), answer));
  assert.ok(!matches(p, p.conversation, message(p)));
  assert.ok(!matches(p, p.conversation, answer + '0'));
  assert.ok(!matches(create(p.project, p.conversation), p.conversation, answer));
});
test('wrong project and expired requests never reach send', () => {
  for (const packet of [
    { ...p, project: randomUUID() },
    { ...p, expires: 0 },
  ]) {
    let calls = [];
    assert.throws(() =>
      send(
        packet,
        () => calls.push('claim'),
        (op) => {
          calls.push(op);
          return metadata;
        },
      ),
    );
    assert.deepEqual(calls, ['get-conversation-metadata']);
  }
});
test('ambiguous send is claimed only once', () => {
  let claimed = false,
    count = 0;
  function claim() {
    if (claimed) throw Error('duplicate');
    claimed = true;
  }
  function host(op, ...args) {
    if (op === 'get-conversation-metadata') {
      assert.deepEqual(args, [p.conversation]);
      return metadata;
    }
    assert.equal(op, 'send-message');
    assert.deepEqual(args, ['--as-user', p.conversation, message(p)]);
    count++;
    throw Error('timeout');
  }
  assert.throws(() => send(p, claim, host), /timeout/);
  assert.throws(() => send(p, claim, host), /duplicate/);
  assert.equal(count, 1);
});

test('one-shot registration refuses linked or malformed settings before creating a sidecar', async (t) => {
  for (const kind of ['link', 'array', 'sidecars']) {
    const base = mkdtempSync(join(tmpdir(), 'hypher-fake-'));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const config = join(base, 'config.json');
    const dirs = join(base, 'sidecars');
    mkdirSync(dirs);
    if (kind === 'link') {
      writeFileSync(join(base, 'managed.json'), '{}');
      symlinkSync('managed.json', config);
    } else writeFileSync(config, kind === 'array' ? '[]' : '{"sidecars":[]}');
    const before = readFileSync(config, 'utf8');
    await assert.rejects(
      launch(base, base, async () => assert.fail('Unexpected launch')),
      /Unsafe settings/,
    );
    assert.equal(lstatSync(config).isSymbolicLink(), kind === 'link');
    assert.equal(readFileSync(config, 'utf8'), before);
    assert.deepEqual(readdirSync(dirs), []);
  }
});

test('temporary registration is removed on success and on failure without losing other settings', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'hypher-fake-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const config = join(base, 'config.json');
  const dirs = join(base, 'sidecars');
  mkdirSync(dirs);
  const original = JSON.stringify({ sidecars: { existing: { enabled: true } } });
  writeFileSync(config, original);
  const read = () => JSON.parse(readFileSync(config));
  await launch(base, base, async () => {
    const [id] = readdirSync(dirs);
    assert.ok(read().sidecars[id].enabled);
    assert.equal(JSON.parse(readFileSync(join(dirs, id, 'sidecar.json'))).restart_policy, 'never');
  });
  assert.equal(readFileSync(config, 'utf8'), original);
  await assert.rejects(
    launch(base, base, async () => {
      writeFileSync(config, JSON.stringify({ ...read(), unrelated: 42 }));
      throw Error('unavailable');
    }),
    /unavailable/,
  );
  assert.deepEqual(read(), { ...JSON.parse(original), unrelated: 42 });
  assert.deepEqual(readdirSync(dirs), []);
});
