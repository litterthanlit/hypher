#!/usr/bin/env bash
# CI calls this path. The checks are in script/check-docs.mjs.
set -euo pipefail
exec node "$(dirname "${BASH_SOURCE[0]}")/../../script/check-docs.mjs" "$@"
