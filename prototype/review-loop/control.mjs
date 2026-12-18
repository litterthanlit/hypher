// Opt-in Codex-to-Codex control. No Antigravity, real project, or external inputs.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  withServer,
  defaultModel,
  checkSession,
  history,
  checkDormant,
  reply,
} from '../neon-ping/wake.mjs';
import { createLoop } from './loop.mjs';

// Both reads are made over the host's private stdio connection. Never bind by parsing a line.
export function confirmedLine({ target, thread, turns, ids, prompt }) {
  assert.equal(thread.id, target.session);
  assert.equal(thread.cwd, target.cwd);
  assert.deepEqual(
    turns.map((t) => t.id),
    ids,
  );
  const last = turns.at(-1);
  reply(last); // Require completion and reject unexpected tool activity.
  const users = last.items.filter((i) => i.type === 'userMessage');
  const answers = last.items.filter((i) => i.type === 'agentMessage');
  assert.equal(users.length, 1);
  assert.equal(users[0].content.length, 1);
  assert.equal(users[0].content[0].text, prompt);
  assert.equal(answers.length, 1);
  return answers[0].text;
}

async function exchange(host, target, prompt, deadline) {
  assert.ok(Date.now() < deadline, 'Expired before dispatch');
  target.ids.push(await host.ask(target.session, prompt));
  const { thread } = await host.call('thread/read', { threadId: target.session });
  const turns = await history(host.call, target.session);
  assert.ok(Date.now() < deadline, 'Reply arrived too late');
  return confirmedLine({ target, thread, turns, ids: target.ids, prompt });
}

async function start(host, project, name, cwd) {
  const model = defaultModel((await host.call('model/list', { includeHidden: false })).data);
  const settings = {
    cwd,
    model,
    modelProvider: 'openai',
    sandbox: 'read-only',
    approvalPolicy: 'never',
    ephemeral: false,
    developerInstructions:
      'Synthetic message test. Return exactly one requested line. Never use tools, files, apps or network.',
  };
  const session = await host.call('thread/start', settings);
  checkSession(session, cwd);
  assert.equal(session.model, model);
  assert.equal(session.thread.ephemeral, false);
  return {
    project,
    app: 'codex',
    session: session.thread.id,
    name,
    cwd,
    ids: [],
    settings,
    pid: host.pid,
  };
}

export async function resumeReviewer(host, reviewer, expires) {
  const threadId = reviewer.session;
  assert.notEqual(host.pid, reviewer.pid);
  const { thread } = await host.call('thread/read', { threadId });
  const turns = await history(host.call, threadId);
  checkDormant({ threadId, cwd: reviewer.cwd, first: reviewer.ids[0] }, thread, turns);
  assert.equal(reply(turns[0]), 'READY');
  assert.ok(Date.now() < expires, 'Expired before resume');
  // notLoaded describes only this process. A different host may own the writer.
  let resumed;
  try {
    resumed = await host.call('thread/resume', {
      ...reviewer.settings,
      threadId,
      excludeTurns: true,
    });
  } catch (error) {
    if (!error.message?.includes('already has an active writer')) throw error;
    throw Error('Blocked by an active writer. Inspect the original thread. No review turn sent.');
  }
  checkSession(resumed, reviewer.cwd);
  assert.equal(resumed.thread.id, threadId);
  assert.equal(resumed.thread.status.type, 'idle');
  assert.equal(resumed.model, reviewer.settings.model);
  const saved = await history(host.call, threadId);
  assert.deepEqual(
    saved.map((t) => t.id),
    reviewer.ids,
    'Reviewer history changed during resume',
  );
}

async function run() {
  const hex = (size) => randomBytes(size).toString('hex');
  const project = hex(12),
    id = hex(8),
    code = hex(4);
  const expires = Date.now() + 180000;
  const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'hypher-control-')));
  const reviewDir = folder(),
    senderDir = folder();
  const reviewer = await withServer(reviewDir, async (host) => {
    const target = await start(host, project, 'reviewer', reviewDir);
    const ready = await exchange(
      host,
      target,
      'Remember ' + code + ' for one check. Reply only READY.',
      expires,
    );
    assert.equal(ready, 'READY');
    return target;
  });
  // The reviewer process has now exited. Only the assigned sender can trigger its return.
  await withServer(
    senderDir,
    async (sender) => {
      const implementer = await start(sender, project, 'implementer', senderDir);
      const loop = createLoop({ project, implementer, reviewer, id, expires, now: Date.now });
      try {
        const request = await exchange(sender, implementer, 'Reply only CHECK ' + id, expires);
        const wake = loop.receive(implementer, request);
        assert.equal(wake?.to, reviewer);
        assert.equal(loop.receive(implementer, request), null);
        console.log('Codex control · one request accepted, replay rejected');
        const answer = await withServer(reviewDir, async (host) => {
          const threadId = reviewer.session;
          await resumeReviewer(host, reviewer, expires);
          const line = await exchange(
            host,
            reviewer,
            wake.line +
              '. Reply only ANSWER ' +
              id +
              ' followed by a space and the remembered code.',
            expires,
          );
          assert.equal(line, 'ANSWER ' + id + ' ' + code);
          await host.call('thread/archive', { threadId });
          return line;
        });
        const delivery = loop.receive(reviewer, answer);
        assert.equal(delivery?.to, implementer);
        console.log('Codex control · matched original reviewer and verified its answer');
        const receipt = await exchange(
          sender,
          implementer,
          delivery.line + '. Replace ANSWER with ACK. Respond with only that line.',
          expires,
        );
        loop.receive(implementer, receipt);
        assert.equal(loop.status, 'complete');
        await sender.call('thread/archive', { threadId: implementer.session });
        console.log('Codex control · same sender acknowledged, both threads archived');
      } finally {
        loop.disconnect();
      }
    },
    210000,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--codex-control')
    throw Error('Requires explicit --codex-control for four signed-in turns.');
  await run();
}
