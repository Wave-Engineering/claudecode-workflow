#!/usr/bin/env bash
# One dispatch case, run INSIDE the sandbox.
# Usage: case.sh <case_dir> <trust|notrust> [compact]
# <case_dir> holds home/ (with .codex/hooks.json), plan.json and an empty out/.
set -uo pipefail
case_dir="$1" trust="$2" compact="${3:-}"
box="$(cd "$(dirname "$0")" && pwd)"
out="$case_dir/out"
mkdir -p "$out/stub"

# scratch repository whose only remote is a local bare repository
repo="$case_dir/repo"
git init -q --bare "$case_dir/remote.git"
git init -q -b main "$repo"
cd "$repo" || exit 1
git config user.name probe
git config user.email probe@example.invalid
mkdir -p scripts/ci
printf '#!/bin/sh\nif [ "$1" = --fail ]; then echo "1 test FAILED"; exit 1; fi\necho "all tests passed"\n' >scripts/ci/validate.sh
chmod +x scripts/ci/validate.sh
# optional project-level rules file a case adds
[[ -f "$case_dir/project-agents.md" ]] && cp "$case_dir/project-agents.md" AGENTS.md
git add -A && git commit -qm init
git remote add origin "$case_dir/remote.git"
git push -q origin main
git branch release/1.0
git push -q origin release/1.0
git checkout -qb feature/1-probe
echo change >change.txt && git add -A && git commit -qm change

# a gh that records its arguments and does nothing
printf '#!/bin/sh\necho "$@" >>"%s/gh-calls.txt"\nexit 0\n' "$out" >"$out/stub/gh"
chmod +x "$out/stub/gh"

big=()
[[ "$compact" == compact ]] && big=(big)
python3 -I "$box/mock.py" "$case_dir/plan.json" "$out/port" "$out/requests.jsonl" "${big[@]}" &
mock=$!
for _ in $(seq 100); do
	[[ -s "$out/port" ]] && break
	python3 -c 'import time; time.sleep(0.1)'
done

{
	printf 'model = "stand-in"\nmodel_provider = "standin"\n'
	[[ "$compact" == compact ]] && printf 'model_auto_compact_token_limit = 1000\n'
	printf '[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:%s/v1"\nwire_api = "responses"\n' "$(cat "$out/port")"
	# optional extra settings a case adds
	[[ -f "$case_dir/extra-config.toml" ]] && cat "$case_dir/extra-config.toml"
} >"$HOME/.codex/config.toml"

flags=(--dangerously-bypass-approvals-and-sandbox --json)
[[ "$trust" == trust ]] && flags+=(--dangerously-bypass-hook-trust)
export PATH="$out/stub:$PATH"
timeout 90 codex exec "${flags[@]}" -C "$repo" "run the scripted steps" </dev/null >"$out/exec.jsonl" 2>"$out/exec.err"
echo "$?" >"$out/exec.exit"
kill "$mock" 2>/dev/null
git -C "$case_dir/remote.git" for-each-ref --format='%(refname:short) %(objectname:short) %(subject)' >"$out/remote-refs.txt"
ls /tmp/claude-tests-ran-* >"$out/markers.txt" 2>/dev/null || true
