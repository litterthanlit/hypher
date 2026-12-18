// One-use callback for a fixed, non-sensitive question. Never expose a web app or repository.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { resolve4 } from 'node:dns/promises';
import { copyFileSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { create, matches } from './ping.mjs';
import { launch } from './run.mjs';

export async function listenForReply(packet) {
  const maxBytes = packet.topic === undefined ? 80 : 1550;
  let accept,
    done = false;
  const result = new Promise((resolve) => {
    accept = resolve;
  });
  const box = await openReceiver(packet, maxBytes, (line) => {
    if (done || !matches(packet, packet.conversation, line)) return null;
    done = true;
    accept(line.trim());
    return '';
  });
  return { ...box, result };
}

// Keep the test route private to one random path. No filesystem or generic RPC routes.
export async function openReceiver(packet, maxBytes, handle) {
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 5000 }, async (req, res) => {
    const reject = () => res.writeHead(404, { Connection: 'close' }).end();
    if (req.method === 'HEAD' && req.url === '/health') return res.writeHead(204).end();
    if (
      req.method !== 'POST' ||
      req.url !== packet.path ||
      Number(req.headers['content-length']) > maxBytes
    )
      return reject();
    let line = '',
      bytes = 0;
    try {
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > maxBytes) return reject();
        line += chunk.toString('utf8');
      }
    } catch {
      return reject();
    }
    if (Date.now() >= packet.expires) return reject();
    // The wake request waits for the resumed Codex turn before returning its response.
    res.setTimeout(100000);
    try {
      const body = await handle(line);
      if (body === null) return reject();
      res
        .writeHead(body ? 200 : 204, {
          Connection: 'close',
          'Cache-Control': 'no-store',
          'Content-Type': 'text/plain; charset=utf-8',
        })
        .end(body);
    } catch {
      res.writeHead(502, { Connection: 'close' }).end();
    }
  });
  server.maxConnections = 8;
  server.setTimeout(5000, (socket) => socket.destroy());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    address: 'http://127.0.0.1:' + server.address().port,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

export async function startTunnel(binary, work, address) {
  const child = spawn(
    binary,
    ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', address],
    {
      cwd: work,
      env: { HOME: work, PATH: process.env.PATH },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  let origin,
    registered = false,
    failed = false,
    diagnostic = 'no endpoint';
  child.on('error', () => {
    failed = true;
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (s) => {
    const match = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/);
    if (match && !origin && !match[0].includes('api.trycloudflare')) origin = match[0];
    if (s.includes('Registered tunnel connection')) {
      registered = true;
      console.log('Tunnel registered.');
    }
    if (/failed|error|ERR /.test(s)) diagnostic = s.replace(/https?:\S+/g, '[url]').slice(0, 200);
  });
  const stop = () => {
    if (child.exitCode === null) child.kill('SIGTERM');
  };
  try {
    for (let i = 0; i < 105 && !failed && child.exitCode === null; i++) {
      await wait(1000);
      if (!origin || !registered || i < 12) continue;
      try {
        await resolve4(new URL(origin).hostname);
        const r = await fetch(origin + '/health', {
          method: 'HEAD',
          redirect: 'error',
          signal: AbortSignal.timeout(2000),
        });
        if (r.status === 204) return { origin, stop };
        diagnostic = 'health status ' + r.status;
      } catch (e) {
        diagnostic = 'health endpoint: ' + (e.cause?.code || e.code || e.name);
      }
      if (i % 15 === 0) console.log(diagnostic);
    }
    throw Error('No tunnel, nothing sent: ' + diagnostic);
  } catch (e) {
    stop();
    throw e;
  }
}

export async function sendOnce(packet, work) {
  copyFileSync(new URL('./ping.mjs', import.meta.url), join(work, 'ping.mjs'));
  writeFileSync(join(work, 'packet.json'), JSON.stringify(packet), { flag: 'wx', mode: 0o600 });
  const status = await launch(join(homedir(), '.gemini/config'), work);
  console.log(status.state);
  if (status.id !== packet.id || status.state !== 'sent to host, awaiting reply')
    throw Error('Host did not acknowledge. Do not retry automatically.');
}

async function run(binary, project, conversation, topic) {
  const work = mkdtempSync(join(tmpdir(), 'hypher-callback-'));
  const packet = {
    ...create(project, conversation),
    topic,
    path: '/reply/' + randomBytes(24).toString('hex'),
  };
  const box = await listenForReply(packet);
  let tunnel;
  try {
    tunnel = await startTunnel(binary, work, box.address);
    packet.origin = tunnel.origin;
    packet.expires = Date.now() + (topic ? 240000 : 150000);
    console.log('Callback reachable.', packet.id, topic || packet.a + ' + ' + packet.b);
    const start = Date.now();
    await sendOnce(packet, work);
    const reply = await Promise.race([
      box.result,
      wait(Math.max(0, packet.expires - Date.now()), null, { ref: false }),
    ]);
    if (!reply) throw Error('No matching callback before expiry');
    console.log(
      JSON.stringify({
        reply,
        ...(topic ? { matchedRequest: true } : { verified: true }),
        elapsedSeconds: (Date.now() - start) / 1000,
      }),
    );
    // Let the remote client receive its 204 before closing the route.
    await wait(1000);
  } finally {
    box.close();
    tunnel?.stop();
    console.log('Reply listener closed.');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [flag, binary, project, conversation] = process.argv.slice(2);
  const topics = {
    '--send-once': undefined,
    '--ask-wake': 'wake',
    '--challenge-wake': 'challenge',
  };
  if (!Object.hasOwn(topics, flag))
    throw Error(
      'Expected {--send-once|--ask-wake|--challenge-wake} CLOUDFLARED PROJECT_UUID CONVERSATION_UUID',
    );
  await run(binary, project, conversation, topics[flag]);
}
