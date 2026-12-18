import { parsePr } from '../pr-review/source.mjs';

export function listPulls(run) {
  try {
    const origin = run('git', [
      '--no-replace-objects',
      'config',
      '--get',
      'remote.origin.url',
    ]).trim();
    const match = /^(?:git@github\.com:|https:\/\/github\.com\/)([^/]+\/[^/]+?)(?:\.git)?$/.exec(
      origin,
    );
    if (!match) throw new Error();
    const repo = match[1];
    parsePr(`https://github.com/${repo}/pull/1`);
    const pulls = JSON.parse(
      run('gh', [
        'pr',
        'list',
        '--repo',
        repo,
        '--state',
        'open',
        '--limit',
        '50',
        '--json',
        'number,state,isCrossRepository,headRefName,title',
      ]),
    );
    if (!Array.isArray(pulls) || pulls.length > 50) throw new Error();
    return pulls.flatMap((pr) => {
      if (
        !pr ||
        !Number.isSafeInteger(pr.number) ||
        pr.number < 1 ||
        pr.state !== 'OPEN' ||
        pr.isCrossRepository !== false ||
        typeof pr.headRefName !== 'string' ||
        typeof pr.title !== 'string'
      )
        return [];
      const url = `https://github.com/${repo}/pull/${pr.number}`;
      parsePr(url);
      const clean = (s) =>
        s
          .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const label = `#${pr.number} ${clean(pr.headRefName)} — ${clean(pr.title)}`.slice(0, 200);
      return [{ url, label }];
    });
  } catch {
    throw new Error('Unable to list PRs safely');
  }
}
