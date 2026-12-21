import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const oid = (s) => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const path = 'content/checkout.json';
const fixed = { repo: 'fixture/checkout', number: 1, baseBranch: 'main', headBranch: 'trial' };
const json = (guest, expiryDays) => JSON.stringify({ guest, expiryDays }, null, 2) + '\n';
const exact = (a, b) =>
  a &&
  typeof a === 'object' &&
  !Array.isArray(a) &&
  Reflect.ownKeys(a).length === Object.keys(b).length &&
  Object.keys(b).every((key) => Object.hasOwn(a, key) && a[key] === b[key]);

export function createSandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'hypher-fixture-'));
  const env = {
    PATH: '/usr/bin:/bin',
    HOME: dir,
    XDG_CONFIG_HOME: dir,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    LC_ALL: 'C',
  };
  let disposed = false,
    used = false,
    applying = false;
  function command(args, input) {
    if (disposed) throw Error('Sandbox disposed');
    const result = spawnSync(
      'git',
      ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd: dir,
        env,
        input,
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    if (result.error || result.status !== 0) throw Error('Sandbox Git command failed');
    return result.stdout;
  }
  const git = (...args) => command(args).trim();
  const object = (type, input) =>
    command(['hash-object', '-w', '-t', type, '--stdin'], input).trim();
  const tree = (entries) => command(['mktree'], entries).trim();
  const commit = (root, parent, message) =>
    command(['commit-tree', root, ...(parent ? ['-p', parent] : [])], message + '\n').trim();
  const ref = (name) => git('rev-parse', '--verify', `refs/heads/${name}`);
  const inspect = () => ({ ...fixed, base: ref('main'), head: ref('trial') });
  try {
    command(['init', '--bare', '--object-format=sha1', '.']);
    const readme = object('blob', 'Synthetic checkout fixture.\n');
    const makeTree = (content) => {
      const blob = object('blob', content);
      const contentTree = tree(`100644 blob ${blob}\tcheckout.json\n`);
      return tree(`100644 blob ${readme}\tREADME.md\n040000 tree ${contentTree}\tcontent\n`);
    };
    const base = commit(makeTree(json(true, 30)), null, 'Fixture base');
    const initial = commit(makeTree(json(false, 365)), base, 'Fixture trial');
    command(['update-ref', 'refs/heads/main', base]);
    command(['update-ref', 'refs/heads/trial', initial]);

    function run(program, args) {
      if (
        program !== 'git' ||
        !Array.isArray(args) ||
        args.some((v) => typeof v !== 'string') ||
        args[0] !== '--no-replace-objects'
      )
        throw Error('Unsupported read');
      const a = args.slice(1);
      let ok = false;
      if (a[0] === 'merge-base') {
        const rest = a.slice(1);
        if (rest[0] === '--is-ancestor') rest.shift();
        ok = rest.length === 2 && rest.every(oid);
      } else if (a[0] === 'cat-file') {
        ok =
          a.length === 3 &&
          ['-p', '-s', '-t', 'blob'].includes(a[1]) &&
          (oid(a[2]) || /^[0-9a-f]{40}:(?:content\/checkout\.json|README\.md)$/.test(a[2]));
      } else if (a[0] === 'diff') {
        const prefix = a.slice(1, -3);
        // Only the two exact argument lists used by the snapshot reader.
        const allowed = [
          [
            '--no-relative',
            '--raw',
            '-z',
            '--no-renames',
            '--no-abbrev',
            '--no-ext-diff',
            '--no-textconv',
            '--ignore-submodules=none',
          ],
          [
            '--no-relative',
            '--no-ext-diff',
            '--no-textconv',
            '--no-color',
            '--unified=0',
            '--inter-hunk-context=0',
          ],
        ];
        ok =
          a.at(-1) === '--' &&
          oid(a.at(-2)) &&
          oid(a.at(-3)) &&
          allowed.some(
            (flags) =>
              flags.length === prefix.length &&
              flags.every((flag, index) => prefix[index] === flag),
          );
      }
      if (!ok) throw Error('Unsupported read');
      return command(a);
    }
    function apply(expected, proposal, stillAllowed) {
      if (
        used ||
        applying ||
        !exact(proposal, { path, guest: true }) ||
        typeof stillAllowed !== 'function' ||
        !exact(expected, inspect()) ||
        expected.base !== base ||
        expected.head !== initial
      )
        throw Error('Repair rejected');
      applying = true;
      try {
        const old = command(['cat-file', 'blob', `${initial}:${path}`]);
        const data = JSON.parse(old);
        if (!data || Array.isArray(data) || data.guest !== false) throw Error('Unexpected data');
        data.guest = true;
        const nextContent = JSON.stringify(data, null, 2) + '\n';
        const next = commit(makeTree(nextContent), initial, 'Fixture repair');
        const diff = command([
          'diff',
          '--no-relative',
          '--raw',
          '-z',
          '--no-renames',
          '--no-abbrev',
          initial,
          next,
          '--',
        ]);
        if (
          !/^:100644 100644 [0-9a-f]{40} [0-9a-f]{40} M\0content\/checkout\.json\0$/.test(diff) ||
          command(['cat-file', 'blob', `${next}:${path}`]) !== nextContent ||
          git('rev-parse', `${next}^`) !== initial ||
          stillAllowed() !== true
        )
          throw Error('Repair rejected');
        command(
          ['update-ref', '--stdin'],
          `start\nverify refs/heads/main ${base}\nupdate refs/heads/trial ${next} ${initial}\nprepare\ncommit\n`,
        );
        used = true;
        return inspect();
      } finally {
        applying = false;
      }
    }
    function advance() {
      const old = ref('trial');
      const root = git('rev-parse', `${old}^{tree}`);
      const next = commit(root, old, 'External fixture advance');
      command(['update-ref', 'refs/heads/trial', next, old]);
      return inspect();
    }
    function dispose() {
      if (!disposed) {
        disposed = true;
        rmSync(dir, { recursive: true, force: true });
      }
    }
    return { inspect, run, apply, advance, dispose };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
