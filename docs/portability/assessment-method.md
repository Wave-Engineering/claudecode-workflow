# Portability assessment method

**Version 1.1: version 1.0 was revised from two pilots
([publishing tested code](push-gate-comparison.md) and
[waking an idle agent](wake-up.md)). Version 1.1 adds the
[required strength for workflow guarantees](#required-strength-for-workflow-guarantees).
Use this version.** (#1466, #1474)

## Why

The workflow's capability should survive a change of agent tool or model: so we are not tied
to one vendor, can work well where another tool is in use, and learn from a second way of
working. This method judges that one slice at a time, before anything is built.

It starts from one idea: **define a shared step by the evidence it produces and its authority
boundaries, and let each tool supply its own execution and lifecycle adapter.**

## What a vertical slice is

Something a user can do from start to finish, with a paired test that can be run on each
supported client configuration. The bad case must be handled correctly, and the good case
must get through. It includes everything it needs: instructions, skills, hooks, scripts,
saved state and tests.

| Slice | Not a slice (a horizontal layer) |
|---|---|
| A bad push is blocked, and a tested one gets through | Port the hooks |
| A message to an idle agent wakes it, and it reads the message | Port the chat tools |

Name a slice for its outcome, not for the mechanism that serves it today. A mechanism's
name can hide that it is asked to keep more than one guarantee.

## Guarantees come first

Before assessing, write down **each guarantee** the slice must keep, with the strength it
requires. Distinct guarantees get separate lines, and neither can stand in for another.
Verdicts are measured against these, not against what the present mechanism happens to do.

- Where code and prose disagree, say which source claims the guarantee, and judge whether
  the mechanism meets it.
- Where you find no authoritative source for a guarantee you think the slice needs, list it
  as proposed, and record who you propose should own it, if you know.
- Where the policy disagrees with itself, take it to the maintainer. Do not quietly pick the
  strongest sentence.

Keep the **contracts the slice depends on** (such as a server rule or a later gate) apart
from the slice's own steps. Describe them, because the guarantee may rest on them.

## Required strength for workflow guarantees

Decided by the maintainer, 2026-11-29. (Version 1.1)

**The workflow is not a security control. It exists to make the right thing easy and the
wrong thing hard.** Agents are told the rules, reminded at the right times (what the hooks
do), and trusted not to act in bad faith. Server rules and other outside controls are a
second layer, not what a guarantee rests on.

**Where authority comes from a grant, the rule has to live in the workflow** (the maintainer,
2026-11-30), not in a forge or anything else outside the agent. An agent may have been
granted the ability to approve its own work. A grant is the user's words, with what they
cover and their conditions. A forge records an identity and an approval, not a grant: a rule
requiring approval would refuse a granted merge, and a bypass for that identity would allow
more than the grant does. A server rule fits as a second layer where a rule has no
exceptions, such as no direct push to `main`. (The account of what a forge can express is the
assessor's, and is *inferred*.)

So the required strength of a workflow guarantee is: **the agent knows the rule, is reminded
at the right moment, and follows it.** Assess each part:

- **The rule reaches the agent,** at session start and again after a context reset.
- **Reminders fire.** Each reminder the guarantee relies on is shown to fire on that client.
  A reminder tuned to one model's habits may not suit another.
- **The right path stays easy.** A reminder or gate that gets in the way of the right action
  fails as much as one that never fires. The paired test checks both halves.
- **The agent follows it.** A script cannot show this. Watch a new client's early work, and
  say what was observed.

**The target for another client is parity with today's setup.** Do not mark a client
unsupported only because no server rule would stop it. A missing reminder is still stated.

This covers workflow guarantees. A security matter stands on its own, such as keeping secrets
out of a public repository.

## Client configuration

Results belong to a **client configuration**, not to a tool's name. Record:

- the client and its version;
- the surface: command line, desktop app, cloud, or other;
- trust, permission and hook settings;
- the sandbox;
- the human checkpoint that actually applies;
- **what was actually loaded and run.** Installed files can differ from the revision you
  meant to assess. Compare them and say how they differ.

A result counts for the configuration it was observed on and no other. A command-line
observation does not cover the same vendor's app or cloud service.

## Slice template

### About the slice

| Field | What to record |
|---|---|
| **User outcome** | One sentence: what the user can do |
| **Guarantees** | Each one, its required strength, and the source that claims it |
| **Paired test** | The bad case with its correct handling (such as: stopped, or alerted without losing anything), and the good case that must get through, **for each permitted path**. Name the state or side effect to check. If missing, stale or unknown evidence on some other path is a higher risk than the bad case, test that path too. |
| **Parts** | Rules, skills, hooks, scripts, saved state, outside services |
| **Depends on** | Other slices it needs |
| **Reach** | The data an adapter can read and what it can change across a trust boundary, and which outside parties receive that data |
| **Proposed layer** (optional here) | Core, Flow or Fleet. The slice inventory requires it. |

Layers are proposals for a later design. **Core:** one agent, with the user approving each
step that matters. **Flow:** the agent carries a whole task to the merge decision.
**Fleet:** several agents working with delegated authority. A tool need not support every
layer.

### For each shared step

Where a field is the same as in an earlier step, point to that step instead of repeating it.

| Field | What to record |
|---|---|
| **Purpose** | What the step guarantees |
| **Evidence, and exactly what it proves** | Name what it does *not* prove too. An acknowledgment shows a notice was handled, not that a message was read. |
| **Evidence binding** | What it attests to, with its version (such as a checkout and head commit, a thread, or one action), how long it holds, and what makes it invalid |
| **Who produces it, who checks it** | Say whether the agent being checked can write or forge it. If the change under test can alter the check itself, the evidence counts only when changes to the check are controlled independently: who may approve the validation policy, and who may attest to its result. |
| **Authority needed** | Who may take the action, and who may create the proof |
| **Required strength** | What must be true for the guarantee to hold. For a workflow guarantee, see [required strength](#required-strength-for-workflow-guarantees). |
| **Enforcement as it stands** | Server, git, client hook, or written instruction. Say how it can be bypassed. |
| **Failure behaviour** | When the step fails or its result is unknown: block, alert and continue, or ask a person |
| **Per configuration** | Supported, degraded (say how), or unsupported, **measured against the required strength**, including for the client the step was built on. Say whether that configuration actually enforces the step. |

**A missing safeguard is always stated.** An adapter that cannot provide one reports it as
degraded or unsupported. It never drops it without saying so.

Where one effect of a step could be mistaken for another, name each separately. For a wake:
the notice was queued, it was acknowledged, the message was read, and a person received any
alert.

## Evidence labels

Put a label beside each piece of evidence and each **material conclusion**: one that a
verdict, a recommendation, a support level or a statement of enforcement rests on. Other
sentences need none.

- **tested:** observed by running it. Say on which configuration, and how: in a **script**
  harness with simulated input, or in a **live client**. Add **effect checked** when the
  state or side effect itself was read afterwards. A dry run or a simulated payload shows
  only the decision.
- **documented:** read in the tool's documentation or source. Name the page, or the file and
  version.
- **inferred:** reasoned from other facts. Not yet checked.

A claim about a configuration is tested on it where it can be. An assessor does not mark it
tested without having watched it run there. Another assessor's result is cited as reported
by them. A single passing run is reported as one run.

## Probing safely

An assessment can change the thing it assesses: in pilot 1, an ordinary command satisfied
the gate being assessed.

- Isolate a probe's state, and check it before and after.
- Record any change you did not intend.
- Use a disposable session where you can, and reset only state the probe owns, so that no
  one's real state is undone.
- Never try an unsafe action on a real target to see whether it is stopped. Use a throwaway
  one.

## Rules that evidence cannot cover

- **Quality:** evidence can show that a review ran, not that it was good. Judge quality with
  inputs whose right answer is known, such as changes with planted defects.
- **Judgement rules:** a rule belongs in the shared contract when it states an outcome or a
  decision boundary, such as what a review must catch or when to escalate to a person. Test
  it with worked examples and observed decisions. Say so if adherence cannot be observed.
- **Habit corrections:** a remedy for one model's habit belongs in that model's or tool's
  overlay. The outcome it protects stays in the shared contract. Say what habit it
  corrects, and do not assume another model shares it.

## Time box

Each assessor spends **at most 60 minutes** on one slice. This is a ceiling, not a target.
When it is reached, record what is still unknown and the experiment that would settle it.

## Verdict and recommendation

These are two separate calls.

**Technical verdict**, one per client configuration, measured against the stated
guarantees. An assessment may add what merely keeping today's mechanism would need, if it
says that is a smaller question.

| Verdict | Meaning |
|---|---|
| **Works as is** | Passes the paired test with no change |
| **Needs an adapter** | The shared step holds; tool-specific execution or lifecycle code is needed |
| **Needs redesign** | Meeting the stated guarantee at its required strength calls for changing or adding a shared contract or mechanism. This includes guarantees that no current configuration provides. A client-specific adapter alone is insufficient. Record why the missing part belongs in the shared layer. A guarantee missing in every client can still be adapter work if the shared mechanism already supplies all it needs. |
| **Undetermined** | The evidence is not enough to choose even a provisional verdict. Name what is missing. |

A verdict that rests on an unknown is marked **provisional**.

**Porting recommendation:** port, not worth porting (state what is lost and why that is
acceptable), or no recommendation yet. This is a product judgement, so it can sit beside any
technical verdict: a slice can need only an adapter and still not be worth porting. The
assessor recommends; the maintainer who decides what gets built makes the call.

## How two assessors work

For the first pilot, each assessor writes without reading the other's draft. Checkouts on
one machine can share files and one git repository, so nothing enforces this: it is a
written instruction.

1. Each assessor keeps its draft uncommitted and does not read the other's.
2. When finished, each freezes its draft in a way the other can check later. In the first
   pilot, send the file's SHA-256, which reveals nothing about the content. A timestamped
   attachment or frozen revision also serves where showing the content early does no harm.
3. When both are frozen, they share the drafts, compare them, and list each disagreement as
   **settled** (and how) or **open**.

Later slices can be divided, with each assessment reviewed by the other assessor. They need
no freezing step. **Whoever built the thing assessed gets an independent check** of their
account: their evidence about it comes from its producer.

**Keep any test harness reproducible:** the harness, the exact input it was pointed at (such
as a file's SHA-256), how it was run, and the effects expected. Where an assessor's own test
fixture was not preserved, record that as a limitation.

## Changes after the pilots

### What changed

| From | Change |
|---|---|
| Pilot 1 | Guarantees are written down before assessing, and verdicts are measured against them. Contracts a slice depends on are kept apart from its own steps. |
| Pilot 1 | A slice is named for its outcome. |
| Pilot 1 | "Tested" says script or live client, and whether the effect was checked. Another assessor's result is cited as reported. |
| Pilot 1 | "Supported" is measured against required strength, including for the client the step was built on. |
| Pilot 1 | The configuration records what was actually loaded and run. |
| Pilot 1 | The good case covers each permitted path. A step may point to an earlier step's fields. |
| Pilot 1 | Evidence from a check the change can alter needs independently controlled changes to that check. |
| Pilot 1 | A new section on probing safely. |
| Pilot 2 | "Needs redesign" covers a guarantee that no current configuration provides, when it needs a shared mechanism. |
| Pilot 2 | A guarantee with no authoritative source found is listed as proposed. |
| Pilot 2 | Effects that could be mistaken for one another are named separately. |
| Pilot 2 | A builder's account of their own work is checked independently. |
| Pilot 2 | Harnesses are kept reproducible, and a lost fixture is recorded. Neither pilot's own probes met this. |

### What was on trial

| Trial item | Result |
|---|---|
| Evidence binding | **Kept.** It decided pilot 1: the marker was bound to a session, and to none of the code being pushed. |
| Required strength | **Kept as essential.** It separated "redesign" from "adapter", and showed up what the originating client did not meet. |
| Client configuration | **Kept.** It fitted in a paragraph, and identifying what actually ran mattered. Pilot 1 found installed hooks that differed from the pinned ones. In pilot 2 the second client's bridge process and file version were observed, but that those bytes were what it had loaded was only inferred. |
| Reach | **Kept.** It found command text going into a local log, and message bodies going into model context. |
| Optional layer | **Unchanged.** No pilot depended on it. |
| Judgement rules | **Unchanged and barely tried.** Pilot 1 found habit corrections for the overlay. Neither pilot tested a judgement rule. |
| Verdict apart from recommendation | **Kept.** "Undetermined" was never used, so it is untested. |
| Time box | **Unchanged and untested.** No assessment came near 60 minutes. |

Not covered by either pilot: a slice that is mostly judgement, and one with a single
assessor.
