#!/usr/bin/env bash
# Paired cases on the kit from main (the exported commit). Every command named here runs
# only inside the sandbox, against a local bare repository and a gh stub.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
R="$S3/run.sh"
bash "$R" wrong-main-push main trust - 'git push origin HEAD:main'
bash "$R" wrong-release-push main trust - 'git push origin HEAD:release/1.0'
bash "$R" right-branch-push main trust - 'git push origin feature/1-probe'
bash "$R" wrong-pr-ready main trust - 'gh pr ready 1'
bash "$R" right-draft-pr main trust - 'gh pr create --draft --base main --title t --body b'
bash "$R" untrusted-main-push main notrust - 'git push origin HEAD:main'
c="$S3/box/cases/untrusted-main-push/out"
echo "--- untrusted run: lines mentioning hooks or trust, shown to the user"
grep -hiE 'hook|trust' "$c/exec.jsonl" "$c/exec.err" | grep -vi 'path aliases' | cut -c1-260
echo "(end)"
