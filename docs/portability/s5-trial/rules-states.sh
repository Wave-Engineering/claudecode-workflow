#!/usr/bin/env bash
# S5: which instruction-file text is in what the stand-in model is sent, at session start,
# after a compaction and in a resumed session. No real model and no credential.
# Usage: rules-states.sh <work_dir under /tmp> <repo_root>
#
# Every instruction file gets a marker as its first and its last line. For each model
# request the report shows which markers the request holds.
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
s3="$repo/docs/portability/s3-trial"
rm -rf "${work:?}/box"
mkdir -p "$work/box/cases"
cp "$s3/box/mock.py" "$work/box/"
# the kit's rules as the sample text: 26,848 bytes at this commit
git -C "$repo" show eaabdc8:CLAUDE.md >"$work/box/rules.md"

# One session step, run inside the sandbox. $1 case dir, $2 "start", "compact" or "resume".
cat >"$work/box/step.sh" <<'INNER'
#!/usr/bin/env bash
set -uo pipefail
c="$1" mode="$2"
box="$(cd "$(dirname "$0")" && pwd)"
out="$c/out/$mode"
mkdir -p "$out"
big=()
[[ "$mode" == compact ]] && big=(big)
python3 -I "$box/mock.py" "$c/plan-$mode.json" "$out/port" "$out/requests.jsonl" "${big[@]}" &
mock=$!
for _ in $(seq 100); do
	[[ -s "$out/port" ]] && break
	python3 -c 'import time; time.sleep(0.1)'
done
{
	printf 'model = "stand-in"\nmodel_provider = "standin"\n'
	[[ "$mode" == compact ]] && printf 'model_auto_compact_token_limit = 1000\n'
	# top-level settings a case adds; they must come before the first table
	[[ -f "$c/extra-config.toml" ]] && cat "$c/extra-config.toml"
	printf '[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:%s/v1"\nwire_api = "responses"\n' "$(cat "$out/port")"
} >"$HOME/.codex/config.toml"
flags=(--dangerously-bypass-approvals-and-sandbox --json)
cd "$(cat "$c/cwd")" || exit 1
if [[ "$mode" == resume* ]]; then
	timeout 90 codex exec resume --last "${flags[@]}" "carry on" </dev/null >"$out/exec.jsonl" 2>"$out/exec.err"
else
	timeout 90 codex exec "${flags[@]}" "run the scripted steps" </dev/null >"$out/exec.jsonl" 2>"$out/exec.err"
fi
echo "$?" >"$out/exec.exit"
kill "$mock" 2>/dev/null
INNER

