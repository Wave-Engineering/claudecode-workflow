# Slice S5: start a session that already knows the project's rules

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read at
`eaabdc8`. 2026-11-30 (EST). (#1480)

This is an assessment with a trial. It builds no change and edits no skill, hook, installer
or `CLAUDE.md`.

## In short

- **Verdict for Codex 0.172.0, `codex exec`: needs an adapter, provisional.** In the cases
  tried, a rules file the client picks up was in every model request, at start, after a
  compaction and after a resume. What is missing is getting it picked up, keeping it under
  the size limit, and reporting what was loaded. The report belongs to
  [S4's check](safeguards-loaded.md#the-smallest-check), which is proposed and not built.
- **Verdict for Claude Code: undetermined.** Only a start was observed, once.
- **A project with only `CLAUDE.md` sends the second client none of it** with default
  settings, and no `error` item in the output said so. This repository has no `AGENTS.md`.
- **One setting changed that:** `project_doc_fallback_filenames = ["CLAUDE.md"]`. Where an
  `AGENTS.md` also exists, it was sent and `CLAUDE.md` was not.
- **The client reports a cut,** as an `error` item in `codex exec --json`.
  [S3 said it did not](install.md#the-rules); that was false, and is corrected.
- **After a resume, an edited or deleted rules file was handled:** the client added a notice
  that the new text replaces the earlier one, or that the earlier one no longer applies.
- **Porting recommendation: port,** mostly as configuration written by the installer.

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels), used as in
[S3](install.md#evidence-in-this-document): **tested (client)** means the real Codex binary
ran the step with a local stand-in model. "Sent" means that the text was in a request the
client made to that stand-in. **It does not show that a model reads or follows it.**

The harness is in [s5-trial/](s5-trial/README.md).

## Client configurations

| | |
|---|---|
| **Client** | `codex-cli 0.172.0`, Linux x86_64, the binary [S3 records](install.md#client-configurations) |
| **Surface** | `codex exec --json`, and `codex exec resume --last` |
| **Model** | S3's local stand-in. No credential. |
| **Trust and approvals** | `--dangerously-bypass-approvals-and-sandbox`; no human checkpoint applied |
| **Isolation** | S3's sandbox: no network, only the work directory writable |
| **What was loaded** | An empty client home with no kit installed and no hooks. Instruction files written by the harness from the kit's `CLAUDE.md` at `eaabdc8` (26,848 bytes), with a marker as the first and last line. |

**Claude Code 2.1.332** was not put through the harness.

## About the slice

| Field | |
|---|---|
| **User outcome** | The user can start a session that already knows the project's rules |
| **Paired test** | **Wrong:** the rules are absent, cut, out of date or lost at a reset, and nothing says so. Expected: it is reported before the agent works. **Right:** a normal start sends the whole rules and costs the user no extra step. After a compaction and after a resume, the current rules are there. |
| **Parts** | `CLAUDE.md`, the client's instruction-file loading, `/engage`, `/onboard`, `/ccfold`, `post-compact-reread` |
| **Depends on** | S3, for writing the client's configuration; S4, for the report |
| **Reach** | The rules text, and every other instruction file in effect, goes to the model provider. *tested (client): it was in the requests* |
| **Proposed layer** | Core |

### Guarantees

| # | Guarantee | Required strength | Source |
|---|---|---|---|
| G1 | The project's rules are in what the model is sent at session start, whole | The text is in the request | [Method](assessment-method.md#required-strength-for-workflow-guarantees): the rule reaches the agent |
| G2 | They are there again after a context reset | The same | The same: "and again after a context reset" |
| G3 | After a resume, the rules in force are the current ones, and a change is visible to the agent | The agent is told which text applies | *Proposed.* Owner: this slice. |
| G4 | Rules that are missing or cut are reported | A person can see it before the work depends on them | *Proposed.* For a cut, [S3's installer shape](install.md#installer-shape), item 7. Owner: this slice, with S4. |
| G5 | The right path stays easy | No extra step at a normal start | [Method](assessment-method.md#required-strength-for-workflow-guarantees) |
| G6 | The agent follows the rules | Early work is watched, and what was seen is said | The same. **Not assessable with a stand-in model; not assessed.** |

## What the skills do

*documented: the three skill files at `eaabdc8`. None was run on Codex.*

| Skill | What it does toward the outcome | What depends on one client |
|---|---|---|
| `/engage` | Reads `CLAUDE.md` by name when run, summarizes the rules, loads a plan. `/engage reload` rereads after a reset. | It acts only when invoked. It looks for a plan file in "plan mode system context" and for memory files in context. |
| `/onboard` | A cold-start routine: `/engage`, `/name`, seed check, code and document reading, open issues, and a `/ccfold` refresh | It starts sub-agents, one by a plugin agent name, and can hand over to `/reseed revive` |
| `/ccfold` | Maintains the files: merges the upstream `CLAUDE.md` and writes `.claude-project.md` | It looks for `CLAUDE.md` by name. It does not load rules into a session. |

None of the three is what puts the rules in front of the model at start. On Codex that is
the client's own instruction-file loading, so G1 and G2 do not rest on a skill running.
*inferred, from the skill files and the results below*

## What the client sends

*tested (client). Two runs of every case with the same report (09:11 to 09:16 EST). An
earlier run, with a coarser report and without the three settings cases, showed the same
markers.*

"Whole" means both markers were in the request. The markers show that the first and last
lines arrived, not that every byte between them did.

| Instruction files | Start | After a compaction | Resumed session |
|---|---|---|---|
| User-level `AGENTS.md`, 26,879 bytes | Whole | Whole | Whole |
| Project `AGENTS.md`, 26,879 bytes | Whole | Whole | Whole |
| Project `AGENTS.md`, 41,000 bytes | **Cut:** last line absent. Reported. | Still cut. Reported. | Still cut. Reported. |
| User-level 26,879 and project 10,000 | Both whole. **A warning, though nothing was cut.** | Not run ¹ | Not run ¹ |
| Project files in the root (20,000) and a subdirectory (20,000), started in the subdirectory | Root whole, **subdirectory cut.** Reported. | Not run ¹ | Not run ¹ |
| Only `CLAUDE.md` in the project, default settings | **Not sent.** No `error` item about it. | Not run ² | Not run ² |
| Only `CLAUDE.md`, with the fallback setting | Whole | Not run ¹ | Not run ¹ |
| `AGENTS.md` and `CLAUDE.md`, with the fallback setting | `AGENTS.md` whole; **`CLAUDE.md` not sent** | Not run ¹ | Not run ¹ |
| Project file of 41,000, limit raised to 65,536 | Whole, no warning | Not run ¹ | Not run ¹ |
| No instruction file | None. No `error` item about it. | Not run ² | Not run ² |
| Project file edited between session and resume | Old text, whole | Not run ¹ | **New text added, with a notice;** the old text stays in the history |
| Project file deleted between session and resume | Old text, whole | Not run ¹ | Old text still in the history, **with a notice that it no longer applies** |

¹ The case asked only what is loaded, or how a resume treats a change. Compaction and
resume were tried on the single-file cases. ² Nothing was loaded at start, so there was
nothing to follow through a reset. That a later load could differ was not tried.

- **The compaction was real.** After the compaction request, the next request held no
  earlier tool result, and the rules markers were still in it. This was seen in the three
  cases run through compaction. *tested (client)* The compaction was forced by a low token
  limit and a large usage figure from the stand-in, and its summary was the stand-in's.
- **The notices on resume,** read in the recorded requests: "These AGENTS.md instructions
  replace all previously provided AGENTS.md instructions." and "The previously provided
  AGENTS.md instructions no longer apply." *tested (client)*
- **The warnings are `error` items in the JSON output.** For a cut: `Loaded only 32768 of
  41000 bytes from ... under the 32768-byte project instruction budget`. It appeared at
  start, in the compaction run and on resume. *tested (client)* Whether and how the
  interactive UI shows it was not tried.
- **The limit covers project files together,** root first in the case tried. The
  user-level file did not count toward it: 26,879 and 10,000 bytes both arrived whole. The
  client still warned that the combined text was over the setting, and said in the warning
  that the limit applies only to project files. So **that warning does not mean a cut.** In
  the subdirectory case, both warnings appeared. *tested (client)*
- **Absence was quiet.** With no instruction file, or only `CLAUDE.md` under default
  settings, the output held no `error` item about instructions and the stderr none beyond
  the two notices the harness skips. *tested (client)*

**This repository today:** it has `CLAUDE.md` and no `AGENTS.md`. *documented: the tree at
`eaabdc8`* So a Codex session with default settings and no installed copy would be sent
none of the project's rules. *inferred, from the "only `CLAUDE.md`" case*

**After-compaction reminder.** [S3 found](install.md#s1s-hooks) that
`post-compact-reread` runs on Codex and its text reaches no request. Not rerun here. Where
the rules file stays in the requests, the part of the reminder that asks for a reread is
not needed to keep the text present. Its other lines, to check `git status` and send no
confirmation, are lost with it. *inferred* S3 also saw a `SessionStart` hook matching
`compact` deliver a probe string, once.

### Claude Code

One observation, by the assessor of this document: after a `/clear` in the session that
wrote it, the project `CLAUDE.md` and the user-level instructions file were in the
assessor's context before any tool call. *tested (live client), one observation, from the
assessor's own context; wholeness not checked byte for byte* A compaction, a resume, a
size limit and a missing file were not tried. The kit relies on a reread after compaction,
asked for by `CLAUDE.md` and by `post-compact-reread`. *documented*

## Written rules that no hook or gate script checks

A rule is left out of this list where a registered hook, or a script a skill runs, can fail
on it. Those cover: pushes to protected and release branches, secret scans, staged secret
file names, marking a PR ready, the form of acceptance-criteria boxes, and the issue's
required sections. Two end-of-turn detectors cover only asking to run `/precheck`, and
turns that took certain gated actions. *documented: the settings template and the hook
headers at `eaabdc8`*

The list is drawn from the project's `CLAUDE.md` only, by reading it. It may be
incomplete. User-level instructions, which can hold further rules, are outside it. Every
"observable from" entry is *inferred*; **none was tried.** "Session record" means the
client's own record of commands and replies, whose form differs by client.

| Rule | Can following it be observed, and from what |
|---|---|
| Read the project configuration file at session start | Yes, from the session record |
| Merge only on the user's approval or a written exception | **In part.** The forge shows the merge. Whether authority existed needs the session record and the grant's text. |
| Verify every acceptance criterion before ticking it | **In part.** The session record shows what was read. Whether that was enough is judgement. |
| Have an issue before starting work | **In part.** Issue and commit times show order, not when work began. |
| After a merge, verify the linked issues closed | **In part.** The forge shows the state; the session record shows whether the agent looked. |
| Write issues detailed enough to execute without design choices | **No,** beyond the required sections. Quality is judgement. |
| Put a sighting outside your work on the triage list, not in an issue | **In part.** Entries and issues can be seen. A sighting that was never recorded cannot. |
| Read the wave axioms before wave work | Yes, from the session record |
| Do not stop on a question you can answer | **In part.** The session record shows each stop. Whether it was needed is judgement. |
| Branch from `main` | Yes, from git history, for a pushed branch |
| Use the project's tooling and add no new formatter or linter | **In part,** from the diff |
| Prove CI plumbing with a failing and a passing PR | Yes, from forge history, where it was done |
| Keep procedural logic out of CI YAML | Yes, from the diff |
| Never run a recursive search from `/` or `/run` | Yes, from the session record, for commands the record shows |
| Carry that rule into subagent briefs | Yes, from the session record, where it records the brief |
| Follow the commit and PR description formats | Yes, from git history and the PR body. A gated server checks the squash block. |
| Reread the rules after a compaction, and send no confirmation | Yes, from the session record |
| Pick a session identity at start | **In part.** The identity file shows one exists, not when it was picked. |

For a second client, these arrive only as text in the rules. Where "yes" rests on the
session record, observing needs that client's record, which was not examined.

## Verdict and recommendation

### Verdicts

| Configuration | Technical verdict |
|---|---|
| **Codex 0.172.0,** `codex exec` | **Needs an adapter, provisional** |
| **Claude Code 2.1.332** | **Undetermined** |
| Codex's interactive UI, desktop and cloud | **Undetermined:** not tried |

*inferred, from the results above*

- **Why an adapter for Codex.** The client already does the shared step: it loads an
  instruction file, keeps it through a compaction, and says when it changed or was cut, in
  the cases tried. G1 needs the file picked up and under the limit, which is
  configuration. G4 for a missing file needs a list of what was expected. S4 already calls
  for [that list as a shared mechanism](safeguards-loaded.md#verdict-and-recommendation),
  so this slice adds no new one. **This verdict depends on S4's check being built;** without
  it, G4 is not met.
- **Why provisional.** No real model was used, so G6 is untouched. The interactive UI,
  where a person would see or miss a warning, was not tried. Each case had two runs on one
  version.
- **Why undetermined for Claude Code.** G1 has one observation. G2 to G4 have none.

**Missing safeguards on Codex today:** nothing reports that the rules are absent; nothing
keeps this repository's rules under the limit; and the kit's after-compaction reminder
does not arrive.

### Porting recommendation

**Port.** *inferred* The next slices put a second client to work under these rules.

### The smallest change

*Proposed, for a design to take up.*

1. **Have the installer set the fallback name** in the Codex profile,
   `project_doc_fallback_filenames = ["CLAUDE.md"]`, following
   [S3's installer shape](install.md#installer-shape) for writing client configuration.
   One file stays the source, so no copy can drift. It was not tried with several
   directory levels.
2. **Report a project that also has an `AGENTS.md`.** There `CLAUDE.md` is not sent. Which
   file wins in that project is the project's decision.
3. **Check the size before the client has to cut.** Total the project instruction files in
   effect against the limit the profile uses, and fail while there is still room. The
   kit's `CLAUDE.md` is 26,848 bytes, 5,920 under the default, and any project `AGENTS.md`
   chain shares that limit. Raising `project_doc_max_bytes` worked at 65,536 in one case.
4. **Put the instruction files into S4's expected list,** so that "no rules file picked
   up" reads as not ready. What the client actually sent is not something the user sees.
   A source for that was not searched for.
5. **Treat the `Loaded only ...` error item as not ready** where a script reads the JSON
   output. Do not treat the "Combined user instructions" warning as a cut.
6. **Leave the after-compaction reminder out** until a form that reaches the model is
   shown, and report it as missing, as [S4](safeguards-loaded.md#the-smallest-check)
   proposes for any such piece.

## Not established

| Unknown | The experiment that would settle it |
|---|---|
| Whether a model on Codex follows the rules | Watch real sessions on scratch repositories. It needs a real credential, so it is the maintainer's decision. |
| What the interactive UI shows for a cut or missing file, and its behaviour on its own reset commands | One interactive session with a throwaway home |
| What Claude Code sends after a compaction and on resume, and its behaviour on a missing or large file | The same cases in a temporary Claude Code home, with a stand-in model if the client accepts one |
| Whether the client's session record shows which instruction files were loaded | Read the record of one trial session |
| A compaction after the rules file changed in the same session | Add that case to the harness |
| The fallback name with nested directories, or several fallback names | Add those cases to the harness |

## Safety of the trial

- **No credential was copied or changed.** A search of the S5 work directory for common
  credential file names found none (09:16 EST). *tested (script)* The stand-in needs no
  key.
- **Real client files unchanged across each trial window.**
  [S3's script](s3-trial/real-home-hashes.sh) hashed 1,693 files before the first run
  (09:07 EST), after it (09:10 EST), before the other two (09:11 EST) and after them
  (09:16 EST): identical each time, with list SHA-256
  `1485d44038ab93c9731fa69708e0cb1a3cd16faca98975b9b969f252ea184140`. The list and what it
  does not cover are [as in S3](install.md#safety-of-the-trial). *tested (script), effect
  checked*
- **The shared binary** reported `0.172.0`. It was not upgraded or reconfigured. Settings
  were written only into the trial's temporary homes. *documented:
  `s5-trial/rules-states.sh`*
- **No forge setting changed.** The trial pushed nothing.

## Time

The issue was opened at 09:07 EST and the draft was complete at about 09:18 EST, within
the method's 60 minutes. The review comes after it.

## Second assessor's review

Not yet requested.
