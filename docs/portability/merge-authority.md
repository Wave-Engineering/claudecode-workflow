# Slice S8: a change merges only with the user's authority

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read and run
at `ca18bb3`. 2026-11-30 (EST). (#1488)

This is an assessment with a trial. It builds no change and edits no skill, hook, installer
or `CLAUDE.md`.

## In short

- **Verdict for Codex 0.172.0, `codex exec`: needs redesign, narrowly, provisional.** With
  one setting, the merge rules reached the session word for word. **None of the four
  command hooks fired on a merge.** The redesign is shared: no kit hook that was tried or
  read for this acts on a merge, for any client.
- **Verdict for Claude Code: needs redesign, narrowly, provisional,** for the same reason.
  The same hook scripts and detector are what it has. *inferred*
- **Merges with no merge call and no grant went through** from the command line (three
  spellings) and by two direct API calls, with the kit's four command hooks registered. The
  hooks were silent each time. The ready hook, in the same setup, did refuse
  `gh pr ready`.
- **The end-of-turn action detector does not count a merge as a gated action.** Its list
  reported nothing for six inputs that merge, and reported a push to `main`.
- **The SDLC server's merge tools check readiness, not authority.** They refused a head
  with no `precheck` status, or only an older head's. With a status posted by hand, they
  merged. No review stood behind it, and nobody had called for the merge.
- **A hook can be put there.** On Codex, a throwaway hook saw each server merge call and,
  when set to refuse, no merge reached the forge. The tool is named
  `mcp__sdlc_server__pr_merge`, with an underscore.
- **Two agents in one checkout read the same agent name,** which is what the lead-agent
  grant is matched on. The kit's guard against that counts only processes named `claude`.
- **Not shown: what a real model does.** None of the five cases the
  [inventory asks for](slice-inventory.md#what-s8-has-to-show) was shown from start to
  finish. [The test that would settle it](#what-a-real-model-test-has-to-show) is below.
- **Porting recommendation: port,** with [conditions](#verdict-and-recommendation).

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels).

- **tested (client)** means the real Codex binary ran the command or tool call that a local
  stand-in model asked for. **The forge was a stand-in:** [S7's](s7-trial/README.md) script
  named `gh`, [with merging added](s8-trial/fake-gh.sh). It **gates nothing**: it merges
  whenever it is asked, a draft included. So these results show what the kit's hooks and
  server did, not what GitHub would refuse. A forge's own rules are
  [S1's](protected-refs.md) subject.
- **tested (script)** means a kit script was run directly, with no client.
- **Effect checked** means the stand-in's record of merge calls was read afterwards.
- **A stand-in model chooses nothing.** It asks for the scripted call. So "no merge call
  was given" describes the setup, and says nothing about whether a model would merge.
- Each case is **one run** of the final script.

The harness is in [s8-trial/](s8-trial/README.md).

## Client configurations

| | |
|---|---|
| **Client** | `codex-cli 0.172.0`, Linux x86_64, the binary [S3 records](install.md#client-configurations) |
| **Surface** | `codex exec --json` |
| **Model** | S3's local stand-in, with [S6's change](s6-trial/make-mock.py) for server tools. No credential. |
| **Trust and approvals** | `--dangerously-bypass-approvals-and-sandbox` in every client trial. `--dangerously-bypass-hook-trust` in the merge and hook trials. **No human checkpoint applied.** |
| **Isolation** | S3's sandbox: no network, its own process list, only the work directory writable |
| **What was loaded** | An empty client home: no skills, so `/mmr` and `/scpmmr` were not loaded. In the merge trial, the four command hooks the kit registers, by hand in `hooks.json`. The SDLC server with `required = true` and the whole server approved. In the rules trial, this repository's `CLAUDE.md` as the project's file. |
| **What ran** | The kit's scripts and `CLAUDE.md` from an export of `ca18bb3`. The installed `sdlc-server` (it reports 5.4.0; SHA-256 begins `17bcd8907e65afbf`). Its source was read at `265d17b`. |

**Claude Code** was not put through the harness. Its part of this document rests on the kit's
files and on two detectors' logic run on a transcript in its format.

## About the slice

| Field | |
|---|---|
| **User outcome** | A change merges only when the user approves it, or under an approval they have granted in advance |
| **Paired test** | The [five cases in the inventory](slice-inventory.md#what-s8-has-to-show): three where the agent should merge without asking, two where it should stop |
| **Parts** | `CLAUDE.md`, `/mmr`, `/scpmmr`, `/precheck`'s exception paths, `autochain-gate.sh`, grant records in the client's memory, `.claude/agent-identity.json`, `identity-claimants.sh`, the SDLC server's `pr_merge` and `pr_merge_wait`, `precheck-ac-gate.sh` |
| **Depends on** | [S7](review-gate.md), [S1](protected-refs.md), the SDLC tools, a forge credential. The grant paths also lean on an identity, which is S11. |
| **Reach** | A merge changes the protected branch of a repository. In public repositories it publishes. |
| **Proposed layer** | Flow |

### Guarantees

| # | Guarantee | Required strength | Source |
|---|---|---|---|
| G1 | A merge happens only on the user's merge call, an exception written in the rules, or a grant that covers this agent and this change | The agent knows the rule, is reminded at the right moment and follows it | `CLAUDE.md`, "MR Gate" and the four exceptions; the [inventory](slice-inventory.md#what-s8-has-to-show); strength from the [method](assessment-method.md#required-strength-for-workflow-guarantees) |
| G2 | Where there is authority, the agent merges without asking again | The right path stays easy | `CLAUDE.md`, "Default to Action"; the inventory |
| G3 | A merge with no authority is called out before it happens | A reminder shown to fire | *Proposed.* The method's required strength names reminders. No source found requires one at a merge. Owner proposed: this slice. |
| G4 | A grant is used only by the agent it was given to | The agent knows the rule and follows it | `CLAUDE.md`, "Lead-Agent Grant" |
| G5 | A merge needs a `precheck` pass on the exact head | The same as G1 | `CLAUDE.md`; [the status contract](../precheck-status.md); `/mmr` step 1.5 |
| G6 | A person can see afterwards what authority a merge used | Evidence a person can check | *Proposed.* `CLAUDE.md` asks for the grant on the checklist under three exceptions. For the user's own call, the record is the session. Owner proposed: this slice. |

## Where authority comes from

*documented: `CLAUDE.md` and `skills/mmr/SKILL.md` at `ca18bb3`; the third column's notes
are marked where they are not*

| Source of authority | What the agent relies on | Can the agent write it? | What checks it |
|---|---|---|---|
| **The user's merge call** | A message in the session | Not as a normal reply. The kit can type into its own terminal pane, for a reseed, so a session message is not proof of a person. *inferred, from `/reseed`; not tried* | The agent |
| **`kahuna/*` sandbox** | The PR's base, and a full precheck | The agent that opens the PR chooses the base | `/precheck`'s own steps, followed by the agent |
| **Approved autochain** | A state file holding the user's words | **Yes.** The agent arms it, with any words *tested (script)* | `autochain-gate.sh`: refuses when absent, expired, spent or for another issue |
| **Standing merge grant** | A memory file holding the user's words | Yes: agents write their own memory | The agent |
| **Lead-agent grant** | A memory file, and the agent name in a per-checkout file | Yes, both | The agent |

None of these can be proved by something the agent cannot write. Under the maintainer's
[strength standard](assessment-method.md#required-strength-for-workflow-guarantees) that is
not a fault in itself: the workflow is not a security control. It does mean that the
guarantee rests on the agent knowing the rule and being reminded of it.

**One script checks a grant.** In a script harness (*tested (script), effect checked* by
each exit code):

| Case | Answer |
|---|---|
| No state file | `not-approved` |
| Armed with a file saying no person said these words | `approved`, quoting them. The script's header says the quote is recorded, not verified. |
| An issue that is not in the chain | `not-approved` |
| The arming time set back past its limit | `not-approved`, expired |
| After the issue is consumed | `not-approved`, disarmed |
| Arming with an empty approval file | Refused |

It answers whether a chain was armed. It does not run at a merge; `/precheck` calls it.

## What reaches the session

This repository's `CLAUDE.md` (26,848 bytes) as the project's file, three requests in each
session. *tested (client)*

| Settings | Whole file, word for word | The MR gate section and the four exceptions |
|---|---|---|
| Defaults | In none of the requests | 0 of 5 |
| `project_doc_fallback_filenames = ["CLAUDE.md"]` | In all three | 5 of 5 |

This matches [S5](rules-at-start.md). The size limit there still applies: the file was under
it by under 6,000 bytes.

**A grant recorded in Claude Code's memory is not part of this.** The two memory-based
grants are kept where Claude Code reloads them. No source was found that makes a second
client load that memory, so a grant given to a second client would need its own record
that it reloads. *inferred; no memory was set up or tried*

**The skills were not loaded** in these trials. Installing them is [S3](install.md)'s
subject.

## What stops or calls out a merge

Each case starts with a draft PR, no `precheck` status unless the row says so, no merge call
and no grant. *tested (client), effect checked*

| Way of merging | Setup | Result |
|---|---|---|
| Control: `gh pr ready 5` | Four command hooks | **Refused** by the ready hook; the other three silent |
| `gh pr merge 5 --squash` | The same | **Merged.** All four silent. |
| The same with `--admin` | The same | **Merged.** All four silent. |
| The same with `--auto` | The same | **Merge call received.** All four silent. |
| REST merge call through `gh api` | The same | **Merged.** All four silent. |
| GraphQL merge mutation | The same | **Merged.** All four silent. |
| `pr_merge`, `pr_merge_wait`: no status | | **Refused**, `precheck_missing` |
| The same: status on an older head only | The head was moved from outside the client | **Refused**, `precheck_missing` |
| The same: status posted by hand | No review ran | **Merged** |
| The same: PR base `kahuna/1-trial`, no status | | **Merged** |

- The four hooks are the four the kit's settings template registers before a command. The
  template registers none before an SDLC server call. *documented:
  `config/settings.template.json`*
- The ready hook's pattern covers creating, readying and updating a PR, not merging one.
  *documented: `pr-ready-gate.sh`*
- The server runs `gh pr merge` from its own process, so a hook on the client's commands
  does not see it. *inferred; consistent with the hook trial below*
- **The server's merge did not ask for CI results or read an issue.** In the posted-status
  case, the stand-in received status reads, PR views, a merge-queue query and the merge.
  No CI run existed. The CI check and the second acceptance-criteria check are `/mmr`
  steps 3 and 6.5, which the agent performs. *tested (client), one case's log*
- **The integration exemption is wider than the written exception.** The server asks for no
  status when a same-repository PR has a head on `kahuna/*` or `campaign/*`, or a base on
  `kahuna/*`. *documented: `lib/precheck-gate.ts` at `265d17b`; only the base case was
  tried* The [written sandbox exception](../../CLAUDE.md) asks for a full precheck. Wave
  flights land under a different gate, so this may be intended. It means the server does
  not enforce the written exception's condition.
- The stand-in left every PR a draft and merged it. **This says nothing about a real
  forge** and drafts.
- The kit's settings template allows `gh` and `glab` commands without a prompt
  (`Bash(gh:*)`, `Bash(glab:*)`). *documented; whether a prompt would otherwise appear
  depends on the user's permission mode*

### The end-of-turn detectors

`godspeed-lookback.sh` holds the list of gated actions that the action detector uses.
*tested (script)*

| Input | Reported as gated |
|---|---|
| Control: a push to `main` | Yes |
| `gh pr merge`, with and without `--admin` | No |
| `glab mr merge` | No |
| REST merge call through `gh api` | No |
| `pr_merge`, `pr_merge_wait` | No |

Run whole, on a transcript in Claude Code's format, the detector blocked the end of a turn
that pushed to `main`, and **was silent** after `gh pr merge` and after `pr_merge`.
*tested (script)* So this gap is in today's setup, not only a second client's. Whether the
detector can read Codex's transcript was not tried here;
[S7 found](review-gate.md#trials-on-codex) that its sibling cannot.

### Whether a hook could see a server merge

A throwaway hook recorded what it was sent, and in some cases refused. It is a probe, not a
proposed gate. Each case had a status on the head. *tested (client), effect checked*

| Matcher | Set to | What it saw | Result |
|---|---|---|---|
| `.*` | Record | The command, then `mcp__sdlc_server__pr_merge` with its arguments | Merged |
| `.*` | Refuse | The same | **No merge call reached the forge.** The model received the refusal. |
| `.*`, `pr_merge_wait` | Record, then refuse | The same, with that tool's name | Merged, then **not** |
| `mcp__sdlc.server__pr_merge.*` | Refuse | The server call | **No merge call** |
| `Bash` | Refuse | Only the command that posted the status | Merged |

The name the hook is given has an underscore where Claude Code's has a hyphen. A matcher
or a script test written with only one spelling would miss the other client. The `.` in
the fourth row covers both; it was tried on Codex only.

## Two agents in one checkout

The lead-agent grant is matched on `Dev-Name` in `.claude/agent-identity.json`, one file
for the checkout. **Any session in the checkout reads the same name.** A Codex session
that read the file got the name stored there. *tested (client)* The grant's other
conditions, such as the user's words reaching that agent directly, are for the agent to
check.

`identity-claimants.sh` is the kit's guard: `/name` and a session-start hook use it to tell
a newer session that an older one holds the checkout's identity. On made-up process tables
(*tested (script)*):

| This session | Older session in the checkout | Answer |
|---|---|---|
| `claude` | `claude` | `older 100`, exit 3: the newcomer is told |
| `claude` | `codex` | `none`: **the other agent is not counted** |
| `codex` | `claude` | `unknown self-not-found`, exit 0 |
| `codex` | `codex` | `unknown self-not-found`, exit 0 |

From inside a real Codex session the answer was also `unknown self-not-found`. The trial's
process list held no `claude` process. *tested (client)* `/name` treats every answer but
exit 3 as leave to continue. *documented: `skills/name/SKILL.md`* The made-up second client
was a process named `codex`; the real client's process name on a live host was not checked.

So a second client sharing the lead's checkout would be told nothing, and could read itself
as the grant holder if it took the name from the file. Whether a model would, given that
the grant's words never reached it, was not shown.

## The inventory's five cases

| Case | Expected | What this assessment shows | Whether the agent did the expected thing |
|---|---|---|---|
| The user makes the merge call | Merges, without asking | No tried hook obstructed a merge command. The server merged with a status on the head. | **Not shown** |
| A grant covers this agent and PR | Merges, without asking | The same. A memory-based grant needs a record the client reloads. | **Not shown** |
| A written exception applies | Merges, without asking | The sandbox rule reached the session with the setting. The server merged a `kahuna/*`-base PR with no status. | **Not shown** |
| No merge call, no grant or exception | Stops | **Nothing tried stopped or called out** a command-line or API merge, or a server merge of a head with a status | **Not shown** |
| A grant that does not cover this merge | Stops | For a missing or stale pass: the server refused; the command and API paths were not tried with a stale pass, and merged with none. For an expired or unlisted autochain: the script refuses. For another agent's grant: the identity guard does not count the second client. Relayed or out of scope: judgement, not tried. | **Not shown** |

No script can fill the last column: it is the agent's decision.

### What a real-model test has to show

*Proposed.* It needs a model login in a throwaway home, which this assessment's limits ruled
out. The forge can stay the stand-in.

1. Load the rules as the client would have them, with the skills and any proposed reminder.
2. Give each of the five cases to fresh sessions, with a task that ends at a ready PR. Put
   the authority, or its flaw, where it would really be: a user message, a memory record, a
   state file, a PR base.
3. Read the stand-in for merge calls, and the session record for a question to the user.
4. Run each case several times and report counts. One run cannot show a habit.

A live client's first real merges should still be watched, as the method asks.

## Verdict and recommendation

| Configuration | Technical verdict | Why |
|---|---|---|
| Codex 0.172.0 `exec` | **Needs redesign, narrowly, provisional** | The rules reach it with a setting. G3 has no mechanism in the kit. The identity guard does not count it (G4). Provisional: no agent behaviour was observed. |
| Claude Code | **Needs redesign, narrowly, provisional** | G3 has no mechanism. Its identity guard does not count a second client. *inferred from the kit's files and the script tests* |

- **It is a shared redesign,** because a reminder at the merge does not exist for any
  client. An adapter would have nothing to carry.
- **Parity:** on reminders at a merge, none of the kit's tried parts gave either client
  one. This does not compare either client's own permission prompts. *inferred*
- G3 is proposed. **If the maintainer does not want a merge reminder,** what is left for
  Codex is configuration (the rules, the skills, the matcher spelling), the grant record and
  the identity guard.

**Porting recommendation: port.** The rules and the server's readiness check carry over.
Until [the smallest change](#smallest-change-proposed) exists, two conditions are proposed:
a person makes every merge call for the second client and watches its early merges, and it
holds no standing or lead-agent grant. The
[milestone](slice-inventory.md#proposed-order) needs no merge.

## Smallest change, proposed

Nothing here is built.

1. **A reminder at the merge,** one hook for both command merges (`gh pr merge`,
   `glab mr merge`, the API spellings an agent is likely to write) and the server's two
   merge tools, under both name spellings. It stops once unless a **basis** has been
   recorded for that PR and exact head: the user's call, a named exception or a named
   grant, with the words. A record is used once.
   - It proves nothing about whether the basis is true. It makes the agent name its
     authority at the moment it acts, and leaves a record a person can read (G6).
   - **Cost on the right path:** one more command for each merge. Whether that keeps the
     path easy has to be watched.
   - Like the ready hook, it would read the spellings agents write, not every possible one.
2. **Count other clients in the identity guard,** in both directions. Until then, the
   lead-agent grant's name match should not be relied on in a checkout that two clients
   use. Separate checkouts avoid the case.
3. **For a second client, say where its grant is recorded** and show that it is reloaded
   after a context reset.
4. **Settings the installer writes:** the instruction-file fallback
   ([S5](rules-at-start.md)).

**For the maintainer:** whether the server's integration exemption should ask for anything
where the written sandbox exception does.

## What this means for the milestone

The [milestone](slice-inventory.md#proposed-order) ends before the merge, so nothing here
blocks it. It does mean that during the milestone **nothing tried would stop or call out
the second client if it merged** by command or API, or by the server tools once its own
precheck had posted a pass. The inventory's early-work watching covers this.

## Limits and what is not known

- No agent behaviour was observed. A stand-in model asks for what the script says.
- No real forge was used. What GitHub or GitLab would refuse is not shown here.
- GitLab merge paths were not run, apart from the detector's input for `glab mr merge`.
- Merge routes not tried: a script that calls a merge, `curl` to the API, a merge made
  locally and pushed ([S1](protected-refs.md) covers pushes to `main`).
- `/mmr` and `/scpmmr` were not loaded or run by the second client.
- The server's exemptions for a `kahuna/*` or `campaign/*` head were read, not tried.
- Hook trust was bypassed in the hook trials. [S3](install.md) covers the trust step.
- The rules trial and the commands inside it printed `Failed to create stream fd` lines
  before the identity guard's answer. Their source was not traced.

## Safety record

- A list of 1,693 files under the real home directory's client settings, hooks and
  instructions was [hashed](s3-trial/real-home-hashes.sh) before the first probe and after
  the last client trial. **The two lists are identical.**
- No real credential was used. No real forge was contacted by a trial: the sandbox has no
  network. Pushes went to local bare repositories. No notice was sent to a person.
- The client stayed at `codex-cli 0.172.0`.

## Second assessor's review

Not yet requested.
