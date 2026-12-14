#!/usr/bin/env bash
# test_plan_repo_seed.sh — #1502: a wave outside the plan repo must seed the plan state into its code
# clone before wave_finalize. Picked up by scripts/ci/validate.sh's "Regression tests" loop
# (tests/regression/*.sh). Logic lives in the sibling plan_repo_seed.mjs.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

if ! command -v node &>/dev/null; then
	echo "  [FAIL] node not found — required for the #1502 plan-repo seed test"
	exit 1
fi

exec node "$REPO_DIR/tests/regression/plan_repo_seed.mjs"
