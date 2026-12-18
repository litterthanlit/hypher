// One synthetic wake and a separate proof of receipt. Never send free-form agent text.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { openReceiver, sendOnce, startTunnel } from './backend.mjs';
import { create } from './ping.mjs';
import { prepareWake } from './wake.mjs';

export async function listenForWake(packet) {
  let state = 'unarmed',
    wake,
    expected,
    finish,
    receivedAt,
    answeredAt;
  const result = new Promise((resolve) => {
    finish = resolve;
  });
  const box = await openReceiver(packet, 80, async (line) => {
    if (state === 'awaiting receipt' && line === expected) {
      state = 'confirmed';
      finish({
        receipt: line,
        wakeMs: answeredAt - receivedAt,
        confirmationMs: Date.now() - answeredAt,
      });
      return '';
    }
    const request = /^NEON-WAKE ([a-f0-9]{16}) ([a-f0-9]{8})$/.exec(line);
    if (state !== 'ready' || !request || request[1] !== packet.id) return null;
    state = 'waking';
    const marker = request[2];
    receivedAt = Date.now();
    try {
      const answer = await wake(marker);
      const parts = /^AWAKE (kiwi-[a-f0-9]{12}) ([a-f0-9]{8})$/.exec(answer);
      if (!parts || parts[2] !== marker || Date.now() >= packet.expires)
        throw Error('Unexpected or expired wake answer');
      expected = 'NEON-RECEIVED ' + packet.id + ' ' + marker + ' ' + parts[1];
      answeredAt = Date.now();
      state = 'awaiting receipt';
      console.log('Returning checked response to the requester. Awaiting separate receipt.');
      return answer;
    } catch (error) {
      state = 'failed';
      finish({ error });
      throw error;
    }
  });
  return {
    ...box,
    result,
    arm(resume) {
      if (state !== 'unarmed') throw Error('Already armed');
      wake = resume;
      state = 'ready';
    },
    get state() {
      return state;
    },
  };
}

async function run(binary, project, conversation) {
  const work = mkdtempSync(join(tmpdir(), 'hypher-exchange-'));
  const packet = {
    ...create(project, conversation),
    topic: 'exchange',
    path: '/reply/' + randomBytes(24).toString('hex'),
  };
  const box = await listenForWake(packet);
  let tunnel;
  try {
    tunnel = await startTunnel(binary, work, box.address);
    packet.origin = tunnel.origin;
    const wake = await prepareWake();
    console.log('Codex dormant. Sending one invitation to Neon.', packet.id);
    const start = Date.now();
    packet.expires = start + 300000;
    await sendOnce(packet, work);
    box.arm(wake);
    const outcome = await Promise.race([
      box.result,
      wait(Math.max(0, packet.expires - Date.now()), null, { ref: false }),
    ]);
    if (!outcome) throw Error('No confirmed receipt before expiry. Last state: ' + box.state);
    if (outcome.error) throw outcome.error;
    console.log(JSON.stringify({ ...outcome, invitationToReceiptMs: Date.now() - start }));
    await wait(1000);
  } finally {
    box.close();
    tunnel?.stop();
    console.log('Exchange listener closed.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [flag, binary, project, conversation] = process.argv.slice(2);
  if (flag !== '--disposable-exchange' || process.argv.length !== 6)
    throw Error('Expected --disposable-exchange CLOUDFLARED PROJECT_UUID CONVERSATION_UUID');
  await run(binary, project, conversation);
}
