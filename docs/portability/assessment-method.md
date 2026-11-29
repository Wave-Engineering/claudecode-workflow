# Portability assessment method

**Version 0.2: revised after pilot 1 ([comparison](push-gate-comparison.md)). It is not
settled until two pilots have used it.** (#1466)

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
- Where the policy disagrees with itself, take it to the maintainer. Do not quietly pick the
  strongest sentence.

Keep the **contracts the slice depends on** (such as a server rule or a later gate) apart
from the slice's own steps. Describe them, because the guarantee may rest on them.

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
| **Required strength** | What must be true for the guarantee to hold, such as "the checked agent cannot skip it" |
| **Enforcement as it stands** | Server, git, client hook, or written instruction. Say how it can be bypassed. |
| **Failure behaviour** | When the step fails or its result is unknown: block, alert and continue, or ask a person |
| **Per configuration** | Supported, degraded (say how), or unsupported, **measured against the required strength**, including for the client the step was built on. Say whether that configuration actually enforces the step. |

**A missing safeguard is always stated.** An adapter that cannot provide one reports it as
degraded or unsupported. It never drops it without saying so.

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
| **Needs redesign** | The shared step assumes one tool, or no adapter can keep its guarantee at the required strength |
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
no freezing step.

## What the pilots are testing

**Held as essential:** user outcome, guarantees, paired test, evidence and what it does not prove, who
produces and checks it, authority needed, enforcement, failure behaviour, the result per
configuration, evidence labels, and stating every missing safeguard. A pilot can still show
one of these is wrong.

**On trial:** evidence binding, required strength, client configuration (is it too heavy to
record?), Reach, the optional layer, the handling of judgement rules, the split between
verdict and recommendation (including "undetermined"), and the time box. The section on
changes after the pilots reports on each.
