"""Compare two skill trees: SKILL.md bodies and frontmatter values, apart from formatting.

Usage: skillcmp.py <source_skills_dir> <converted_skills_dir>
"""

import pathlib
import re
import sys

import yaml

src, out = (pathlib.Path(p) for p in sys.argv[1:3])


def split(path):
    text = path.read_text()
    match = re.match(r"\A---\n(.*?)\n---\n(.*)\Z", text, flags=re.S)
    if not match:
        return None, text
    try:
        meta = yaml.safe_load(match.group(1))
    except yaml.YAMLError:
        meta = "UNPARSEABLE"
    return meta, match.group(2)


def norm(body):
    return [line.rstrip() for line in body.splitlines() if line.strip()]


total = body_changed = meta_changed = 0
keys_lost: dict = {}
unparseable = []
for source in sorted(src.glob("*/SKILL.md")):
    target = out / source.relative_to(src)
    if not target.exists():
        continue
    total += 1
    (meta_a, body_a), (meta_b, body_b) = split(source), split(target)
    if norm(body_a) != norm(body_b):
        body_changed += 1
    if meta_a == "UNPARSEABLE":
        unparseable.append(source.parent.name)
        continue
    if meta_a != meta_b:
        meta_changed += 1
        a, b = meta_a or {}, meta_b if isinstance(meta_b, dict) else {}
        for key in a:
            if key not in b:
                keys_lost[key] = keys_lost.get(key, 0) + 1
print(f"SKILL.md compared={total} body_changed={body_changed} frontmatter_values_changed={meta_changed}")
print(f"frontmatter keys lost: {keys_lost or 'none'}")
print(f"source frontmatter that is not valid YAML: {unparseable or 'none'}")
