import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { checkGiftCard } from './checks.mjs';

// Official node:22.22.3-alpine multi-platform image. Preload separately.
export const image = 'node@sha256:e58326d0d441090181ac150dc2078d3e2cf6a0d42e809aebba3ef5880935ffdd';

export function containerArgs(name) {
  return [
    'run', '--name', name, '--rm', '--pull=never', '--interactive', '--log-driver=none',
    '--network=none', '--read-only', '--ipc=none', '--user=65534:65534',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=32',
    '--memory=128m', '--memory-swap=128m', '--cpus=0.5', '--ulimit=core=0',
    '--entrypoint=/usr/bin/env', image, '-i', '/usr/local/bin/node',
    '--permission', '--input-type=module', '-',
  ];
}

// Only raw purchase results cross this boundary. The frame rejects unsolicited
// output. Its contents are untrusted, even when the frame matches.
export function purchase(output, frame) {
  if (output === frame + ' cancelled') throw new Error('cancelled');
  const fields = output.split(' ');
  if (fields.length !== 3 || fields[0] !== frame) return null;
  const [balanceCents, stillToPayCents] = fields.slice(1).map(Number);
  if (!Number.isSafeInteger(balanceCents) || !Number.isSafeInteger(stillToPayCents) ||
      output !== frame + ' ' + balanceCents + ' ' + stillToPayCents) return null;
  return { card: { balanceCents }, stillToPayCents };
}

// One fresh container per call. No mounts, host credentials, assertions, sibling
// version or expected answers. Candidate output never goes into the Actions log.
function invoke(source, card, amount, date) {
  const name = 'gift-' + randomUUID();
  const frame = randomUUID();
  const input = `
    // Capture the checks before the submission can replace global constructors.
    const write = process.stdout.write.bind(process.stdout);
    const isSafeInteger = Number.isSafeInteger;
    const { isNativeError } = await import('node:util/types');
    const { payWithGiftCard } = await import('data:text/javascript;base64,${source.toString('base64')}');
    let payment;
    try {
      payment = payWithGiftCard(${JSON.stringify(card)}, ${amount}, new Date('${date.toISOString()}'));
    } catch (e) {
      if (!isNativeError(e) || (e.message !== 'cancelled' && e.message !== 'This gift card has been cancelled')) throw e;
      write('${frame} cancelled');
    }
    if (payment) {
      const balance = payment.card.balanceCents;
      const due = payment.stillToPayCents;
      if (isSafeInteger(balance) && isSafeInteger(due)) write('${frame} ' + balance + ' ' + due);
    }
  `;
  const result = spawnSync('docker', containerArgs(name), {
    input, encoding: 'utf8', maxBuffer: 1024, timeout: 10000, killSignal: 'SIGKILL',
  });
  // Killing the client alone does not stop a container.
  if (result.error) {
    spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore', timeout: 5000 });
    return null;
  }
  if (result.status !== 0 || result.stderr) return null;
  return purchase(result.stdout, frame);
}

export function measure(source) {
  return checkGiftCard((card, cents, date) => invoke(source, card, cents, date));
}
