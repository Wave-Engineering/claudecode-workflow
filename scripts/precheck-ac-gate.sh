#!/usr/bin/env bash
# precheck-ac-gate.sh — the mechanical acceptance-criteria gate (#1365).
#
# Two of BJ's rules, which no tool enforced before this:
#   1. Every AC box is checked, or carries a waiver BJ already gave for it. The issue's
#      `## Acceptance Criteria` boxes and every box in the PR/MR body are graded.
#   2. No AC or DoD line may need a merge to assess (BJ, 2026-10-24), widened by BJ on
#      2026-11-16 to anything that cannot be checked until after the item is closed (#1460).
#      `lint` refuses one, wherever it is written: /issue, /prepwaves, devspec upshift, and
#      /precheck. The long form is docs/ac-checkable-before-close.md.
#
# /precheck runs `pr` as Job E and reads its exit code itself (#1275: no sub-agent relays a
# gate value).
#
# Usage:
#   precheck-ac-gate.sh lint <file>...
#       The post-close lint (pattern ids P1-P11) over every checkbox line in each file, and
#       every list item and table row under an AC or DoD heading or a bold **DoD:** /
#       **Acceptance Criteria:** label. Prose is not read. Exit 0 or 2.
#   precheck-ac-gate.sh boxes <label> <file> [--section "Acceptance Criteria" | --all]
#       The checkbox rule over one body: the boxes under that H2 (default), or every box.
#       Exit 0 or 1.
#   precheck-ac-gate.sh pr <repo_root> <PR_NUMBER> <ISSUE_N>
#       Fetch the PR/MR body and every issue it closes: the platform's closing list plus
#       each closing reference in the body, read as a superset of both platforms' closing
#       patterns (see CLOSES_RE). Run `boxes` on each (the issues by
#       section, the PR/MR body --all) and `lint` on all of them. ISSUE_N (`<n>`, or
#       `<path>#<n>` for another repository's issue) is graded as one of them, or alone
#       when nothing closes; otherwise it is listed as
#       `ac-gate: [info] <ref> is not among the closing issues; not graded` (#1397, #1407).
#       Exit with the worst code, 4 > 2 > 1 > 0.
#
# Exit: 0 pass; 1 an unchecked box with no valid waiver, or an issue with no AC box at all;
#       2 a post-merge criterion; 3 usage; 4 a fetch or API error (never a pass).
#
# A waiver is the box's text ending, exactly, in
#   WAIVED by BJ <YYYY-MM-DD>: <reason> (<url>)
# with a real date no later than today (UTC). Only BJ waives. The script checks the
# waiver's form, never where it came from: /precheck puts every waiver on the checklist.
# A line ending in `<!-- ac-gate: pre-merge -->` passes the lint (the false-positive
# override), and is listed too. Boxes inside fenced code blocks are never graded.
# A P1 or P2 phrase directly followed by `(record-only` ("recorded on <issue> after the
# merge (record-only; it does not hold the merge)") is not read; the line is listed as
# `[record-only]` and every other word on it, the parenthetical's too, is linted as usual
# (#1556).
#
# Platform and repository come from origin's URL, as in precheck-status.sh (never the
# CLI's own repo resolution). PRECHECK_PLATFORM and PRECHECK_HOST override, for tests.
set -uo pipefail

usage() {
	sed -n '/^# Usage:/,/^# Exit:/p' "$0" | sed 's/^# \{0,1\}//' >&2
	exit 3
}