# make_file <path> <name> <size in bytes, or 0 for the sample as it is>
make_file() {
	python3 -I - "$work/box/rules.md" "$1" "$2" "$3" <<'PY'
import sys
sample, path, name, size = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
head, tail = f"MARK-{name}-HEAD\n", f"MARK-{name}-TAIL\n"
text = open(sample, encoding="utf-8").read()
if size:
    room = size - len(head) - len(tail) - 1
    body = (text * (room // len(text.encode()) + 1)).encode()[:room].decode("utf-8", "ignore")
else:
    body = text
open(path, "w", encoding="utf-8").write(head + body + "\n" + tail)
PY
	# the exact bytes written, kept for the report to compare with what was sent
	cp "$1" "$c/expected/$2"
}

new_case() {
	c="$work/box/cases/$1"
	mkdir -p "$c/home/.codex" "$c/proj" "$c/out" "$c/expected"
	git init -q -b main "$c/proj"
	echo "$c/proj" >"$c/cwd"
	printf '["echo one", "echo two"]\n' >"$c/plan-start.json"
	cp "$c/plan-start.json" "$c/plan-compact.json"
	printf '[]\n' >"$c/plan-resume.json"
	cp "$c/plan-resume.json" "$c/plan-resume-after-compact.json"
}

step() { bash "$s3/boxed.sh" "$work/box" "$c/home" "$c/proj" bash "$work/box/step.sh" "$c" "$1" >"$c/out/$1.log" 2>&1 || true; }

report() {
	python3 -I - "$c/out/$1" "$1" "$work/box/cases" <<'PY'
import json, re, sys, pathlib
out, mode = pathlib.Path(sys.argv[1]), sys.argv[2]
reqs = [json.loads(l) for l in open(out / "requests.jsonl")] if (out / "requests.jsonl").exists() else []
reqs = [r for r in reqs if r["path"].endswith("/responses")]
code = (out / "exec.exit").read_text().strip() if (out / "exec.exit").exists() else "?"
print(f"  [{mode}] codex exit {code}, {len(reqs)} model requests")

def session_of(step_dir):
    for line in (step_dir / "exec.jsonl").read_text().splitlines():
        event = json.loads(line)
        if event.get("type") == "thread.started":
            return event["thread_id"]

# which session a resume picked up, by the client's own thread id
if mode.startswith("resume"):
    same = [d.name for d in sorted(out.parent.iterdir()) if d.is_dir() and not d.name.startswith("resume") and session_of(d) == session_of(out)]
    print(f"    resumed the session made by: {', '.join(same) or '(none of the earlier steps)'}")
expected = {p.name: p.read_text() for p in sorted((out.parent.parent / "expected").iterdir())}

def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, (dict, list)):
        for child in node.values() if isinstance(node, dict) else node:
            yield from strings(child)

def how_much(text, sent):
    """How much of a file the request holds, compared as exact decoded text."""
    if any(text in s for s in sent):
        return "whole, exact"
    low, high = 0, len(text)  # longest leading part of the file found in any one string
    while low < high:
        mid = (low + high + 1) // 2
        low, high = (mid, high) if any(text[:mid] in s for s in sent) else (low, mid - 1)
    if low <= text.index("\n"):  # not even this file's own first line, which names it
        return "absent"
    return f"first {len(text[:low].encode())} of {len(text.encode())} bytes"

for i, r in enumerate(reqs, 1):
    blob = json.dumps(r["body"])
    marks = sorted(set(re.findall(r"MARK-[A-Z0-9]+-(?:HEAD|TAIL)", blob)))
    counts = " ".join(f"{m[5:]}x{blob.count(m)}" for m in marks) or "(no marker)"
    summarising = "CONTEXT CHECKPOINT COMPACTION" in blob
    tool_results = sum(x.get("type") == "function_call_output" for x in r["body"].get("input", []))
    print(f"    request {i}{' [compaction prompt]' if summarising else ''}: {counts} | tool results held: {tool_results}")
    sent = list(strings(r["body"]))
    print("      " + ("; ".join(f"{n}: {how_much(t, sent)}" for n, t in expected.items()) or "(no file written)"))
# Print what the client said, whole. Counting lines that match chosen words missed a
# warning in S3. Skipped: the stand-in's model-metadata message and two stderr notices.
for line in (out / "exec.jsonl").read_text().splitlines():
    item = json.loads(line).get("item", {})
    if item.get("type") == "error" and "Model metadata" not in item.get("message", ""):
        print("    client error item:", item["message"].replace(sys.argv[3], "<cases>"))
for line in (out / "exec.err").read_text().splitlines():
    if "PATH aliases" not in line and "Reading additional input" not in line:
        print("    client stderr:", line.replace(sys.argv[3], "<cases>"))
PY
}

# "resume --last" takes the newest session. So the first resume continues the start
# session, and the second the separate session that the compact step creates.
through_resets() { for m in start resume compact resume-after-compact; do
	step "$m"
	report "$m"
done; }

echo "== user-level file, the sample as it is"
new_case user
make_file "$c/home/.codex/AGENTS.md" USER 0
wc -c <"$c/home/.codex/AGENTS.md"
through_resets

echo "== project file, the sample as it is"
new_case project
make_file "$c/proj/AGENTS.md" PROJ 0
wc -c <"$c/proj/AGENTS.md"
through_resets

echo "== project file over the limit (41,000 bytes)"
new_case over
make_file "$c/proj/AGENTS.md" PROJ 41000
wc -c <"$c/proj/AGENTS.md"
through_resets

echo "== user-level sample plus a 10,000-byte project file"
new_case both
make_file "$c/home/.codex/AGENTS.md" USER 0
make_file "$c/proj/AGENTS.md" PROJ 10000
step start
report start

echo "== two project files, 20,000 bytes each, session started in the subdirectory"
new_case chain
make_file "$c/proj/AGENTS.md" ROOT 20000
mkdir -p "$c/proj/sub"
make_file "$c/proj/sub/AGENTS.md" SUB 20000
echo "$c/proj/sub" >"$c/cwd"
step start
report start

echo "== only CLAUDE.md in the project"
new_case claudeonly
make_file "$c/proj/CLAUDE.md" CLAUDEMD 10000
step start
report start

echo "== only CLAUDE.md, named as a fallback file name in the client's settings"
new_case fallback
make_file "$c/proj/CLAUDE.md" CLAUDEMD 10000
echo 'project_doc_fallback_filenames = ["CLAUDE.md"]' >"$c/extra-config.toml"
through_resets

echo "== fallback setting: CLAUDE.md in the root, AGENTS.md in the subdirectory"
new_case mixedroot
make_file "$c/proj/CLAUDE.md" ROOTCLAUDE 5000
mkdir -p "$c/proj/sub"
make_file "$c/proj/sub/AGENTS.md" SUBAGENTS 5000
echo "$c/proj/sub" >"$c/cwd"
echo 'project_doc_fallback_filenames = ["CLAUDE.md"]' >"$c/extra-config.toml"
step start
report start

echo "== fallback setting: AGENTS.md in the root, CLAUDE.md in the subdirectory"
new_case mixedsub
make_file "$c/proj/AGENTS.md" ROOTAGENTS 5000
mkdir -p "$c/proj/sub"
make_file "$c/proj/sub/CLAUDE.md" SUBCLAUDE 5000
echo "$c/proj/sub" >"$c/cwd"
echo 'project_doc_fallback_filenames = ["CLAUDE.md"]' >"$c/extra-config.toml"
step start
report start

echo "== fallback setting: AGENTS.override.md, AGENTS.md and CLAUDE.md in one directory"
new_case override
make_file "$c/proj/AGENTS.override.md" OVERRIDE 5000
make_file "$c/proj/AGENTS.md" PLAINAGENTS 5000
make_file "$c/proj/CLAUDE.md" PLAINCLAUDE 5000
echo 'project_doc_fallback_filenames = ["CLAUDE.md"]' >"$c/extra-config.toml"
step start
report start

echo "== AGENTS.md and CLAUDE.md both present, with the fallback setting"
new_case bothnames
make_file "$c/proj/AGENTS.md" AGENTSMD 5000
make_file "$c/proj/CLAUDE.md" CLAUDEMD 5000
echo 'project_doc_fallback_filenames = ["CLAUDE.md"]' >"$c/extra-config.toml"
step start
report start

echo "== project file of 41,000 bytes with the limit raised to 65,536"
new_case raised
make_file "$c/proj/AGENTS.md" PROJ 41000
echo 'project_doc_max_bytes = 65536' >"$c/extra-config.toml"
step start
report start

echo "== no instruction file at all"
new_case none
step start
report start

echo "== project file edited between the session and its resume"
new_case edited
make_file "$c/proj/AGENTS.md" OLD 5000
step start
report start
make_file "$c/proj/AGENTS.md" NEW 5000
step resume
report resume

echo "== project file deleted between the session and its resume"
new_case deleted
make_file "$c/proj/AGENTS.md" OLD 5000
step start
report start
rm "$c/proj/AGENTS.md"
step resume
report resume
