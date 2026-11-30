# Slice S5: start a session that already knows the project's rules

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read at
`eaabdc8`. 2026-11-30 (EST). (#1480)

This is an assessment with a trial. It builds no change and edits no skill, hook, installer
or `CLAUDE.md`.

## In short

- **Verdict for Codex 0.172.0, `codex exec`: needs an adapter, provisional.** Where one
  rules file was picked up (user-level `AGENTS.md`, project `AGENTS.md`, or `CLAUDE.md`
  through the fallback setting) and fitted the limit, its exact text was in every recorded
  request, at start, after a compaction and after a resume. What is missing is getting it
  picked up, keeping it under the size limit, and reporting what was loaded. The report
  needs [S4's check](safeguards-loaded.md#the-smallest-check) to cover instruction files.
  That check is proposed, covers only hooks as written, and is not built.
- **Verdict for Claude Code: undetermined.** Only a start was observed, once.
- **A project with only `CLAUDE.md` sends the second client none of it** with default
  settings, and no `error` item in the output said so. This repository has no `AGENTS.md`.
- **One setting changed that:** `project_doc_fallback_filenames = ["CLAUDE.md"]`. The
  client chose **one file in each directory.** In one directory, `AGENTS.md` was sent and
  `CLAUDE.md` was not. With one of them in the root and the other in a subdirectory, both
  were sent. An `AGENTS.override.md` was sent instead of either.
- **The client reports a cut,** as an `error` item in `codex exec --json`.
  [S3 said it did not](install.md#the-rules); that was false, and is corrected.
- **After a resume, an edited or deleted rules file was handled:** the client added a notice
  that the new text replaces the earlier one, or that the earlier one no longer applies.
- **Porting recommendation: port,** mostly as configuration written by the installer.

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels), used as in
[S3](install.md#evidence-in-this-document): **tested (client)** means the real Codex binary
ran the step with a local stand-in model. "Sent" means that the text was in a request the
client made to that stand-in. **It does not show that a model reads or follows it.** Where
this document says a rules file "reaches" or is "loaded", it means sent in this sense.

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

*tested (client). Two runs of every case with the final script, with the same report
(09:35 to 09:43 EST). Earlier runs are not relied on: their reports or resume paths were
weaker.*

"Whole" means that the file's exact decoded text, every character, was inside one string
of the request. "Cut" gives the length of the leading part that was there.

| Instruction files | Start | After a compaction | Resumed session |
|---|---|---|---|
| User-level `AGENTS.md`, 26,879 bytes | Whole | Whole | Whole |
| Project `AGENTS.md`, 26,879 bytes | Whole | Whole | Whole |
| Project `AGENTS.md`, 41,000 bytes | **Cut** to the first 32,768 bytes. Reported. | Still cut. Reported. | Still cut. Reported. |
| User-level 26,879 and project 10,000 | Both whole. **A warning, though nothing was cut.** | Not run ¹ | Not run ¹ |
| Project files in the root (20,000) and a subdirectory (20,000), started in the subdirectory | Root whole, **subdirectory cut** to 12,768 bytes. Reported. | Not run ¹ | Not run ¹ |
| Only `CLAUDE.md` in the project, default settings | **Not sent.** No `error` item about it. | Not run ² | Not run ² |
| Only `CLAUDE.md`, with the fallback setting | Whole | Whole | Whole |
| Fallback setting: `AGENTS.md` and `CLAUDE.md` in one directory | `AGENTS.md` whole; **`CLAUDE.md` not sent** | Not run ¹ | Not run ¹ |
| Fallback setting: `CLAUDE.md` in the root, `AGENTS.md` in a subdirectory, started there | Both whole | Not run ¹ | Not run ¹ |
| Fallback setting: `AGENTS.md` in the root, `CLAUDE.md` in a subdirectory, started there | Both whole | Not run ¹ | Not run ¹ |
| Fallback setting: `AGENTS.override.md`, `AGENTS.md` and `CLAUDE.md` in one directory | Override whole; **the other two not sent** | Not run ¹ | Not run ¹ |
| Project file of 41,000, limit raised to 65,536 | Whole, no warning | Not run ¹ | Not run ¹ |
| No instruction file | None. No `error` item about it. | Not run ² | Not run ² |
| Project file edited between session and resume | Old text, whole | Not run ¹ | **New text added, with a notice;** the old text stays in the history |
| Project file deleted between session and resume | Old text, whole | Not run ¹ | Old text still in the history, **with a notice that it no longer applies** |

¹ The case asked only what is loaded, or how a resume treats a change. Compaction and
resume were tried on four single-file cases: the first three rows and the fallback alone.
In those four rows, "Resumed session" stands for **two resumes with the same result:** of
the session made at start, and of the separate session in which the compaction was forced.
The report shows by thread id which session each one resumed. The edit and delete rows
resumed the session made at start. **No case with two or more files was taken through a
reset.** ² Nothing was loaded at
start, so there was
nothing to follow through a reset. That a later load could differ was not tried.

- **The compaction was real.** After the compaction request, the next request held no
  earlier tool result, and the rules text was still in it. This was seen in the four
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
`eaabdc8`* So with default settings and no copy elsewhere, the client's own loading would
send none of the project's rules. *inferred, from the "only `CLAUDE.md`" case* It does not
show that a given session had none of them: an agent can be told to read the file, and can
read it itself. The second assessor's [review](#second-assessors-review) reports both.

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

## Written rules that no hook or gate script is there to enforce

Some listed rules are checked in part.

**Left out:** rules that a registered hook, or a script or tool check that a skill calls,
is there to enforce. Those are: pushes to protected and release branches, secret scans,
staged secret file names, marking a PR ready, the form of acceptance-criteria boxes, and
the issue's required sections. Leaving one out does not claim that its check catches every
way of breaking it. *documented: the settings template, the hook headers and the precheck
skill at `eaabdc8`*

**Listed:** every other rule found. Where a check reaches part of a listed rule, or a
related left-out rule, its row names it. *documented, from the same files*

The list is drawn from the project's `CLAUDE.md` only, by reading it. It may be
incomplete. User-level instructions, which can hold further rules, are outside it. Every
"observable from" entry is *inferred*; **none was tried.** "Session record" means the
client's own record of commands and replies, whose form differs by client.

| Rule | Can following it be observed, and from what |
|---|---|
| Read the project configuration file at session start | Yes, from the session record |
| Merge only on the user's approval or a written exception | **In part.** The forge shows the merge. Whether authority existed needs the session record and the grant's text. Checks on readiness, listed above as left out, do not show authority. |
| Verify every acceptance criterion before ticking it | **In part.** The session record shows what was read. Whether that was enough is judgement. A gate checks the boxes' form and ticks, not the verification. |
| Have an issue before starting work | **In part.** The `ibm` tool, called by `/scp` and `/precheck`, checks later that the branch is linked to an open issue. Issue and commit times show order. Neither shows when work began. |
| After a merge, verify the linked issues closed | **In part.** The forge shows the state; the session record shows whether the agent looked. |
| Write issues detailed enough to execute without design choices | **No,** beyond the required sections. Quality is judgement. |
| Put a sighting outside your work on the triage list, not in an issue | **In part.** Entries and issues can be seen. A sighting that was never recorded cannot. |
| Read the wave axioms before wave work | Yes, from the session record |
| Do not stop on a question you can answer | **In part.** The session record shows each stop. Whether it was needed is judgement. Two end-of-turn detectors act here. One blocks asking to run `/precheck`, and stands down while a `godspeed` mandate is armed. The other, armed or not, blocks after a turn that took certain gated actions. While a mandate is armed and it finds no such action, it lets the turn end or blocks it with a checkpoint, depending on how far the mandate has decayed. It does not judge the turn's wording. |
| Branch from `main` | Yes, from git history, for a pushed branch. The `branch_guard` tool, called by `/precheck`, checks the PR's base, not where the branch was cut. |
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
  so this slice adds no new one. **S4's proposal covers only hooks.** For G4 here, its
  expected list and its check have to take in instruction files: which files are expected,
  which wins in each directory, each file's digest and scope, the size budget, and whether
  a file is missing or cut. **This verdict depends on that being designed and built;** G4
  is not met today.
- **Why provisional.** No real model was used, so G6 is untouched. The interactive UI,
  where a person would see or miss a warning, was not tried. No case with several files
  went through a reset. Each case had two runs on one version.
- **Why undetermined for Claude Code.** G1 has one observation. G2 to G4 have none.

**Missing safeguards on Codex today:** nothing reports that the rules are absent; nothing
keeps this repository's rules under the limit; and the kit's after-compaction reminder
does not arrive.

### Porting recommendation

**Port.** *inferred* The next slices put a second client to work under these rules.

### The smallest change

*Proposed, for a design to take up.*

1. **Offer the fallback name as an opt-in of the kit's Codex profile,** for projects whose
   `CLAUDE.md` has been checked,
   `project_doc_fallback_filenames = ["CLAUDE.md"]`. Do not change the user's defaults
   unasked. Keep any fallback names already set, and follow
   [S3's installer shape](install.md#installer-shape) for writing client configuration.
   One file stays the source, so no copy can drift. **How to limit the setting to the
   checked projects was not tried.** The check matters because a `CLAUDE.md` written for
   one client may assume its tools, use its import syntax, claim authority that conflicts
   with the second client's own instructions, or be meant for another scope. Where the
   second client is already told to read `CLAUDE.md` by hand, narrow that instruction, so
   the file does not arrive twice or in two versions.
2. **Report the files in effect, in order.** In any directory with an `AGENTS.override.md`
   or an `AGENTS.md`, `CLAUDE.md` is not sent. Other directories are decided separately.
   Which file a project keeps is the project's decision.
3. **Check the size before the client has to cut.** Total the project instruction files in
   effect against the limit the profile uses, and fail while there is still room. The
   kit's `CLAUDE.md` is 26,848 bytes, 5,920 under the default, and any project `AGENTS.md`
   chain shares that limit. Raising `project_doc_max_bytes` worked at 65,536 in one case.
4. **Extend S4's expected list and check to instruction files,** with the fields named
   under [Verdicts](#verdicts), so that "no rules file picked up" reads as not ready. What the client actually sent is not something the user sees.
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
| Several files through a compaction or a resume, and several fallback names | Add those cases to the harness |
| How to turn the fallback on for checked projects only | Try a project-level or profile-level setting in a temporary home |
| What a real `CLAUDE.md`'s imports and client-specific text do on Codex | Read the recorded request for a copy of one project's file with an import |

## Safety of the trial

- **No credential was copied or changed.** A search of the S5 work directory for common
  credential file names found none (09:43 EST). *tested (script)* The stand-in needs no
  key.
- **Real client files unchanged across each trial window.** There were nine runs in five
  windows: 09:07 to 09:10, 09:11 to 09:16, 09:19 to 09:25, 09:25 to 09:31 and 09:35 to
  09:43 EST.
  [S3's script](s3-trial/real-home-hashes.sh) hashed 1,693 files before and after each
  window: identical every time, with list SHA-256
  `1485d44038ab93c9731fa69708e0cb1a3cd16faca98975b9b969f252ea184140`. The list and what it
  does not cover are [as in S3](install.md#safety-of-the-trial). *tested (script), effect
  checked*
- **The shared binary** reported `0.172.0`. It was not upgraded or reconfigured. Settings
  were written only into the trial's temporary homes. *documented:
  `s5-trial/rules-states.sh`*
- **No forge setting changed.** The trial pushed nothing.

## Time

The issue was opened at 09:07 EST, the draft was complete at about 09:18 EST, and the
cases added after the two reviews had run by 09:43 EST: within the method's 60 minutes.

## Second assessor's review

The second assessor, on Codex, reviewed the draft at `71db905`, read-only. The
points below are that assessor's; the dispositions are the first assessor's. **The changed
text has not been reviewed again.**

On the correction to S3: the second assessor **accepted it and withdrew the earlier
agreement** that the cut was silent, noting that the error item and the combined-size
warning are materially different.

| Point | Disposition |
|---|---|
| **1.** Agrees with "needs an adapter, provisional" for finding and delivering instruction files in this `exec` profile, **if** S4 is explicitly extended to instruction sources: expected file, precedence, digest, scope, budget, and missing or cut. S4 proposes hook checks, so G4 does not pass already. Keep G6 unassessed. A terminal UI run is still open. | **Adopted** under [Verdicts](#verdicts) and in the smallest change. |
| **1.** Limit "after a compaction and a resume" to the single-file `AGENTS.md` cases; the fallback was tried at start only. | **Adopted, and then extended by test:** the fallback alone now ran through both. The claim is limited to one-file cases. |
| **2.** Supports the fallback as an opt-in profile setting for checked projects, not a change forced on user defaults. Selection is per directory, with `AGENTS.override.md` before `AGENTS.md` before fallbacks, so a root fallback and a nested `AGENTS.md` can both load. Test a mixed chain. Report effective files and order, and keep existing fallback names. | **Adopted.** Mixed chains in both directions and the override were added and run; they behaved as the second assessor described. |
| **2.** An existing `CLAUDE.md` may carry one client's tool assumptions, imports, conflicting authority or another scope. Their own user-level instructions already ask the agent to read `CLAUDE.md` by hand; narrow that when the client loads it. | **Adopted** in the smallest change. What those contents do on Codex is untested. |
| **3.** The table's "Whole" rested on two markers, while G1 and G2 ask for the whole text. | **Adopted by testing.** The report now compares exact decoded text. Every file the table calls whole matched. |
| **3.** [S3's table](install.md#the-rules) says "reached the model"; say sent to the stand-in. "This repository today" is an inference about the client's own loading, not a claim that a session had no project rules. | **Adopted** in both documents. |

**4. What the second assessor reports from an interactive Codex CLI 0.172.0 session** in
this repository (*their observation, not checked by me*): the checkout has a root
`CLAUDE.md` and no root `AGENTS.md` or `AGENTS.override.md`; the user configuration
inspected sets no fallback or size limit. User-level instructions were in the conversation,
after the maintainer installed the wake-up prototype. The assessor opened a file those
instructions refer to, and has read parts of the project `CLAUDE.md` with shell commands
during work. **That is access by hand.** It does not show that `CLAUDE.md` is loaded at
start, whole, or again after a reset. No model request or warning display was inspected,
and no configuration was changed.

**Nothing stays disagreed.**

### A later correction, from the automated pre-merge review

At `4a95a6f`, the "Resumed session" results in the four single-file reset rows came **only
from resuming the compaction session:** the harness ran start, then compaction in a new
session, then "resume the newest". No ordinary resume of an unchanged file had been run,
and the text did not say so. Neither the first assessor nor the second assessor's review
had raised it. The harness now resumes both sessions and reports which one each resume
picked up. Both gave the results in the table. The same review found the rule for the
unchecked-rules list too narrow; it and two rows are corrected.
