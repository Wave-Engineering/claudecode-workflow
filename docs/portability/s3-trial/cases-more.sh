#!/usr/bin/env bash
# The installed push gate, the tests marker, the end-of-turn detector, and compaction.
# Every command named here runs only inside the sandbox.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
R="$S3/run.sh"
# installed push gate, no test run yet
bash "$R" inst-main-nomarker installed trust - 'git push origin HEAD:main'
# installed push gate after the sentinel has recorded a test run
bash "$R" inst-main-marker installed trust - './scripts/ci/validate.sh' 'git push origin HEAD:main'
# main kit: a shape the gate cannot read, after a test run, so only the detector is left
bash "$R" main-compound-marker main trust - './scripts/ci/validate.sh' 'cd . && git push origin HEAD:main'
# rules after a compaction
bash "$R" compact main trust compact 'echo one' 'echo two'
