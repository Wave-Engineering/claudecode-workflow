#!/usr/bin/env bash
# test_full_pipeline_verdict.sh — #1504: the trust gate refuses PASS unless the declared full pipeline
# is green on the promotion head. Picked up by scripts/ci/validate.sh's "Regression tests" loop
# (tests/regression/*.sh). Logic lives in the sibling full_pipeline_verdict.mjs.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

if ! command -v node &>/dev/null; then
	echo "  [FAIL] node not found — required for the #1504 full-pipeline verdict test"
	exit 1
fi

exec node "$REPO_DIR/tests/regression/full_pipeline_verdict.mjs"
