"""Local stand-in for a model provider (Responses API over SSE).

Usage: mock.py <plan.json> <port_file> <request_log> [big_usage_on_first]
plan.json is a list of shell commands. Each turn asks the client to run the next one,
counted by how many tool outputs the request already holds. After the last it answers
with plain text. No real model is involved.
"""

import json
import re
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

plan = json.load(open(sys.argv[1]))
port_file, log_file = sys.argv[2], sys.argv[3]
big_usage = len(sys.argv) > 4
state = {"requests": 0, "next": 0}


def shell_call(tools, command):
    names = [t.get("name") for t in tools if isinstance(t, dict)]
    if "exec_command" in names:
        return "exec_command", {"cmd": command}
    if "shell_command" in names:
        return "shell_command", {"command": command}
    if "shell" in names:
        return "shell", {"command": ["bash", "-lc", command]}
    return "exec_command", {"cmd": command}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("content-length", 0)))
        try:
            body = json.loads(raw)
        except ValueError:
            body = {"undecoded": len(raw)}
        state["requests"] += 1
        with open(log_file, "a") as log:
            log.write(json.dumps({"path": self.path, "body": body}) + "\n")
        if not self.path.endswith("/responses"):
            self.send_response(404)
            self.end_headers()
            return
        number = state["requests"]
        compacting = "tools" in body and not body.get("tools")
        if state["next"] < len(plan) and not compacting and number < 14:
            step = plan[state["next"]]
            if step.startswith("TTY:"):
                # start a command that stays open, so later input can be typed into it
                name, args = "exec_command", {"cmd": step[4:], "tty": True, "yield_time_ms": 1500}
            elif step.startswith("TYPE:"):
                # type a line into the open command through the client's stdin tool
                ids = re.findall(r"session ID (\d+)", json.dumps(body.get("input", [])))
                name = "write_stdin"
                args = {"session_id": int(ids[-1]) if ids else -1, "chars": step[5:] + "\n", "yield_time_ms": 4000}
            else:
                name, args = shell_call(body.get("tools", []), step)
            state["next"] += 1
            item = {
                "type": "function_call",
                "id": f"fc{number}",
                "call_id": f"call{number}",
                "name": name,
                "arguments": json.dumps(args),
            }
        else:
            item = {
                "type": "message",
                "role": "assistant",
                "id": f"msg{number}",
                "content": [{"type": "output_text", "text": "done"}],
            }
        tokens = 200000 if big_usage and number == 1 else 10
        events = [
            {"type": "response.created", "response": {"id": f"resp{number}"}},
            {"type": "response.output_item.done", "output_index": 0, "item": item},
            {
                "type": "response.completed",
                "response": {
                    "id": f"resp{number}",
                    "usage": {
                        "input_tokens": tokens,
                        "input_tokens_details": None,
                        "output_tokens": 1,
                        "output_tokens_details": None,
                        "total_tokens": tokens + 1,
                    },
                },
            },
        ]
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        for event in events:
            self.wfile.write(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n".encode())
        self.wfile.flush()


server = HTTPServer(("127.0.0.1", 0), Handler)
with open(port_file, "w") as out:
    out.write(str(server.server_port))
server.serve_forever()
