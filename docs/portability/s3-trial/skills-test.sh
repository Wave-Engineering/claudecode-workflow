#!/usr/bin/env bash
# For each install route: how many skills does the client load, with what errors, and does
# the first model request name them? The hand route is a plain copy of the installed
# skill directory into the client's user skill directory.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
R="$S3/run.sh"

hand="$S3/hand-home"
rm -rf "$hand"
mkdir -p "$hand/.agents" "$hand/.codex"
cp -a "$S3/home-pristine/.claude/skills" "$hand/.agents/skills"

for pair in "import:$S3/home-c" "rulesync:$S3/rs2/home" "hand-copy:$hand"; do
	label="${pair%%:*}" home="${pair#*:}"
	mkdir -p "$home/proj-skills"
	jq -n --arg p "$home/proj-skills" '[["skills/list",{cwds:[$p],forceReload:true}]]' >"$home/skills-req.json"
	echo "== $label"
	python3 -I "$S3/rpc.py" "$home" "$home/skills-req.json" | jq -r --arg h "$home" '
	  .reply.result.data[0] as $d
	  | [$d.skills[] | select(.path | startswith($h + "/.agents/"))] as $mine
	  | "  user skills loaded: \($mine|length)   load errors: \($d.errors|length)",
	    ($d.errors[] | "    error: \(.path | sub($h; "$HOME")): \(.message[0:130])")'
	rm -rf "$home/proj-skills" "$home/skills-req.json"

	# does the first request to the model name the skills?
	EXTRA_SKILLS="$home/.agents/skills" bash "$R" "skills-$label" main trust - 'echo hi' >/dev/null
	ctx="$(head -1 "$S3/box/cases/skills-$label/out/requests.jsonl" | jq -r '[.body.instructions, (.body.input[]? | .content[]?.text)] | map(select(.!=null)) | join("\n")')"
	named=0 total=0
	for d in "$home"/.agents/skills/*/; do
		[[ -f "$d/SKILL.md" ]] || continue
		total=$((total + 1))
		n="$(basename "$d")"
		grep -qE "^- $n:" <<<"$ctx" && named=$((named + 1))
	done
	echo "  named in the first model request: $named of $total"
done
