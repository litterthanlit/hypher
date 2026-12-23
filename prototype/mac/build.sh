#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p prototype/mac/dist
stage=$(mktemp -d prototype/mac/dist/build.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
app="$stage/Hypher Pilot.app"
assets="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$assets"/prototype/{pr-review,neon-ping,mac} "$assets"/packages/hypher-cli/{src,vendor}
cp prototype/mac/Info.plist "$app/Contents/"
cp prototype/mac/{ask,asks,bridge,neon-link,pickup,pilot,picker,receipt}.mjs "$assets/prototype/mac/"
cp prototype/pr-review/{codex,fetch,local,neon-host,original-neon,pages,prose,resolution,review,revision,source,store,watch}.mjs "$assets/prototype/pr-review/"
cp packages/hypher-cli/vendor/secretScan.mjs "$assets/packages/hypher-cli/vendor/"
cp packages/hypher-cli/src/{fsutil,hookConfig}.mjs "$assets/packages/hypher-cli/src/"
cp prototype/neon-ping/wake.mjs "$assets/prototype/neon-ping/"
node_modules/.bin/esbuild prototype/pr-review/read.mjs --platform=node --format=esm --bundle \
  --banner:js='import {createRequire} from "node:module"; const require=createRequire(import.meta.url);' \
  --outfile="$assets/prototype/pr-review/read.mjs"
xcrun swiftc -module-cache-path "$stage/modules" -swift-version 5 -parse-as-library -target "$(uname -m)-apple-macosx14.0" \
  prototype/mac/{Bridge,Desk,Menu}.swift -o "$app/Contents/MacOS/HypherPilot"
codesign --sign - "$app"
codesign --verify --deep --strict "$app"
# Replace only the named build output, never installed copies or user data.
out="prototype/mac/dist/Hypher Pilot.app"
if [[ -e "$out" ]]; then mv "$out" "$stage/previous.app"; fi
mv "$app" "$out"
echo "$out"
