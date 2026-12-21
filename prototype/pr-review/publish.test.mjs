import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildCandidate, publish } from './publish.mjs';

const changes = [
  { path: 'a[1].txt', before: 'old', after: 'better\n' },
  { path: 'b.txt', before: 'other', after: 'updated' },
];
const url = 'https://github.com/owner/project.git';

function fixture(t) {
  const cwd = process.cwd(),
    env = process.env;
  const root = mkdtempSync(join(tmpdir(), 'hypher-publish-'));
  t.after(() => {
    process.env = env;
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  process.env = {
    ...env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file',
  };
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'fixture@example.test');
  git('config', 'user.name', 'Local fixture');
  git('remote', 'add', 'origin', url);
  git('commit', '-qm', 'base', '--allow-empty');
  const base = git('rev-parse', 'HEAD');
  git('checkout', '-qb', 'feature');
  for (const change of changes) writeFileSync(change.path, change.before);
  writeFileSync('executable', 'old', { mode: 0o755 });
  symlinkSync('b.txt', 'link');
  git('add', '.');
  git('commit', '-qm', 'head');
  git('clone', '-q', '--bare', '.', 'upstream');
  writeFileSync('b.txt', 'unrelated staged');
  git('add', 'b.txt');
  writeFileSync('b.txt', 'unstaged');
  writeFileSync('.git/hooks/pre-push', '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const pin = {
    repo: 'owner/project',
    number: 1,
    headBranch: 'feature',
    baseBranch: 'main',
    base,
    head: git('rev-parse', 'HEAD'),
  };
  const repo = { full_name: pin.repo, default_branch: 'main' };
  const pr = {
    number: 1,
    state: 'open',
    head: { repo, ref: 'feature', sha: pin.head },
    base: { repo, ref: 'main', sha: base },
  };
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  writeFileSync('gh', '#!/bin/sh\ncat pr.json\n', { mode: 0o755 });
  // Substitute a local bare destination only at the transport boundary.
  writeFileSync(
    'git',
    `#!/bin/sh
    case " $* " in
      *" push "*) exec node "$PWD/transport.cjs" "$@" ;;
      *) exec "${real}" "$@" ;;
    esac
  `,
    { mode: 0o755 },
  );
  writeFileSync(
    'transport.cjs',
    `
    const args=process.argv.slice(2);
    if(args.includes('push')){
      require('node:fs').appendFileSync('push.log',JSON.stringify(args)+'\\n');
      if(args.at(-2)!==${JSON.stringify(url)}) process.exit(1);
      args[args.length-2]=process.cwd()+'/upstream';
    }
    process.exit(require('node:child_process').spawnSync(${JSON.stringify(real)},args,{stdio:'inherit'}).status ?? 1);
  `,
    { mode: 0o755 },
  );
  process.env.PATH = root + ':' + env.PATH;
  const save = () => writeFileSync('pr.json', JSON.stringify(pr));
  save();
  return { pin, pr, git, save };
}

test('two exact replacements, one child, one leased push and no checkout changes', (t) => {
  const { pin, git } = fixture(t);
  const refs = git('show-ref'),
    index = readFileSync('.git/index');
  const { head } = buildCandidate({ pin, changes });
  assert.equal(git('rev-list', '--parents', '-1', head), head + ' ' + pin.head);
  assert.match(git('log', '-1', '--format=%B', head), /\nVerified: .+$/);
  for (const c of changes) assert.equal(git('show', head + ':' + c.path), c.after.trim());
  const request = { pin, head, active: () => true };
  assert.equal(publish(request), undefined);
  assert.throws(() => publish(request));
  assert.equal(git('--git-dir=upstream', 'rev-parse', 'feature'), head);
  const args = JSON.parse(readFileSync('push.log', 'utf8'));
  assert.ok(args.includes('--force-with-lease=refs/heads/feature:' + pin.head));
  assert.ok(!args.includes('--force'));
  assert.ok(args.includes('--no-follow-tags'));
  assert.equal(args.at(-1), head + ':refs/heads/feature');
  assert.equal(git('show-ref'), refs);
  assert.equal(readFileSync('b.txt', 'utf8'), 'unstaged');
  assert.deepEqual(readFileSync('.git/index'), index);
});

test('a candidate cannot be built directly with C1 controls', (t) => {
  const { pin } = fixture(t);
  for (const control of ['\u0085', '\u009b']) {
    const change = { ...changes[0], after: 'better' + control };
    assert.throws(() => buildCandidate({ pin, changes: [change] }), /exact repair/);
  }
});

test('rejects stale text, duplicate, nonregular, missing, unsafe and unchanged files', (t) => {
  const { pin } = fixture(t);
  const c = changes[0];
  for (const bad of [
    [],
    [c, c],
    ...[
      { before: 'stale' },
      { after: c.before },
      { after: 'a\0' },
      { after: '\ud800' },
      { path: '../b.txt' },
      { path: 'executable' },
      { path: 'link', before: 'b.txt' },
      { path: 'missing' },
    ].map((extra) => [{ ...c, ...extra }]),
  ])
    assert.throws(() => buildCandidate({ pin, changes: bad }));
});

test('blocks unissued commits, wrong repository, default branch, moved PR and cancellation before pushing', (t) => {
  const { pin, git, save, pr } = fixture(t);
  const attempt = (active = () => true) => {
    const { head } = buildCandidate({ pin, changes });
    save();
    assert.throws(
      () => publish({ pin, head, active }),
      (error) => !String(error).includes('secret'),
    );
  };
  assert.throws(() => publish({ pin, head: pin.head, active: () => true }));
  attempt(() => false);
  attempt(() => Promise.resolve(true));
  pr.state = 'closed';
  attempt();
  pr.state = 'open';
  pr.head.sha = pin.base;
  attempt();
  pr.head.sha = pin.head;
  pr.base.sha = pin.head;
  attempt();
  pr.base.sha = pin.base;
  pr.base.repo.default_branch = 'feature';
  attempt();
  pr.base.repo.default_branch = 'main';
  git('config', 'remote.origin.pushurl', 'https://secret@github.com/owner/project');
  attempt();
  git('config', 'remote.origin.pushurl', url);
  git('config', 'url.https://github.com/other/project.git.insteadOf', url);
  attempt();
  assert.equal(existsSync('push.log'), false);
});

test('even a racing rewind that would fast-forward is refused', (t) => {
  const { pin, git } = fixture(t);
  const { head } = buildCandidate({ pin, changes });
  git('--git-dir=upstream', 'update-ref', 'refs/heads/feature', pin.base);
  assert.throws(() => publish({ pin, head, active: () => true }));
  assert.equal(git('--git-dir=upstream', 'rev-parse', 'feature'), pin.base);
  assert.ok(existsSync('push.log'));
});

test('only an actual attempt marks a push uncertain, after all preflight checks', (t) => {
  const { pin, pr, save } = fixture(t);
  let attempts = 0;
  const attempt = () => {
    const { head } = buildCandidate({ pin, changes });
    publish({
      pin,
      head,
      active: () => true,
      beforePush: () => {
        assert.equal(existsSync('push.log'), false);
        attempts++;
      },
    });
  };
  pr.state = 'closed';
  save();
  assert.throws(attempt);
  assert.equal(attempts, 0);
  pr.state = 'open';
  save();
  attempt();
  assert.equal(attempts, 1);
});
