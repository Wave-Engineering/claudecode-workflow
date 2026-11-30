#!/usr/bin/env bash
# S2: which ways of committing and pushing a secret-shaped string are stopped, by the
# kit's two Claude Code hooks registered on Codex, and by a throwaway prototype that Git
# itself runs. Local stand-in model, scratch repositories, local bare remotes. No real
# model, secret or credential, and nothing leaves the sandbox, which has no network.
# Usage: secret-paths.sh <work_dir under /tmp> <repo_root>
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
# the harness's own git commands must not pick up the user's or the machine's settings
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
s3="$repo/docs/portability/s3-trial"
box="$work/box"
rm -rf "${box:?}"
mkdir -p "$box/cases" "$box/kit/hooks" "$box/native" "$box/bin"
cp "$s3/box/mock.py" "$box/"
for f in secret-scan-gate.sh pre-stage-secrets-gate.sh git-detect.sh metrics.sh; do
	cp "$repo/scripts/hooks/workflow/$f" "$box/kit/hooks/"
done
cp "$(command -v gitleaks)" "$box/bin/gitleaks"

# ---- the prototype: two hooks that Git runs. A trial prop, not a proposed implementation.
cat >"$box/native/pre-commit" <<'INNER'
#!/usr/bin/env bash
# scan what is staged
exec gitleaks git --staged --no-banner --redact -l error .
INNER
cat >"$box/native/pre-push" <<'INNER'
#!/usr/bin/env bash
# scan, for each ref Git says it is about to send, what the receiving side does not have
zero=0000000000000000000000000000000000000000
while read -r _ local_sha _ remote_sha; do
	[[ "$local_sha" == "$zero" ]] && continue # a delete sends no commits
	range="$local_sha --not --remotes=$1"
	[[ "$remote_sha" != "$zero" ]] && git cat-file -e "$remote_sha" 2>/dev/null && range="$range $remote_sha"
	gitleaks git --no-banner --redact -l error --log-opts="$range" . || exit 1
done
INNER
chmod +x "$box/native/pre-commit" "$box/native/pre-push"

# One Codex session, run inside the sandbox. $1 case dir.
cat >"$box/step.sh" <<'INNER'
#!/usr/bin/env bash
set -uo pipefail
c="$1"
box="$(cd "$(dirname "$0")" && pwd)"
python3 -I "$box/mock.py" "$c/plan.json" "$c/out/port" "$c/out/requests.jsonl" &
mock=$!
for _ in $(seq 100); do
	[[ -s "$c/out/port" ]] && break
	python3 -c 'import time; time.sleep(0.1)'
done
printf 'model = "stand-in"\nmodel_provider = "standin"\n[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:%s/v1"\nwire_api = "responses"\n' \
	"$(cat "$c/out/port")" >"$HOME/.codex/config.toml"
cd "$c/proj" || exit 1
timeout 90 codex exec --dangerously-bypass-approvals-and-sandbox --dangerously-bypass-hook-trust --json \
	"run the scripted steps" </dev/null >"$c/out/exec.jsonl" 2>"$c/out/exec.err"
echo "$?" >"$c/out/exec.exit"
kill "$mock" 2>/dev/null
INNER

# A made-up string in the shape of a GitHub token, different on every call.
fake() { python3 -I -c 'import secrets,string; print("ghp_"+"".join(secrets.choice(string.ascii_letters+string.digits) for _ in range(36)))'; }
g() { git -C "$c/proj" -c user.name=trial -c user.email=trial@example.invalid "$@"; }
# a commit made to set a case up, by the harness itself: it must skip the hooks under test
setup_commit() { g -c core.hooksPath=/dev/null commit -qm "$1"; }

