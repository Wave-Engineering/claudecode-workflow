#!/usr/bin/env bash
# S7: what `codex review --base` sends to the model, and what it leaves behind. Local
# stand-in model that answers with plain text, so this shows the mechanics only and nothing
# about the quality of a review. No network, no credential.
# Usage: review-command.sh <work_dir under /tmp> <repo_root>
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
s3="$repo/docs/portability/s3-trial"
box="$work/box"
rm -rf "${box:?}"
mkdir -p "$box/case/home/.codex" "$box/case/proj"
cp "$s3/box/mock.py" "$box/mock.py"
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"
c="$box/case"
g() { git -C "$c/proj" -c user.name=trial -c user.email=trial@example.invalid "$@"; }
g init -q -b main
echo one >"$c/proj/file.txt"
g add -A
g commit -q -m start
g checkout -q -b feature/10-here
echo marker-added-by-the-branch >>"$c/proj/file.txt"
g commit -q -am change
echo '[]' >"$c/plan.json"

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
timeout 90 codex review --base main </dev/null >"$c/review.out" 2>"$c/review.err"
echo "\$?" >"$c/review.exit"
kill "\$mock" 2>/dev/null
INNER
bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" env PATH="$node_dir:/usr/bin" bash "$box/step.sh" \
	>"$c/step.log" 2>&1 || true

echo "codex review exit: $(cat "$c/review.exit" 2>/dev/null || echo '?')"
echo "stdout:"
cut -c1-200 "$c/review.out" | sed "s#$box#<box>#g; s/^/  /"
python3 -I - "$c/requests.jsonl" <<'PY'
import json, pathlib, sys
lines = pathlib.Path(sys.argv[1]).read_text().splitlines()
print("model requests:", len(lines))
body = json.loads(lines[0])["body"]
print("tools offered:", " ".join(t.get("name") or t.get("type") for t in body.get("tools", [])))
text = json.dumps(body.get("input", []))
print("the branch's added line is in the first request:", "marker-added-by-the-branch" in text)
users = [i for i in body.get("input", []) if i.get("role") == "user"]
if users:
    last = " ".join(x.get("text", "") for x in users[-1].get("content", []))
    print("last user message:", " ".join(last.split())[:500].replace(sys.argv[1].rsplit("/box/", 1)[0], "<work>"))
print("opening of the instructions:", " ".join(str(body.get("instructions", "")).split())[:160])
PY
echo "repository after: $(git -C "$c/proj" status --porcelain | wc -l) changed paths"
