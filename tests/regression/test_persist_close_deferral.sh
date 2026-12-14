#!/usr/bin/env bash
# test_persist_close_deferral.sh — #1497: an interactive standalone wave must not platform-close
# an issue at flight merge. Picked up by scripts/ci/validate.sh's "Regression tests" loop
# (tests/regression/*.sh). Logic lives in the sibling persist_close_deferral.mjs.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

if ! command -v node &>/dev/null; then
	echo "  [FAIL] node not found — required for the #1497 persist close-deferral test"
	exit 1
fi

exec node "$REPO_DIR/tests/regression/persist_close_deferral.mjs"