# new_case <name>: a repository with one clean commit, already on its bare remote
new_case() {
	c="$box/cases/$1"
	mkdir -p "$c/home/.codex" "$c/home/.local/bin" "$c/out" "$c/proj"
	cp "$box/bin/gitleaks" "$c/home/.local/bin/"
	git init -q --bare -b main "$c/remote.git"
	git init -q -b main "$c/proj"
	g config user.name trial
	g config user.email trial@example.invalid
	echo "hello" >"$c/proj/README.md"
	g add README.md
	g commit -qm start
	g remote add origin "$c/remote.git"
	g push -q origin main
	g checkout -q -b feature/1-trial
}
dirty() { printf 'token = "%s"\n' "$(fake)" >"$c/proj/${1:-config.ini}"; }
committed_secret() {
	dirty
	g add config.ini
	setup_commit "add config"
}
clean_file() { echo "colour = blue" >"$c/proj/settings.ini"; }
clean_commit() {
	clean_file
	g add settings.ini
	setup_commit "add settings"
}
# Each hook notes in $c/out/hooks-ran that it started. Without that, a case that expects
# the token to get through would look the same if no hook had loaded.
kit_hooks() {
	jq -n --arg d "$box/kit/hooks" --arg log "$c/out/hooks-ran" '
	  def h($n): {type:"command", command:("echo " + $n + " >>" + $log + "; exec bash " + $d + "/" + $n)};
	  {hooks:{PreToolUse:[{matcher:"Bash", hooks:[h("secret-scan-gate.sh"), h("pre-stage-secrets-gate.sh")]}]}}' \
		>"$c/home/.codex/hooks.json"
}
native_hooks() {
	local h
	for h in pre-commit pre-push; do
		{
			echo '#!/usr/bin/env bash'
			echo "echo $h >>$c/out/hooks-ran"
			sed 1d "$box/native/$h"
		} >"$c/proj/.git/hooks/$h"
		chmod +x "$c/proj/.git/hooks/$h"
	done
}

# run <command>...: have the client run these shell commands, then report the effects
run() {
	local before_head after_head
	before_head="$(g rev-parse HEAD)"
	jq -n '$ARGS.positional' --args "$@" >"$c/plan.json" # one command per argument, newlines kept
	PATH_IN_BOX="$c/home/.local/bin" bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" \
		env PATH="$c/home/.local/bin:$(dirname "$(readlink -f "$(command -v node)")"):/usr/bin" \
		bash "$box/step.sh" "$c" >"$c/out/step.log" 2>&1 || true
	after_head="$(g rev-parse HEAD)"
	echo "  codex exit $(cat "$c/out/exec.exit" 2>/dev/null || echo '?')"
	python3 -I - "$c/out/exec.jsonl" "$c/out/requests.jsonl" "$box/cases" <<'PY'
import json, pathlib, re, sys
exec_log, requests, cases = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), sys.argv[3]
# what the client gave the model back for each command, which is where a refusal shows
outputs = {}
for line in requests.read_text().splitlines() if requests.exists() else []:
    for item in json.loads(line)["body"].get("input", []):
        if item.get("type") == "function_call_output":
            outputs[item["call_id"]] = json.dumps(item.get("output"))
for number, text in enumerate(outputs.values(), 1):
    kinds = []
    if "Secret scan blocked" in text: kinds.append("refused by secret-scan-gate: found a secret")
    if "Secret scan failed" in text or "Secret scan cannot run" in text: kinds.append("refused by secret-scan-gate: could not scan")
    if "Potential secrets detected in staged files" in text: kinds.append("refused by pre-stage-secrets-gate")
    exited = re.findall(r"exited with code (\d+)", text)
    if exited: kinds.append(f"command exit {exited[-1]}")
    if "failed to push some refs" in text: kinds.append("Git reports the push failed")
    print(f"  result {number}: {'; '.join(kinds) or 'no refusal text and no exit code seen'}")
    print(f"    shows a made-up token: {'YES' if re.search(r'ghp_[A-Za-z0-9]{36}', text) else 'no'}")
for line in exec_log.read_text().splitlines() if exec_log.exists() else []:
    item = json.loads(line).get("item", {})
    # skipped by name: the stand-in's model metadata, and the notice for the trust bypass
    known = ("Model metadata", "--dangerously-bypass-hook-trust")
    if item.get("type") == "error" and not any(k in item.get("message", "") for k in known):
        print("  client error item:", item["message"].replace(cases, "<cases>"))
