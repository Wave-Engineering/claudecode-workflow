# Harness for the S6 work tracking assessment

The scripts behind [work-tracking.md](../work-tracking.md). They are kept as the record of
what was run. The kit does not install or test them.

Each script takes the same arguments: `<work dir under /tmp> <repo>`.

| Script | What it does |
|---|---|
| `server-env.sh` | Registers the server in an empty client home. Reports the environment variable **names** and directory its process gets, and the tools offered in the first model request. |
| `ibm-calls.sh` | Calls `ibm` for a good branch, three wrong ones and a closed issue, then with a token variable named in `env_vars`, then with no bypass flag |
| `approvals-cwd.sh` | Tries the approval settings with no bypass flag and the `enabled_tools` allowlist with and without it, then calls `ibm` with the work in a second worktree. Reports how many SDLC tools the first request offered. |
| `create-steps.sh` | Calls `branch_create`, `work_item` and `pr_create` for a passing and a failing case each, then `branch_create` and `pr_create` with the work in a second worktree. Reads each checkout's branch before and after. |
| `server-startup.sh` | Delays the server's start, or breaks it, with and without `required = true`. A zero-delay case checks the wrapper itself. From `24dd01e` through `f85bcd1` the committed script was broken (a space lost after the run); the assessment says what was rerun. |
| `make-mock.py` | Makes this harness's stand-in model from [S3's](../s3-trial/box/mock.py), so that a plan step can ask for a tool of the server |

**They need** what [S3's harness](../s3-trial/README.md#setup) needs for its sandbox:
`bwrap`, `python3`, `node` and the `codex` binary. They also need `jq` and an installed
`~/.local/bin/sdlc-server`, which each script copies into its work directory. They need no
installed kit.

**Before any run, record the real files** with
[`../s3-trial/real-home-hashes.sh`](../s3-trial/real-home-hashes.sh), and compare
afterwards.

**The forge is a stand-in.** Where a script needs one, it writes a `gh` that logs each call
and returns made-up replies. It handles only the calls these cases make.

## What is not preserved

- The first run of the creation cases, made without `required = true`. Its first call met a
  server that had not finished starting. That run is the one occurrence the assessment
  reports, and it led to `server-startup.sh`.
- In that run and the one after, the first stand-in `gh` cut its log line before the PR's
  head; the script now logs the head on its own line.
- Earlier runs of `server-env.sh` and `ibm-calls.sh` under their first names, made without
  `required = true`. The reruns with it gave the same answers.
- An earlier run of `approvals-cwd.sh`, without the allowlist cases and without
  `required = true`. Its approval and worktree cases answered the same.
- Finding the approval setting's name in the client binary.
- The Claude Code call, made by hand in the assessor's session with a temporary worktree,
  and the look at that session's server processes.

Case output is not kept: it holds machine paths and ids.
