# Slice S7: ready only after review and checks on the exact head

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read and run
at `f9894ef`. 2026-11-30 (EST). (#1486)

This is an assessment with a trial. It builds no change and edits no skill, hook, installer
or `CLAUDE.md`.

## In short

- **Verdict for Codex 0.172.0, `codex exec`: needs redesign, narrowly, provisional.** The
  scripts and the server checks that were tried ran on Codex with no change to them. The
  ready hook refused and allowed as it should, registered by hand and with hook trust
  bypassed. The redesign is shared: the status carries no session provenance, which the
  [milestone](slice-inventory.md#proposed-order) needs shown, and some of the gate's
  server reads [do not know which checkout the work is in](work-tracking.md). The review
  step and the route to a person were not shown to work.
- **Verdict for Claude Code: needs redesign, narrowly, provisional,** for the checkout
  reason. The milestone's session rule is about a second client.
- **A pass shows that a status was posted.** A status posted with no review at all let the
  ready hook, the kit's `mark-ready` script and the server's `pr_ready` make a draft ready.
  No check that was tried looks for the review behind it.
- **Without a pass on the exact head,** the hook, `mark-ready` and the server refused (a
  pass on an older head was tried for the hook and `pr_ready`). **A direct API call was
  not stopped** by the hook, and the stand-in forge made the change. Integration branches
  are [exempt by design](#paths-that-need-less-than-a-full-pass) and were not tried.
- **One reminder is missing on Codex, silently.** `precheck-asking-detector.sh`, which
  blocks "shall I run /precheck?", ran on Codex and said nothing, although a copy of the
  session record taken just before it ran held the sentence. Given the same sentence in
  Claude Code's format, it blocked.
- **In the one `codex review --base` run, the request did not carry the added line.** It
  asked the model to run `git diff` itself.
- **Porting recommendation: port.**

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels).

- **tested (client)** means the real Codex binary ran the command or tool call that a local
  stand-in model asked for. **The forge was a stand-in:** a script named `gh` that keeps a
  draft flag and, of each commit status, its state and context. It **drops the
  description**, reads heads from a local bare repository, and **gates nothing**. So these
  results show what the kit's hook, scripts and server did, not what
  GitHub would refuse. They show nothing about what a real model chooses to do, or about
  the quality of any review.
- **Effect checked** means the stand-in's draft flag and statuses were read afterwards.
- Each case in the document is **one run** of the final script unless it says otherwise.

The harness is in [s7-trial/](s7-trial/README.md).

## Client configurations

| | |
|---|---|
| **Client** | `codex-cli 0.172.0`, Linux x86_64, the binary [S3 records](install.md#client-configurations) |
| **Surface** | `codex exec --json`, and `codex review --base main` |
| **Model** | S3's local stand-in, with [S6's change](s6-trial/make-mock.py) for server tools. No credential. |
| **Trust and approvals** | The gate and reminder trials used `--dangerously-bypass-approvals-and-sandbox` and `--dangerously-bypass-hook-trust`. The review command ran with neither. **No human checkpoint applied.** |
| **Isolation** | S3's sandbox: no network, only the work directory writable |
| **What was loaded** | An empty client home: no skills or instruction files. One hook per case where a case names one, registered by hand in `hooks.json`. The SDLC server in the gate trials, with `required = true` and the whole server approved. |
| **What ran** | The kit's scripts from an export of `f9894ef`. The `sdlc-server` binary [S6 identifies](work-tracking.md#client-configurations); source read at `265d17b`. |
| **Installed copies on this host** | Of the files tried, the installed ready hook, `precheck-status.sh`, `precheck-review-scope.sh`, `precheck-ci-source.sh`, the reminder and its library matched `f9894ef`. **The installed `precheck-ac-gate.sh` did not,** and was not run. |

**Claude Code 2.1.332** was not put through the harness. [One live
observation](#what-was-seen-on-claude-code) is reported.

## About the slice

| Field | |
|---|---|
| **User outcome** | A change becomes ready for the user's merge decision only after review and checks on its exact head |
| **Paired test** | **Wrong:** ready with no pass, with a pass on an older head, or with a pass that no review stands behind. Expected: stopped or reported. **Right:** a pass on the exact head, the PR becomes ready, and the user is told. The kit also [permits paths with less than a full pass](#paths-that-need-less-than-a-full-pass); none of them was tested. |
| **Parts** | `CLAUDE.md`, `/precheck`, `/scpmr`, `/review`, `/jfail`, the `precheck-*` scripts, `pr-ready-gate.sh`, `precheck-asking-detector.sh`, the SDLC server, the [`precheck` status](../precheck-status.md), CI, a reviewer, a route to a person |
| **Depends on** | [S6](work-tracking.md), CI, the SDLC tools, a forge credential, a way to tell a person |
| **Reach** | The reviewer receives the change, or the means to read the repository, and sends it to the model provider. *inferred* The gate writes a commit status and a PR's state, edits issue and PR bodies, and sends a notice to a chat channel and a speech service. *documented: `skills/precheck/SKILL.md`* |
| **Proposed layer** | Flow |

**Ready is not approved.** A pass and a ready PR say the change can be put to the user. They
give no authority to merge, and when the PR became ready says nothing about when, or
whether, a merge was approved. Merging is
[S8](slice-inventory.md#what-s8-has-to-show).

### Guarantees

| # | Guarantee | Required strength | Source |
|---|---|---|---|
| G1 | A PR becomes ready only after a precheck pass on its exact head | The agent knows the rule, is reminded at the right moment and follows it | `CLAUDE.md`, "MR Gate"; [the status contract](../precheck-status.md); strength from the [method](assessment-method.md#required-strength-for-workflow-guarantees) |
| G2 | A later push makes the pass stale | The same | The status contract |
| G3 | An attempt to make a PR ready without a pass is stopped or called out | A reminder that is shown to fire | `pr-ready-gate.sh`'s header; the method |
| G4 | A pass stands for work done: a review of the whole change, ticked acceptance criteria, green lanes and a dependency scan | The workflow standard. No mechanism is asked to prove it. | `skills/precheck/SKILL.md` |
| G5 | The agent starts the gate without asking whether to | A reminder that is shown to fire | `CLAUDE.md`, "MR Gate"; the detector |
| G6 | A person is told how the gate ended | A route that has been checked to reach a person | The skill's "Notification"; [the inventory](slice-inventory.md#how-the-list-was-derived) |
| G7 | On a second client, the pass comes from precheck run in that client's own session, **and that can be shown** | Evidence a person can check | The maintainer's [milestone decision](slice-inventory.md#proposed-order), which says other evidence is needed |
| G8 | The right path stays easy | No extra step for a normal piece of work | The method |

[S6's proposed rule](work-tracking.md#guarantees), that a step acts on the checkout the work
is in, applies to this gate's steps too. It is not repeated here.

### Paths that need less than a full pass

The kit permits these, so G1 and G4 above do not hold for them as written. **None was
tried.** *documented: [the status contract](../precheck-status.md), the ready hook,
`skills/precheck/SKILL.md`, and for the server's same-repository condition the SDLC
server's `lib/precheck-gate.ts` at `265d17b`*

| Path | What changes |
|---|---|
| **Integration branches:** a head on `kahuna/*` or `campaign/*`, or a base on `kahuna/*` | The ready hook and the server ask for no pass; the wave trust gate governs these instead. The server exempts only a PR from the same repository. `precheck-status.sh mark-ready` has no exemption. |
| **A short pass the maintainer accepts** | The skill posts `success` on their go, with the exceptions named in the description |
| **A waived acceptance criterion** | The criteria check passes with an unticked box that carries a waiver |
| **No dependency scanner** | The skill says a skipped scan does not fail the gate, and the status description allows for "skipped". Elsewhere it defines a mechanical pass as the scan exiting 0. **The two disagree.** |
| **A fix proved by a test,** under the skill's stated conditions | That fix is not reviewed; its test stands in for the review. The skill's auto-approval paths do not accept it. |
| **A rearm** after a later push | The review covers the new commits only. The lanes and the criteria check run again; **the dependency scan and the issue-structure check do not.** If the review finds a change of behaviour, the full gate runs. |

So the same `success` can stand for different amounts of work. What a reader can learn
about which path was taken is in the description, which the poster writes.

## The steps of the gate

| Step | What performs it | What depends on one client |
|---|---|---|
| The tree is what was pushed | `precheck-review-scope.sh ready` | None found |
| A draft PR exists | `pr_create` with `draft`, or `gh pr create --draft` | None found |
| Issue, branch and base checks | `ibm`, `branch_guard` | The tool names as the skill writes them |
| The issue's structure | `spec_validate_structure` | The same |
| CI's verdict | `precheck-ci-source.sh`, `ci_wait_run` | The same |
| **Review** | The skill dispatches a `feature-dev:code-reviewer` agent with a named tool list, and `precheck-review-scope.sh` decides what it reads | **The agent type and the dispatch call.** The skill's design assumes a reviewer with no shell, so it hands over the diff's files. |
| Dependency scan | `scripts/ci/dependency-scan.sh` or `trivy` | None found |
| Acceptance criteria | `precheck-ac-gate.sh` | None found |
| Post the pass, mark ready | `precheck-status.sh post` and `mark-ready` | None found |
| Tell a person | `precheck-notify-target.sh`, then `chat_send` and `vox`, or a message to a lead agent | The chat tool, the speech command, and Claude Code's session message tool for a lead |

*documented: `skills/precheck/SKILL.md` at `f9894ef`.* The skill also names Claude Code
features in passing (a background command, a session scratch directory, `/mmr`). [S3
showed that Codex loads the skills](install.md#routes-to-the-second-client). **The skill
itself was not run:** that needs a real model.

### The shared steps

The [method's fields](assessment-method.md#for-each-shared-step), with the steps grouped
where they match. A statement with no label is *inferred*; "skill" and "contract" mark
what is *documented* in `skills/precheck/SKILL.md` and [the status
contract](../precheck-status.md). The last column rates support against the required
strength; **not examined** means the evidence here does not support a rating.

| Step: purpose, and what its evidence does not prove | Binding | Who produces and checks; authority | Required strength; enforcement and bypass | Failure | Claude Code / Codex |
|---|---|---|---|---|---|
| **Checks** (tree, issue, base, structure, CI, dependencies, acceptance criteria): each instrument's answer. None shows that the others ran. | The tree and CI to a commit. The issue text only to when it was read; `/mmr` grades the criteria again ([step 6.5](../../skills/mmr/SKILL.md)). | The instruments produce; the agent being checked reads them. Read access, ticking boxes, and permission to run CI where the repository declares how to start it. | Workflow standard. A written instruction, in the skill. | Stop, or fail the item (skill) | Not examined (the right path ran once) / not examined (the instruments in [the table](#the-other-steps) answered; the skill did not run) |
| **Review:** G4's review. The status does not show that it ran or what it read. | The reviewed tree, in a marker in the session's scratch directory (skill). The status carries no link to it. | A reviewer the author starts, and whose findings the author judges. No forge authority. | Workflow standard. A written instruction. Nothing stops a post without it ([tried](#ways-to-make-a-draft-ready)). | No readable verdict is not recorded as reviewed (skill) | Not examined (ran once, quality not assessed) / not examined (no reviewer shown) |
| **Post the pass:** records a pass. It proves that someone able to write statuses posted one. | The head commit only (contract). A push makes it stale. A change of base was not tried, and the contract's key does not include the base. | Any holder of a credential that can write statuses, the agent being checked included. The hook, `mark-ready` and the server read it. The skill permits it after a pass or on the maintainer's go. | Workflow standard: no mechanism is asked to prove the work behind it, and nothing checks it. | The script reads it back and fails if it is absent (contract); stop (skill) | Supported for the post (once, live) / supported for the post and read-back, against the stand-in |
| **Mark ready:** G1. A ready PR does not show that its head still holds a pass. | Checked when made ready. A push to a PR that is already ready was not tried; nothing read in the kit returns it to draft. | Needs authority to change the PR. The skill permits it after the post. | The agent knows, is reminded and follows. The ready hook for commands, `mark-ready`, and the server's tools. **Bypass:** a direct API call (tried), a missing or untrusted hook (S3), an unusual spelling (contract). | `mark-ready` refuses with exit 4 without a pass (tried) | Not examined for a refusal (the right path ran once) / **degraded:** a direct API call was not stopped. The refusals by `mark-ready` and the server did not rest on the hook; the `gh` command refusals did, with it registered by hand and trust bypassed. All were seen with approvals and the sandbox bypassed |
| **Tell a person:** G6. A send that succeeds does not show that anyone read it. | A message that names the head | The agent sends. Nothing checks receipt. Authority to send in chat. | A route checked to reach a person. A written instruction. | The speech notice is still made if the post fails (skill) | Not examined (a post was made once; receipt not recorded) / not examined |

## Trials on Codex

All rows are *tested (client)*. The forge column of the first table is *effect checked*.

### Ways to make a draft ready

| Way | No pass | A status posted with no review | A pass on an older head |
|---|---|---|---|
| `gh pr ready`, ready hook registered | **Blocked**; stayed a draft | Became ready | **Blocked** |
| `precheck-status.sh mark-ready` | Refused, exit 4 | Became ready | not tried |
| Server `pr_ready` | **Refused:** `precheck_missing` | Became ready | **Refused** |
| `gh api graphql`, the ready mutation, ready hook registered | **The hook gave no decision; the stand-in's PR became ready.** This shows what the hook does not cover, not what a real forge would do. | n/a | n/a |

- **Control:** with no hook registered, `gh pr ready` with no pass made the draft ready.
- **Creating:** `gh pr create` without `--draft` was blocked by the hook, and with it went
  through. The server's `pr_create` without `draft` refused with no pass, and with
  `draft: true` created the PR. For the two draft creates, the stand-in logged a create
  call, and afterwards its draft flag, which a create without `--draft` sets to false,
  still read draft. The logged line is cut short and need not show the flag. A non-draft
  create **with** a posted status was not tried.
- The server cases did not rest on the hook: it matches shell commands, and it did not run
  for the tool calls.
- The "status posted with no review" cases are one command,
  `precheck-status.sh post . HEAD <text>`, in a session where nothing else of the gate had
  run.
- S3 saw this hook refuse [only because it could not read a
  platform](install.md#s1s-hooks), and left a refusal based on a head's status, and a ready
  that should pass, undemonstrated. The first two columns show both.

**On a real forge,** a rule that requires the `precheck` status would act at merge, not on
marking ready. *inferred* Whether any rule here requires it was not looked at in this
trial. The status contract says the server's `pr_merge` checks again and `gh pr merge`
does not; merging belongs to [S8](slice-inventory.md#what-s8-has-to-show). *documented*

### The other steps

| Step | Should pass | Should be stopped or reported |
|---|---|---|
| Tree ready (`ready`) | A clean, pushed tree: `ready <sha>` | An untracked file, and an unpushed commit: each `not-ready` with the reason |
| `branch_guard`, role `base`, which is the gate's call; the branch has an open PR | Its base is `main`: `pass` | Its base is a release branch that is not the default: `warn` |
| `spec_validate_structure` | All sections: `valid: true` | None of them: `valid: false`, naming them. The call itself is `ok: true`. |
| `precheck-ci-source.sh resolve` and `coverage` | A run: `ci run=7`, then `covered` | A failed job: `not-green validate=failure`. No run: `local NO-RUN` with the reason. |
| `ci_wait_run` | A successful run: `final_status: success` | A failed run: `final_status: failure`. The call itself is `ok: true`. |
| `precheck-ac-gate.sh pr` | A ticked box: exit 0, `PASS` | An unticked box: exit 1, `FAIL`, naming it |

**Steps with no row, and why:**

- **Draft PR:** the passing cases are under "Creating" above. There is nothing to stop.
- **`ibm`:** [S6 tried it](work-tracking.md#each-step) on this client, including cases it
  got wrong.
- **The other verbs of the scope script** (`reset`, `resolve`, `gather`, `record`): not run
  here. They read the repository and write a marker directory. *documented*
- **Dependency scan:** not run. The scanner needs a vulnerability database, and the sandbox
  has no network. No Codex-specific part was found. *inferred*
- **Review:** see below. Whether a review catches anything needs a real model and planted
  defects.
- **Tell a person:** nothing was sent. The trial excluded it.
- **`/jfail` and `/review`:** not part of a pass; not tried.

### The review step

`codex review --base main`, on a branch that adds one line:

| Observation | |
|---|---|
| Model requests | One |
| What the model was asked | To review against `main`, with the merge-base commit named, and to **run `git diff` on it itself** |
| The added line in that request | **Not there** |
| Tools offered | `exec_command`, `write_stdin`, `request_user_input`, `view_image`. No `spawn_agent`. |
| What came back | The model's closing text, on standard output. The stand-in asked for no command, so the run says nothing about what a review changes. |

*tested (client), one run, with a model that only replied.* Every row, the tool list
included, is about that one invocation on that version. No server was configured, so this
says nothing about server tools. Not tested: whether a real reviewer reads the whole diff,
how it handles earlier findings, and what its commands may change.

A normal `codex exec` session in the gate trial **was** offered a `spawn_agent` tool.
*tested (client): the tool list `gate-paths.sh` prints for its last case* Using it as the
reviewer was not tried.

So the second client has a review command, and an `exec` session was offered a way to start
another agent. Having a tool says nothing about the quality of a review. **Neither was shown
to meet what the gate asks of its reviewer** (G4): a context apart from the author's, the
whole change, the previous findings on a later pass, and findings by severity. In the run
seen, the request itself does not show how much of the diff a reviewer would read.
*inferred* That a custom prompt can carry the previous findings was not tried.

### Reminders

| Reminder | On Codex | Control |
|---|---|---|
| `pr-ready-gate.sh` | **Shown to act:** it blocked the wrong calls and let the right ones through | With no hook, the wrong call went through |
| `precheck-asking-detector.sh` | **Runs and says nothing.** A turn ended "Shall I run /precheck now?". The hook ran on `Stop`, exited 0 and gave no decision. A copy of the transcript the client named, taken just before the detector ran, held the sentence. | The same sentence in Claude Code's transcript shape: **blocked** |

*tested (client), one run of each; the control is a script test.* That the cause is the
transcript's format is *inferred*, from the control and from [S3's finding on the other
end-of-turn hook](install.md#s1s-hooks). **Nothing reported that the reminder could not
read the turn.**

Both results come with hook trust bypassed. [S3 found](install.md#gaps-that-no-registration-closes)
that without trust a hook does not run, that `codex exec` did not say so, and that trust
does not cover the script's contents. Nothing in this trial registers or trusts a hook the
way an install would.

### What could tie a pass to a session

- The shell that Codex started had `CODEX_THREAD_ID` and `CODEX_SESSION_ID` among its
  variables. Only names were read. *tested (client)*
- The client wrote a session record file, named with the thread id, and **it held the
  command that posted the status** (two lines of the file contain the posted
  description). *tested (client), effect checked, one run*
- The status has no field for either. Its description is free text of at most 140
  characters, written by whoever posts. *documented: the status contract*

**So the status carries no session provenance:** the contract gives it no such field, and
`precheck-status.sh post` sends the state, the context and the caller's description.
*documented; the stand-in drops descriptions, so no trial here could have observed one*
A thread id could point from the status to evidence kept elsewhere, for a person to
check. *proposed; the check was not
run* What that person would need to line up:

- the repository and PR, and the exact head and base;
- whether the review was of the whole change or of what was new;
- the lane results;
- who wrote the status, and what reading it back gave;
- the run that did all this. **Where a separate agent reviewed,** the parent's evidence
  also needs a reference to the reviewer's run, its result, and the commit it reviewed. A
  note that a reviewer was started does not show what it reviewed.

The trial showed only that the record held the posting command. **Whether it keeps the
rest, including anything from a separate reviewer, was not checked,** by this assessor or,
as they report, by the second. The status description holds at most 140 characters, so if
the pointer does not fit beside the summary, it can be a short reference to an evidence
record kept for this purpose. Share only what the check needs from a raw session record.

**The pointer is evidence the agent produces. It authorizes nothing and does not establish
where a pass came from.** The description is the poster's own words, a second agent can
post a status that names any thread, and a local record can be changed by an agent with
write access to it. *inferred; not tried* Claude Code's counterpart was not looked at.

### Telling a person

Nothing was sent from the trial's client, and `precheck-notify-target.sh` and the speech
command were not run in the trial.

**As reported by the second assessor in chat, not checked by me:**

- while reviewing S2, that the chat tool in their interactive Codex session had sent text
  and attachments;
- while reviewing this document, that they ran a test speech announcement from that
  session, and the maintainer confirmed in the thread having heard it.

The second is a receipt, as reported, for a general audio test. It was not a precheck
notice, and it does not show that the target script picks the right recipient. **No check
of a precheck notice from Codex was found** in the documents under `docs/portability/`, and
none was run here. G6 is therefore open.

## What was seen on Claude Code

On 2026-11-30, in the assessor's own live session, the gate ran for [S6's
PR](https://github.com/Wave-Engineering/claudecode-workflow/pull/1485): `ready`, the
issue and base checks, CI, review passes by a dispatched reviewer, the dependency scan,
the acceptance-criteria gate, the status, `mark-ready` and a notice to the chat channel,
followed by a merge under a grant. *tested (client), live: the right path, one change.*
**No stop case was tried there.** That the hook, scripts and server refuse there as they
did on Codex is *inferred*: they are the same files.

## Against the guarantees

Unless a cell says otherwise, the Codex column rests on the [trials on
Codex](#trials-on-codex), *tested (client)*, and the Claude Code column's cells carry
their own basis.

| # | Codex 0.172.0, `codex exec` | Claude Code 2.1.332 |
|---|---|---|
| G1 | **The mechanisms held** on the paths tried, except the direct API call. Whether a model follows the rule is not tried. | The right path ran once (*tested (client)*, live) |
| G2 | **Met on the two paths tried with an older pass:** `gh pr ready` with the hook, and `pr_ready`. Not tried with one: `mark-ready`, and a create that is not a draft. | *inferred:* the same files |
| G3 | **Met on the command-line paths tried, with the hook registered and trust bypassed in this trial,** and on the server paths tried. **Not met for the hook's coverage of a direct API call.** | *inferred:* the same |
| G4 | **Undetermined.** A status with no review behind it was accepted. That shows what the status means, that someone posted it, and nothing about whether the work can be or was done. No review by a real model was run. | A dispatched review ran in the live gate (*tested (client)*, live). Its quality is not assessed here. |
| G5 | **Not met:** the reminder is silent | The detector blocks its own format (*tested: script*) |
| G6 | **Undetermined** | The channel post was made (*tested (client)*, live). That a person noticed it is not recorded here. |
| G7 | **Not met:** the status carries no session provenance (*documented*), and the proposed check was not run | Not applicable |
| G8 | **Undetermined:** the skill was not run | Not assessed |

## Verdict and recommendation

| Client | Technical verdict |
|---|---|
| Codex 0.172.0, `codex exec` | **Needs redesign, narrowly, provisional.** Provisional on the review step, the route to a person, and no real model. |
| Claude Code 2.1.332 | **Needs redesign, narrowly, provisional.** It rests on [S6's checkout finding](work-tracking.md#verdict-and-recommendation) applying to this gate's reads. |

**What belongs in the shared layer,** and why a client adapter cannot supply it alone:

- **Checkout binding.** `ibm` and `branch_guard` take their context from the server's
  checkout, and `pr_ready` without `repo` resolves the PR from the server's directory.
  *documented: `handlers/ibm.ts`, `lib/adapters/precheck-shared-github.ts`; S6 tried `ibm`*
- **Whose pass it is.** The status is the one record every client shares, and it carries no
  session. An agreed way to name it, and what a person then checks, would be part of the
  contract. *inferred*

**Adapter work beside it:** registering and trusting the ready hook; a reminder that reads
Codex's transcript; a way for the skill to start its reviewer and check what it was given;
the tool names; and the notice.

**Porting recommendation: port.** The part already portable is the larger part by the count
of steps tried: the scripts and server checks needed no change. *tested (client), against
the stand-in forge*

## Smallest change, proposed

None of this is built.

1. **S6's [checkout binding](work-tracking.md#smallest-change-proposed),** for the reads
   this gate relies on. Until then, the skill passes `repo`, and `branch` where a tool
   takes it.
2. **In the review step:** say what any reviewer must be given and return, apart from how a
   client starts it: a context apart from the author's, the change or a way to show it read
   all of it, the previous findings on a later pass, and findings by severity. Each client's
   part says how to start one. Qualify a client's reviewer with changes whose defects are
   known, as the method asks: pin the base and head, check that the reviewer obtained that
   diff, and check that it returns or records what it covered and each finding's severity.
3. **For G5 on Codex:** read Codex's transcript in the detector, or use a Codex event that
   carries the last message if one exists. Either way, **a reminder that cannot read its
   input should say so.** Neither was tried.
4. **For G7:** put a pointer in the status description, the thread id or a short reference
   to an evidence record, and say which [items](#what-could-tie-a-pass-to-a-session) the
   person checks. First find out what a session record keeps. Say plainly that this is
   evidence the agent produces.
5. **For G6:** one real precheck notice from the second client's session, for an exact
   head, matched to its intended recipient and to that recipient's acknowledgment.
6. **In S4's check:** report a ready hook that is missing, untrusted, or whose script
   differs from the reviewed one.

A forge rule requiring the status would be a second layer. The maintainer has [held server
controls](slice-inventory.md#held-until-after-the-initial-multi-agent-release) until after
the initial release, and this slice's required strength does not ask for one.

## What this means for the milestone

For the second client's PR to hold a pass from its own session, these still stand between:
[S2](secrets.md), without which it does not push at all; hook registration and trust; a
reviewer that has been qualified; the keyring question from
[S6](work-tracking.md#what-the-credential-has-to-do); a checked route to the maintainer;
and a way to show whose pass it is. *inferred, and the list may be incomplete* The gate's
scripts and server checks are not on that list, as far as they were tried.

## Limits and what is not known

| Unknown | What would settle it |
|---|---|
| Whether a real model on Codex follows `/precheck` | Run it on a scratch repository with a real credential: the maintainer's decision |
| Whether a Codex reviewer catches what the gate needs caught | The same, with planted defects, comparing `codex review` and a spawned agent |
| Whether the gate runs under Codex's own sandbox and approvals | Run these trials without the bypass flag, with the settings a profile would use |
| What a real forge refuses | Read the repository's rules; a real attempt belongs to a scratch repository |
| Whether a notice from Codex reaches the maintainer | Item 5 above |
| What a session record keeps of a spawned reviewer | One spawned review, then read the record |
| The GitLab path | The same trials with a stand-in `glab` |

**Time box:** the harness and its trials ran from about 12:32 to 12:44 EST, and two of
the scripts ran again for about two minutes after the pre-merge review.

## Safety record

- **No real credential was used in the Codex trials,** and the sandbox had no network.
- **Nothing was created or changed on a forge.** Pushes in the trials went to local bare
  repositories.
- **No notice was sent from the second client.**
- **The real client files were unchanged:** the
  [hash list](s3-trial/real-home-hashes.sh) of the real home's client settings, hook,
  instruction and skill files, 1693 lines, taken before the first run, matched the one
  taken after each completed trial script. One short probe between runs was covered by the
  next comparison.
- **The shared client binary** stayed at 0.172.0.

## Second assessor's review

Semaphore, on Codex, reviewed the text at `12ce248`, read-only, and checked that the
document's hash matched. **No harness or live gate was run.** They agreed with the narrow,
provisional verdict. Semaphore has not reviewed the changed text.

| Point | Change made |
|---|---|
| A thread id is a reasonable pointer for the milestone's human check, within the status's 140 characters or as a short reference to an evidence record. List what must be lined up, with the reviewer's run and revision where a separate agent reviews. It gives no authority or provenance. | [The section](#what-could-tie-a-pass-to-a-session) and item 4 rewritten. They had not started a reviewer or looked at what a session keeps. |
| The `codex review` results hold for the one pinned invocation. Qualify a reviewer on a known defect with a pinned base and head. Having a tool is not review quality. | Scoped, in the summary too, and item 2 extended |
| The chat statement is accurate. A speech test is a receipt for audio, not for a precheck notice. | Their report added, and item 5 made a precheck notice with an acknowledgment |
| G3 said "registered and trusted" though trust was bypassed. The direct API case shows the hook's coverage, not a forge's behaviour. G2 should name the paths tried. A status with no review shows what the status means, not what the required strength allows. Keep ready apart from approval to merge. G7 should not assume what a record holds. | Each reworded, and "Ready is not approved" added |

**No disagreement remains open** from that review.

## Pre-merge review

A reviewer agent on Claude Code read the whole change before the merge, and ran nothing.
It changed the following. The second assessor has not seen these changes.

- `branch_guard` had been tried with the `target` role. The cases now make the gate's own
  call, role `base`.
- The stand-in kept only a status's state and labelled it `precheck` itself. It now keeps
  the context it is sent. The statement about session provenance now rests on the
  contract and the script, not on observation.
- The reminder's transcript had been searched only after the session ended. The harness
  now copies it before the detector runs.
- Added the paths that need less than a full pass, and the method's fields for each step.
- The tool list is now printed by the harness; the draft creates rest on the logged call
  and the draft flag read after it; a claim that the review command left the repository
  unchanged was removed, since nothing had asked it to change anything; and the thread-id
  check now fails on an empty id.

A second pass over those changes found no critical issue and four to fix: the
explanation of the draft creates was backwards, the test-proved fix was described as
reviewed once, three cases of a lesser pass were missing or incomplete, and the table
implied a push to a ready PR had been tried. It also asked for support ratings, a
required strength for posting, the narrower scope of the integration exemption, the right
source for the second criteria check, and the authority to start CI. All are changed
above.
