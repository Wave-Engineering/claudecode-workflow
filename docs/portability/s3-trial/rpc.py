"""Drive `codex app-server` over stdio JSON-RPC inside a throwaway home.

Usage: rpc.py <temp_home> <requests.json> [wait_for_notification]
requests.json is a list of [method, params] pairs, sent in order.
Prints one JSON object per response, and any notification whose method matches.
"""

import json
import os
import queue
import subprocess
import sys
import threading
import time

home = os.path.abspath(sys.argv[1])
if not home.startswith("/tmp/"):
    sys.exit("refusing: temp home must be under /tmp")
requests = json.load(open(sys.argv[2]))
wait_for = sys.argv[3] if len(sys.argv) > 3 else None

env = {
    "HOME": home,
    "CODEX_HOME": os.path.join(home, ".codex"),
    "PATH": os.environ["PATH"],
    "TERM": "dumb",
    "LANG": "C.UTF-8",
}
os.makedirs(env["CODEX_HOME"], exist_ok=True)
proc = subprocess.Popen(
    ["codex", "app-server"],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.DEVNULL,
    text=True,
    env=env,
    cwd=home,
)
lines: "queue.Queue[str]" = queue.Queue()
threading.Thread(target=lambda: [lines.put(x) for x in proc.stdout], daemon=True).start()


def send(message):
    proc.stdin.write(json.dumps(message) + "\n")
    proc.stdin.flush()


notes = []


def read_until(predicate, seconds):
    end = time.time() + seconds
    while time.time() < end:
        try:
            raw = lines.get(timeout=max(0.1, end - time.time()))
        except queue.Empty:
            break
        try:
            message = json.loads(raw)
        except ValueError:
            continue
        if predicate(message):
            return message
        if "method" in message:
            notes.append(message)
    return None


try:
    send({"id": 0, "method": "initialize", "params": {"clientInfo": {"name": "s3-trial", "version": "0"}}})
    if read_until(lambda m: m.get("id") == 0, 60) is None:
        sys.exit("no initialize response")
    send({"method": "initialized"})
    for number, (method, params) in enumerate(requests, 1):
        send({"id": number, "method": method, "params": params})
        reply = read_until(lambda m, n=number: m.get("id") == n and "method" not in m, 120)
        print(json.dumps({"request": method, "reply": reply}))
    if wait_for:
        found = next((m for m in notes if m.get("method") == wait_for), None)
        if found is None:
            found = read_until(lambda m: m.get("method") == wait_for, 180)
        print(json.dumps({"notification": found}))
finally:
    proc.terminate()
    try:
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired:
        proc.kill()
