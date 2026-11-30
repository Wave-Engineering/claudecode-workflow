"""Derive an S6 stand-in from S3's: a plan step "MCP:<tool>:<json>" becomes a call to a
tool in the sdlc namespace. Usage: make-mock.py <s3 mock.py> <out.py>"""

import sys

source = open(sys.argv[1]).read()
needle = """            else:
                name, args = shell_call(body.get("tools", []), step)
"""
replacement = """            elif step.startswith("MCP:"):
                _, name, payload = step.split(":", 2)
                args = json.loads(payload)
            else:
                name, args = shell_call(body.get("tools", []), step)
"""
item_needle = """                "arguments": json.dumps(args),
            }
"""
item_replacement = """                "arguments": json.dumps(args),
            }
            if step.startswith("MCP:"):
                item["namespace"] = "mcp__sdlc_server"
"""
for old, new in ((needle, replacement), (item_needle, item_replacement)):
    assert source.count(old) == 1, old
    source = source.replace(old, new)
open(sys.argv[2], "w").write(source)
