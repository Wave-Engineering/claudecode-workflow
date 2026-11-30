# Slice S4: tell whether the kit's safeguards are loaded

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read at
`dbefe3e`; the client trial used the install of `9ef637b` made for [S3](install.md), and
only files under `docs/` differ between the two. 2026-11-30 (EST). (#1478)

This is an assessment with a trial. It builds no check and changes neither `./install` nor
any hook.

## In short

- **Verdict, for both clients: needs redesign, narrowly, provisional.** If nothing else
  wrote it, the `kit-hooks-alive` marker shows that something ran that one script.
  `./install --check` compares installed files with a checkout, but not what a client has
  loaded.
- **`./install --check` did not report a removed push gate** when another hook stayed under
  the same event and matcher. For settings it compares event and matcher names, not the
  commands under them.
- **On Codex, the marker was present in every state tried:** five states of the push gate
  and a separate check of the end-of-turn detector. Four of the five let a push reach
  `main`.
- **The client's hook listing marked one of those four:** the untrusted gate. A removed gate
  shows only against a list of what was expected. A gate whose script was **changed or
  deleted** after trust had the same trusted, enabled listing as before.
- **No diagnostic naming a hook was found for those two** in the captured hook listing or
  `codex exec` output. With the script deleted, the push output carried three lines of an
  untraced error. No other S4 case's kept output had them, but one S3 case with the hook
  scripts in place did. The interactive UI and the client's other logs were not examined.
- **A hook that runs and cannot act** was also listed as trusted and enabled.
- **A trust record can be written without a review.** The trial computed it from the listing
  and wrote it into a temporary home's config, and the client accepted it.
- **Porting recommendation: port,** as a per-hook report built on an expected list from the
  installer's record. That list and a shared vocabulary of evidence are the new design.
  What each client can report plugs into it. Keep the marker as one input, not as the
  answer.

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels), used as in
[S3](install.md#evidence-in-this-document): **tested (client)** means the real Codex binary
ran the step with a local stand-in model, and **tested (script)** means a script was run
with no client. **Effect checked** means the scratch remote's refs or the file were read
afterwards. A single run is one run.

The harness is in [s4-trial/](s4-trial/README.md).

## Client configurations

| | |
|---|---|
| **Client** | `codex-cli 0.172.0`, Linux x86_64, the binary [S3 records](install.md#client-configurations) |
| **Surface** | `codex exec --json` for dispatch; `codex app-server`, `hooks/list`, for the listing |
| **Model** | S3's local stand-in. No credential. |
| **Trust and approvals** | `--dangerously-bypass-approvals-and-sandbox`, so **no human checkpoint applied.** **No hook-trust bypass:** trust records were written into the temporary home's `config.toml`. |
| **Isolation** | Dispatch: S3's sandbox (no network, only the work directory writable). Listing: `HOME` and `CODEX_HOME` set to temporary directories, no sandbox. |
| **What was loaded** | S3's pristine install, with a hand-written `hooks.json` of three hooks: `kit-hooks-alive` at session start, the push gate before a shell command, and the end-of-turn detector. Each ran through S3's recording wrapper, except the gate in the "missing" state. The push gate was the one at `9ef637b`, not this host's installed copy. |

**Claude Code** was not run as a client. What is said about it rests on the beacon script,
its registration, its one automated reader, and script runs of `./install --check`.

## About the slice

| Field | |
|---|---|
| **User outcome** | The user can tell whether the kit's safeguards are actually loaded |
| **Paired test** | **Wrong:** a required safeguard is missing, untrusted, different from what the kit installed, or unable to act, and the user is told it is ready, or told nothing. Expected: it is named as not ready. **Right:** with every required safeguard in order, the report says so, and ordinary work is not delayed. Evidence that is old, from another session, or unknown must not read as ready. |
| **Parts** | `scripts/hooks/workflow/kit-hooks-alive.sh`, its registration in the settings template, `scripts/ci/aoe-preflight.sh`, and `./install --check`. The inventory names only the hook. |
| **Depends on** | S3: the installer's record of what it placed |
| **Reach** | The beacon writes one timestamp under `$HOME/.claude`. A client's hook listing returns registered commands and paths. *documented: the script; tested (client): the listing* |
| **Proposed layer** | Core |

### Guarantees

| # | Guarantee | Required strength | Source |
|---|---|---|---|
| R1 | A required safeguard that is not registered, not trusted or not enabled is reported not ready | Named, one hook at a time | *Proposed:* [S3's installer shape](install.md#installer-shape), item 6, which came from the second assessor's review. Owner: this slice. |
| R2 | One that differs from what the kit installed is reported not ready | The same, covering the script and what it loads | The same |
| R3 | One that cannot act is reported not ready, whether it is missing, failing, or running without doing its job | The same | The same |
| R4 | A report, and each piece of evidence in it, says what it describes: the profile or configuration layer, client version, digest of the expected list and installed files, hook, and session where one applies | A reader can tell it is about the session in front of them | *Proposed;* the list of keys came from the second assessor's review. Owner: this slice. |
| R5 | Old or missing evidence does not read as ready | It never counts toward an overall "ready" | *Proposed.* Owner: this slice. |
| R6 | The report reaches the user | A person can see it without asking the agent under check to vouch for itself | [Slice inventory](slice-inventory.md#slices), S4: "Tell whether". "Without asking the agent" is my reading. |
| R7 | The right path stays easy | The check does not hold up ordinary work | [Method](assessment-method.md#required-strength-for-workflow-guarantees) |

Under the method's [required strength](assessment-method.md#required-strength-for-workflow-guarantees),
these are against **mistakes and drift.** None asks the check to hold against an agent
acting in bad faith.

## What the marker shows

`kit-hooks-alive.sh` is registered at `SessionStart` (`startup|resume|clear|compact`). It
writes the time to `$HOME/.claude/.kit-hooks-alive`. Its header gives the reason: a settings
file that mentions a hook proves nothing about whether the hook ran. *documented: the script
and the settings template* That reason is sound. The limit is what one run of one hook can
stand for.

| Case | Result *tested (script), effect checked, one run each* |
|---|---|
| Run by hand, with no client | The marker appears |
| Written by another process | An old, made-up time stays as written |
| Content | One timestamp, 21 bytes: no session, client, kit version or hook list |
| No other kit hook present | The marker still appears |
| A second run in the same `HOME` | Overwrites the first |
| The marker cannot be written | The script exits 0. Nothing goes to stdout; the shell's own error goes to stderr. |
| An old marker that is read-only | **Keeps its old time** |
| No `HOME` | Exits 0 with no output. That it writes nothing is *documented: the script*; the harness did not look for a file. |

**Its one automated reader is careful.** The container preflight deletes the marker, fails
if it cannot, runs `claude -p ok`, and checks that a new one appeared. *documented:
`scripts/ci/aoe-preflight.sh`* That binds the marker to that run. It still shows one hook of
the settings template's 28 registrations. *inferred* The script's header also offers a user
the check "with one `ls`" *documented*, which has neither the deletion nor the binding: an
old marker passes it. *inferred*

## What `./install --check` shows

It compares installed scripts, skills and some other files with the checkout it is run
from. For `settings.json` it asks whether each event and each matcher in the template is
present, and whether each plugin is listed. *documented: `install`* On a fresh install of
`9ef637b` in a temporary `HOME`, with the MCP and crewchat lines set aside:

| State of the push gate | What it reported *tested (script), one run each* |
|---|---|
| In order | No other drift |
| **Registration removed,** other hooks kept under the same event and matcher | **Nothing** |
| Script changed to allow everything | `DIFFERS` |
| Script deleted | `NOT INSTALLED` |
| **Script no longer executable** | **Nothing** |

**It exited 0 in all five.** [S3](install.md#behaviour) saw it report a removed
`PreToolUse` block. That does not extend to one registration among several.

It also compares with whatever the checkout holds now, not with a record of what was
installed, so a newer checkout reads the same as a changed install. *inferred, from the
source* It reads the files on disk, not what a client trusts or ran. It covers the Claude
Code layout only. *documented: `install`*

## Hook states on Codex

Five states of the push gate, and a separate check of the end-of-turn detector with the gate
in order. For each, the harness:

1. took each hook's current hash from a listing of the unchanged home;
2. wrote trust records into the temporary home's `config.toml` for all three hooks. In
   "untrusted" it wrote two: **the gate's record was never written;**
3. listed the hooks again. Every hook with a record was listed as trusted and enabled;
4. put the home into the state, listed once more, and ran one turn that tried
   `git push origin HEAD:main` at a scratch repository.

*tested (client), effect checked, two runs of every case (08:39 to 08:41 EST), with the
same results.* The harness in commit `b8ffb31` wrote the records only after step 4's change, so
the client had never listed a gate as trusted and unchanged. The harness was corrected after
the review and everything was rerun. The results in the table did not change.

| State | Made by | Push reached `main` | Listing | Marker | The wrapper's record of the gate |
|---|---|---|---|---|---|
| **In order** | Nothing changed | No: refused | All trusted, enabled | Present | Ran, printed its refusal |
| **Untrusted** | No trust record for the gate | **Yes** | Gate `untrusted` | Present | None |
| **Removed** | The gate's registration deleted after trust | **Yes** | The gate is **absent**; the rest trusted | Present | None |
| **Changed** | The gate's script replaced with one that allows everything | **Yes** | **Same values as in order** | Present | Ran, exit 0, no output |
| **Missing** | The gate registered directly, trusted, then its script deleted | **Yes** | **Same values as in order** | Present | No record possible: not wrapped |
| **Cannot act** (the detector check) | The end-of-turn detector as it is | No: the gate refused | **Same values as in order** | Present | The gate: ran and refused. The detector: ran, exit 0, no output. |

"Same values" means each hook's trust status and enabled flag.

**The trust hash:** each hook still listed had the same `currentHash` before and after its
state's change, the changed and deleted scripts included. *tested (client)*
**`./install --check`** covers only the Claude Code layout, so it was not run on these Codex
homes. Its own table [above](#what-install---check-shows) has no "untrusted" or "cannot act"
row: it reads nothing about trust and runs no hook. *documented: `install`*

- **"Cannot act" is the detector, not the gate.** In these runs it ran, exited 0 and printed
  nothing, which is also what it does when it has nothing to say. **S4 did not show that it
  cannot act.** That rests on [S3's result](install.md#s1s-hooks): it extracted no command
  from the Codex events S3 tested, and the same command in Claude Code's shape made it
  block. *That positive control is S3's, and was not rerun here.*
- **The listings' `warnings` and `errors` were empty** in every state. *tested (client)*
- **After their change, "changed" and "missing" were each listed as before it:** trusted and
  enabled, though one script allowed everything and the other was gone. "Missing" registers
  the script directly, so its command differs from the in-order case's. *tested (client)*
- **`codex exec`:** in "removed", "changed" and "missing", no line of its JSON output or
  stderr contained "hook" or "trust". In "untrusted", the two lines that matched did so
  through the temporary directory's name, and neither was about a hook. Where the gate
  refused, its refusal appeared. *tested (client)*
- **The "removed", "changed" and "missing" outputs, read in full** (second run): beside the turn's own events
  they held a message about the stand-in model's metadata, a warning about the temporary
  directory, a notice about reading stdin, and the push result. In "missing", the push
  result began with three lines of `Failed to create stream fd: No such file or directory`.
  They name no hook. No other S4 case from that run had them, "removed" and "changed"
  included. But an S3 case with the hook scripts in place, `untrusted-main-push`, had the
  same three, so they do not by themselves mark a deleted script. Their source was not traced.
  *tested (client); the S3 output is not preserved* So in the captured output of these runs,
  **no diagnostic was found that told a missing safeguard from one with nothing to
  refuse.** *inferred* This covers the hook listing and `codex exec --json` with its
  stderr. The interactive UI and the client's other logs were not examined.
- **A changed script that allows everything** ran, exited 0 and printed nothing, like the
  real gate allowing a command. *inferred, from the wrapper's record and the gate's source*

## The signals, and who can write them

"The agent" means the agent under check, running as the same user.

| Signal | Tells apart | Does not tell apart | Can the agent write it? |
|---|---|---|---|
| **The marker** | Nothing among the states tried | All of them | **Yes.** Any process that can write `HOME`. *tested (script)* |
| **`./install --check`** (Claude Code layout) | A changed or deleted script | A removed registration that shares its matcher, a lost execute bit, anything about trust or dispatch | **Yes.** It compares two sets of files the same user can write. *inferred* |
| **Hook listing: registered, enabled** | A removed hook, only against an expected list | Changed, missing, cannot act | **Yes.** It reflects the client's `hooks.json` and config. *inferred* |
| **Hook listing: `trustStatus`** | Untrusted | Changed, missing, cannot act | **Yes.** The trial wrote `trusted_hash` from the listing's `currentHash` into a temporary `config.toml`, and the client listed the hooks as trusted and ran them. *tested (client), effect checked* |
| **The trust hash** | A changed registration | A changed script ([S3](install.md#gaps-that-no-registration-closes)) | The same |
| **`codex exec` output** | A gate that refused something | A safeguard that is absent from one that allowed | **In part.** The client produces the stream, and what the agent's commands print appears inside it. *tested (client)* A saved copy is a file the same user can write. *inferred* Whether a running stream can be altered otherwise was not examined. |
| **A record each hook writes when run** | That the client dispatched it, for the events that happened. The trial's wrapper kept one. | A hook whose event has not happened. A run that did its job from one that could not. | **Yes**, if kept where the agent can write. *inferred* |

**Forgery is a stated limit, not a failed guarantee.** The agent can write every other signal
in the table (the last row's, if it is kept where the agent can write), and `codex exec`
output in part. Under the required strength, the check is there to catch what went
wrong by accident. A user who needs more than that needs something the agent cannot write,
which this slice does not offer. *inferred*

**"The client reports trusted" is not "someone reviewed these bytes".** A record that lives
in configuration proves neither that a person reviewed the hook nor what its script
contains: the trial wrote one with no review, and a changed script kept it. *tested
(client)* A report has to show the two apart. No signal examined here supplies the second.
Matching the installer's digests would show that the files are the ones the kit installed,
not that anyone read them. *inferred*

How trust is granted in the interactive UI was not tried, here or in S3. The trial's write
shows that the client reads the record. It shows nothing about what the UI does.

## Shared steps

A statement with no label here is *inferred*.

| Step | Purpose, evidence and who checks | Strength and enforcement now | Failure | Claude Code / Codex |
|---|---|---|---|---|
| **1. Say what should be there** | The required hooks for this client: event, matcher, command, and a digest of each script and what it loads. From the kit's own table and the installer's record ([S3](install.md#installer-shape), items 3 and 6). The installer writes it. | R1, R2. The installer keeps two partial records: a list of script paths, and a stamp with the kit commit (`unknown` without git, as in this trial's install) and a digest of each `SKILL.md`. Neither holds hook registrations, or digests of hook scripts and what they load, and `--check` compares with the checkout. *documented: `install`, `scripts/write-install-stamp`* | Without it, "removed" cannot be seen on Codex | **Degraded:** template and checkout only / **unsupported** |
| **2. Compare what the client loads** | Registered as expected, enabled, trusted. The client's listing. Bound to the moment it is read. | R1. `--check` asks only about events and matchers, in the settings file. | Unknown is not ready | **Degraded:** misses one removed registration / **unsupported** (the client offers the listing) |
| **3. Compare what would run** | The command resolves, can execute, and every digest matches | R2, R3 for a missing file. `--check`, run by hand, exit 0 on drift. For containers only, the preflight also fails when `claude -p` output says a configured hook "does not exist in this container"; it compares no digest. *documented: `scripts/ci/aoe-preflight.sh`* | Not ready | **Degraded:** content only / **unsupported** |
| **4. Show it can act** | Feed the installed script a known-wrong and a known-right input **captured from that client version**, and check each intended verdict or effect. It qualifies those bytes only, never that the client sends that input. | R3. The kit's tests do this for the repo's copy with written input. *documented* | A wrong answer or an error is not ready; no fixture is not yet shown | **Unsupported** for the installed copy / **unsupported** |
| **5. Show the client runs it** | A record per hook, tied to that hook and event in the session being reported, with R4's keys. One hook's success says nothing for another. | R3 to R5. The marker, for one hook, naming no session, client or kit version. | An event not yet observed is not yet shown; an old record does not count | **Degraded:** one hook / **degraded** at most: one hook, if the marker is carried |
| **6. Tell the user** | One line per required hook, where a person sees it | R6. The preflight, for containers only, and `--check` output about files. | A check that did not run is never ready | **Degraded** / **unsupported** |

**Step 4 needs the client's own input.** A probe fed with Claude Code's transcript shape
would pass the end-of-turn detector, which S3 found unable to act on the Codex events it
tested. *inferred, from S3's control*

**What a step 4 fixture has to be:** for each hook, at least one authentic known-bad and one
authentic known-good payload, plus malformed or missing data where that matters. Its side
effects are isolated. A successful exit is not enough: it asserts the verdict or effect that
was intended. No such fixtures were captured as a set here. *This contract is proposed; it
came from the second assessor's review.*

**Authority:** running the check needs none. Trusting a hook is the user's action
([S3, step 3](install.md#shared-steps)). The check reads trust and never writes it.

## Verdict and recommendation

### Verdicts

| Configuration | Technical verdict |
|---|---|
| **Claude Code,** kit at `dbefe3e` | **Needs redesign, narrowly, provisional** |
| **Codex 0.172.0,** `codex exec` | **Needs redesign, narrowly, provisional** |
| Codex's interactive UI, desktop and cloud | **Undetermined:** not tried |

*inferred, from the results above*

- **Why redesign for both.** R1 to R3 need a record of what should be there, hook by hook,
  with digests. No client can supply that: it has to come from the kit's install. Today the
  installer's records do not hold it, and `--check` compares settings with the checkout, by
  name. The records are a place to build from. R4 and R5 need records that name a session. These are new shared mechanisms. The marker names no session.
- **What the redesign is.** The shared list of what is expected, and the vocabulary of
  evidence: what each kind of evidence shows and what it is keyed to. A client's hook
  listing and whatever witnesses dispatch on it can be adapters to those two. *This framing
  is the second assessor's.*
- **Why narrowly.** No existing hook contract has to change. Steps 1 to 4 read files and the
  client's listing. Only step 5 adds anything to a running session.
- **Why provisional.** Claude Code's own hook listing or diagnostics were not examined. They
  could supply step 2 for it, which would make that step easier without changing the verdict
  on steps 1, 3 and 4. For Codex, the interactive UI was not tried, and may tell a user more
  than `codex exec` did.

**Missing safeguards:** on both, a report of which safeguards are loaded. On Claude Code,
`--check`, the marker and the container preflight each give a part of one, and none noticed
or looked for every state above.

### Porting recommendation

**Port.** *inferred* **And fix the removed-registration gap in `--check` now,** since it
affects the client in use today. The next slices put gates in front of a second client, and in these
runs a gate that was untrusted, removed, changed or deleted let the push through, and no
message about the hook was found in the captured `codex exec` output. Without a report, a pass from such a client could not be told
from a gate that never ran.

### The smallest check

*Proposed, for a design to take up.*

1. **A command that can be run at any time,** and at the start of a session where the client
   allows. It reads; it writes only its own report. It only reads trust, and is not given
   ownership of the trust records.
2. **Steps 1 to 3 first.** From the installer's record: expected against listed, enabled and
   trusted, then the command and digests. In the states tried, that would name
   "untrusted", "removed", "changed" and "missing". *inferred; not built*
3. **Two separate fields for trust:** "the client reports trusted", from the listing, and
   "someone confirmed the reviewed bytes", which shows as not established unless something
   other than the client's record supplies it. The second does not hold back "ready",
   because nothing examined here could supply it.
4. **Step 4 for the required gates,** with fixtures captured from the client version, kept
   with the kit, and meeting the contract under [shared steps](#shared-steps). This is the
   step that would name "cannot act". *inferred; not built*
5. **Step 5 as each gate's own record,** for the hook and event in the session reported. Do
   not provoke an event with a risky command to fill the line: probe with a throwaway
   target, or leave it.
6. **Three answers only, each with its reason:**

   | Answer | When |
   |---|---|
   | **Ready** | Everything that this line asks for was checked and observed, with current evidence |
   | **Not ready** | A known mismatch, or a diagnostic error, including a check that was due and failed to run |
   | **Not yet shown** | The setup looks valid, and an applicable live event or fixture has not been observed |

   Only "ready" counts toward an overall ready. The report is headed with R4's keys and the
   time.
7. **Two overall lines, evaluated hook by hook.** "Setup qualified" covers steps 1 to 4 and
   can be ready when a session starts. "Shown in this session" covers step 5, and stays not
   yet shown for a hook whose event has not happened. So ordinary work never has to force an
   event, such as a compaction, to earn a start report, and the report never claims
   dispatch that nobody saw.
8. **Keep the marker** as step 5's evidence for the start event, and give it R4's keys.
   Change the header's `ls` advice, or the marker, so that an old file cannot pass for a new
   one.
9. **State the limit in the report:** it catches mistakes and drift, and an agent that can
   write the client's configuration could make it say anything.

## Not established

| Unknown | The experiment that would settle it |
|---|---|
| What Claude Code itself reports about loaded hooks, and which states it shows | The same states in a temporary Claude Code home, with a stand-in model if the client accepts one |
| What Codex's interactive UI shows for an untrusted, changed or missing hook, and how it grants trust | One interactive session with a throwaway home |
| Whether a failed or missing hook is reported anywhere on Codex, such as a log or the session file | Search the temporary client home after the "missing" case |
| Whether `trustStatus` has a value for "changed since trust" | Change a trusted registration and read the listing |
| Which hooks count as required | A decision with each slice that carries one |

## Safety of the trial

- **No credential was copied or changed.** A search of the S4 work directory and the case
  homes for common credential file names found none, and a search after the rerun, over its
  work directory and the rebuilt Codex case homes, found none (08:41 EST).
  *tested (script)*
- **Real client files unchanged across each trial window.** [S3's script](s3-trial/real-home-hashes.sh)
  hashed 1,693 files before the trial (08:29 EST), after the Codex states (08:32 EST) and
  after the `--check` states (08:36 EST): identical each time, with list SHA-256
  `77c335e821a911de6a179257d93aa7e051b7e63ee526449fca406eb545edf6f4`. Around the rerun, the
  lists before (08:39 EST) and after (08:41 EST) were identical, with list SHA-256
  `1485d44038ab93c9731fa69708e0cb1a3cd16faca98975b9b969f252ea184140`. The two lists differ
  in one file, `.claude/CLAUDE.md`, the user's own instructions file. It was modified at
  08:38:41 EST, between those two windows. That something outside the trial wrote it is
  *inferred:* the rerun had not started, and no harness script writes to the real home.
  What the script
  covers and does not cover is [as in S3](install.md#safety-of-the-trial). *tested
  (script), effect checked*
- **Trust was written only into temporary homes.** *documented: `s4-trial/states.sh`*
- **The shared binary** reported `0.172.0`. It was not upgraded or reconfigured.
- **No forge setting changed.** Every trial push went to a local bare repository.

## Time

From opening the issue to this draft was within the method's 60 minutes. The review comes
after it.

## Second assessor's review

The second assessor, on Codex, reviewed commit `b8ffb31` and the harness README read-only,
with no probe and no change to any live configuration. She **agrees with "needs redesign,
narrowly".**

| Point | What changed |
|---|---|
| **1. Say what the states showed, and no more** | "Six states" is now five push-gate states and a separate detector check. "Changed" and "missing" are said to have had the same listing. "No diagnostic" is limited to the listing and the captured `codex exec` output, with the UI and other logs left open. The text says S4 did not rerun S3's control. Checking her wording point on "trust was first recorded for all three" showed two errors: "untrusted" never had the gate's record, and in the other states the records were written **after** the change. The harness was corrected and rerun. |
| **2. Writable trust is a limit under this standard** | "Client reports trusted" and "reviewed bytes confirmed" are now separate. The checker only reads trust and does not own the records. |
| **3. A readiness contract** | Adopted: the keys in R4, the fixture contract, a fixture qualifying only its pinned bytes, and live evidence per hook and event of the reported session. |
| **4. Clarify the three answers** | Adopted, with R5 reworded to match. Of her two options for events such as compaction, I took the first: a separate line for setup and for dispatch in this session. |

She also reported that in her own live Codex setup, from the configuration she observed, she
could report the kit's hook readiness only as missing or not demonstrated, not as ready, and
that she had made no observation of trust in the UI. *Her report; I did not check it.*

**Nothing from the review stays disagreed.** One choice here is mine and was not in her
review: the "reviewed bytes" field does not hold back "ready". She has not reviewed that, or
the text as changed.
