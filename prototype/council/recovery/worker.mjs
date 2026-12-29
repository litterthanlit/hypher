// One disposable worker, one synthetic turn. Only the test parent can reach
// the emulated store. The receiver is a separate process on a Unix socket.
import { createHash, randomUUID } from 'node:crypto';
import { on } from 'node:events';
import { request } from 'node:http';
import { json } from 'node:stream/consumers';
import { reserveTurn } from '../shared.mjs';

const messages = on(process, 'message', { close: ['disconnect'] });
async function read() {
  const { value, done } = await messages.next();
  if (done) throw new Error('Store disconnected');
  return value[0];
}

const { turn, ticket, answer, mode, now, receipt } = await read();
let clock = now;
// Only wall time follows the parent. reserveTurn still uses real monotonic
// time and store-call timers, so a long process stall can lose permission.
Date.now = () => clock;

async function call(type, args) {
  if (!process.connected) throw new Error('Store disconnected');
  process.send({ type, args });
  const reply = await read();
  clock = reply.now;
  return reply.result;
}

function post({ requestId, seat, round, attemptId }) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: 'receiver.sock', method: 'POST', agent: false }, res => {
      json(res).then(resolve, reject);
    });
    req.on('error', reject);
    const attemptHash = createHash('sha256').update(attemptId).digest('hex');
    req.end(JSON.stringify({ requestId, seat, round, attemptHash }));
  });
}

async function run() {
  // Inject a replay or a mismatched receipt from a different process.
  if (receipt) return call('finish', receipt);

  const claim = { ...turn, attemptId: randomUUID() };
  const store = {
    start: args => call('start', args),
    canSend: args => call('canSend', args),
  };
  try {
    const permit = await reserveTurn(store, claim);
    if (!permit && mode === 'losing-reply')
      return call('finish', { ...claim, answer: 'f'.repeat(64), usageMicros: 13 });
    if (!permit) return 'refused';
    if (!permit.fresh()) throw new Error('Permission lost');
    if (mode === 'gap') await call('checked');
    const { usageMicros } = await post(claim);
    if (mode === 'duplicate') await post(claim); // Deliberately violate the protocol.
    if (mode === 'wrong-session') ticket.session = 'unapproved-session';
    if (!await call('reply', { ...claim, ticket, answer, usageMicros })) throw new Error('Receipt unconfirmed');
    return 'answered';
  } catch (error) {
    if (!process.connected) {
      process.exitCode = 1;
      return;
    }
    await call('uncertain', claim);
    return error.code ?? error.message;
  }
}

const result = await run();
if (process.connected) {
  process.send({ type: 'done', result });
  process.disconnect();
}