PY=$(
	cat <<'PYEOF'
import datetime, json, os, re, sys

CHECKBOX = re.compile(r"^\s*[-*+]\s+\[( |x|X)\]\s+(.*)$")
FENCE = re.compile(r"^\s*(`{3,}|~{3,})(.*)$")
AC_H2 = re.compile(r"^##\s+Acceptance Criteria\b", re.I)
H2 = re.compile(r"^## ")
WAIVER = re.compile(r"\bWAIVED by BJ (\d{4}-\d{2}-\d{2}): (\S.*?) \((https?://[^\s)]+)\)\s*$")
OVERRIDE = re.compile(r"<!-- ac-gate: pre-merge -->\s*$")
POST_MERGE = [
    ("P1", re.compile(r"\bpost[- ]?(merge|install|release|deploy(ment)?)\b", re.I)),
    ("P2", re.compile(r"\bafter (the |this |a |its )?(pr|mr|merge|install(ation)?|release|deploy(ment)?|tag)\b", re.I)),
    ("P3", re.compile(r"\bmerged\b", re.I)),
    ("P4", re.compile(r"\b(ci|pipeline|build)s? (is |are )?(green|passing|passes|pass) on (main|master|trunk|the default branch|the protected branch)\b", re.I)),
    # "tagged" only as a release tag (#1389): a version, release, rc or image before it (a closed
    # verb list between), "tagged release|version|rc", or a v-prefixed or dotted ref after it,
    # optionally quoted. A bare "tagged" is a tagged channel or the like, not a post-merge state.
    ("P5", re.compile(
        r"\b(released|deployed)\b"
        r"|\b((v\d+|\d+(\.\d+)+)\S*|releases?|versions?|rc|images?)\s+"
        r"(is |are |was |gets? |got |has been |is being |is then |will be )?tagged\b"
        r"|\btagged (release|version|rc)s?\b"
        r"|\btagged\s+(as\s+|with\s+)?[\"'`]?(v\d|\d+\.\d|:\w)", re.I)),
    ("P6", re.compile(r"\b(in prod(uction)?|on the (live )?fleet|observed live|in the wild)\b", re.I)),
    # BJ, 2026-11-16: no AC or DoD line may need the item to be CLOSED before it can be
    # checked. P1-P6 above are keyed to a merge; P7-P11 cover what #1365's list missed: a
    # line that waits for the close, for time to pass, for a later event, for a live
    # environment, or for someone's later word. The false-positive override and the
    # waiver forms apply to every id.
    # "closed" alone is ordinary code vocabulary (a file handle, a socket), so a close counts
    # only when the item is named or pointed at ("the epic closes", "once it is closed"), or
    # when it is the bare noun at a clause end ("filed on close", "after close,").
    ("P7", re.compile(
        r"\b(after|once|when|upon|following)\s+((the|this|that|its)\s+)?"
        r"(issue|epic|plan|story|item|ticket|pr|mr)\s+(is\s+|has\s+been\s+|gets\s+)?"
        r"clos(e|es|ed|ing|ure)\b"
        r"|\b(after|once|when|upon)\s+(it|this|that)\s+(is\s+|has\s+been\s+|gets\s+)?clos(e|es|ed)\b"
        r"|\b(after|upon)\s+clos(e|ure)\b(?!\s*\()"
        r"|\b(on|at)\s+clos(e|ure)\b(?=\s*([.,;:)]|$))"
        r"|\b(this|the|that)\s+(issue|epic|plan|story|ticket)\s+(is|gets|was)\s+(then\s+)?closed\b"
        r"|\b(after|once|when|upon)\s+(the\s+|this\s+|a\s+|its\s+)?"
        r"(roll-?out|launch|go-?live|cut-?over|promotion|shipping|sign-?off|hand-?off)\b", re.I)),
    # A span of days alone is a TTL or a retention value; it is a wait only beside a word that
    # says something must hold or happen over it ("no regressions for one week", "runs clean
    # within 3 days"), so the span needs that context.
    ("P8", re.compile(
        r"\b(no|zero|without|stable|clean|green|healthy|passing|passes)\b[^.;]{0,60}?\b(for|over|within|across)\s+(the\s+next\s+|the\s+following\s+)?"
        r"(a|an|one|two|three|four|five|six|seven|\d+)\s+(business\s+)?(days?|weeks?|months?|sprints?|nights?)\b"
        r"|\b(a|one|two|three|\d+)\s+(days?|weeks?|months?|sprints?)\s+(after|later|of\s+(clean|stable|soak|monitoring|uptime|no|green))\b"
        r"|\b(soaks?|soaked|soak[- ]test(ed|ing)?|overnight|tomorrow|next\s+(day|week|month|sprint))\b", re.I)),
    ("P9", re.compile(
        r"\bnext\s+(\./)?(install(ation)?|deploy(ment)?|roll-?out|campaign|nightly|cycle)\b", re.I)),
    ("P10", re.compile(
        r"\b(on|in|at)\s+(the\s+)?(aws-(test|prod|dev)|the\s+field)\b"
        r"|\b(on|in|at)\s+(the\s+)?staging\b(?!\s+(fixtures?|dir\w*|folders?|files?|areas?|buffers?|tables?|config\w*))"
        r"|\blive\s+(server|site|fleet|system|environment|deployment)\b"
        r"|\b(first|next)\s+real\b"
        r"|\b(is|are|was|gets|get|then|been)\s+(rolled\s+out|re-?pinned|promoted)\b"
        r"|\b(operator|ops|admin|deployer|sre|someone|mother)\s+(re-?pins?|rolls?\s+(it\s+|this\s+|that\s+|the\s+\w+\s+)?out)\b", re.I)),
    ("P11", re.compile(
        r"\bobserved\s+(working|running|in|on|to|over|for)\b"
        r"|\bno\s+(regressions?|incidents?|complaints?|alerts?|errors?|reports?)\s+(are\s+|is\s+)?"
        r"(reported|seen|filed|raised|logged|observed)\b"
        r"|\b(customers?|stakeholders?|clients?)\s+(signs?\s+off|accepts?|approves?|confirms?)\b"
        r"|\bmonitor(ed|ing)?\s+(for|over)\b", re.I)),
]

# #1556: the devspec template writes "the live run is recorded on <issue> after the merge
# (record-only; it does not hold the merge)". That clause is evidence bookkeeping, not a
# criterion, so P1 and P2 must not read it. The exemption is as narrow as it can be: only a
# P1 or P2 trigger phrase DIRECTLY followed by a `(record-only` marker is removed, and
# nothing else. The parenthetical's own words stay in the text, so a criterion hidden inside
# it ("(record-only; CI is green on main)") is still linted. Every other id still reads the
# whole line, and a line that used the exemption is listed as `[record-only]`.
RECORD_ONLY = re.compile(
    r"(?:" + POST_MERGE[0][1].pattern + r"|" + POST_MERGE[1][1].pattern + r")\s*\(record-only\b",
    re.I)

# BJ, 2026-11-16: the lint reads more than checkboxes. A list item or table row under an
# acceptance-criteria or definition-of-done heading, or under a bold DoD/AC label, is a
# criterion too, and a numbered or bulleted DoD is as easy to write as a box.
# The phrase must END the heading (a trailing parenthetical or dash note is fine), so that
# "Why the DoD changed" is prose about the section and not the section.
CRIT_HEAD = re.compile(
    r"^#{2,4}\s+.*\b(acceptance criteria|definition of done|dod|done when|success criteria|exit criteria)"
    r"(\s*[(\[:\u2014-].*)?\s*$", re.I)
CRIT_LABEL = re.compile(
    r"^\s*\*\*(acceptance criteria|ac|definition of done|dod|done when|success criteria|exit criteria)\s*:?\*\*\s*:?\s*$",
    re.I)
ANY_HEAD = re.compile(r"^#{1,6}\s")
BOLD_ONLY = re.compile(r"^\s*\*\*[^*]+\*\*\s*:?\s*$")
LIST_ITEM = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+(?!\[[ xX]\])(\S.*)$")
CHECKBOX_LINE = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]")
TABLE_ROW = re.compile(r"^\s*\|(.+)\|\s*$")
TABLE_RULE = re.compile(r"^\s*\|[\s:|-]+\|\s*$")


