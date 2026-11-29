# Slice inventory

A short list of the kit's [vertical slices](assessment-method.md), with a proposed order.
(#1466) It is a proposal: nothing here is assessed in detail or approved for building. A
detailed assessment of a slice happens shortly before it is built, under its own issue. Two
have had one, as pilots: [publishing tested code](push-gate-comparison.md) and
[waking an idle agent](wake-up.md). Since the pilots,
[S1](protected-refs.md) has had one too.

## How the list was derived

From every directory under `skills/` and every file under `scripts/hooks/` at `77847bc` (43
skills, the `_shared` directory, and 23 hook files), plus the hook registrations in
`config/settings.template.json`. Items were grouped by **what a user can do**, not by what
they are made of. Each skill and hook file appears below, in a slice or under
[Left out](#left-out). Grouping is a judgement: a detailed assessment may split a slice or
move an item.

**Layers** are proposals. **Core:** one agent, with the user approving each step that
matters. **Flow:** the agent carries a whole task to the merge decision. **Fleet:** several
agents working with delegated authority.

## Slices

| ID | What a user can do | Depends on | Layer | Skills and hooks |
|---|---|---|---|---|
| S1 | Rely on protected branches, release branches and tags changing only with their own authority | Forge rules, the agent's credential | Core | `pre-push-test-gate` (its refusal of protected deletes), `git-detect` |
| S2 | Have what is committed and pushed checked for secrets, knowing which paths and credentials the check does not cover. A client hook cannot promise that a secret never leaves. | S3 for the client's own check. A check at the forge would not need it. | Core | `secret-scan-gate`, `pre-stage-secrets-gate`, `git-detect` |
| S3 | Install the kit for one client without disturbing another | None | Core | No skill or hook: `./install` and the settings template |
| S4 | Tell whether the kit's safeguards are actually loaded | S3 | Core | `kit-hooks-alive` |
| S5 | Start a session that already knows the project's rules | S3 | Core | `/engage`, `/onboard`, `/ccfold` |
| S6 | Trace a piece of work from issue to branch to PR | S5, SDLC tools, a scoped credential | Core | `/issue`, `/ibm`, `/sdlc`, `/scp` |
| S7 | Have a change become ready only after review and checks on its exact head | S6, CI, S1, SDLC tools, a scoped credential, a verified way to tell a person | Flow | `/precheck`, `/review`, `/scpmr`, `/jfail`, `pr-ready-gate` |
| S8 | Have a change merge only with the user's approval | S7, S1, SDLC tools, a scoped credential | Flow | `/mmr`, `/scpmmr` |
| S9 | Be warned before pushing code that has not been tested | S3 | Core | `post-tool-test-sentinel`, `pre-push-test-gate` (its test reminder) |
| S10 | Continue long work across a context reset, resuming the right thing | S5 | Core | `/reseed`, `/nerf`, `reseed-revive`, `reseed-ack`, `context-reseed-gate`, `context-freshness-warn`, `post-compact-reread`, `post-tool-context-tracker`, `nerf/pre-compact`, `nerf/session-start-compact` |
| S11 | Address each agent by an identity of its own | S3 | Fleet | `/name`, `identity-collision-warn` |
| S12 | Exchange messages among agents and people | S11, a chat service | Fleet | `/owtx`, `/owrx` |
| S13 | Have a message reach an idle agent | S12, S15 for the failure alert | Fleet | `crewchat-waiter` |
| S14 | Have a question for the user tracked until the answer reaches the agent | S11, a list service | Flow | `/sqtk`, `sqtk-answer.jq`, `sqtk-asks-sync`, `sqtk-banner`, `sqtk-drain` |
| S15 | Be told when something needs the user's attention | S3 | Core | `/vox` |
| S16 | Take a design from an idea to a backlog ready to work | S5, S6 | Core | `/muse`, `/ddd`, `/devspec`, `/dod` |
| S17 | Have an approved set of issues carried to completion unattended | S6 to S8, S10, S14, S15 | Fleet | `/autochain`, `/assesswaves`, `/prepwaves`, `/nextwave`, `/wavemachine`, `/wave`, `/lazyriver` (the loosest fit), `wavemachine-stall-guard` |
| S18 | Hand a bounded backlog to a scoped helper agent | S11, S12, S6, S7, S8 | Fleet | `/grunt` |
| S19 | Leave a usable record of a troubleshooting session | S3, an external recorder service | Core | `/wtf`, `/wtf-now`, `/wtf-imout`, `/wtf-happened` |

Two dependencies are not slices, and a skill or hook list does not show them:

- **SDLC tools:** the SDLC server's tools for issues, branch checks, CI status and PRs, or
  command-line equivalents. The second assessor reports that, after a safe install, **this is
  what would stop their client first**: the chat server it has installed offers none of the
  issue, branch or check tools.
- **A way to tell a person:** by default `/precheck` posts its notice to a chat channel and
  also speaks it, which are parts of S12 and S15. S7 needs the smallest part of either, or
  another route that has been checked to reach a person. It does not need S13.

S18 depends on S7 and S8 because the helper's changes pass the same gates. As `/grunt` is
written, a helper's PR stops at ready, and the main agent runs its own precheck before any
merge.

## Proposed order

### On the path to the milestone

The milestone: **a second client fixes a defect in the kit and gets the PR through the kit's
gates.**

| Order | Slice | Why here |
|---|---|---|
| 1 | S1 protected branches | Needs no second client, and limits what every later step can damage. Pilot 1 found that the push hook let updates through once its marker existed (since #1468 it refuses those it can read, which is only a plain push command). It also reported a forge bypass, which was [corrected](push-gate-babelfish.md#4-keep-protected-refs-safe): a direct push to `main` should be refused (inferred, not tried), but the server has let one account open and merge its own PR with no review (seen on 2026-11-29), and none of the rulesets read restricts creating a `v*` tag or writing to `release/*` (inferred, not tried). Any other client given the same credential would inherit that. **Start the design of S2's client-independent check alongside it:** that part waits for nothing. |
| 2 | S3 install, minimal | Only enough to try anything client-specific, without disturbing a configuration that other sessions share |
| 3 | S4 safeguards loaded, minimal | Before relying on a safeguard under a new client, the user has to be able to see that it is there. Identifying what actually ran mattered in both pilots. |
| 4 | S5 rules at session start, minimal | The second client has to know the rules before it works under them. |
| 5 | S2 secrets | The kit's repos are public, so a pushed secret is exposed at once. The present check is a client hook, which a second client would not run unchanged. It follows the bootstrap because its client part needs S3. **Until it passes for the intended push path and credential, the second client does not push.** |
| 6 | S6 work tracking | The defect needs an issue, a branch and a PR. It needs the SDLC tools. |
| 7 | S7 ready after review and checks | The first gate that decides whether a PR is ready. It needs the way to tell a person. By pilot 1, it is also where "published code was tested" belongs, once changes to the validation are controlled independently. |
| 8 | S8 merge approval | The last gate. Qualify it before the second client holds a credential that can merge. |

**When the milestone is reached (decided by the maintainer, 2026-11-29):** the second
client's PR holds a precheck pass on its exact head and is in front of a person for the merge
decision. The pass comes from precheck run in the second client's own session; another
agent's run on the same head doesn't count. A merge that the person then makes does not show
that the second client *cannot* merge without approval. S8's own paired test has to show
that, whether or not any merge is made.

The [`precheck` status](../precheck-status.md) has no field that names the session that ran
precheck. Showing whose run the pass came from takes other evidence.

Pilot 1 argues for choosing the git hook or server wherever a safeguard in S1, S2 or S7 can
live there, because that serves every client at once. Which enforcement and which
credentials to use is left to the design of those slices.

### After the milestone

| Order | Slice | Why here |
|---|---|---|
| 9 | S10 context reset | One defect fix can fit in a session; sustained work cannot rely on that. |
| 10 | S11 identity | The three chat and delegation slices need it. |
| 11 | S12 messages | In one trial the second client used the existing chat tool with no code change, so the gap may be small. |
| 12 | S15 attention, the rest | S13 and S17 need a way to reach a person. S7 may already have brought part of it forward. |
| 13 | S13 waking an idle agent | Needed before agents can work without someone relaying. Pilot 2 found no failure alert at the required strength in either client. |
| 14 | S14 tracked questions | Delegated work depends on decisions coming back reliably. |
| 15 | S9 untested-push reminder | Late on purpose: pilot 1 found it is not a safeguard, and S7 carries the guarantee. It may be retired instead. |
| 16 | S16 design | Mostly written instructions, so it may work largely as it is. That is untested. |
| 17 | S19 troubleshooting record | Useful, and nothing depends on it. |
| 18 | S18 scoped helper | Delegates authority, so it waits for identity, messages and the gates. |
| 19 | S17 unattended runs | Last: it depends on most of the others and holds the most authority. |

## Left out

**Releases and deployment have no slice here.** Cutting releases, installing across a fleet
and deploying are governed by rules in `CLAUDE.md`, scripts and CI, with no skill or hook of
their own, so a list derived from skills and hooks cannot show them. S1 covers only who may
write a tag or release branch. They need a slice of their own before any second client is
given that authority.

No slice of their own:

| Item | Why |
|---|---|
| `/thoughts`, `/multithread` | Ways of holding a conversation: judgement guidance with no state or gate. Assess one only if a second client handles it badly. |
| `/view`, `/edit` | Small openers for desktop applications |
| `/man`, `/ccwork` | Help and a tour of the kit. Revisit with any layered or beginner install. |
| `/disc` | Deprecated in favour of `/owtx` and `/owrx` |
| `skills/_shared` | Shared recipes; assess them with the slice that uses them |
| `metrics.sh` | A logging helper that hooks use; part of whichever slice calls it |

**Outside what this list was derived from,** so possibly incomplete: the installer and other
scripts, the MCP servers, hook registrations that point outside `scripts/hooks/` (session
status reporting, the troubleshooting recorder, and two end-of-turn detectors that back
written rules), and the rules in `CLAUDE.md` that no skill or hook enforces. The last matter
most: a second client receives them only as instructions, and S5 should say which of them
can be observed.
