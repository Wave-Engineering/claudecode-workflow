# Portability assessment method

**Version 0: a draft for critique. It is not settled until two pilots have used it.** (#1466)

## Why

The workflow's capability should survive a change of agent tool or model: so we are not tied
to one vendor, can work well where another tool is in use, and learn from a second way of
working. This method judges that one slice at a time, before anything is built.

It starts from one idea: **define a shared step by the evidence it produces and its authority
boundaries, and let each tool supply its own execution and lifecycle adapter.**

## What a vertical slice is

Something a user can do from start to finish, with a test for the bad case and a test for the
good case, that can be run on each supported tool. It includes everything it needs:
instructions, skills, hooks, scripts, saved state and tests.

| Slice | Not a slice (a horizontal layer) |
|---|---|
| A bad push is blocked, and a tested one gets through | Port the hooks |
| A message to an idle agent wakes it, and it reads the message | Port the chat tools |

## Slice template

### About the slice

| Field | What to record |
|---|---|
| **User outcome** | One sentence: what the user can do |
| **Paired test** | The bad case that must be stopped, and the good case that must get through |
| **Parts** | Rules, skills, hooks, scripts, saved state, outside services |
| **Depends on** | Other slices it needs |
| **Proposed layer** | Core, Flow or Fleet (see below) |
| **Reach** | What each tool's adapter can read or change, and which outside parties receive that data |

Layers are proposals for a later design. **Core:** one agent, with the user approving each
step that matters. **Flow:** the agent carries a whole task to the merge decision.
**Fleet:** several agents working with delegated authority. A tool need not support every
layer.

### For each shared step

| Field | What to record |
|---|---|
| **Purpose** | What the step guarantees |
| **Evidence, and exactly what it proves** | Name what it does *not* prove too. An acknowledgment shows a notice was handled, not that a message was read. |
| **Who produces it, who checks it** | Say whether the agent being checked can write or forge it |
| **Authority needed** | Who may take the action, and who may create the proof |
| **Enforcement strength** | Server, git, client hook, or written instruction. Say how it can be bypassed. |
| **Failure behaviour** | When the step fails or its result is unknown: block, alert and continue, or ask a person |
| **Per tool** | Supported, degraded (say how), or unsupported |

**A missing safeguard is always stated.** An adapter that cannot provide one reports it as
degraded or unsupported. It never drops it without saying so.

## Evidence labels

Label every claim:

- **tested:** observed by running it. Say on which tool and version.
- **documented:** read in the tool's documentation or source. Name the page, or the file and
  version.
- **inferred:** reasoned from other facts. Not yet checked.

A claim about a tool is tested in that tool where it can be. One tool's agent does not mark a
claim about another tool as tested unless it watched it run there. A single passing run is
reported as one run.

## Rules that evidence cannot cover

- **Quality:** evidence can show that a review ran, not that it was good. Judge quality with
  inputs whose right answer is known, such as changes with planted defects.
- **Judgement rules** (for example, when to act and when to ask): record them with the slice,
  say how adherence could be observed, and say so if it cannot be.
- **Habit corrections:** a rule that corrects one model's habit belongs to that model's or
  tool's overlay, not to the shared step. Say what habit it corrects. Do not assume another
  model shares it.

## Time box and verdict

Each assessor spends at most **60 minutes** on one slice. When the time is up, record what is
still unknown and the experiment that would settle it. A verdict that depends on an unknown
is marked **provisional**.

Each assessment ends in one verdict per tool:

| Verdict | Meaning |
|---|---|
| **Works as is** | Passes the paired test with no change |
| **Needs an adapter** | The shared step holds; tool-specific execution or lifecycle code is needed |
| **Needs redesign** | The shared step itself assumes one tool |
| **Not worth porting** | State what is lost and why that is acceptable |

## How two assessors work

For the first pilot, each assessor writes without seeing the other's description. To show
that the first one written was not changed afterwards, its author sends the file's SHA-256
before the other is shared. Then both compare and list each disagreement as **settled** (and
how) or **open**. Later slices can be divided, with each assessment reviewed by the other
assessor.
