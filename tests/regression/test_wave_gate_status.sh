#!/usr/bin/env bash
# test_wave_gate_status.sh — #1506: the trust gate records its verdict as a `wave-trust-gate` commit
# status on the head it graded. Picked up by scripts/ci/validate.sh's "Regression tests" loop
# (tests/regression/*.sh). Logic lives in the sibling wave_gate_status.mjs.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

if ! command -v node &>/dev/null; then
	echo "  [FAIL] node not found — required for the #1506 wave-gate status test"
	exit 1
fi

exec node "$REPO_DIR/tests/regression/wave_gate_status.mjs"
