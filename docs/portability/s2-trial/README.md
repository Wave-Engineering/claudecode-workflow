# Harness for the S2 secrets assessment

The scripts behind [secrets.md](../secrets.md). They are kept as the record of what was
run. The kit does not install or test them.

| Script | What it does | How it is run |
|---|---|---|
| `secret-paths.sh` | Builds a scratch repository and local bare remote for each case, with one clean commit already pushed. Registers either the kit's two secret hooks on Codex, or two prototype hooks that Git runs. Has a Codex session against a local stand-in run the case's commands. For each command's result it reports a refusal, the exit code where the client gave one, and whether a token appears in what the model was given. It then reports whether local `HEAD` moved, the remote's refs, whether any object or ref name on the remote holds a token, and which hooks started. | `secret-paths.sh <empty work dir under /tmp> <repo>` |
| `scanner-controls.sh` | For each section C case, runs `gitleaks` on its own over the history, with and without `-m` and `--text`, and over the raw objects and ref names, with and without the inline allow comment honored. A `history` row is the control: the history scans must find its token, and the raw scans must find nothing on its remote. A scan that cannot show it ran reads `ERR`. | `scanner-controls.sh <the same work dir>`, afterwards |

**The prototype hooks are trial props,** written into the work directory by the script. They
are not a proposed implementation.

**The tokens are made up** by the script, a new one each time, in the shape of one kind of
GitHub token. Do not put a real secret in this harness.

**It needs** what [S3's harness](../s3-trial/README.md#setup) needs for its sandbox:
`bwrap`, `python3`, `node` and the `codex` binary, plus `gitleaks` and `jq`. It uses
`s3-trial/boxed.sh` and `s3-trial/box/mock.py` from the repository. It needs no installed
kit. A full run took five to six minutes.

**Before any run, record the real files** with
[`../s3-trial/real-home-hashes.sh`](../s3-trial/real-home-hashes.sh), and compare
afterwards.

**What each run should show** is in the assessment's tables. A run exits 0 whatever the
cases show: read the report.

**It sets `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` to `/dev/null`** for its own Git
commands, and the sandbox has its own empty home. It skips two kinds of client `error` item
by name: the stand-in model's metadata, and the notice for the hook trust bypass.

## What is not preserved

Nine runs were made. The last two are the ones reported.

| Runs | What was wrong or missing |
|---|---|
| 1 | Stopped partway: the harness's own setup commits ran the prototype's `pre-commit` hook, which refused them |
| 2 and 3 | Stopped partway: the harness's `git tag` picked up the user's global Git settings. **The two also disagreed with each other:** see below. |
| 4 and 5 | Everything except section C and the two-line `git add` case. Their results match the same cases in the last two. |
| 6 and 7 | All but the two-line case, and **no record of which hooks started.** Section C expects the token to get through, which would also happen with no hook loaded. Their results match the same cases in the last two. |
| 8 and 9 | Reported |

**The bug that made runs 2 and 3 disagree.** The effect check was
`git log --all -p | grep -q …` under `pipefail`. When `grep` matched early it closed the
pipe, `git log` failed, and the script reported that **no** token was on the remote when one
was. It now writes to a file first. It also reads every object and ref name instead of
`git log -p`, which would have missed most of section C.

The first version of `scanner-controls.sh` ran its history scans on the bare remotes, where
Git ignores `.gitattributes`. It reported the `-diff` case as found by a plain history scan.
The second judged each scan by its exit code alone, so a scan that failed could have read
as "no", and it had no row in which a plain history scan found anything. The version here
fixes both. It was run on the repositories of runs 8 and 9, and once with a `gitleaks` that
always fails, where every cell read `ERR`.

The pre-merge review also found the harness building each case's command list one line at
a time, which would have split a two-line command in two. No earlier case had one.

Also not preserved: the runs of the filename gate alone with made-up hook input, which the
script here does not make; the diff of the installed `git-detect.sh` against `main`, the read of the
repository's GitHub settings, and the fetch of GitHub's two documentation pages.

Case output is not kept: it holds machine paths and session ids.
