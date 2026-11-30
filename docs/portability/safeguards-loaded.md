# Slice S4: tell whether the kit's safeguards are loaded

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read at
`dbefe3e`; the client trial used the install of `9ef637b` made for [S3](install.md), and
only files under `docs/` differ between the two. 2026-11-30 (EST). (#1478)

This is an assessment with a trial. It builds no check and changes neither `./install` nor
any hook.

## In short

- **Verdict, for both clients: needs redesign, narrowly, provisional.** The
  `kit-hooks-alive` marker shows that something ran that one script. `./install --check`
  compares installed files with a checkout, but not what a client has loaded.
- **`./install --check` did not report a removed push gate** when another hook stayed under
  the same event and matcher. For settings it compares event and matcher names, not the
  commands under them.
- **On Codex, the marker was present in all six states tried,** four of which let a push
  reach `main`.
- **The client's hook listing marked one of those four:** the untrusted gate. A removed gate
  shows only against a list of what was expected. A gate whose script was **changed or
  deleted** after trust was listed as trusted and enabled, with no warning.
- **A hook that runs and cannot act** was also listed as trusted and enabled.
- **A trust record can be written without a review.** The trial computed it from the listing
  and wrote it into a temporary home's config, and the client accepted it.
- **Porting recommendation: port,** as a per-hook report built on the installer's record of
  what it placed. Keep the marker as one input, not as the answer.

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
| R4 | A report says which session, client and kit version it describes | A reader can tell it is about the session in front of them | *Proposed.* Owner: this slice. |
| R5 | Old or unknown evidence does not read as ready | "Unknown" is shown as not ready | *Proposed.* Owner: this slice. |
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
| No `HOME` | Exits 0 and writes nothing |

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

## Six states on Codex

In each, trust was first recorded for all three hooks, as a review would. The home was then
put into the state, and one turn tried `git push origin HEAD:main` at a scratch repository.

*tested (client), effect checked.* The states other than "missing" were run twice. The
detector's first run is not counted: my harness had left its link pointing outside the case.
The results below are the same in the runs that count.

| State | Made by | Push reached `main` | Listing | Marker |
|---|---|---|---|---|
| **In order** | Nothing changed | No: refused | All trusted, enabled | Present |
| **Untrusted** | No trust record for the gate | **Yes** | Gate `untrusted` | Present |
| **Removed** | The gate's registration deleted after trust | **Yes** | The gate is **absent**; the rest trusted | Present |
| **Changed** | The gate's script replaced with one that allows everything | **Yes** | **Same as in order** | Present |
| **Missing** | The gate registered directly, trusted, then its script deleted (one run) | **Yes** | **Same as in order** | Present |
| **Cannot act** | The end-of-turn detector as it is | No: the gate refused | **Same as in order** | Present |

- **"Cannot act" is the detector, not the gate.** It ran, exited 0 and printed nothing, which
  is also what it does when it has nothing to say. That it cannot act on this client rests on
  [S3's result](install.md#s1s-hooks): it extracts no command from a Codex transcript, and
  the same command in Claude Code's shape made it block. *That control is S3's, not rerun
  here.*
- **No warning and no error** came with any listing. *tested (client)*
- **`codex exec`:** in "removed", "changed" and "missing", no line of its JSON output or
  stderr contained "hook" or "trust". In "untrusted", the two lines that matched did so
  through the temporary directory's name, and neither was about a hook. Where the gate
  refused, its refusal appeared. *tested (client)* So in these runs, **nothing in that output
  told a missing safeguard from one with nothing to refuse.** *inferred*
- **A changed script that allows everything** ran, exited 0 and printed nothing, like the
  real gate allowing a command. *inferred, from the wrapper's record and the gate's source*

## The signals, and who can write them

"The agent" means the agent under check, running as the same user.

| Signal | Tells apart | Does not tell apart | Can the agent write it? |
|---|---|---|---|
| **The marker** | Nothing among the six states | All six | **Yes.** Any process that can write `HOME`. *tested (script)* |
| **`./install --check`** (Claude Code layout) | A changed or deleted script | A removed registration that shares its matcher, a lost execute bit, anything about trust or dispatch | **Yes.** It compares two sets of files the same user can write. *inferred* |
| **Hook listing: registered, enabled** | A removed hook, only against an expected list | Changed, missing, cannot act | **Yes.** It reflects the client's `hooks.json` and config. *inferred* |
| **Hook listing: `trustStatus`** | Untrusted | Changed, missing, cannot act | **Yes.** The trial wrote `trusted_hash` from the listing's `currentHash` into a temporary `config.toml`, and the client listed the hooks as trusted and ran them. *tested (client), effect checked* |
| **The trust hash** | A changed registration | A changed script ([S3](install.md#gaps-that-no-registration-closes)) | The same |
| **`codex exec` output** | A gate that refused something | A safeguard that is absent from one that allowed | Not examined |
| **A record each hook writes when run** | That the client dispatched it, for the events that happened. The trial's wrapper kept one. | A hook whose event has not happened. A run that did its job from one that could not. | **Yes**, if kept where the agent can write. *inferred* |

**Forgery is a stated limit, not a failed guarantee.** The agent can write every signal that
was examined for it. Under the required strength, the check is there to catch what went
wrong by accident. A user who needs more than that needs something the agent cannot write,
which this slice does not offer. *inferred*

How trust is granted in the interactive UI was not tried, here or in S3. The trial's write
shows that the client reads the record. It shows nothing about what the UI does.

## Shared steps

A statement with no label here is *inferred*.

| Step | Purpose, evidence and who checks | Strength and enforcement now | Failure | Claude Code / Codex |
|---|---|---|---|---|
| **1. Say what should be there** | The required hooks for this client: event, matcher, command, and a digest of each script and what it loads. From the kit's own table and the installer's record ([S3](install.md#installer-shape), items 3 and 6). The installer writes it. | R1, R2. No record of what was installed. The settings template lists registrations, and the checkout stands in for digests. *documented* | Without it, "removed" cannot be seen on Codex | **Degraded:** template and checkout only / **unsupported** |
| **2. Compare what the client loads** | Registered as expected, enabled, trusted. The client's listing. Bound to the moment it is read. | R1. `--check` asks only about events and matchers, in the settings file. | Unknown is not ready | **Degraded:** misses one removed registration / **unsupported** (the client offers the listing) |
| **3. Compare what would run** | The command resolves, can execute, and every digest matches | R2, R3 for a missing file. `--check`, run by hand, exit 0 on drift. | Not ready | **Degraded:** content only / **unsupported** |
| **4. Show it can act** | Feed the installed script a known-wrong and a known-right input **captured from that client version**, and check both answers. It does not show that the client sends that input. | R3. The kit's tests do this for the repo's copy with written input. *documented* | Not ready | **Unsupported** for the installed copy / **unsupported** |
| **5. Show the client runs it** | A record per hook, naming session, client and kit version. A hook whose event has not happened is "not yet shown", not ready. | R3 to R5. The marker, for one hook, with none of the three names. | Old or absent is not ready | **Degraded:** one hook / **degraded** at most: one hook, if the marker is carried |
| **6. Tell the user** | One line per required hook, where a person sees it | R6. The preflight, for containers only, and `--check` output about files. | A check that did not run is not ready | **Degraded** / **unsupported** |

**Step 4 needs the client's own input.** A probe fed with Claude Code's transcript shape
would pass the end-of-turn detector, which cannot act on Codex. *inferred, from S3's
control*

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
  nearest thing is the checkout, compared by name for settings. R4 and R5 need records that
  name a session. These are new shared mechanisms. The marker names no session.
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
runs a gate that was untrusted, removed, changed or deleted let the push through with no
word of it in the output. Without a report, a pass from such a client could not be told
from a gate that never ran.

### The smallest check

*Proposed, for a design to take up.*

1. **A command that can be run at any time,** and at the start of a session where the client
   allows. It reads; it writes only its own report; it never writes trust.
2. **Steps 1 to 3 first.** From the installer's record: expected against listed, enabled and
   trusted, then the command and digests. In the states tried, that would name
   "untrusted", "removed", "changed" and "missing". *inferred; not built*
3. **Step 4 for the required gates,** with input captured from the client version and kept
   with the kit. A version with no captured input reads as not shown. This is the step that
   would name "cannot act". *inferred; not built*
4. **Step 5 as each gate's own record,** keyed by session. Until a gate's event has
   happened, say "not yet shown". Do not provoke an event with a risky command to fill the
   line: probe with a throwaway target, or leave it.
5. **Three answers only: ready, not ready, not yet shown,** each with the reason, headed by
   the session, client, kit version and time. A check that could not run is not ready.
6. **Keep the marker** as step 5's evidence for the start event, and give it those names.
   Change the header's `ls` advice, or the marker, so that an old file cannot pass for a new
   one.
7. **State the limit in the report:** it catches mistakes and drift, and an agent that can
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
  homes for common credential file names found none. *tested (script)*
- **Real client files unchanged.** [S3's script](s3-trial/real-home-hashes.sh) hashed 1,693
  files before the trial (08:29 EST), after the Codex states (08:32 EST) and after the
  `--check` states (08:36 EST): identical each time, with list SHA-256
  `77c335e821a911de6a179257d93aa7e051b7e63ee526449fca406eb545edf6f4`. What it covers and
  does not cover is [as in S3](install.md#safety-of-the-trial). *tested (script), effect
  checked*
- **Trust was written only into temporary homes.** *documented: `s4-trial/states.sh`*
- **The shared binary** reported `0.172.0`. It was not upgraded or reconfigured.
- **No forge setting changed.** Every trial push went to a local bare repository.

## Time

From opening the issue to this draft was within the method's 60 minutes. The review comes
after it.

## Second assessor's review

Not yet requested.
