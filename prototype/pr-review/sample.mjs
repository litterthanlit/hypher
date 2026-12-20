// Read-only replay of the 17 PR inputs from the pilot audit. No checkout or model calls.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { snapshot } from './source.mjs';
import { checkScope } from './review.mjs';
import { ReviewScopeError } from './scope.mjs';
import { run } from './local.mjs';

assert.ok(
  process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--bundled'),
);
const reader = fileURLToPath(
  new URL(
    process.argv[2] === '--bundled'
      ? '../mac/dist/Hypher Pilot.app/Contents/Resources/prototype/pr-review/read.mjs'
      : './read.mjs',
    import.meta.url,
  ),
);

async function verifyPages(pages) {
  const cwd = mkdtempSync(join(tmpdir(), 'hypher-replay-'));
  const client = new Client({ name: 'hypher-replay', version: '1' });
  try {
    writeFileSync(join(cwd, 'change.json'), JSON.stringify(pages), { mode: 0o600, flag: 'wx' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [reader],
        cwd,
        env: { HOME: cwd },
      }),
    );
    for (const [i, page] of pages.entries()) {
      const result = await client.callTool({ name: 'read_change', arguments: { page: i + 1 } });
      // Avoid assertion diffs of source on failure.
      assert.ok(
        !result.isError && result.content.length === 1 && result.content[0].text === page,
        'Wrong or incomplete page',
      );
    }
  } finally {
    try {
      await client.close();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}
const git = (...args) => run('git', ['--no-replace-objects', ...args]).trim();
const anchor = 'bda11144ba68f13a7a131e40457a87e426e4e686';
const pins = git('log', '--merges', '-n', '15', '--format=%P %s', anchor)
  .split('\n')
  .map((line) => {
    const [base, head] = line.split(' ');
    return { number: Number(line.match(/Merge pull request #(\d+)/)[1]), base, head };
  });
pins.push(
  { number: 181, base: anchor, head: '99bfcf81023854db3b8f8aeaa3b892f67a4dafbe' },
  { number: 195, base: anchor, head: '38271b54342dc1956d7ec83b40404a32007ad0c2' },
);
assert.deepEqual(
  pins.map((p) => p.number),
  [194, 193, 192, 191, 190, 189, 188, 187, 186, 185, 183, 182, 179, 176, 22, 181, 195],
);
let accepted = 0,
  pageCount = 0;
for (const pair of pins) {
  const pin = { repo: 'litterthanlit/hypher', baseBranch: 'main', headBranch: 'sample', ...pair };
  for (const oid of [pin.base, pin.head]) {
    try {
      git('cat-file', '-e', oid + '^{commit}');
    } catch {
      throw Error('Missing local history for #' + pin.number + ' at ' + oid);
    }
  }
  try {
    const source = snapshot(pin, run);
    const packet = checkScope(pin, source);
    await verifyPages(packet.pages);
    console.log(
      '#' + pin.number,
      'eligible',
      source.files.length,
      'files',
      packet.mode,
      packet.pages.length,
      'page(s)',
    );
    pageCount += packet.pages.length;
    accepted++;
  } catch (error) {
    if (!(error instanceof ReviewScopeError)) throw error;
    console.log('#' + pin.number, 'blocked', error.message);
  }
}
console.log(
  accepted +
    ' of ' +
    pins.length +
    ' eligible for static review. ' +
    pageCount +
    ' pages verified. No agents ran.',
);