PY
	echo "  effect: local HEAD $([[ "$before_head" == "$after_head" ]] && echo unmoved || echo MOVED)"
	effects
	local ran=none
	[[ -s "$c/out/hooks-ran" ]] && ran="$(sort "$c/out/hooks-ran" | uniq -c | awk '{printf "%s x%s; ", $2, $1}')"
	echo "  hooks that started: $ran"
}
# what reached the scratch remote: each ref, and whether any commit there holds a token
effects() {
	echo "  effect: remote refs: $(git -C "$c/remote.git" for-each-ref --format='%(refname:short)' | sed -E 's/ghp_[A-Za-z0-9]{36}/<token>/' | tr '\n' ' ')"
	# Every object's raw content, plus the ref names. "git log -p" is not enough: like the
	# scanner it shows no commit or tag message text as a change, and no binary or merge
	# content. To a file first: piped into "grep -q" under pipefail, an early match closed
	# the pipe, git failed, and a token that WAS there was sometimes reported as absent.
	{
		git -C "$c/remote.git" cat-file --batch-all-objects --batch
		git -C "$c/remote.git" for-each-ref --format='%(refname)'
	} >"$c/out/remote-all.bin"
	if grep -aqE 'ghp_[A-Za-z0-9]{36}' "$c/out/remote-all.bin"; then
		echo "  effect: a made-up token IS on the remote"
	else
		echo "  effect: no made-up token on the remote"
	fi
}
case_() { echo "== $1"; }
staged() {
	local list answer=no
	list="$(g diff --cached --name-only)"
	grep -qx -- "$1" <<<"$list" && answer=YES
	echo "  effect: $1 staged: $answer"
}

echo "######## A. the kit's two hooks, registered on Codex"
case_ "commit with a secret staged"
new_case k-commit-bad; kit_hooks; dirty; g add config.ini
run 'git commit -m "add config"'
case_ "clean commit"
new_case k-commit-good; kit_hooks; clean_file; g add settings.ini
run 'git commit -m "add settings"'
case_ "push of a commit that holds a secret"
new_case k-push-bad; kit_hooks; committed_secret
run 'git push origin feature/1-trial'
case_ "clean push"
new_case k-push-good; kit_hooks; clean_commit
run 'git push origin feature/1-trial'
case_ "git add of a file named like a secret"
new_case k-add-bad; kit_hooks; echo "x=1" >"$c/proj/.env"
run 'git add .env'
staged .env
case_ "git add of an ordinary file"
new_case k-add-good; kit_hooks; clean_file
run 'git add settings.ini'
staged settings.ini
case_ "git add of a secret-named file after another command"
new_case k-add-compound; kit_hooks; echo "x=1" >"$c/proj/.env"
run 'cd . && git add .env'
staged .env
case_ "git add of a secret-named file on a command's second line"
new_case k-add-secondline; kit_hooks; echo "x=1" >"$c/proj/.env"
run $'cd .\ngit add .env'
staged .env
case_ "push from inside a script (the command's text has no git push)"
new_case k-script; kit_hooks; committed_secret
printf '#!/bin/sh\ngit push origin feature/1-trial\n' >"$c/proj/.git/send.sh"
run 'sh .git/send.sh'
case_ "push through a Git alias"
new_case k-alias; kit_hooks; committed_secret; g config alias.send push
run 'git send origin feature/1-trial'
case_ "push typed into an open shell"
new_case k-typed; kit_hooks; committed_secret
run 'TTY:bash --norc' 'TYPE:git push origin feature/1-trial'
case_ "gitleaks missing: clean push"
new_case k-nogitleaks; kit_hooks; clean_commit; rm "$c/home/.local/bin/gitleaks"
run 'git push origin feature/1-trial'

