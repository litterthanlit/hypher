import { changedPaths, maxFiles, snapshot } from './source.mjs';
import { ReviewScopeError } from './pages.mjs';

const oid = (value) =>
  typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) && !/^0+$/.test(value);
const fail = () => {
  throw new Error('Unable to inspect revision safely');
};

export function eligibleHead(first, next) {
  return (
    oid(first?.head) &&
    oid(next?.head) &&
    first.head !== next.head &&
    ['repo', 'number', 'baseBranch', 'headBranch', 'base'].every((key) => first[key] === next[key])
  );
}

export function updateSource(originalPin, currentPin, allowedPaths, run, scoped = false) {
  try {
    if (
      !eligibleHead(originalPin, currentPin) ||
      !Array.isArray(allowedPaths) ||
      allowedPaths.some((path) => typeof path !== 'string')
    )
      fail();
    const allowed = new Set(allowedPaths);
    const git = (...args) => run('git', ['--no-replace-objects', ...args]);
    git('merge-base', '--is-ancestor', originalPin.head, currentPin.head);
    const raw = git(
      'diff',
      '--no-relative',
      '--raw',
      '-z',
      '--no-renames',
      '--no-abbrev',
      '--no-ext-diff',
      '--no-textconv',
      '--ignore-submodules=none',
      originalPin.head,
      currentPin.head,
      '--',
    );
    if (typeof raw !== 'string' || (raw && !raw.endsWith('\0'))) fail();
    const parts = raw ? raw.slice(0, -1).split('\0') : [];
    if (parts.length % 2 || parts.length > 2 * maxFiles) fail();
    const seen = new Set();
    for (let i = 0; i < parts.length; i += 2) {
      if (
        !/^:[0-7]{6} [0-7]{6} [0-9a-f]{40} [0-9a-f]{40} [AMD]$/.test(parts[i]) ||
        !allowed.has(parts[i + 1]) ||
        seen.has(parts[i + 1])
      )
        fail();
      seen.add(parts[i + 1]);
    }
    if (scoped) {
      // Only paths that were in the original PR can disappear on restoration.
      const { ancestor, paths } = changedPaths(originalPin, run);
      const original = new Set(paths);
      if (!allowedPaths.every((path) => original.has(path))) fail();
      const result = snapshot(currentPin, run, allowedPaths, true);
      if (result.ancestor !== ancestor) fail();
      return {
        ...result,
        selection: { total: original.size, selected: allowedPaths.length },
      };
    }
    const result = snapshot(currentPin, run);
    if (result.files.some((file) => !allowed.has(file.path))) fail();
    return result;
  } catch (error) {
    if (error instanceof ReviewScopeError) throw error;
    return fail();
  }
}

// A restored file can vanish from the PR diff. A -> B still contains its new
// contents. Keep the original file order so file numbers stay stable.
export function recheckSource(first, next, paths, run, scoped = false, directOnly = false) {
  if (directOnly) {
    if (!eligibleHead(first, next)) fail();
    const parents = run('git', ['--no-replace-objects', 'rev-list', '--parents', '-1', next.head]);
    if (parents.trim() !== next.head + ' ' + first.head)
      throw new ReviewScopeError(
        'Expected one direct child of the reviewed commit. Inspect the push manually.',
      );
  }
  const result = updateSource(first, next, paths, run, scoped);
  const files = new Map(result.files.map((file) => [file.path, file]));
  if (files.size < paths.length) {
    const delta = snapshot({ ...next, base: first.head }, run);
    if (delta.ancestor !== first.head) fail();
    for (const file of delta.files) files.set(file.path, file);
  }
  if (files.size !== paths.length || paths.some((path) => !files.has(path))) fail();
  return { ...result, files: paths.map((path) => files.get(path)) };
}

// GitHub's combined status pins the SHA but omits the creator. A label,
// preview comment or success alone can just mean a job was launched. Match
// the newest report for this context on this exact commit to Vercel's bot.
function completedVercel(pin, statuses, run) {
  const reports = statuses.filter((row) => row.context === 'Vercel');
  if (reports.length !== 1) return false;
  const [report] = reports;
  if (
    report.state !== 'success' ||
    report.description !== 'Deployment has completed' ||
    !Number.isSafeInteger(report.id) ||
    report.id <= 0 ||
    typeof report.target_url !== 'string' ||
    !/^https:\/\/vercel\.com\/[\w-]+\/[\w.-]+\/[\w-]+$/.test(report.target_url)
  )
    return false;
  try {
    const history = JSON.parse(
      run('gh', [
        'api',
        '--hostname',
        'github.com',
        `repos/${pin.repo}/commits/${pin.head}/statuses?per_page=100&page=1`,
      ]),
    );
    if (!Array.isArray(history) || history.length > 100) return false;
    const latest = history.find((row) => row.context === report.context);
    return (
      latest?.id === report.id &&
      latest.state === report.state &&
      latest.description === report.description &&
      latest.target_url === report.target_url &&
      latest.creator?.type === 'Bot' &&
      latest.creator.id === 35613825 &&
      latest.creator.login === 'vercel[bot]'
    );
  } catch {
    // Missing status history shouldn't hide unrelated failures.
    return false;
  }
}

