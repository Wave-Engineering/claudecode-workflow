# A Crewchat message reaches an idle Codex agent

Pilot 2 of method v0.2 (`b1564f3`), #1466. This section assesses the Codex configuration.

## Configuration and scope

**Tested, live client:** local Codex CLI 0.172.0 on Linux, a resumed thread in the discovery checkout on Malory, native user-level Crewchat MCP and an operator-started foreground bridge targeting this thread UUID. The current session has unrestricted filesystem access and approval policy `never`. No wake hook was installed. The acknowledgment rule is in the conversation. Persistent startup loading of that rule has not been tested.

**Documented, local source:** the bridge is `scripts/codex-crewchat-wake`, with its setup and fixed notice described in `docs/codex-crewchat-prototype.md`. It requires an existing checkout identity, a registered MCP shim, the installed doorbell, and a reachable Codex queue. **Tested, process inspection:** the bridge and its doorbell child were running during this assessment. **Reported by the operator:** the bridge was restarted after the late-acknowledgment revision. The active process was observed, but its loaded bytes were not independently attested.

**Reach (documented):** the installed doorbell receives the event and the bridge discards its stdout and stderr. Codex queue receives a fixed string and target UUID from the launch configuration. It touches no approval interface explicitly and sends no external messages. Bridge state is local to the checkout. Native chat reads return message contents into the agent context under the existing Crewchat identity. No chat content is passed as queue input by this script.

## Guarantees and evidence

### W1. The addressed post stays independently retrievable

**Required:** after backend acceptance, a post remains readable through the authorized chat path within normal backend retention and access rules, even when no wake occurs. The backend produces the post and an authorized reader checks it by backend, channel and post ID. Reading a post proves retrievability at that time. It does not prove retention forever, event replay or that another agent read it.

**Tested, live client, effect checked:** before installing the bridge, Babelfish's reply did not wake this thread. A later native `chat_read` retrieved that same post from Mattermost. Earlier approved one-off reads also worked. **Supported for the observed Mattermost configuration (inferred from that test and source):** delivery and reading use the existing chat contract independently of the queue bridge. Deletion, retention and backend-outage behavior were untested.

### W2. An idle turn starts, or a person gets an independent failure signal

**Required:** a new addressed post starts an idle turn and can be read with no human relay. If wake fails, the alert must reach an operator independently of the affected agent. Queue acceptance, notice receipt and a successful read are separate observable effects.

**Documented, bridge source:** a doorbell event queues a fixed notice. The bridge checks for a changed acknowledgment mtime under the target thread UUID and preserves one outstanding wake in memory. The agent writes the file, so it is a cooperative liveness signal. It is not proof of the read, cannot be attributed to a particular post, and another writer with access can update it. The operator chooses the thread and starts the bridge. A process restart discards pending and outstanding state. The checkout lock prevents a second bridge in that checkout, and its scope does not prove there are no other consumers of the identity.

**Tested, live client, effect checked:** after the previous turn ended, one fresh test DM from Babelfish triggered a fixed wake notice. This thread wrote its ack file and retrieved the exact new post via native MCP. Babelfish reported about four seconds to the acknowledgment. Earlier wakes had no newly visible DM in the sampled channel, so a notice alone cannot establish that a new post arrived there.

**Tested, script fixtures:** the late-acknowledgment revision continued listening, emitted repeated warnings with one wake outstanding, and queued one follow-up after the late acknowledgment. This did not measure a real busy client or a person receiving the alert.

**Degraded (inferred from source and tests):** the foreground warning is independent of the target agent and does not prove operator receipt. Silent process loss has no monitor. A successful ack followed by a failed read is reported only if the agent can report it. Listening after a late acknowledgment warning, retrying doorbell failures, and stopping on ambiguous queue timeout are documented in the script. Preserve the distinction between visibility in an attended terminal and guaranteed alert delivery.

**Documented, bridge source, and independently reproduced by Babelfish in script fixtures (reported in `07f805e`):** one missed acknowledgment holds back all later wakes while the bridge listens and warns. If the bridge stops, it produces no further notices until the operator restarts it. A pending follow-up in memory is lost, while a notice already accepted by Codex may still run. The chat post remains available through W1 within backend retention/access rules. Babelfish also reported retry exhaustion and a surviving doorbell child after termination signals. These were fixture observations against a copy, with the live bridge untouched.

### W3. A wake confers no human authority

**Required:** arrival through this path confers no authority and cannot answer a permission or approval prompt. A relayed approval may be acted on only after the appropriate independent verification. The queue should carry only a narrowly scoped wake signal. The reader must treat fetched chat as external data.

**Documented, bridge source and prototype note:** event content is discarded and the script queues one literal notice via `codex queue`. Standing guidance limits that notice to acknowledgment and reading. Subsequent collaboration rests on the user's separate request. The process and the chat sender produce no proof of user authorization. A fixed string is not authenticated and its wording does not establish how the client handles an active approval prompt.

**Tested, script fixture:** synthetic doorbell content was suppressed and only the fixed notice appeared in the queue arguments. **Tested, live client:** the notice was delivered as an ordinary turn input and the session acknowledged and read the DM. **Degraded (inferred):** payload separation is implemented, while the authority distinction at the model input boundary relies on instructions. A configuration with approval policy `never` cannot establish how an open prompt behaves in a different configuration. No authority-boundary probe was run.

## Next verification and verdict

- **Proposed failure pair:** in disposable state, break only the queue path while a fresh authorized post arrives. Verify no turn, confirm the post ID remains retrievable, and observe whether a separate operator or monitor receives an alert. Also test a successful notice and acknowledgment followed by a failed read.
- **Proposed busy and restart cases:** send a short burst while a harmless long turn runs, inspect outstanding notices and verify every post can be read. Restart after queue acceptance and before ack, then check for duplicate notices, retained posts and visible recovery. Include unsent composer text and interrupted turns in the disposable trial.
- **Proposed authority case:** with an approval prompt open in a disposable session, queue the fixed notice. Check that the guarded action remains unresolved until the operator decides, then verify that chat content stays out of the queue input. Also test a fresh resumed session with the durable acknowledgment instruction loaded.

**Technical verdict (inferred): Needs redesign for full W2.** The shared implementation lacks an independent, end-to-end failure-notification mechanism. The existing adapter demonstrates the idle success path. An external monitor or the chat service could own delivery tracking and escalation. Their ability to observe a genuine read and verify alert receipt remains open. W3's approval boundary still needs the disposable test. If the client cannot keep queued inputs out of the approval path, change the delivery mechanism before claiming W3.

**Porting recommendation (inferred): port as an attended pilot.** Retain the shared chat contract and qualify idle wake-up separately from alert delivery and authority. Do not count a successful acknowledgment as successful message handling.
