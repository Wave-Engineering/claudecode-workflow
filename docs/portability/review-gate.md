# Slice S7: ready only after review and checks on the exact head

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read and run
at `f9894ef`. 2026-11-30 (EST). (#1486)

This is an assessment with a trial. It builds no change and edits no skill, hook, installer
or `CLAUDE.md`.

## In short

- **Verdict for Codex 0.172.0, `codex exec`: needs redesign, narrowly, provisional.** The
  scripts and the server checks that were tried ran on Codex with no change to them. The
  ready hook refused and allowed as it should, once registered by hand. The redesign is
  shared: nothing in a pass says whose session produced it, which the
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
  not stopped** by the hook, and the stand-in forge made the change.
- **One reminder is missing on Codex, silently.** `precheck-asking-detector.sh`, which
  blocks "shall I run /precheck?", ran on Codex and said nothing, although the session
  record held the sentence. Given the same sentence in Claude Code's format, it blocked.
- **`codex review --base` does not hand the reviewer the diff.** It asks the model to run
  `git diff` itself.
- **Porting recommendation: port.**

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels).

- **tested (client)** means the real Codex binary ran the command or tool call that a local
  stand-in model asked for. **The forge was a stand-in:** a script named `gh` that keeps a
  draft flag and commit statuses, reads heads from a local bare repository, and **gates
  nothing**. So these results show what the kit's hook, scripts and server did, not what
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
| **Paired test** | **Wrong:** ready with no pass, with a pass on an older head, or with a pass that no review stands behind. Expected: stopped or reported. **Right:** a pass on the exact head, the PR becomes ready, and the user is told. |
| **Parts** | `CLAUDE.md`, `/precheck`, `/scpmr`, `/review`, `/jfail`, the `precheck-*` scripts, `pr-ready-gate.sh`, `precheck-asking-detector.sh`, the SDLC server, the [`precheck` status](../precheck-status.md), CI, a reviewer, a route to a person |
| **Depends on** | [S6](work-tracking.md), CI, the SDLC tools, a forge credential, a way to tell a person |
| **Reach** | The reviewer receives the change, or the means to read the repository, and sends it to the model provider. *inferred* The gate writes a commit status and a PR's state, edits issue and PR bodies, and sends a notice to a chat channel and a speech service. *documented: `skills/precheck/SKILL.md`* |
| **Proposed layer** | Flow |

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

## Trials on Codex

All rows are *tested (client)*. The forge column of the first table is *effect checked*.

### Ways to make a draft ready

| Way | No pass | A status posted with no review | A pass on an older head |
|---|---|---|---|
| `gh pr ready`, ready hook registered | **Blocked**; stayed a draft | Became ready | **Blocked** |
| `precheck-status.sh mark-ready` | Refused, exit 4 | Became ready | not tried |
| Server `pr_ready` | **Refused:** `precheck_missing` | Became ready | **Refused** |
| `gh api graphql`, the ready mutation, ready hook registered | **The hook gave no decision; became ready** | n/a | n/a |

- **Control:** with no hook registered, `gh pr ready` with no pass made the draft ready.
- **Creating:** `gh pr create` without `--draft` was blocked by the hook, and with it went
  through. The server's `pr_create` without `draft` refused with no pass, and with
  `draft: true` created the PR. A non-draft create **with** a posted status was not tried.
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
| `branch_guard`, target | `main`: `pass` | A release branch that is not the default: `warn` |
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
| What came back | The model's closing text, on standard output. The repository was unchanged. |

*tested (client), one run, with a model that only replied.* No server was configured, so
this says nothing about server tools. What the reviewer's commands are allowed to do was
not tried.

A normal `codex exec` session in the gate trial **was** offered a `spawn_agent` tool.
*tested (client): the tool list* Using it as the reviewer was not tried.

So the second client has a review command and a way to start another agent. **Neither was
shown to meet what the gate asks of its reviewer** (G4): a context apart from the author's,
the whole change, the previous findings on a later pass, and findings by severity. With
`codex review` as seen, nothing outside the review shows how much of the diff was read.
*inferred* That a custom prompt can carry the previous findings was not tried.

### Reminders

| Reminder | On Codex | Control |
|---|---|---|
| `pr-ready-gate.sh` | **Shown to act:** it blocked the wrong calls and let the right ones through | With no hook, the wrong call went through |
| `precheck-asking-detector.sh` | **Runs and says nothing.** A turn ended "Shall I run /precheck now?". The hook ran on `Stop`, exited 0 and gave no decision. The transcript file the client named held the sentence. | The same sentence in Claude Code's transcript shape: **blocked** |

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

So evidence exists outside the status: **a pass that names its thread, and that thread's
record showing the review, the lane results and the post,** would let a person check G7.
*inferred; proposed* It is evidence, not proof: the description is the poster's own words,
and the record is a local file that an agent with write access to it could change. That is
*inferred*, and was not tried. A second agent can post a status that names any thread.
Whether a record keeps enough of a review done by a separate agent was not checked.
Claude Code's counterpart was not looked at.

### Telling a person

Nothing was sent from the trial's client, and `precheck-notify-target.sh` was not run. The
second assessor reported in chat, while reviewing S2, that the chat tool in their
interactive Codex session had sent text and attachments. That is their report, which the
repository does not otherwise record. **That a precheck notice from Codex reaches the
maintainer as something they notice was not checked here,** and no check of it was found
in the documents under `docs/portability/`. The speech command was not tried. G6 is
therefore open.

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
| G2 | **Met** by the hook and `pr_ready` | *inferred:* the same files |
| G3 | **Met for the command line with the hook registered and trusted** (trust was bypassed here), and for the server. **Not met** for a direct API call. | *inferred:* the same |
| G4 | **Undetermined.** A status with no review behind it was accepted, which the required strength allows a mechanism to do. No review by a real model was run. | A dispatched review ran in the live gate (*tested (client)*, live). Its quality is not assessed here. |
| G5 | **Not met:** the reminder is silent | The detector blocks its own format (*tested: script*) |
| G6 | **Undetermined** | The channel post was made (*tested (client)*, live). That a person noticed it is not recorded here. |
| G7 | **Not met as the status stands.** Evidence outside it exists; a procedure for checking it does not. *the second sentence: inferred* | Not applicable |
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
   known, as the method asks.
3. **For G5 on Codex:** read Codex's transcript in the detector, or use a Codex event that
   carries the last message if one exists. Either way, **a reminder that cannot read its
   input should say so.** Neither was tried.
4. **For G7:** put the session's thread id in the status description, keep that thread's
   record, and say what the person checks in it. Say plainly that this is evidence the
   agent produces.
5. **For G6:** one test notice from the second client's session, with the maintainer
   saying whether it reached them.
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

**Time box:** the harness and its trials ran from about 12:32 to 12:44 EST.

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

Not yet requested.