export function readCI(pin, run) {
  const result = {
    head: pin?.head,
    origin: 'GitHub',
    state: 'unknown',
    passed: 0,
    failed: 0,
    unresolved: 0,
    // False while a job runs or when GitHub could not be read. Look again.
    finished: false,
    names: { failed: [], unconfirmed: [] },
  };
  try {
    if (
      !oid(pin?.head) ||
      typeof pin.repo !== 'string' ||
      !/^[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(pin.repo) ||
      pin.repo.split('/').some((part) => part.endsWith('.git'))
    )
      return result;
    const fetch = (kind, key) => {
      const all = [];
      let total;
      for (let page = 1; page <= 10; page++) {
        const data = JSON.parse(
          run('gh', [
            'api',
            '--hostname',
            'github.com',
            `repos/${pin.repo}/commits/${pin.head}/${kind}?per_page=100&page=${page}`,
          ]),
        );
        if (
          !data ||
          !Number.isSafeInteger(data.total_count) ||
          data.total_count < 0 ||
          data.total_count > 1000 ||
          !Array.isArray(data[key]) ||
          data[key].length > 100 ||
          (kind === 'status' && data.sha !== pin.head) ||
          (total !== undefined && total !== data.total_count)
        )
          throw Error();
        total = data.total_count;
        all.push(...data[key]);
        if (all.length > total) throw Error();
        if (all.length === total) return all;
        if (data[key].length !== 100) throw Error();
      }
      throw Error();
    };
    const checks = fetch('check-runs', 'check_runs');
    const statuses = fetch('status', 'statuses');
    const groups = new Map();
    const add = (name, state, isCheck) => {
      if (typeof name !== 'string' || !name || name.length > 1024) throw Error();
      const group = groups.get(name) || { states: new Set(), check: false };
      group.states.add(state);
      group.check ||= isCheck;
      groups.set(name, group);
    };
    for (const check of checks) {
      if (!check || check.head_sha !== pin.head || typeof check.status !== 'string') throw Error();
      let state;
      if (
        ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(check.status) &&
        check.conclusion == null
      )
        state = 'pending';
      else if (check.status === 'completed' && check.conclusion === 'success')
        state = /launch/i.test(check.name) ? 'unknown' : 'passed';
      else if (
        check.status === 'completed' &&
        ['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'].includes(
          check.conclusion,
        )
      )
        state = 'failed';
      else if (
        check.status === 'completed' &&
        ['skipped', 'neutral', 'stale'].includes(check.conclusion)
      )
        state = 'unknown';
      else throw Error();
      add(check.name, state, true);
    }
    for (const status of statuses) {
      if (!status || !['success', 'failure', 'error', 'pending'].includes(status.state))
        throw Error();
      add(
        status.context,
        status.state === 'success'
          ? 'status-success'
          : status.state === 'pending'
            ? 'pending'
            : 'failed',
        false,
      );
    }
    let unknown = !checks.length;
    let vercelCompleted = false;
    for (const [name, { states, check }] of groups) {
      if (
        ((states.has('passed') || states.has('status-success')) && states.has('failed')) ||
        states.has('unknown')
      ) {
        unknown = true;
        result.unresolved++;
        result.names.unconfirmed.push(name);
      } else if (states.has('pending')) result.unresolved++;
      else if (states.has('failed')) {
        result.failed++;
        result.names.failed.push(name);
      } else if (check && states.has('passed')) result.passed++;
      else if (name === 'Vercel' && !check && completedVercel(pin, statuses, run)) {
        vercelCompleted = true;
        result.passed++;
      } else {
        // A standalone legacy success may only mean a job was launched.
        // A completed check in a different context cannot confirm it.
        unknown = true;
        result.unresolved++;
        result.names.unconfirmed.push(name);
      }
    }
    result.finished = ![...groups.values()].some(({ states }) => states.has('pending'));
    // Some hosts leave a status on every commit that can never be confirmed.
    // It must not hide a failure or a job that is still running.
    result.state = result.failed
      ? 'failed'
      : !result.finished
        ? 'pending'
        : unknown || !result.passed
          ? 'unknown'
          : 'passed';
    if (vercelCompleted) result.vercelCompleted = true;
    return result;
  } catch {
    const names = { failed: [], unconfirmed: [] };
    return { ...result, state: 'unknown', passed: 0, failed: 0, unresolved: 0, names };
  }
}
