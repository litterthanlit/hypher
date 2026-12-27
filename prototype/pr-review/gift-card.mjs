// Run only these audited, dependency-free samples. Never import from a candidate checkout.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { original, pin } from './cloud-fixture.mjs';
import { giftReport } from './gift-card/report.mjs';

const local = name => new URL('./gift-card/' + name + '.mjs', import.meta.url);
const fixture = [
  [original, 'ea7ef6caae989eb208f22ab41c78abc6c3bf6bfe37fc2061a3b4267a98ac7a9e'],
  [pin, '099c089bc9f798e12514f44ab11a01de033980b9edf55b89598f71793090b2a6'],
];
const archived = {
  repo: 'litterthanlit/hypher', number: 221, baseBranch: 'main', headBranch: 'claude/busy-edison-fs3kl5',
  base: '7f08ef6124949b7826f022102a156fa8ccc46c01',
};
const saved = [
  [{ ...archived, head: '6beb2ea2ef500ab5471cb1b6d1ac9ae72e581281' },
    'a3b885dafbb36271b710aaba0c1b027eb1d934898108ed4145383bc90be78380'],
  [{ ...archived, head: '092aa260a883ac89b52822807facfabbcca23b59' },
    'ca44e820def74994cc296fb202c270ce1094dd4867582de5b347f2db07af9e78'],
];

function snapshot(path, expected) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 4096) throw new Error();
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error();
  return bytes;
}

// Pass the checked bytes over stdin. No inherited environment, checkout, filesystem
// grants or subprocess grants. Node permissions alone cannot sandbox arbitrary JS.
function measure(source, checks) {
  const uri = bytes => 'data:text/javascript;base64,' + bytes.toString('base64');
  const child = spawnSync(process.execPath, ['--permission', '--input-type=module', '-'], {
    env: {}, cwd: '/', encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 4096,
    input: `
      if (!process.permission || process.permission.has('fs.read') ||
          process.permission.has('fs.write') || process.permission.has('child') ||
          Object.keys(process.env).some(k => k !== '__CF_USER_TEXT_ENCODING')) process.exit(1);
      const { checkGiftCard } = await import('${uri(checks)}');
      const { payWithGiftCard } = await import('${uri(source)}');
      console.log(JSON.stringify(checkGiftCard(payWithGiftCard)));
    `,
  });
  if (child.error || child.status !== 0) throw new Error();
  return JSON.parse(child.stdout);
}

function run(args) {
  if (args.length && (args.length !== 3 || args[0] !== '--saved')) throw new Error();
  const [[a, hashA], [b, hashB]] = args.length ? saved : fixture;
  const before = snapshot(args[1] ?? local('broken'), hashA);
  const after = snapshot(args[2] ?? local('fixed'), hashB);
  const checks = snapshot(local('checks'), '58631ddbce86c72148fdcb3ae1e604cb95cbf89aa10627c499f6028c18e4e40e');
  const { summary, tests, tested, review } = giftReport(a, b, measure(before, checks), measure(after, checks));
  const { blocked, ci, issues, verified, recheckState, recheck } = review;
  console.log(JSON.stringify({
    mode: args.length ? 'saved sources, modeled review' : 'synthetic sources, modeled review',
    summary, before: a.head, after: b.head, tested, tests,
    review: { blocked, ci, issues, verified, recheckState, recheck },
  }, null, 2));
  if (tested !== 2) process.exitCode = 1;
}

try {
  run(process.argv.slice(2));
} catch {
  console.error('Gift-card rehearsal stopped. Check the two pinned snapshots and Node permissions.');
  process.exitCode = 1;
}
