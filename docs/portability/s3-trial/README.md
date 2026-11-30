# Harness for the S3 install assessment

The scripts behind [install.md](../install.md). They are kept as the record of what was run.
The kit does not install or test them.

## Setup

Needs `bwrap`, `jq`, `python3` (with `yaml` for `skillcmp.py`), and `node` and the `codex`
binary on `PATH`. The sandbox sees only the Node installation's directory and `/usr`, so
`codex` must be under one of them. That Node directory is mounted read-only, even when it is
under your home; `boxed.sh` refuses to run if it is your whole home or `~/.local`. That
refusal was added after the trial. Run from a **copy under `/tmp`**: `run.sh`, `rpc.py`, `boxed.sh` and `field-test.sh`
refuse a work directory elsewhere, and the scripts write their data beside themselves.

In that copy, create:

| Directory | How |
|---|---|
| `export/` | `git archive 9ef637b`, unpacked |
| `home-pristine/` | `export/install --no-mcps --without-logrotate`, run with `env -i`, `HOME` set to this directory and `PATH=/usr/local/bin:/usr/bin:/bin` |
| `rs/pkg/` | `npm install --before=2026-11-16 --ignore-scripts rulesync@43.8.3` |

**Before any run, record the real files:** `real-home-hashes.sh >real-before.txt`, and
compare afterwards. It reads no credential file.

**`kit=installed`** copies the push gate and `git-detect.sh` from the real
`~/.claude/scripts`, so its results follow whatever is installed on that host. The
assessment records the two hashes it used.

## Scripts

| Script | What it does |
|---|---|
| `boxed.sh` | Runs a command in `bwrap`: no network, `/home` hidden apart from the Node installation, only the work directory writable |
| `box/mock.py` | The stand-in model provider. It issues a scripted list of shell commands. A step starting `TTY:` opens a terminal; `TYPE:` types into it. |
| `box/wrap.sh` | Runs a hook unchanged and records its input, output and exit |
| `box/case.sh` | One dispatch case: a scratch repository with a local bare remote, a `gh` stub, the stand-in, then `codex exec` |
| `run.sh` | Builds a throwaway home for one case, runs it boxed, and prints the hooks run and the remote's refs |
| `cases-main.sh` | Paired push and PR cases, and the untrusted run |
| `cases-more.sh` | The installed gate, the marker, an unreadable push shape, compaction |
| `cases-gaps.sh` | A failing command, typed input, the `SessionStart` substitute, a long hook |
| `cases-stdin.sh`, `cases-tty.sh` | Whether any hook sees typed input, and the settings that stop it |
| `cases-final.sh` | A test that fails, and the real waiter wrapper in front of a stand-in waiter |
| `detector-control.sh` | The end-of-turn detector on a Codex transcript and on the same command in Claude Code's shape. Needs the `inst-main-marker` case first. |
| `rules-test.sh`, `cut-point.py` | Project-level rules at two sizes, and where the cut falls. For the user level, the same padded file stood in for `export/CLAUDE.md` for one run. |
| `skills-test.sh` | Skills loaded and named under each route. It expects the two converter output directories. |
| `loader-test.sh` | Which hook fields the client's loader accepts, and what its trust hash covers |
| `field-test.sh` | Which hook field makes the client's import drop an entry |
| `rpc.py` | Sends requests to `codex app-server` |
| `rulesync-report.sh` | The conversion on a fresh copy, with its output |
| `skillcmp.py` | Compares skill bodies and frontmatter between two trees |
| `local-test.sh` | `./install --local` against a seeded home |
| `inventory-test.sh` | The manifest, the stamp and `--check`; then a search for credential file names |

## What is not preserved

The method asks for a reproducible harness. These steps were run by hand and **cannot be
rerun from here:**

- the full import into `home-c`, and the first `rulesync` conversion;
- the rerun and update tests for both converters;
- the installer's rerun and `--dry-run` runs;
- the text search behind the counts of files naming `~/.claude`;
- the `features list` checks on `unified_exec` and `unified_exec_tty`;
- the searches of the recorded model requests for the post-compaction reminder and for
  the user-level rules after compaction;
- the `--check` runs on a fresh install, before and after rebuilding `dist/`;
- the generation and search of the client's protocol schema for a way to remove an import;
- the runs of `skillcmp.py`, which no script calls.

`skills-test.sh` expects `home-c`, from the full import, and `rs2/home`, the output of a
hand-run `rulesync` conversion. No script here creates either. `rulesync-report.sh` writes
its own copy to `rs3/`.

`cut-point.py` was run by hand on a case's recorded requests; no script calls it.

**A trap in `inventory-test.sh`:** it checks `home-pristine` against `export/`. If another
install ran from `export/` in between, as `local-test.sh` does, `dist/` has been rebuilt
and the two zip applications read as different. That happened in the trial.

The full import was `externalAgentConfig/detect` with `includeHome`, then
`externalAgentConfig/import` of the returned items except `PLUGINS`, both through `rpc.py`.

Case output is not kept: it holds machine paths and session ids.
