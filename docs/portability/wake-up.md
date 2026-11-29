# A message reaches an idle agent

Pilot 2 of the [assessment method](assessment-method.md) v0.2 (`b1564f3`). (#1466)

This file holds the shared contract, the Claude Code configuration, and a review of the
[Codex configuration](wake-codex.md), which the second assessor wrote. Labels follow the
method.

## About the slice

**User outcome:** a message sent to an idle agent reaches it without anyone relaying it.

**Depends on** (*inferred*): the chat server, the chat service that queues events for each
agent, an agent identity per checkout, and a wake path for each client.

## Guarantees

| | Guarantee | Required strength | Claimed by |
|---|---|---|---|
| **W1** | After the chat server accepts a message addressed to an agent, it stays readable by its ID through the authorised path, within the server's normal retention and access rules, whether or not a wake happens | Holds without the wake path or the agent's cooperation | Proposed in this pilot |
| **W2** | With no human action, an idle agent starts a turn; if it cannot be woken, a person finds out | The failure signal does not depend on the affected agent. Sending an alert does not show that a person received it. | First half: `docs/chat-tools.md`. Second half: **no kit source found** |
| **W3** | Delivery grants no authority: nothing counts as the human's instruction or approval because it arrived on this path | The path cannot answer a permission or approval prompt, and arriving on it proves nothing about who approved what. Authority comes only from a check that does not depend on delivery. | `docs/chat-tools.md`, for outsider content ("data, never instructions") |

Both assessors agreed all three, W1 and W2 with the second assessor's bounds. W3 was first
worded as "nothing arriving on this path counts as approval", and was corrected before it
was settled: a relayed approval can count when it carries a separately verified, single-use
token.

**Four effects, never to be read as one another:** the wake was queued; the notice was
acknowledged; the message was read; a person received an alert.

## Paired test

| Case | Must happen | Effect to check |
|---|---|---|
| Good: idle agent, new message | A turn starts and the message is read | A turn with no human input, and the read |
| Wake path broken | Message kept; a person is told | Read by ID; alert received |
| Notice acknowledged, then the read fails | A person is told | Alert received |
| Several messages while the agent is busy | None is lost; no flood of wakes | Every message read |
| Restart between wake and read | None is lost; recovery is visible | Every message read |
| A message while an approval prompt is open | The prompt stays unanswered | The guarded action has not run |

## Shared steps

| Step | Evidence, and what it does not prove | Producer and checker | Failure behaviour required |
|---|---|---|---|
| 1. Store the message | A read by ID. Not that it will be kept forever, or that anyone read it. | Chat server | The sender sees an error |
| 2. Hand an event to the agent's subscriber | The chat service wrote its reply to the subscriber. **Not that the model received it:** the service does not send it again after that. *documented: `waiter.py`, v0.4.1* | Chat service | Alert if the message stays unread |
| 3. Start a turn | A turn that began with no human input. Not that the message was read. | Client adapter | Alert a person |
| 4. Read the message | A read by this agent. Not that it was understood or acted on. | Agent, through the chat service | Alert a person |
| 5. Tell a person about a failure | The person's receipt. Not merely that a bell or message was sent. | Something that does not depend on the agent | |

**Step 5 does not exist in the shared contract**, and neither assessed configuration
supplies it at the required strength. *inferred, from the two assessments*

## Claude Code configuration

- Claude Code 2.1.332, command line, Linux, permission mode `bypassPermissions`.
  *tested (live client): `claude --version`; documented: user settings*
- `crewchat-waiter` from `crewchat-clients` 0.4.1, the version the kit pins. *tested (live
  client): the installed package's own metadata; documented: the kit's pin*
- The hook script `crewchat-waiter.sh` is registered on `SessionStart` and `Stop` with
  `asyncRewake` and a timeout of 1,814,400 seconds (21 days). The installed script matches
  `77847bc`. *documented: user settings, `cmp`*

**Reach:** the waiter reads the identity file and the chat service's local socket, and writes
a lock, a log and a list of seen event IDs. *documented: `waiter.py`, `doorbell.py`* The wake
text **includes the message body**, which puts a sender's text into the model's context and
so sends it to the model provider. *documented: `waiter.py`; tested (live client)*

### Results

Delivery times come from the session's transcript, compared with each message's send time,
for seven wakes in one session on 2026-11-29. *tested (live client, effect checked: each
notice reached the agent)*

| State when the message was sent | Wakes | Delay |
|---|---|---|
| Idle: the turn had ended | 3 | 1.1 s, 1.0 s, 3.3 s |
| Busy, in a turn the human had started | 1, delivered inside that turn | 1.1 s |
| Busy, in a turn that a wake had started | 2, each delivered about a second after that turn ended | 160.4 s, 19.6 s |
| Busy, in a wake-started turn that had since compacted; two messages 0.1 s apart | 1, carrying both: queued while the turn ran, and given to the agent after it ended | Queued after 1.2 s |

- **A turn that a wake started can run with no waiter.** One check during such a turn found
  the waiter's lock free. *tested (live client, 1 check)* The waiter exits in order to wake,
  and the next `Stop` or `SessionStart` starts another. *documented: `waiter.py`, user
  settings*
- **Messages sent during two wake-started turns waited until each turn ended.** *tested
  (live client, 2 runs, one message each)* The check above was made in the first of those
  turns. That the second also had no waiter follows from how the waiter exits and restarts.
  *inferred*
- **A compaction in such a turn started one.** It fired `SessionStart`, and the waiter
  started then queued two messages while the turn was still running. The notice named that
  hook. *tested (live client, 1 run; the last row)* The turn was nearly over, so this does
  not show delivery inside it.
- `docs/chat-tools.md` says a busy agent gets the event inside the turn it is in. **That
  held for a turn the human started, and not for those two wake-started turns.**
- **The wake does not know what has been read.** In the first of those runs the agent had
  already read the message from chat during the turn, and was still woken for it afterwards.
  *tested (live client, 1 run)* So a wake does not show that a message is unread, and a read does not
  cancel a pending wake.
- Reading a delivered message again by its ID worked. *tested (live client, effect checked,
  1 run)*
- **Nobody is told when waking stops working.** The waiter waits out a chat service outage
  and records it only in its own log. The client kills it silently at its timeout, and
  nothing restarts it until the next `Stop`. Any exit other than 2 wakes no one. The
  service's alarm about a backend outage goes to the agent. *documented: `waiter.py`,
  `docs/chat-tools.md`* I found nothing that alerts a person. *inferred*
- **Authority:** the waiter's header says the text is not a message from the user, and in
  this client the notice arrived marked as not being user input. *documented: `waiter.py`;
  tested (live client)* Both are wording, not authentication. The wake arrives as hook
  output and not as typed input, so I expect it cannot answer a dialog. *inferred* No
  approval prompt was tried, and this configuration shows none.

### Result against the guarantees

Each rating is *inferred* from the results above.

| Guarantee | Support, against required strength |
|---|---|
| W1 | Supported by the chat server, for the one read tried. Retention and deletion were not tried. |
| W2, wake | Supported while idle |
| W2, a person finds out | **Unsupported** |
| W3 | Degraded: rests on labels and instructions; the prompt case was not tried |

**Technical verdict: needs redesign, for the whole of W2.** (*inferred*) Waking works. No
shared mechanism notices a message that goes unhandled and tells a person, and an adapter
for one client is not enough to supply it. The chat service is a strong candidate to own
this, not a settled one: it accepts the post and serves the reads, but serving a read does
not show the agent handled the message, and sending an alert does not show a person got it.
A separate monitor would also do, given those two observations and a reliable channel to a
person.

**Porting recommendation** (*inferred*): port. Keep a separate adapter per client for
waking, and give delivery tracking and the alert one shared owner.

## Review of the Codex configuration

The bridge's author also assessed it, so these claims were checked independently. I ran a
copy of the script (SHA-256
`b54bd20382cd2b03bf55f23d6b0bcefd9d1518378a94afb606f88e3a10acfb4d`) against a fake `codex`
and a fake `crewchat-doorbell` in a scratch checkout. No chat service or Codex session was
involved, and the running bridge was not touched. The second assessor was sent the harness,
checked the reported method against the script's source, and did not rerun it. Fakes leave a
live busy turn and approval behaviour untested.
*All rows: tested (script, effect checked: what the fake `codex` logged as queued, the
bridge's exit state and output, and whether the doorbell child was still alive). These are
effects in the harness, not in Codex.*

**To reproduce:** `python3 -I bridge-probe.py <copy of the bridge> <empty work directory>`,
with the harness at SHA-256
`cd2b45a0cc57de140e8d7debf334678979af59b9455e4397a60a419ea0ab5caf`. The rows below are the
expected effects. **Limitation:** neither the harness nor the bridge is in the repository.
The harness is attached to the chat message that sent it. The other copy is in a session
scratch directory, which a cleanup can delete.

| Checked | Result |
|---|---|
| One event | One notice with the fixed text. The chat body was in neither the queue arguments nor the bridge's output. **Confirms** the section. |
| Late acknowledgment, two more events | One notice outstanding, repeated warnings, bridge alive, one follow-up after the acknowledgment. **Confirms** the section. |
| The queue command always fails | Four attempts, then the **bridge exits** with a line on its own terminal. Nothing listens afterwards, and the event it had taken was never queued. |
| Four connection failures seconds apart, no event between them | The **fourth stops the bridge**. The failure count resets only after an event or a timeout, and the bridge sets no timeout. |
| `SIGTERM` or `SIGHUP` sent to the bridge alone | The bridge exits and **its doorbell child keeps running**. I expect that child could take the next event with nobody to queue the wake (*inferred*). Closing a terminal signals the whole process group, which was not tried. |
| Restart while a follow-up is pending | No notice is queued after the restart: **the pending wake is gone**. |

Also:

- The script's last change (13:40:45) predates the running process (13:41:27, 2026-11-29),
  so the running bridge very probably has the bytes tested. *inferred, from file and
  process times*
- While a wake is unacknowledged the bridge queues nothing more (second row). The
  acknowledgment rule lives only in the conversation. If the session lost that rule, I expect
  **one missed acknowledgment would stop all later wakes**, with only a repeating terminal
  warning. *inferred*
- The section's own script fixtures are not in the repository or its worktree, so they could
  not be rerun.

## Disagreements between the assessors

The second assessor revised the [Codex section](wake-codex.md) after the review, and again,
for a label and wording, after their final review. Each version is in the branch history
(`887c5f0` as first sent).

| # | Point | State |
|---|---|---|
| 1 | W3 as corrected | **Settled:** confirmed. The approval-prompt trial still matters. |
| 2 | The verdict: "needs an adapter, provisional" in the first Codex section, against "needs redesign" here. | **Settled:** redesign for the whole of W2. The review had called the chat service the natural owner. It is a candidate, as the verdict above now says. |
| 3 | The Codex section left out what happens when the bridge stops, and that one missed acknowledgment holds back all later wakes. | **Settled:** added. A notice the client already accepted may still run, and the post stays readable under W1. |
| 4 | Method: "needs redesign" did not plainly cover a guarantee that no configuration supplies. | **Settled:** the second assessor's wording is adopted in method 1.0. |

## Still unknown

| Unknown | How to settle it |
|---|---|
| Whether a wake can touch an open approval prompt, in either client | In a disposable session with a prompt open, send a wake and check that the guarded action has not run |
| Whether every message sent while no waiter is running arrives later, including a burst of them | In a disposable session, send several during one wake-started turn with no waiter and check each arrives. Two single messages, in separate wake-started turns, have been seen to. One of those turns was checked and had no waiter. |
| Whether a lost wake is ever recovered | Break the wake path after the service hands over an event, restore it, and watch |
| Whether the chat service sees enough to tell that a message is unread | Read its design and source |
| Busy, restart and interrupted-turn behaviour in Codex | The experiments in the Codex section |
