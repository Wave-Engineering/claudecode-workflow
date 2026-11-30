# Harness for the S7 review gate assessment

The scripts behind [review-gate.md](../review-gate.md). They are kept as the record of what
was run. The kit does not install or test them.

Each script takes `<work dir under /tmp> <repo>`. `gate-paths.sh` and `asking-reminder.sh`
also take a kit commit, `f9894ef` by default, and run the kit's scripts from an export of
that commit, not from the installed copies.

| Script | What it does |
|---|---|
| `gate-paths.sh` | Tries each way to make a draft PR ready (command line with the ready hook, the kit's `mark-ready`, a direct API call, the SDLC server) with no pass, with a status posted and no review, and with a pass on an older head. Also the tree-ready check, the acceptance-criteria gate, the CI-source script, three of the server's other checks, and what could tie a pass to a session. Reads the stand-in forge afterwards. |
| `fake-gh.sh` | The stand-in forge: a `gh` that keeps a draft flag and each commit status's state and context (not its description), and reads heads from a local bare repository. It gates nothing. |
| `review-command.sh` | What `codex review --base` sends to the model |
| `asking-reminder.sh` | Whether `precheck-asking-detector.sh` blocks a Codex turn that ends by asking to run `/precheck`, with the same sentence in Claude Code's transcript shape as the control |

**They need** what [S3's harness](../s3-trial/README.md#setup) needs for its sandbox:
`bwrap`, `python3`, `node` and the `codex` binary. They also need `jq`, and
`gate-paths.sh` copies an installed `~/.local/bin/sdlc-server` into its work directory.
They use S3's sandbox and stand-in model and
[S6's change to it](../s6-trial/make-mock.py).

**Before any run, record the real files** with
[`../s3-trial/real-home-hashes.sh`](../s3-trial/real-home-hashes.sh), and compare
afterwards.

## What is not preserved

- Three earlier runs of `gate-paths.sh`. The first two had fewer cases, and the third
  tried `branch_guard` with the `target` role and a stand-in that dropped a status's
  context. Cases that did not change answered the same apart from commit ids.
- An earlier run of `asking-reminder.sh` that searched the transcript only after the
  session ended.
- A probe that found which forge calls three of the server's checks make, before the
  stand-in answered them.

Case output is not kept: it holds machine paths and ids.
