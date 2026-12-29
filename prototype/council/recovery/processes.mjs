// The test decides when to answer each IPC call. No timing guesses or sleeps.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { on, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function processes(mode, cleanup) {
  const cwd = await mkdtemp(join(tmpdir(), 'council-'));
  const children = new Set();
  let receiver;
  cleanup(async () => {
    for (const child of children) {
      if (child === receiver && child.connected) child.disconnect();
      else child.kill('SIGKILL'); // Including a frozen worker on a failed assertion.
    }
    await Promise.all([...children].map(child => child.exit));
    await rm(cwd, { force: true, recursive: true });
  });

  function spawn(script, args = []) {
    const child = fork(new URL(script, import.meta.url), args, { cwd, env: {}, execArgv: [] });
    const messages = on(child, 'message', { close: ['close'] });
    children.add(child);
    child.exit = once(child, 'exit').then(exit => {
      children.delete(child);
      return exit;
    });
    child.next = async type => {
      for (;;) {
        const { value, done } = await messages.next();
        assert(!done, `${script} exited before ${type}`);
        if (type === 'snapshot' && value[0].type === 'received') continue;
        assert.equal(value[0].type, type);
        return value[0];
      }
    };
    return child;
  }

  receiver = spawn('./receiver.mjs', [mode]);
  await receiver.next('ready');
  async function snapshot() {
    receiver.send({ type: 'snapshot' });
    return (await receiver.next('snapshot')).requests;
  }

  function worker(job) {
    const child = spawn('./worker.mjs');
    child.send({ ...job, now: Date.now() });
    child.respond = (result, callback) => child.send({ result, now: Date.now() }, callback);
    child.done = async expected => {
      assert.equal((await child.next('done')).result, expected);
      assert.deepEqual(await child.exit, [0, null]);
    };
    return child;
  }
  return { receiver, snapshot, worker };
}
