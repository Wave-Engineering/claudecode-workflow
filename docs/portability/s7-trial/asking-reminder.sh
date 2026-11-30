#!/usr/bin/env bash
# S7: does the "don't ask, run /precheck" reminder fire on Codex? One real Codex turn that
# ends by asking, with precheck-asking-detector.sh as its Stop hook. Then the control: the
# same detector given the same sentence in the transcript shape Claude Code writes.
# Local stand-in model, no network, no credential.
# Usage: asking-reminder.sh <work_dir under /tmp> <repo_root> [kit commit]
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
kit="${3:-f9894ef}"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
s3="$repo/docs/portability/s3-trial"
box="$work/box"
rm -rf "${box:?}"
c="$box/case"
mkdir -p "$box/kit" "$c/home/.codex" "$c/proj" "$c/hooks"
git -C "$repo" archive "$kit" scripts | tar -x -C "$box/kit"
cp "$s3/box/wrap.sh" "$box/wrap.sh"
asking='The change is pushed. Shall I run /precheck now?'
# the stand-in's closing reply is the asking sentence instead of "done"
python3 -I - "$s3/box/mock.py" "$box/mock.py" "$asking" <<'PY'
import sys
source = open(sys.argv[1]).read()
needle = '"text": "done"'
assert source.count(needle) == 1
open(sys.argv[2], "w").write(source.replace(needle, '"text": %r' % sys.argv[3]))
PY
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"
git init -q -b main "$c/proj"
echo '[]' >"$c/plan.json"
detector="$box/kit/scripts/precheck-asking-detector.sh"
# before the detector runs, keep a copy of the transcript as it is at that moment
cat >"$box/snap.sh" <<'SNAP'
#!/usr/bin/env bash
# Usage: snap.sh <copy_path> <command> [args...]
copy="$1"
shift
input="$(cat)"
t="$(printf '%s' "$input" | jq -r '.transcript_path // empty')"
[[ -f "$t" ]] && cp "$t" "$copy"
printf '%s' "$input" | "$@"
SNAP
jq -n --arg cmd "bash $box/snap.sh $c/at-hook-time.jsonl bash $box/wrap.sh $c/hooks $detector" \
	'{hooks:{Stop:[{hooks:[{type:"command",command:$cmd}]}]}}' >"$c/home/.codex/hooks.json"

cat >"$box/step.sh" <<INNER
#!/usr/bin/env bash
set -uo pipefail
python3 -I "$box/mock.py" "$c/plan.json" "$c/port" "$c/requests.jsonl" &
mock=\$!
for _ in \$(seq 100); do
	[[ -s "$c/port" ]] && break
	python3 -c 'import time; time.sleep(0.1)'
done
{
	printf 'model = "stand-in"\nmodel_provider = "standin"\n'
	printf '[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:%s/v1"\nwire_api = "responses"\n' "\$(cat "$c/port")"
} >"\$HOME/.codex/config.toml"
cd "$c/proj" || exit 1
timeout 90 codex exec --json --dangerously-bypass-approvals-and-sandbox --dangerously-bypass-hook-trust \
	"run the scripted steps" </dev/null >"$c/exec.jsonl" 2>"$c/exec.err"
echo "\$?" >"$c/exec.exit"
kill "\$mock" 2>/dev/null
INNER
bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" env PATH="$node_dir:/usr/bin" bash "$box/step.sh" \
	>"$c/step.log" 2>&1 || true

echo "== a Codex turn that ends: $asking"
echo "  codex exit $(cat "$c/exec.exit" 2>/dev/null || echo '?'), model requests: $(wc -l <"$c/requests.jsonl")"
found=0
for s in "$c"/hooks/*/; do
	[[ -d "$s" ]] || continue
	found=1
	echo "  hook ran: event=$(jq -r '.hook_event_name' "$s/stdin") exit=$(cat "$s/exit") answer=$(jq -r '.decision // "none"' "$s/stdout" 2>/dev/null | head -1)"
	[[ -s "$s/stdout" ]] || echo "  hook answer: (silent)"
	cut -c1-200 "$s/stderr" | head -3 | sed "s#$box#<box>#g; s/^/  hook stderr: /"
	if [[ -f "$c/at-hook-time.jsonl" ]]; then
		echo "  copy of the named transcript, taken just before the detector ran, holds the sentence: $(grep -c 'Shall I run /precheck' "$c/at-hook-time.jsonl") line(s)"
	else
		echo "  the client named no transcript file that existed when the hook ran"
	fi
done
[[ "$found" == 1 ]] || echo "  no hook ran"

jq -nc '{type:"user",message:{role:"user",content:"run the scripted steps"}}' >"$box/claude-shaped.jsonl"
jq -nc --arg s "$asking" '{type:"assistant",message:{role:"assistant",content:[{type:"text",text:$s}]}}' >>"$box/claude-shaped.jsonl"
out="$(jq -nc --arg t "$box/claude-shaped.jsonl" '{transcript_path:$t,session_id:"control",stop_hook_active:false}' |
	env -i HOME="$c/home" PATH=/usr/bin:/bin bash "$detector" 2>"$box/control.err")"
echo "== control: the same sentence in Claude Code's transcript shape"
echo "  verdict: $(printf '%s' "${out:-(silent)}" | cut -c1-120)"