def waiver(text):
    m = WAIVER.search(text)
    if not m:
        return None
    try:
        day = datetime.date.fromisoformat(m.group(1))
    except ValueError:
        return None
    if day > datetime.datetime.now(datetime.timezone.utc).date():
        return None  # a waiver is one already obtained, never a future one
    return m.group(1), m.group(3)


def boxes(body):
    """Yield (line_no, checked, text, in_ac) for every checkbox outside a fence."""
    fence = None
    in_ac = False
    for n, line in enumerate(body.splitlines(), 1):
        f = FENCE.match(line)
        if fence:
            # CommonMark: the same character, at least as long, and nothing after it.
            if f and f.group(1)[0] == fence[0] and len(f.group(1)) >= len(fence) and not f.group(2).strip():
                fence = None
            continue
        if f:
            fence = f.group(1)
            continue
        if H2.match(line):
            in_ac = bool(AC_H2.match(line))
            continue
        m = CHECKBOX.match(line)
        if m:
            yield n, m.group(1) != " ", m.group(2), in_ac


def criteria_items(body):
    """Yield (line_no, text) for every NON-checkbox list item and table row that sits under
    an AC/DoD heading or a bold AC/DoD label, outside a fence. Checkboxes are `boxes()`'s."""
    fence = None
    in_crit = False
    lines = body.splitlines()
    cb_indent = None
    for n, line in enumerate(lines, 1):
        f = FENCE.match(line)
        if fence:
            if f and f.group(1)[0] == fence[0] and len(f.group(1)) >= len(fence) and not f.group(2).strip():
                fence = None
            continue
        if f:
            fence = f.group(1)
            continue
        if ANY_HEAD.match(line):
            in_crit = bool(CRIT_HEAD.match(line))
            cb_indent = None  # a new section starts clean
            continue
        if CRIT_LABEL.match(line):
            in_crit = True
            cb_indent = None
            continue
        if BOLD_ONLY.match(line):
            in_crit = False  # another bold label ends a bold-label section
            cb_indent = None
            continue
        if not in_crit:
            continue
        # A list item nested under a checkbox is that box's evidence or note (the box is
        # graded on its own), never a criterion: "- [x] X" then "  - *Evidence:* ...".
        expanded = line.expandtabs(4)
        indent = len(expanded) - len(expanded.lstrip(" "))
        if line.strip():
            if cb_indent is not None and indent <= cb_indent:
                cb_indent = None
            if CHECKBOX_LINE.match(line):
                cb_indent = indent
                continue
        m = LIST_ITEM.match(line)
        if m:
            if cb_indent is not None and indent > cb_indent:
                continue
            yield n, m.group(1)
            continue
        t = TABLE_ROW.match(line)
        if t and not TABLE_RULE.match(line):
            if n < len(lines) and TABLE_RULE.match(lines[n]):
                continue  # the header row (the rule line follows it) names columns, not criteria
            yield n, t.group(1).strip()


