#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
resources="$PWD/dist/Hypher Pilot.app/Contents/Resources"
tmp=$(mktemp -d)
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
node=$(command -v node)
export HOME="$tmp/home" TMPDIR="$tmp" GIT_CONFIG_NOSYSTEM=1
mkdir -p "$HOME/.local/bin"
ln -s "$node" "$HOME/.local/bin/node"
# Keep all SSH traffic inside this fixture. The command stub checks the
# forwarded agent socket name, then serves the two missing objects locally.
export SSH_AUTH_SOCK="$HOME/fixture-agent.sock"
git init -q -b main "$HOME/remote"
(
  cd "$HOME/remote"
  git -c user.name=Tester -c user.email=test@example.invalid commit --allow-empty -qm base
  echo '10' > price.txt
  git add price.txt
  git -c user.name=Tester -c user.email=test@example.invalid commit -qm price
  git tag price
  "$node" -e 'process.stdout.write("entry\n".repeat(40000))' > catalog.txt
  git add catalog.txt
  git -c user.name=Tester -c user.email=test@example.invalid commit -qm catalog
  echo 'one more entry' >> catalog.txt
  git -c user.name=Tester -c user.email=test@example.invalid commit -qam update
)
git init -q -b main "$tmp/checkout"
git -C "$tmp/checkout" remote add origin ssh://git@github.com/demo/app.git
git -C "$tmp/checkout" config core.sshCommand '"$HOME/.local/bin/test-ssh"'
git -C "$tmp/checkout" config ssh.variant ssh
cat > "$HOME/.local/bin/test-ssh" <<'STUB'
#!/bin/bash
set -eu
test "${SSH_AUTH_SOCK:-}" = "$HOME/fixture-agent.sock"
touch "$HOME/used-ssh-stub"
exec git-upload-pack "$HOME/remote"
STUB
chmod +x "$HOME/.local/bin/test-ssh"
cat > "$HOME/.local/bin/gh" <<'STUB'
#!/bin/bash
set -eu
if [[ "$2" = view && "$3" = 2 ]]; then
  echo '{"number":2,"state":"CLOSED"}'
  exit 0
fi
number=1
ref=price
if [[ "$2" = view && "$3" = 3 ]]; then
  number=3
  ref=HEAD
fi
case "$2" in
  list) echo '[{"number":1,"state":"OPEN","isCrossRepository":false,"headRefName":"demo","title":"Add price"}]' ;;
  view) echo "{\"number\":$number,\"state\":\"OPEN\",\"isCrossRepository\":false,\"baseRefName\":\"main\",\"headRefName\":\"demo\",\"baseRefOid\":\"$(git -C "$HOME/remote" rev-parse "$ref^")\",\"headRefOid\":\"$(git -C "$HOME/remote" rev-parse "$ref")\"}" ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$HOME/.local/bin/gh"
cp codex.fixture.cjs "$HOME/.local/bin/codex"
chmod +x "$HOME/.local/bin/codex"
mkdir -p "$HOME/exits/prototype/mac"
cat > "$HOME/exits/prototype/mac/bridge.mjs" <<'STUB'
import {readFileSync, writeSync} from 'node:fs';
const {action} = JSON.parse(readFileSync(0, 'utf8'));
if (action === 'start') {
  // Simulate Watch reaching the handoff, then losing its helper mid-poll.
  const record = {
    id: 'watch', pr: 'demo/app #1', head: 'a'.repeat(40), status: 'Waiting for manual fix',
    owner: 'Hypher', activity: '', remaining: '', action: '', delivery: '', detail: '',
    pending: true, findingsText: 'F1', copyUntil: Date.now() + 60000,
  };
  writeSync(1, JSON.stringify({record}) + '\n');
}
if (['start', 'stop', 'refresh'].includes(action)) process.exit(1);
if (action !== 'empty') writeSync(1, '{"records":[],"done":true}\n');
if (action === 'failed') process.exitCode = 1;
STUB
xcrun swiftc -parse-as-library Bridge.swift Desk.swift Smoke.swift -o "$tmp/check"
"$tmp/check" "$resources" "$HOME" "$tmp/checkout"
test ! -e "$HOME/unexpected-agent"
test -e "$HOME/used-ssh-stub"
test ! -e "$tmp/checkout/.git/FETCH_HEAD"
test -z "$(git -C "$tmp/checkout" for-each-ref)"
echo "PASS  Mac → Git → local SSH fixture with forwarded agent socket"
"$node" --input-type=module - "$resources/prototype/pr-review/read.mjs" "$tmp" <<'TEST'
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const [, , reader, cwd] = process.argv;
const client = new Client({name:'offline',version:'1'});
writeFileSync(cwd+'/change.json',JSON.stringify(['synthetic', 'another page']));
await client.connect(new StdioClientTransport({command:process.execPath,args:[reader],cwd}));
try {
  assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['read_change']);
  const response = await client.callTool({name:'read_change',arguments:{}});
  assert.equal(response.content[0].text,'synthetic');
  const second = await client.callTool({name:'read_change',arguments:{page:2}});
  assert.equal(second.content[0].text,'another page');
  const missing = await client.callTool({name:'read_change',arguments:{page:3}});
  assert.equal(missing.isError,true);
  console.log('PASS  Bundled snapshot reader');
} finally { await client.close(); }
TEST
codesign --verify --deep --strict "$resources/../.."
plutil -lint "$resources/../Info.plist"

# A second isolated home exercises the actual bundled sender and recheck path.
export HOME="$tmp/neon"
mkdir -p "$HOME/.local/bin"
ln -s "$node" "$HOME/.local/bin/node"
printf 'neon-smoke' > "$HOME/fixture"
"$node" neon.fixture.cjs seed
cp codex.fixture.cjs "$HOME/.local/bin/codex"
for tool in agentapi gh; do
  cp neon.fixture.cjs "$HOME/.local/bin/$tool"
done
chmod +x "$HOME/.local/bin/"{agentapi,codex,gh}
xcrun swiftc -parse-as-library Bridge.swift Desk.swift NeonSmoke.swift -o "$tmp/neon-check"
"$tmp/neon-check" "$resources" "$HOME"