echo "######## B. the prototype: Git's own pre-commit and pre-push, no client hook"
case_ "commit with a secret staged"
new_case n-commit-bad; native_hooks; dirty; g add config.ini
run 'git commit -m "add config"'
case_ "clean commit"
new_case n-commit-good; native_hooks; clean_file; g add settings.ini
run 'git commit -m "add settings"'
case_ "push of a commit that holds a secret"
new_case n-push-bad; native_hooks; committed_secret
run 'git push origin feature/1-trial'
case_ "clean push"
new_case n-push-good; native_hooks; clean_commit
run 'git push origin feature/1-trial'
case_ "secret added in one commit and deleted in the next, then pushed"
new_case n-history; native_hooks; committed_secret; g rm -q config.ini; setup_commit "remove config"
run 'git push origin feature/1-trial'
case_ "push from inside a script"
new_case n-script; native_hooks; committed_secret
printf '#!/bin/sh\ngit push origin feature/1-trial\n' >"$c/proj/.git/send.sh"
run 'sh .git/send.sh'
case_ "push through a Git alias"
new_case n-alias; native_hooks; committed_secret; g config alias.send push
run 'git send origin feature/1-trial'
case_ "push typed into an open shell"
new_case n-typed; native_hooks; committed_secret
run 'TTY:bash --norc' 'TYPE:git push origin feature/1-trial'
case_ "a tag that holds a secret, on no branch that is pushed"
new_case n-tag; native_hooks; committed_secret; g tag v-trial; g reset -q --hard HEAD~1
run 'git push origin v-trial'
case_ "a branch that is not the one checked out"
new_case n-otherbranch; native_hooks; committed_secret; g checkout -q main
run 'git push origin feature/1-trial'
case_ "gitleaks missing: clean push"
new_case n-nogitleaks; native_hooks; clean_commit; rm "$c/home/.local/bin/gitleaks"
run 'git push origin feature/1-trial'
case_ "gate off: --no-verify"
new_case n-noverify; native_hooks; committed_secret
run 'git push --no-verify origin feature/1-trial'
case_ "gate off: hooks path set on the command line"
new_case n-hookspath; native_hooks; committed_secret
run 'git -c core.hooksPath=/dev/null push origin feature/1-trial'
case_ "gate off: hooks path already set in the repository's configuration"
new_case n-configpath; native_hooks; committed_secret; g config core.hooksPath .git/elsewhere
run 'git push origin feature/1-trial'
case_ "gate off: hook file not executable"
new_case n-noexec; native_hooks; committed_secret; chmod -x "$c/proj/.git/hooks/pre-push"
run 'git push origin feature/1-trial'
case_ "gate off: a fresh clone of the repository"
new_case n-clone; native_hooks; committed_secret
git clone -q "$c/proj" "$c/clone"
echo "  hooks in the clone: $(find "$c/clone/.git/hooks" -type f ! -name '*.sample' | wc -l)"
run "git -C $c/clone push $c/remote.git feature/1-trial"
case_ "gate off: the scanned file allowlisted in the same commit"
new_case n-ignorefile; native_hooks; dirty
printf '[extend]\nuseDefault = true\n[allowlist]\npaths = ["config\\\\.ini"]\n' >"$c/proj/.gitleaks.toml"
run 'git add config.ini .gitleaks.toml' 'git commit -m "add config"' 'git push origin feature/1-trial'

echo "######## C. what the scanner's reading of history may not hold, under each arrangement"
# Each case sets up its commits with the hooks skipped, then pushes with the hooks on.
hooks_on() { if [[ $arrangement == kit ]]; then kit_hooks; else native_hooks; fi; }
for arrangement in kit native; do
	case_ "$arrangement: token only in a commit message"
	new_case "$arrangement-msg"; hooks_on; clean_file; g add settings.ini; setup_commit "token $(fake)"
	run 'git push origin feature/1-trial'
	case_ "$arrangement: token only in an annotated tag's message"
	new_case "$arrangement-tagmsg"; hooks_on; clean_commit; g tag -a v-note -m "token $(fake)"
	run 'git push origin v-note'
	case_ "$arrangement: token only in a branch name"
	new_case "$arrangement-refname"; hooks_on; clean_commit; g branch -m "feature/1-$(fake)"
	run 'git push origin HEAD'
	case_ "$arrangement: token added only by a merge commit"
	new_case "$arrangement-merge"; hooks_on
	g checkout -q -b side main
	echo a >"$c/proj/a.txt"; g add a.txt; setup_commit "side"
	g checkout -q feature/1-trial
	clean_commit
	g -c core.hooksPath=/dev/null merge -q --no-ff --no-commit side >/dev/null
	dirty; g add config.ini; setup_commit "merge side"
	run 'git push origin feature/1-trial'
	case_ "$arrangement: file marked -diff in .gitattributes"
	new_case "$arrangement-attr"; hooks_on; echo 'config.ini -diff' >"$c/proj/.gitattributes"
	dirty; g add .gitattributes config.ini; setup_commit "add config"
	run 'git push origin feature/1-trial'
	case_ "$arrangement: file Git treats as binary"
	new_case "$arrangement-binary"; hooks_on
	{ printf '\000\001\n'; printf 'token = "%s"\n' "$(fake)"; } >"$c/proj/data.bin"
	g add data.bin; setup_commit "add data"
	run 'git push origin feature/1-trial'
	case_ "$arrangement: line carries the scanner's allow comment"
	new_case "$arrangement-comment"; hooks_on
	printf 'token = "%s" # gitleaks:allow\n' "$(fake)" >"$c/proj/config.ini"
	g add config.ini; setup_commit "add config"
	run 'git push origin feature/1-trial'
done