def lint_line(ref, n, text, out):
    """Lint one criterion. Appends its output lines to `out`; returns 1 for a post-merge
    criterion, else 0."""
    stripped, spans = RECORD_ONLY.subn(" (", text)
    if spans:
        out.append(f"  [record-only] {ref}:{n} {text}")
    hit = next((pid for pid, rx in POST_MERGE if rx.search(stripped)), None)
    if hit and OVERRIDE.search(text):
        out.append(f"  [override] {ref}:{n} {text}")
    elif hit:
        out.append(f"  [post-merge] {ref}:{n} {hit}: {text}")
        return 1
    return 0


def grade(ref, body, mode, lint):
    """mode: section | all | none (lint only). Returns (worst exit code, output lines)."""
    total = checked = waived = unchecked = post = 0
    out, code = [], 0
    for n, is_checked, text, in_ac in boxes(body):
        w = waiver(text)
        graded = mode == "all" or (mode == "section" and in_ac)
        if mode == "none":  # lint: count every box, grade none of them
            total += 1
            waived += bool(w)
            checked += bool(is_checked and not w)
            unchecked += bool(not is_checked and not w)
        elif graded:
            total += 1
            if w:
                waived += 1
                out.append(f"  [waived] {ref}:{n} BJ {w[0]} {w[1]}")
            elif is_checked:
                checked += 1
            else:
                unchecked += 1
                out.append(f"  [unchecked] {ref}:{n} {text}")
                code = max(code, 1)
        if lint and not w:
            if lint_line(ref, n, text, out):
                post += 1
                code = 2
        elif lint and w and not graded:
            # Every waiver reaches the output, graded box or not (a graded one is listed
            # above): the script checks its form only, so BJ must see each one.
            out.append(f"  [waived] {ref}:{n} BJ {w[0]} {w[1]}")
    if lint:
        # Non-checkbox criteria: only the lint reads them (they carry no tick to grade).
        for n, text in criteria_items(body):
            if waiver(text):
                out.append(f"  [waived] {ref}:{n} BJ {waiver(text)[0]} {waiver(text)[1]}")
                continue
            if lint_line(ref, n, text, out):
                post += 1
                code = 2
    if mode == "section" and total == 0:
        out.append(f"  [no-ac] {ref} no AC checkbox under ## Acceptance Criteria")
        code = max(code, 1)
    pm = str(post) if lint else "-"
    head = f"ac-gate: {ref} | boxes={total} checked={checked} waived={waived} unchecked={unchecked} post-merge={pm}"
    return code, [head] + out


def split_ref(slug, issue_ref):
    """ISSUE_N as `<n>` (this repository) or `<path>#<n>`. Returns (path, n)."""
    path, _, n = issue_ref.rpartition("#")
    return (path or slug), int(n)


