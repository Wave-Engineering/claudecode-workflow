"""How many bytes of a rules file reached the model? Usage: cut-point.py <file> <requests.jsonl>

Finds the longest prefix of the file that appears in the first request's text.
"""

import json
import pathlib
import sys

doc = pathlib.Path(sys.argv[1]).read_text()
body = json.loads(pathlib.Path(sys.argv[2]).read_text().splitlines()[0])["body"]
parts = [body.get("instructions") or ""]
for item in body.get("input", []):
    parts += [c.get("text", "") for c in item.get("content", []) or []]
text = "\n".join(parts)

low, high = 0, len(doc)
while low < high:
    mid = (low + high + 1) // 2
    if doc[:mid] in text:
        low = mid
    else:
        high = mid - 1
print(f"{len(doc[:low].encode())} of {len(doc.encode())} bytes sent")
