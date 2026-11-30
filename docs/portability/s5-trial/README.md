# Harness for the S5 rules assessment

The script behind [rules-at-start.md](../rules-at-start.md). It is kept as the record of
what was run. The kit does not install or test it.

| Script | What it does | How it is run |
|---|---|---|
| `rules-states.sh` | Writes instruction files with a marker as first and last line, runs a Codex session against a local stand-in, and for some cases forces a compaction or resumes the session. For each model request it reports the markers, the number of earlier tool results it holds, and, for each instruction file written, whether its exact text is in the request, only a leading part of it (with the length), or none. A leading part counts only if it includes the file's whole first line. It also prints the client's `error` items and stderr. | `rules-states.sh <work dir under /tmp> <repo>` |

**It needs** what [S3's harness](../s3-trial/README.md#setup) needs for its sandbox:
`bwrap`, `python3`, `node` and the `codex` binary. It uses `s3-trial/boxed.sh` and
`s3-trial/box/mock.py` from the repository. It needs no installed kit.

**Before any run, record the real files** with
[`../s3-trial/real-home-hashes.sh`](../s3-trial/real-home-hashes.sh), and compare
afterwards.

**Which session is resumed.** The compaction step starts a new session, and a resume takes
the newest one. So the reset cases run start, resume, compaction, then resume again: the
first resume continues the start session and the second the compaction session. The report
names the earlier step whose thread id each resume has.

**What each run should show** is in the assessment's table.

**It prints the client's warnings whole.** S3's rules script counted lines that matched
chosen words, and missed the message about a cut. The report here skips three things by
name: the `error` item about the stand-in model's metadata, and two stderr notices (PATH
aliases, reading stdin).

## What is not preserved

- Seven earlier runs. The first counted matching lines of client output and lacked the
  three settings cases; the next two compared markers only. The two after those compared
  exact text but reported another file's shared first five characters as a partial match.
  The last two resumed only the compaction session in the reset cases.
- Reading the recorded requests for the two notices on resume, and for the shape of the
  request after compaction.
- Rereading S3's saved output, which showed that its claim about the cut was false.
- Finding the two setting names in the client binary.
- The search for credential file names.

Case output is not kept: it holds machine paths and session ids.