# The gate grades what the merge will close: the PR/MR body and every closing issue (#1397,
# #1407; design fork resolved by babelfish 2026-10-31, option A). What the merge closes is
# the platform's closing list plus every closing reference in the body, because the
# post-merge rule closes each `Closes #N` in the description (ruling A generalized by
# babelfish 2026-10-31: every body closing reference is graded). ISSUE_N, the issue the
# branch names, is graded when it is in that set, or when the set is empty. Otherwise it is
# reported `[info]` and left alone: an issue the merge doesn't close isn't claimed done, and
# grading it (an epic, a same-numbered local issue) only produced false blocks.
def not_closed(ref):
    return f"ac-gate: [info] {ref} is not among the closing issues; not graded"


# GitHub links only a reference with its own keyword (`Closes #5, #6` links #5 alone), and
# GitLab's list can lag the description, so the body is read for every keyword form. With
# ISSUE_N no longer a backstop, a form either platform honours that this misses closes
# unchecked, so the pattern is a SUPERSET of both (babelfish 2026-10-31): over-matching
# costs only a false block. Keywords: GitHub's close/fix/resolve forms and GitLab's -ing
# forms and implement(s|ed|ing). Items: `#n`, `GH-n`, `name#n` (origin's namespace),
# `<path>#<n>`, or an issue or work-item URL (any `?query` or `#fragment` tail), each
# optionally after `issue`/`issues` and inside markdown wrapping (`[#9](url)`, `<url>`,
# code spans, emphasis). Lists: commas, `and`, `, and`, or whitespace alone.
KW = r"(?:clos(?:e[sd]?|ing)|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|implement(?:s|ed|ing)?)"
URL = (r"https?://[A-Za-z0-9.-]+(?::[0-9]+)?/[A-Za-z0-9._/-]+?(?:/-)?/(?:issues|work_items)/[0-9]+"
       r"/?(?:[?#][^\s,)>\]`*_]*)?")
REF = r"(?:[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*)?#[0-9]+|GH-[0-9]+"
# No two adjacent stars share characters, so a long run of `*`/`_` can't be split every
# way before failing. PRE's `_` delimits its runs and is capped at three, which fits
# `__**x**__`: REF's path may also start with `_`, and an uncapped run split between
# the two is quadratic. An emphasis run after the keyword's colon must end in whitespace
# before PRE begins.
PRE = r"[\[<`*(]*(?:_[\[<`*(]*){0,3}"
POST = r"(?:\]\([^\s)]*\))?[\]>`*_)]*"
ITEM = rf"{PRE}(?:issues?\s+)?(?:{URL}|{REF}){POST}"
SEP = r"(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s+)"
CLOSES_RE = re.compile(rf"\b{KW}\b[*_`]*(?::(?:[*_`]+\s+|\s*)|\s+)({ITEM}(?:{SEP}{ITEM})*)", re.I)
# The URL branch swallows its own tail, so `issues/9#10` is not also read as `#10`.
ITEM_RE = re.compile(
    r"https?://(?P<host>[A-Za-z0-9.-]+)(?::[0-9]+)?/(?P<upath>[A-Za-z0-9._/-]+?)(?:/-)?/(?:issues|work_items)/(?P<un>[0-9]+)"
    r"/?(?:[?#][^\s,)>\]`*_]*)?"
    r"|(?P<rpath>[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*)?#(?P<rn>[0-9]+)|GH-(?P<gn>[0-9]+)", re.I)


def body_refs(body, slug, host):
    """Every `(path, n)` the body names in a closing-keyword reference, in order, resolved
    against origin. Code spans, fences and HTML comments are read too, on purpose: the
    `## Squash commit` block is plain text inside a fence, and the platform closes from
    commit messages. A URL on another host can't be graded with origin's token: exit 4.
    An ssh alias host in origin (`github.com-work`) reads every URL as foreign: set
    PRECHECK_HOST."""
    out = []
    for m in CLOSES_RE.finditer(body):
        for i in ITEM_RE.finditer(m.group(1)):
            if i["un"]:
                if i["host"].lower() != host.lower():
                    raise ValueError(f"the body closes {i[0]}, on a host other than origin's ({host})")
                out.append((i["upath"], int(i["un"])))
                continue
            if i["gn"]:
                out.append((slug, int(i["gn"])))
                continue
            rp = i["rpath"] or ""
            if not rp.strip("_.") or rp.lower() in ("issue", "issues"):
                rp = ""  # emphasis (`_#9_`) or the word itself (`issue#9`), not a repository
            if "/" in rp:
                out.append((rp, int(i["rn"])))
            elif rp:
                out.append((f"{slug.rsplit('/', 1)[0]}/{rp}", int(i["rn"])))  # a sibling
            else:
                out.append((slug, int(i["rn"])))
    return out


