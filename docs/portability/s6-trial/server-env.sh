#!/usr/bin/env bash
# S6: register the SDLC server on Codex in an empty client home and record (a) what
# environment and directory the server process gets, (b) which tools the model is
# offered. Local stand-in model, no network, no real credential.
# Usage: server-env.sh <work_dir under /tmp> <repo_root>
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
[[ "$work" == /tmp/* ]] || exit 1
s3="$repo/docs/portability/s3-trial"
box="$work/box"
rm -rf "${box:?}"
mkdir -p "$box/home/.codex" "$box/bin" "$box/out" "$box/proj"
cp "$s3/box/mock.py" "$box/"
cp "$HOME/.local/bin/sdlc-server" "$box/bin/sdlc-server"
sha256sum "$box/bin/sdlc-server" | cut -c1-64

cat >"$box/bin/wrapper.sh" <<INNER
#!/usr/bin/env bash
{ echo "cwd=\$PWD"; env | cut -d= -f1 | sort | tr '\n' ' '; echo; } >"$box/out/server-env.txt"
exec "$box/bin/sdlc-server" 2>"$box/out/server.err"
INNER
chmod +x "$box/bin/wrapper.sh"

git init -q -b main "$box/proj"
echo '[]' >"$box/plan.json"

cat >"$box/step.sh" <<INNER
#!/usr/bin/env bash
set -uo pipefail
python3 -I "$box/mock.py" "$box/plan.json" "$box/out/port" "$box/out/requests.jsonl" &
mock=\$!
for _ in \$(seq 100); do
	[[ -s "$box/out/port" ]] && break
	python3 -c 'import time; time.sleep(0.1)'
done
{
	printf 'model = "stand-in"\nmodel_provider = "standin"\n'
	printf '[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:%s/v1"\nwire_api = "responses"\n' "\$(cat "$box/out/port")"
	printf '[mcp_servers.sdlc-server]\ncommand = "$box/bin/wrapper.sh"\nrequired = true\n'
} >"\$HOME/.codex/config.toml"
cd "$box/proj" || exit 1
env | cut -d= -f1 | sort | tr '\n' ' ' >"$box/out/client-env.txt"
timeout 90 codex exec --dangerously-bypass-approvals-and-sandbox --json "run the scripted steps" \
	</dev/null >"$box/out/exec.jsonl" 2>"$box/out/exec.err"
echo "codex exit \$?"
kill "\$mock" 2>/dev/null
INNER

bash "$s3/boxed.sh" "$box" "$box/home" "$box/proj" \
	env PATH="$(dirname "$(readlink -f "$(command -v node)")"):/usr/bin" \
	GH_TOKEN=made-up-not-a-token SQUAWK_URL=made-up \
	bash "$box/step.sh"

echo "--- client env names"
cat "$box/out/client-env.txt"
echo
echo "--- server process"
cat "$box/out/server-env.txt" 2>/dev/null || echo "server was never started"
echo "--- tools offered in the first request"
python3 -I - "$box/out/requests.jsonl" <<'PY'
import json, sys
body = json.loads(open(sys.argv[1]).readline())["body"]
tools = body.get("tools", [])
print("count", len(tools))
for t in tools:
    name = t.get("name") or t.get("type")
    inner = t.get("tools")
    if inner:
        names = [x.get("name") for x in inner]
        print(name, f"({t.get('type')}, {len(names)} inner):", " ".join(sorted(names)))
    else:
        print(name, f"({t.get('type')})")
PY
echo "--- client stderr and error items"
grep -v -e 'PATH aliases' -e 'Reading additional input' "$box/out/exec.err" | head -20 || true
grep '"type":"error"' "$box/out/exec.jsonl" | cut -c1-300 || true
