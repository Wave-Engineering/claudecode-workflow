# Harness for the S4 safeguards assessment

The scripts behind [safeguards-loaded.md](../safeguards-loaded.md). They are kept as the
record of what was run. The kit does not install or test them.

| Script | What it does | How it was run |
|---|---|---|
| `marker-test.sh` | What the `kit-hooks-alive` marker does and does not show, each case in a throwaway `HOME` | `marker-test.sh <repo> <work dir>`, at `dbefe3e` |
| `states.sh` | Five push-gate states and the detector check on Codex: records trust in a throwaway client config, reads the hook listing, changes the state, reads it again, then dispatches one push with no trust bypass | `states.sh <S3 work dir> <repo>` |
| `install-check.sh` | What `./install --check` reports for five states of the push gate | `install-check.sh <repo> <work dir>`; it exports `9ef637b` itself |

Both work directories must be under `/tmp`. Run `states.sh` from a copy under `/tmp` too.

**`states.sh` needs S3's setup** ([s3-trial](../s3-trial/README.md#setup)): the S3 work
directory with `export/`, `home-pristine/` and a copy of the S3 harness (`box/`). It takes
the sandbox and `rpc.py` from the repository's `s3-trial/`, and it has that harness's
requirements.

**What each run should show** is in the assessment's tables. `states.sh` prints a time for
the marker, which differs on every run.

**Before any run, record the real files** with
[`../s3-trial/real-home-hashes.sh`](../s3-trial/real-home-hashes.sh), and compare
afterwards.

## What is not preserved

- The one-hook listing probe that showed the fields of a `hooks/list` entry, and the search
  of the client's protocol schema.
- Reading the matched lines of `codex exec` output. `states.sh` prints only their count.
- Reading the "removed", "changed" and "missing" outputs in full, counting the stream-fd
  lines in each case, and comparing them with S3's `untrusted-main-push` output. Comparing
  each hook's hash across the listings.
- The first run of `states.sh`, before it re-pointed the links under `.local/bin`.
- The version of `states.sh` that wrote trust records after the state change. It is in the
  history at `b8ffb31`.
- The search for credential file names.

Case output is not kept: it holds machine paths and session ids.