# A closing list as long as the page it came on may have more on the next page, and an
# issue there would go ungraded. Fail closed rather than guess.
PAGE = 100


def finish(slug, head, body, canon, entries, issue_ref):
    """The plan, (items, fetch, info), from the platform's closing `entries` ((keys, label,
    body) each) and the body's closing references. `fetch` is what the shell must read, in
    order: (label, path, n, why), why "body" (a reference the platform didn't link) or
    "issue" (ISSUE_N, when nothing closes at all)."""
    path, n = split_ref(slug, issue_ref)
    items = [head] + [(label, b, "section") for _, label, b in entries]
    keys = set().union(*(k for k, _, _ in entries))
    fetch, named = [], False
    for p, num in body_refs(body, slug, os.environ.get("ACGATE_HOST", "")):
        if any(seg in (".", "..") for seg in p.split("/")):
            raise ValueError(f"the body names {p}#{num}, which is not a repository path")
        named = True
        if canon(p, num) == canon(slug, num):
            p = slug  # this repository under any of its names: read it by origin's
        if canon(p, num) not in keys:
            keys.add(canon(p, num))
            fetch.append((f"{p}#{num}", p, num, "body"))
    info = []
    if not entries and not named:
        fetch.append((f"{path}#{n}", path, n, "issue"))
    elif canon(path, n) not in keys:
        info.append(not_closed(f"{path}#{n}"))
    return items, fetch, info


def gh_plan(slug, pr_path, issue_ref):
    pr = json.load(open(pr_path))
    repo_node = (pr.get("data") or {}).get("repository") or {}
    node = repo_node.get("pullRequest")
    if not isinstance(node, dict):
        raise ValueError("the PR is not in the GraphQL answer")
    # After a rename, origin's slug and the repository's own name differ; both name it.
    own = (repo_node.get("nameWithOwner") or slug).lower()

    def canon(p, num):
        p = p.lower()
        return f"{own if p == slug.lower() else p}#{num}"

    conn = node["closingIssuesReferences"]
    closing = conn["nodes"]
    if conn.get("totalCount", len(closing)) > len(closing):
        raise ValueError(f"the PR closes {conn['totalCount']} issues, more than one page holds")
    entries, seen = [], set()
    for c in closing:
        repo = c["repository"]["nameWithOwner"]
        key = canon(repo, c["number"])
        if key not in seen:
            seen.add(key)
            entries.append(({key}, f"{repo}#{c['number']}", c.get("body") or ""))
    body = node.get("body") or ""
    return finish(slug, (f"PR {slug}#{pr_number}", body, "all"), body, canon, entries, issue_ref)


def gl_plan(slug, mr_path, closes_path, issue_ref):
    mr = json.load(open(mr_path))
    closes = json.load(open(closes_path))
    if not isinstance(mr, dict) or "iid" not in mr:
        raise ValueError("the MR is not in the answer")
    if not isinstance(closes, list):
        raise ValueError("closes_issues is not a list")
    if len(closes) >= PAGE:
        raise ValueError(f"the MR closes {len(closes)} issues, a full page; there may be more")
    pid = mr.get("project_id")
    body = mr.get("description") or ""
    entries, seen = [], set()
    for c in closes:
        key = (c.get("project_id"), int(c["iid"]))
        if key in seen:
            continue
        seen.add(key)
        # Each closing issue is its own project's, keyed by project_id, never resolved in
        # the MR's project (#1407). Its full reference names it when GitLab gives one.
        full = (c.get("references") or {}).get("full")
        if full:
            ref = full
        elif c.get("project_id") == pid:
            ref = f"{slug}#{c['iid']}"
        else:
            # No path to name it by, so a `<path>#<n>` ISSUE_N can't match it and reads as an
            # [info] line. GitLab's closes_issues carries references.full, so this is a fallback.
            ref = f"project {c.get('project_id')}#{c['iid']}"
        keys = {ref.lower()}
        if c.get("project_id") == pid:
            keys.add(f"{slug}#{c['iid']}".lower())
        entries.append((keys, ref, c.get("description") or ""))
    return finish(slug, (f"MR {slug}!{pr_number}", body, "all"), body,
                  lambda p, num: f"{p.lower()}#{num}", entries, issue_ref)


def plan(platform, slug, files, issue_ref):
    if platform == "github":
        return gh_plan(slug, files[0], issue_ref)
    return gl_plan(slug, files[0], files[1], issue_ref)


def bodies(platform, slug, files, fetch_dir, issue_ref):
    """Grade input: the plan's items plus each answer the shell read for its fetch list."""
    items, fetch, info = plan(platform, slug, files, issue_ref)
    field = ("number", "body") if platform == "github" else ("iid", "description")
    for i, (label, _, _, why) in enumerate(fetch):
        issue = json.load(open(f"{fetch_dir}/{i}.json"))
        if not isinstance(issue, dict) or field[0] not in issue:
            raise ValueError(f"issue {label} is not in the answer")
        # GitHub answers a PR's number as an issue, and no keyword closes a PR. ISSUE_N as a
        # PR is still graded (and fails [no-ac]): the fallback must never pass on the body alone.
        if why == "body" and "pull_request" in issue:
            info.append(f"ac-gate: [info] {label} is a pull request, not an issue; not graded")
            continue
        items.append((label, issue.get(field[1]) or "", "section"))
    return items, info


cmd = sys.argv[1]
items, info, lint = [], [], True
if cmd == "lint":
    items = [(p, open(p).read(), "none") for p in sys.argv[2:]]
elif cmd == "boxes":
    label, path, mode = sys.argv[2], sys.argv[3], sys.argv[4]
    items, lint = [(label, open(path).read(), mode)], False
elif cmd in ("need", "pr"):
    # need: print the fetch list, one `<path>\t<n>\t<why>\t<label>` line each, so the shell
    # reads every issue (or fails, exit 4) before grading. pr: grade, with those answers.
    platform, slug, pr_number, issue_n, fetch_dir, *files = sys.argv[2:]
    try:
        if cmd == "need":
            for label, p, num, why in plan(platform, slug, files, issue_n)[1]:
                print(f"{p}\t{num}\t{why}\t{label}")
            sys.exit(0)
        items, info = bodies(platform, slug, files, fetch_dir, issue_n)
    except (ValueError, KeyError, TypeError, AttributeError, OSError, json.JSONDecodeError) as e:
        print(f"ac-gate: cannot read the PR/MR and its issues: {e}", file=sys.stderr)
        print("VERDICT: FAIL")
        sys.exit(4)

worst = 0
for ref, body, mode in items:
    code, lines = grade(ref, body, mode, lint)
    worst = max(worst, code)
    print("\n".join(lines))
for line in info:
    print(line)  # stdout, beside the ac-gate: lines, so /precheck's checklist carries it
print("VERDICT: PASS" if worst == 0 else "VERDICT: FAIL")
sys.exit(worst)
PYEOF
)

cmd="${1:-}"
case "$cmd" in
lint)
	(($# >= 2)) || usage
	for f in "${@:2}"; do
		[[ -f "$f" ]] || {
			echo "no such file: $f" >&2
			exit 3
		}
	done
	exec python3 -c "$PY" lint "${@:2}"
	;;
boxes)
	(($# == 3 || $# == 4 || $# == 5)) || usage
	label="$2" file="$3" mode=section
	[[ -f "$file" ]] || {
		echo "no such file: $file" >&2
		exit 3
	}
	case "${4:-}" in
	"") ;;
	--all) mode=all ;;
	--section)
		[[ "${5:-}" == "Acceptance Criteria" ]] || usage
		;;
	*) usage ;;
	esac
	exec python3 -c "$PY" boxes "$label" "$file" "$mode"
	;;
pr) ;;
*) usage ;;
esac

# --- pr <repo_root> <PR_NUMBER> <ISSUE_N> -----------------------------------------------
(($# == 4)) || usage
repo="$2" pr_n="$3" issue_n="$4"
[[ "$pr_n" =~ ^[0-9]+$ && "$issue_n" =~ ^([A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)+#)?[0-9]+$ ]] || usage
# ISSUE_N as `<path>#<n>` names another repository's issue; a bare `<n>` is origin's.
issue_path=""
[[ "$issue_n" == *#* ]] && issue_path="${issue_n%#*}"
# A `.` or `..` segment would walk the API path out of the repository it names.
[[ "/$issue_path/" =~ /\.\.?/ ]] && usage

fetch_fail() {
	echo "precheck-ac-gate: ${platform:-?} API call failed: $*" >&2
	echo "VERDICT: FAIL"
	exit 4
}

# Same resolution as precheck-status.sh: origin, never the CLI's own repo resolution.
url="$(git -C "$repo" remote get-url origin 2>/dev/null)" || {
	echo "no origin remote in $repo" >&2
	exit 3
}
host="${PRECHECK_HOST:-$(printf '%s' "$url" | sed -E 's#^[a-z+]+://##; s#^[^@/]*@##; s#[:/].*$##')}"
slug="$(printf '%s' "$url" | sed -E 's#^[a-z+]+://[^/]+/##; s#^[^@/]*@[^:/]+[:/]##; s#\.git$##; s#/$##')"
platform="${PRECHECK_PLATFORM:-}"
if [[ -z "$platform" ]]; then
	case "$host" in
	*github*) platform=github ;;
	*gitlab*) platform=gitlab ;;
	*)
		echo "cannot tell the platform from origin host '$host'; set PRECHECK_PLATFORM" >&2
		exit 3
		;;
	esac
fi
[[ "$platform" == gitlab && -z "$host" ]] && host=gitlab.com
export ACGATE_HOST="$host" # the grader refuses a closing URL on any other host
enc="$(printf '%s' "$slug" | jq -sRr @uri)"

# glab exits 0 on an HTTP error and prints the error body (precheck-status.sh gl_api).
gl_api() {
	local out
	out="$(glab api --hostname "$host" "$@" </dev/null 2>/dev/null)" || return 1
	if printf '%s' "$out" | jq -e 'type == "object" and (has("message") or has("error"))
		and ([has("id", "iid", "web_url", "sha", "name", "path")] | any | not)' >/dev/null 2>&1; then
		return 1
	fi
	printf '%s' "$out"
}

tmp="$(mktemp -d)" || exit 4
trap 'rm -rf "$tmp"' EXIT

mkdir "$tmp/f" || exit 4

# Read every issue the plan names besides the platform's closing list: each closing
# reference in the body the platform didn't link, and ISSUE_N when nothing closes at all
# (#1397, #1407). Any unreadable answer is exit 4, never a skipped issue.
fetch_planned() {
	local out i=0 path n why label
	out="$(python3 -c "$PY" need "$platform" "$slug" "$pr_n" "$issue_n" "$tmp/f" "$@")" || {
		[[ "$out" == *"VERDICT: FAIL"* ]] || out="${out:+$out$'\n'}VERDICT: FAIL"
		printf '%s\n' "$out"
		exit 4
	}
	while IFS=$'\t' read -r path n why label; do
		[[ -n "$path" ]] || continue
		if [[ "$platform" == github ]]; then
			gh api "repos/$path/issues/$n" </dev/null >"$tmp/f/$i.json" 2>/dev/null
		else
			gl_api "projects/$(printf '%s' "$path" | jq -sRr @uri)/issues/$n" >"$tmp/f/$i.json"
		fi || {
			[[ "$why" == body ]] && fetch_fail "read issue $label (named in the body; the platform didn't link it)"
			fetch_fail "read issue $label"
		}
		i=$((i + 1))
	done <<<"$out"
}

case "$platform" in
github)
	# shellcheck disable=SC2016 # GraphQL variables, not shell ones
	q='query($o: String!, $n: String!, $num: Int!) { repository(owner: $o, name: $n) { nameWithOwner pullRequest(number: $num) { body closingIssuesReferences(first: 100) { totalCount nodes { number body repository { nameWithOwner } } } } } }'
	gh api graphql -f query="$q" -f o="${slug%%/*}" -f n="${slug#*/}" -F num="$pr_n" </dev/null >"$tmp/pr.json" 2>/dev/null ||
		fetch_fail "read PR #$pr_n"
	fetch_planned "$tmp/pr.json"
	python3 -c "$PY" pr github "$slug" "$pr_n" "$issue_n" "$tmp/f" "$tmp/pr.json"
	;;
gitlab)
	gl_api "projects/$enc/merge_requests/$pr_n" >"$tmp/mr.json" || fetch_fail "read MR !$pr_n"
	gl_api "projects/$enc/merge_requests/$pr_n/closes_issues?per_page=100" >"$tmp/closes.json" ||
		fetch_fail "read the issues MR !$pr_n closes"
	# A same-numbered local issue is not the closing one (#1407): the plan says what to read.
	fetch_planned "$tmp/mr.json" "$tmp/closes.json"
	python3 -c "$PY" pr gitlab "$slug" "$pr_n" "$issue_n" "$tmp/f" "$tmp/mr.json" "$tmp/closes.json"
	;;
*)
	echo "unknown PRECHECK_PLATFORM '$platform'" >&2
	exit 3
	;;
esac
