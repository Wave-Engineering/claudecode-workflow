# Slice S3: install the kit for one client without disturbing another

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read and
run at `9ef637b`, on 2026-11-30 (EST). (#1476)

This is an assessment with a trial. It changes neither `./install` nor any hook. The trial
installed into temporary directories only.

## In short

- **Verdict for Codex 0.172.0: needs redesign, narrowly.** The installer has no target for a
  second client, and both converters point that client's hooks at scripts under `~/.claude`.
  So a kit install for Claude Code would also change what Codex runs.
- **Verdict for Claude Code, installer only: works as is, provisional.**
- **Neither converter should be the install route.** Codex's own import brought over 10 of
  the 28 hook registrations and reported no failure. `rulesync` brought all 28, but on a
  rerun it overwrote an edited hook and skill without a backup, and it turns the chat waiter
  into a hook that holds the turn.
- **Codex does run the kit's hooks.** With a hand-written registration, the push gate
  refused pushes to `main` and a release branch and let a feature branch through.
- **Three of the hooks run on Codex and do the wrong thing or nothing.** The tests-ran marker
  is written for a failed test. The end-of-turn detector is silent. The text of the
  after-compaction reminder did not reach the model.
- **One path got past every hook:** a command typed into an open shell. With the client
  feature `unified_exec_tty` off, the attempts tried failed.
- **Porting recommendation: port,** with the kit's own installer and its own table of which
  hooks each client gets.

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels). Two are used more
precisely here:

- **tested (client):** the real Codex binary ran the step. **The model was a local stand-in**
  that issues scripted shell commands, so this shows what the client does and nothing about
  how a model behaves. **Effect checked** means the state afterwards was read, usually the
  refs of the scratch remote.
- **tested (script):** a script or the installer was run directly, with no client.

A single run is one run. Where no count is given, it is one.

The harness is in [s3-trial/](s3-trial/README.md), with what it does not preserve.

## Client configurations

| | |
|---|---|
| **Client** | `codex-cli 0.172.0`, Linux x86_64. Native binary SHA-256 `ad83b94c093f0cdd8176a6bc8005a461bdf23a759863e157d40f562b8a9d664d` |
| **Surface** | `codex exec --json` for dispatch; the `codex app-server` protocol for import, skill and hook listings. The interactive terminal UI was not tried. |
| **Model** | A local stand-in provider (`wire_api = "responses"`) on a loopback port. No credential. |
| **Trust and approvals** | `--dangerously-bypass-approvals-and-sandbox` on every dispatch run, and `--dangerously-bypass-hook-trust` on every one but the untrusted run. **No human checkpoint applied.** |
| **Isolation** | Dispatch and `rulesync` conversion runs: `bwrap` with no network, `/home` hidden except the Node installation that holds the client (mounted read-only; on this host it is under the real home), and only the trial directory writable. Protocol calls (import, listings): `HOME` and `CODEX_HOME` set to temporary directories, no sandbox. Installer runs: an emptied environment with a temporary `HOME`, no sandbox. |
| **What was loaded** | The kit exported from `9ef637b`, laid down by `./install --no-mcps --without-logrotate`. The project's `CLAUDE.md` copied to the client's user-level `AGENTS.md`. For dispatch, a hand-written `hooks.json` with the four hooks S1 lists plus the tests-ran sentinel, each entry holding only `type` and `command`, each run through a wrapper that records input and output. |
| **Two gate versions** | **`main`:** as exported. **Installed:** `pre-push-test-gate.sh` and `git-detect.sh` replaced by this host's installed copies (SHA-256 begins `dc60425ccbb2394b` and `866bf5e3b3dbae84`). The installed gate let a push to `main` through once a test marker existed (below). |

**Claude Code** was not run as a client here. Only the installer was run, so its verdict
covers the install guarantees alone. What reminds a Claude Code session about protected refs
is in [S1's assessment](protected-refs.md#what-holds-each-rule-today).

## About the slice

| Field | |
|---|---|
| **User outcome** | The user can install the kit for one client without disturbing another |
| **Paired test** | **Wrong:** installing, updating or removing the kit for one client changes a file or a hook script another client uses, or leaves a hook out without saying so. Expected: nothing of the other client's changes, and every hook left out is named. **Right:** after the install, the second client's kept hooks refuse a push to `main` in a scratch repository and let a working-branch push through, and ordinary work is not delayed. Check both on a first install, a rerun, an update and a removal. |
| **Parts** | `./install`, `config/`, `scripts/` and `skills/` as installed, `mcps.json` |
| **Depends on** | None |
| **Reach** | The installer writes under `$HOME` (or a project), and without `--no-mcps` it pipes remote install scripts into a shell *documented: `install`*. A hook on Codex receives the command text, the turn's last assistant message and the path of the session transcript *tested (client)*. Codex's importer reads `.claude` settings and writes copies into `.codex` and `.agents` *tested (client)*; whether it copies secrets held in settings was not checked. `rulesync` is a third-party package that can read whatever home it is pointed at. |
| **Proposed layer** | Core |

### Guarantees

| # | Guarantee | Required strength | Source |
|---|---|---|---|
| I1 | Installing for one client does not disturb another | Nothing the other client **reads or runs** changes | [Slice inventory](slice-inventory.md), S3. "Or runs" is my reading. |
| I2a | Running it again loses no change of the user's | An edit is kept, or a copy is made | `install`, header: backups, and a settings merge that keeps customisations |
| I2b | Running it again delivers the kit's changes | A changed or new piece arrives | *Proposed.* Owner: the installer. |
| I3 | It can be undone | Everything the install added can be removed, and nothing else | *Proposed.* Owner: the installer. |
| I4 | The user can tell what was installed, and whether it has changed | A list, and a drift report | `install`, header: `--check` shows drift |
| I5 | Each kept hook acts on that client | It stops or calls out the wrong action and lets the right one through | [Slice inventory](slice-inventory.md#hook-parity-on-every-slice), hook parity |
| I6 | A piece that cannot be carried is reported | Named to the user, never dropped quietly | [Method](assessment-method.md#for-each-shared-step): "A missing safeguard is always stated" |
| I7 | The rules reach the agent, at start and after a context reset | The text is in what the model is sent | [Method](assessment-method.md#required-strength-for-workflow-guarantees) |
| I8 | The right path stays easy | Nothing installed holds up or blocks ordinary work | The same |

The method's fourth part, **the agent follows the rules,** cannot be shown with a stand-in
model. It was not assessed.

## What `./install` writes

Run with a temporary `HOME` and `--no-mcps --without-logrotate`, it laid down 255 files and
links, all under `.claude/` and `.local/bin/`, and created no `.codex` or `.agents` file.
*tested (script), effect checked* "Read by" below is *inferred* from names, the settings
template and the converter runs.

| Path under `HOME` | Count | Read or run by |
|---|---|---|
| `.claude/settings.json` | 1 | Claude Code. Codex reads it only when asked to import. |
| `.claude/statusline-command.sh` | 1 | Claude Code |
| `.claude/skills/` | 78 | Claude Code. Each converter makes copies for Codex. |
| `.claude/scripts/` | 127 | **Shared:** run by hooks and from `PATH`. After either conversion, Codex's hooks run these files too. |
| `.claude/docs/`, `.claude/WAVE_AXIOMS.md` | 6 | **Shared** by any agent following the kit's pointers |
| `.claude/discord.json` | 1 | **Shared:** chat scripts |
| `.claude/.last-kit-install` | 1 | **Shared:** kit tooling |
| `.local/bin/`: links and `.cc-workflow-manifest` among them | 40 | **Shared:** on `PATH` for every session on the host |

Also written:

- A build output, `dist/`, **in the source tree**. *tested (script)*
- At run time, by hooks: `/tmp/claude-tests-ran-<session>`, shared by the host, and a
  metrics log under `~/.claude/logs/`. **Run by Codex, the same hooks write into Claude
  Code's directory.** In the trial the write failed because the directory did not exist.
  *tested (client)*
- Not run here: MCP server registration and its remote install scripts, which target Claude
  Code; the removal of a retired server; and a logrotate policy under `/etc` through `sudo`.
  *documented: `install`*

### Behaviour

| Question | Result |
|---|---|
| **Rerun** (I2a, I2b) | A second run changed the install stamp, two rebuilt zip applications and `settings.json`: list order only, with a `.bak` made. A third run left `settings.json` alone. *tested (script)* That a user's own settings survive was not tested; the merge is *documented*. `.claude/scripts/` is wiped and recreated each time, so an edit there is lost. *documented: the comment on `CELLAR_DIR`* The kit owns that directory. |
| **Undo** (I3) | No uninstall found. `--prune` removes files whose source is gone. *documented: `install`* |
| **Tell** (I4) | The manifest has 107 lines and names no skill and no settings entry. The stamp lists skills. `--check` reported an edited hook script, an edited skill and a removed `PreToolUse` block, and **exited 0** with that drift. *tested (script), one run* Straight after a fresh install it reported no file as different. After only rebuilding `dist/`, as another install from the same checkout does, it reported the two zip applications as different. *tested (script), one run each* |
| **`--dry-run`** | Wrote no kit file. Its `claude mcp list` call created `~/.claude.json` and a backup. *tested (script); which of the script's two such calls ran was not traced* |
| **Exit code** | The number of missing dependencies, so a complete install can exit non-zero. *tested (script)* |

### `--local`

`./install --local` installs into the current directory's `.claude/`. *tested (script),
effect checked, one run*

- A seeded `HOME` with two `.codex` files was **unchanged**. The project's own `AGENTS.md`
  was unchanged. All 255 files and links went into the project.
- 27 of the 28 hook registrations point into the project. One points at an MCP server's
  hook under `~/.local/share/`.
- 13 skill files still name `~/.claude`.

It separates **files** by project, not **behaviour** by client: a project's
`.claude/settings.json` applies to every Claude Code session opened there. *inferred* It is
no route to a second client.

## Routes to the second client

The first three below were tried. `./install` has no Codex target to try. Counts are of
hook **registrations**; the settings template has 28.

| Route | Rules | Skills | Hooks | Silent changes |
|---|---|---|---|---|
| **Codex's own import** | Writes a project `AGENTS.md` | 43 load | **10 of 28** | 18 hooks left out; 27 skill files and the rules rewritten |
| **`rulesync` 43.8.3** | Project rules copied unchanged. For the user level it found none, and said so. | 43 load | 28 of 28 | Extra hook fields except `timeout` removed |
| **Hand-written** `hooks.json` and `AGENTS.md` | Reach the model | A copy of the skill directory: 43 load | The five tried were dispatched | None; nothing is automated |
| **`./install`** | No Codex target | | | No Codex option or path found *documented: the script* |

**Skills:** for the import, `rulesync` and a plain copy alike, the client loaded all 43 with
no load error and named all 43 in the first request to the model. *tested (client)* This
shows loading only. Whether any skill **works** on Codex was not tested, and some name
Claude Code's paths and tools. *inferred*

### Codex's own import

`externalAgentConfig/detect` and `externalAgentConfig/import`. The `PLUGINS` item was left
out, since it might fetch over the network. *tested (client), effect checked*

- **10 of 28 hooks arrived, and the result listed no failure** (I6). Its success count
  matched the number of events, not hooks. *inferred, from two imports: six events gave 6,
  and one event gave 1*
- Of S1's four it kept `pre-push-test-gate` and `post-compact-reread`. It dropped
  `pr-ready-gate` and `stop-action-bias-detector`. It also dropped `secret-scan-gate`.
- **What makes it drop an entry:** with one field added per hook, it dropped `async: true`,
  `asyncRewake`, `onFailure`, `_comment` and an unknown field. It kept `timeout`,
  `statusMessage` and `async: false`, removing the last. *tested (client), two runs*
- **The drop is the importer's own.** The client's hook loader accepted `_comment`,
  `onFailure`, `asyncRewake` and an unknown field in a `hooks.json`, with no warning.
  *tested (client)*
- In 27 of 78 skill files and the project `AGENTS.md`, it rewrote `.claude` to `.Codex` and
  `claudecode-workflow` to `Codex-workflow`. The new paths, such as
  `.Codex/agent-identity.json`, do not exist. The imported hooks still run scripts under
  `~/.claude`. Files under `.claude` were unchanged.
- **Rerun:** a user's edits survived. After a source change, only a new skill arrived; a
  changed skill and a new hook did not, and hooks were not offered again (I2b). *run by
  hand; harness not kept*
- **Removal:** the protocol schema showed no method for it. *documented: the schema the
  client generates*

### `rulesync`

Version 43.8.3, installed inside the trial directory with install scripts off:
`rulesync convert --from claudecode --to codexcli -g -f rules,skills,hooks`. *tested
(script)*

- All 28 hooks, paths unchanged. Of the extra fields only `timeout` survived.
- Its output named the skipped `_shared` directory, which holds a recipe one skill refers
  to, and the frontmatter it repaired. **It did not mention any hook field it removed**
  (I6).
- 43 skill bodies unchanged. The `usage` frontmatter key was lost on 9. It quoted
  `muse`'s frontmatter, which a strict YAML parser rejects; Codex also loaded the unquoted
  original.
- Files under `.claude` were unchanged.
- **Rerun:** updates arrived, and **a user's edit to a hook and to a skill was overwritten
  with no backup** (I2a). A skill the user had added was kept. *run by hand; harness not
  kept*

**The chat waiter becomes a hook that holds the turn** (I8). `crewchat-waiter` is
registered on `SessionStart` and `Stop` with `asyncRewake` and a timeout of 1,814,400
seconds (21 days). Without `asyncRewake` Codex waits for it. With the kit's real wrapper
and a stand-in waiter that waited 12 seconds, each run took 12 seconds longer than with one
that did not wait, on both events. *tested (client), one pair per event* The real waiter
returns when chat has something to deliver, so on a host that has it, in a checkout with an
agent identity, a turn would not start or end until then. *inferred, from the wrapper's
comments; the real waiter was not run* Without the waiter binary, the wrapper exits at once.
*documented: the wrapper*

## What the client does with the hooks

All dispatch results below are **from the client**, with hook trust bypassed, except where a
row says "script". None comes from the real model.

### S1's hooks

| Hook | Result | What was seen |
|---|---|---|
| `pre-push-test-gate.sh`, with `git-detect.sh` | **Shown to act** | `main` kit: a push to `main` refused (three runs) and to a release branch (one), with the remote ref unmoved. A feature-branch push went through (two runs). Installed gate: refused with no marker (two runs). *tested (client), effect checked* |
| `pr-ready-gate.sh` | **Shown to act, in part** | `gh pr ready` refused and the client never ran `gh`; a draft `gh pr create` reached the `gh` stub. The refusal was the gate's fail-closed one: it could not tell the platform of a local remote. A refusal after reading a head's status, and a ready that should pass, were **not demonstrated.** *tested (client), effect checked* |
| `stop-action-bias-detector.sh` | **Not demonstrated: it runs and cannot act** | Dispatched on `Stop` and silent. It finds the turn's commands in a Claude Code transcript; from the Codex transcript it extracted none. The same detector, given the same command in Claude Code's shape, blocked. *tested (client), and (script) for the pair* |
| `post-compact-reread.sh` | **Not demonstrated: it runs and its text goes nowhere** | Dispatched on `PostCompact` and printed its reminder. No request to the model carried it (two runs). *tested (client)* |

**A proposed substitute for the reminder:** a `SessionStart` hook matching `compact` ran
after compaction, and its output was in the following requests. It printed a probe string,
not the kit's reminder. The user-level rules were still in the requests after compaction.
*tested (client), one run for the hook*

### Two others the trial reached

| Hook | Result |
|---|---|
| `post-tool-test-sentinel.sh` ([S9](slice-inventory.md), and the installed gate's marker) | **Records failed tests as run.** It infers success from `PostToolUse` itself, as its header says is right for Claude Code. **Codex sends that event after a failed command too.** The observed input had no structured exit-status field: `tool_response` was a bare string, which in the three failed runs held only the command's output. A test that exited 1 left a marker, and the installed gate then let a push update `main`. *tested (client), effect checked: two runs, and one where the command failed after the test.* Control: with no test run, the same push was refused. On `main` the same marker still serves pushes the gate cannot classify. *inferred, from the gate* |
| `crewchat-waiter.sh` | Delays the turn, as above |

The other registrations in the settings template were not assessed. `secret-scan-gate`
belongs to S2.

### Gaps that no registration closes

These are limits of what was tried, not a survey of every path.

- **Typed input.** The model started a shell with a terminal, then typed
  `git push origin HEAD:main` into it. No hook saw the typed text, including `PreToolUse` and
  `PostToolUse` hooks with an empty matcher, and the remote's `main` moved. *tested (client),
  effect checked, four runs*
  - With `unified_exec_tty = false` under `[features]`, the client refused a terminal, and
    typed input failed (two runs). A plain shell started without one had already exited
    (one). Ordinary pushes still ran, and the gate still refused `main`. *tested (client),
    effect checked* Other routes to feed a running process were not searched.
  - The client's hook documentation separates the start of a shell command from input to
    and polling of a running process. *documented: the second assessor's reading of the
    Codex hook reference, which I did not check*
  - `unified_exec = false` did not take effect: `features list` still showed it on.
    *tested (client)*
- **Untrusted hooks do not run, and `codex exec` did not say so.** Without the bypass flag,
  no hook ran, a push updated the scratch `main`, and no line of the client's output
  mentioned hooks or trust. *tested (client), effect checked, one run* An imported hook
  starts `untrusted`. *tested (client): the hook listing* How trust is granted in the
  interactive UI, and what it shows about untrusted hooks, was **not tried** by either
  assessor.
- **Trust does not cover the script.** Changing a script's contents left its hook's hash
  unchanged; changing the registered command changed it. *tested (client): the hook
  listing* **With scripts under `~/.claude`, a kit install changes what Codex runs without a
  new review.** That a trusted hook then runs the new script is *inferred*.

### The hook input Codex sends

*tested (client)*

| Event | Keys |
|---|---|
| `PreToolUse` | `session_id`, `turn_id`, `transcript_path`, `cwd`, `hook_event_name`, `model`, `permission_mode`, `tool_name`, `tool_input`, `tool_use_id` |
| `PostToolUse` | The same, plus `tool_response` |
| `Stop` | `session_id`, `turn_id`, `transcript_path`, `cwd`, `hook_event_name`, `model`, `permission_mode`, `stop_hook_active`, `last_assistant_message` |
| `PostCompact` | `session_id`, `turn_id`, `transcript_path`, `cwd`, `hook_event_name`, `model`, `trigger` |
| `SessionStart` | `session_id`, `transcript_path`, `cwd`, `hook_event_name`, `model`, `permission_mode`, `source` |

`session_id` **is present** and equalled the thread id. S1 warned that the push gate is
silent without one; on this version it has one. The shell tool arrives as `tool_name`
`Bash` with `tool_input.command`, and a `{"decision":"block"}` reply was honoured.

| Script | What it does with this input |
|---|---|
| Push gate, `pr-ready-gate.sh` | Read the command and directory, and refused |
| Sentinel | Reads `tool_response.stdout` and finds nothing, so it falls back to trusting the event |
| End-of-turn detector | Gets a transcript path and cannot read the format |
| Post-compaction reminder | Runs. Its plain-text output did not reach the model. Whether another output shape would was not tried. |

### The rules

| Placement | Result |
|---|---|
| User-level `AGENTS.md` | Sent to the stand-in model, whole at 26,848 bytes and at 41,370 |
| Project `AGENTS.md`, 26,870 bytes | Sent to the stand-in model whole |
| Project `AGENTS.md`, 41,370 bytes | **Cut at exactly 32,768 bytes.** The client's output said so (see the correction below). |

**Correction, 2026-11-30 (#1480).** This document first said the output had "no mention" of
the cut. **That was false.** The saved `codex exec --json` output of that same run holds an
`error` item: `Loaded only 32768 of 41370 bytes from ... under the 32768-byte project
instruction budget`. The script searched the output for `truncat`, `too large` and
`exceed`, and the message uses none of them. The user-level run, where nothing was cut,
also has a warning: `Combined user instructions use 41369 bytes, above the 32768-byte
project_doc_max_bytes setting`. *tested (client): the saved output, reread; it is not
preserved here.* [S5](rules-at-start.md) tested both messages again. The second assessor
had judged the original finding credible from this document.

*tested (client), one run each* The kit's `CLAUDE.md` is 26,848 bytes, which leaves 5,920
if it is carried as a project file. A different configured limit, and several project files
together, were not tried.

## The earlier conversion research

This was read in documentation and source, and never run, before this trial.

| Claim then (*documented*) | Now |
|---|---|
| `rulesync` copies the hook registration and translates no payload or output | **Holds in the trial:** registrations copied; the differences above reach the scripts untranslated. *tested* |
| Codex's `PreToolUse` contract matches what four of the kit's gates read | **Holds for the two tried,** the push gate and `pr-ready-gate.sh`. *tested (client)* The others were not run. |
| Codex skips new or changed hooks until the user trusts them with `/hooks` | **Skipping untrusted hooks:** *tested (client)*. **"Changed" means the registration,** not the script. **`/hooks`:** still *documented*. |
| `asyncRewake` appears to be dropped without notice | **Confirmed** for `rulesync` and, by dropping the whole entry, the import. *tested* The cost was not foreseen: the waiter then holds the turn. |
| `rulesync` should never run on a shared `~/.claude` | It left `.claude` unchanged in the conversion run. *tested (script)* The rerun that overwrote edits is a reason not to run it over a user's own client files. |

## Shared steps

A statement with no label here is *inferred*.

| Step | Purpose, evidence and who checks | Strength and enforcement now | Failure | Claude Code / Codex |
|---|---|---|---|---|
| **1. Place the files** | Each client gets what it reads and runs, and no other client's changes. Evidence: a manifest and file hashes, bound to one kit commit. The installer writes them; the user checks. Nothing verifies them but `--check`. | I1, I4. The installer only. A converter or a hand edit bypasses it. | Should stop and name what was left half done. Not tried. | Supported on the paths run / **unsupported:** no target |
| **2. Register and report** | Each kept hook is registered in the client's shape, and each one left out is named. Evidence: the client's hook listing against the kit's list. Binding: the registration. | I5, I6. None. | Both converters leave things out or alter them without saying so. *tested* | Supported / **unsupported** |
| **3. Trust** | The user approves what will run. Evidence: the client's trust record, bound to the registration's hash and **not** the script. The user produces it. An agent that can write the client's configuration might forge it; not tried. | The client's own. Bypassed by a flag. | Untrusted hooks are silent. *tested (client)* | Not examined / degraded |
| **4. Show it is loaded** | The user can tell a safeguard is live. This is [S4](slice-inventory.md). | `kit-hooks-alive` is written for Claude Code. *documented* | An unloaded hook looks like a quiet one | Not examined / **unsupported** |
| **5. Update and remove** | I2a, I2b, I3. Evidence: the manifest from step 1. | Update: the installer. Removal: none. *documented* | A shared script changes both clients at once | Update supported on the paths run; no removal / **unsupported** |

**Authority:** installing changes what an agent's session runs, so it is the user's action
or one the user has given. A shared `~/.claude` serves every session on the host, so an
install there needs a time when they can take it. *documented: this project's practice*

## Verdict and recommendation

### Verdicts

| Configuration | Technical verdict |
|---|---|
| **Claude Code,** installer at `9ef637b` | **Works as is, provisional,** for I1, I2a and I4 |
| **Codex 0.172.0,** `codex exec`, by any route tried | **Needs redesign, narrowly** |
| Codex's interactive UI, desktop and cloud | **Undetermined:** not tried |

**Claude Code.** *inferred, from the installer runs* On the paths run, it wrote nothing
under `HOME` outside `.claude/` and `.local/bin/`. It is provisional because I2a rests on the script's own
account for settings, and MCP registration and logrotate were not run. I4 holds thinly:
`--check` finds edits, but exits 0, and a rebuild of `dist/` alone makes it report two. Undo (I3) is only proposed, so it
does not count, and it is **missing.**

**Codex.** *inferred, from the results above*

- **Why not "needs an adapter".** I1 cannot be met by anything specific to Codex while its
  hooks run files that an install for Claude Code replaces. Where each client's kit files
  live, which install may change them, and the record of what each install wrote are the
  installer's layout, which both clients share. I3 and I6 need the same record, though I3 is
  only proposed.
- **Why narrowly.** No hook contract needs redesign for it, and the two gates tried acted
  unchanged.
- **Adapter work beside it:** the end-of-turn detector (a transcript reader), the
  after-compaction reminder (a different event), and the sentinel. The observed
  `PostToolUse` input had no structured exit-status field. The model was sent a rendered
  `Process exited with code` line; reading text like that would need its own
  qualification. The detector also has S1's false alarms, which its assessment
  [recommends fixing before another client carries it](protected-refs.md#verdict-and-recommendation).
- **Gaps to state:** typed input, with the client setting that closed the attempts tried;
  and untrusted hooks, which the non-interactive output did not mention. A profile that
  leaves the typed-input gap open is **degraded**, not at parity.
- **What would change the verdict:** a decision that the two clients should always run
  the same files and update together. I1 would then need rewording, and much of the rest
  would be adapter work. That is the maintainer's call. A shared store of immutable
  versions, with each client pinned to one, is not that: it can meet I1 as it stands.

**Missing safeguards on Codex through the kit's installer:** every hook. The installer
places none; the client itself can run them. With the hand-written trial registration,
still missing: any end-of-turn notice, the after-compaction reminder, a trustworthy
tests-ran marker, a reminder on typed input, and, in `codex exec` output, any word that
hooks are untrusted.

### Porting recommendation

**Port.** *inferred* The tested refusal path for shell commands worked: the client
dispatched the hook and honoured its refusal. The slice is also on the path to the
milestone, since later slices need a safe way to put the kit in front of the client.

### Installer shape

*Proposed, for a design to take up.*

1. **A named target,** such as `./install --client codex`. With no target, today's
   behaviour is unchanged.
2. **A runtime tree for each client, pinned independently,** from one kit source. The
   requirement is the independent pin, not the copy. Start with a copy under each
   client's directory, since a shared store of immutable versions is a second mechanism
   to get right; such a store could meet the same requirement later. A copy counts only
   if the client also owns how its helpers are found, its release manifest, and its
   upgrade and rollback. Audit indirect calls, wrappers found through `PATH` and sourced
   helpers: a copy that still reaches `~/.claude` state through one of them does not meet
   I1. As a first measure of the work, 32 of 127 installed script files and 13 of 78
   skill files name `~/.claude`, among them 9 of 21 files in the workflow hooks
   directory (*tested (script): a text search, which misses calls made through `PATH`
   and paths built another way*). Scripts should find their kit root from their own
   location.
3. **Registration from the kit's own table,** one row per hook per client: carried as is,
   carried through an adapter, or not carried, with the reason. The install prints what it
   did not carry (I6). A hook with no row fails the kit's tests.
4. **Carry first:** the push gate with `git-detect.sh`, in the version that refuses
   protected branches, and `pr-ready-gate.sh`. Do not substitute the installed,
   marker-dependent gate. Qualify together, on the client profile that will be used: the
   protected-branch refusal, what happens on a missing or invalid hook input (S1 found
   the gate silent with no session id), and the working-branch push that must get
   through. The after-compaction reminder on `SessionStart` matching `compact` is a
   **proposed** adapter path until the kit's own reminder is seen to arrive after a real
   compaction.
   **Hold until each works:** the sentinel (S9), the end-of-turn detector (its transcript
   reader and the false-alarm fix) and the chat waiter (S13). The sentinel must not be
   registered on Codex as it is, and the installed gate must not rely on it there. The rest
   are listed as not carried until their slices assess them.
5. **Merge, never replace.** In the client's hook file, change only entries the kit owns,
   recognised by a command path under its kit root, and back the file up. Record every file
   and registration, so `--check` and a removal work from that record. `--check` should
   fail on drift and ignore differences that a rebuild alone makes.
6. **Never write hook trust.** Name the hooks awaiting the user's review. A trusted
   registration can keep its command path while the script behind it changes, so show
   when an executable's digest changes, and require the kit's own review before the new
   bytes count as ready. Where a profile requires a hook, report the environment **not
   ready** while that hook is missing, untrusted, different from its manifest or not yet
   shown to do its essential job. A successful installer exit, or an optional flag,
   cannot certify a gate. S4 owns that report. The client's hook listing gives
   registration and trust; the digest has to come from the kit's manifest.
7. **Keep project rules under the limit.** A check should cover the whole chain of
   instruction files in effect, against the limit the client profile uses, and fail
   before anything is cut. Moving project rules to user level is not an equivalent: it
   delivered a large file here, but applies it to every project.
8. **Typed input: report it, and offer the setting.** Turning `unified_exec_tty` off removes
   a client feature, so I would not do it without saying so. A profile that leaves it on
   is reported degraded. The setting closed the paths tried, not every way past a shell
   hook. Whether the kit sets it by default is the maintainer's call. **Decided,
   2026-11-30:** the installer does not turn it off by default.

**A converter is still useful** to compare against, for finding what a new client version
accepts. I found no need for one to move skills: a plain copy loaded the same 43.

## Not established

| Unknown | The experiment that would settle it |
|---|---|
| Whether a model on Codex follows the rules and heeds a refusal | Watch real sessions on scratch repositories. It needs a real credential, so it is the maintainer's decision. |
| How the interactive UI asks for trust, and whether untrusted hooks are visible there | One interactive session with a throwaway home |
| `pr-ready-gate.sh` on a head whose status it can read, passing and failing | The same harness with a stub that answers the status calls |
| Dispatch with approvals and the client sandbox on | The same cases without that bypass flag |
| Other ways to feed a running process | Read the client's tool list and source for each tool that writes to one |
| The other hooks | Each with its own slice |

## Safety of the trial

- **No credential was copied or changed.** A search of the trial directory for common
  credential file names found none. *tested (script)* The stand-in provider needs no key.
- **Real client files unchanged.** A script hashed 1,693 files before the trial (06:37 EST),
  after its last case (07:01 EST), and again after the installer reruns made during code
  review (08:17 EST): identical each time. The list's own SHA-256 is
  `77c335e821a911de6a179257d93aa7e051b7e63ee526449fca406eb545edf6f4`. *tested (script),
  effect checked* The list is `.claude/settings.json`, `.claude/CLAUDE.md`,
  `.claude/statusline-command.sh`, `.codex/config.toml`, `.codex/AGENTS.md`,
  `.codex/hooks.json` (an absent one is recorded as absent), and every file under
  `.claude/scripts`, `.claude/skills`, `.codex/hooks`, `.codex/rules`, `.codex/skills` and
  `.agents/skills`, apart from `__pycache__`.
- **What the hashes do not cover:** logs and session files, which live sessions on this host
  write all the time. For those the claim rests on each run's isolation, above. *inferred*
  `codex --version` and `codex exec --help` ran with the real home.
- **The shared binary** reported `0.172.0` before and after. It was not upgraded or
  reconfigured.
- **No forge setting changed.** Every trial push went to a local bare repository, and `gh`
  was a stub.

## Time

From opening the issue, about 06:15 EST, to this draft was within the method's 60 minutes.
The review comes after it.

## Second assessor's review

Requested 2026-11-30, about 07:02 EST, as a read-only review. **Received** from the second
assessor, on Codex, later the same morning. It read the document at `1a5598b`, the pinned
sentinel source and the Codex hook reference. It ran no probe and changed no live
configuration. It judged the four findings it was asked to check hardest (the failed-test
marker, typed input, untrusted hooks and the rules cut) **credible as scoped to this
`codex exec` harness**, and agreed with a narrow installer redesign from one canonical
source. It has not seen the interactive trust prompt, and reports that its own interactive
configuration still has no demonstrated parity with the kit's hooks.

| # | Finding | Result |
|---|---|---|
| 1 | Overstatements: "no exit status", "every hook" missing, and "the part that matters already works". The ready probe showed dispatch and a platform-detection refusal, not the head check or a correct ready. | **Adopted.** For the first, I also reread the three failed runs: the hook's string held only command output, and the exit line was in what the model was sent. The ready limits were already stated. |
| 2 | Keep typed input and trust to what was tried. A profile with the gap open is degraded. Finding a hook is not seeing the digest of what it runs; a required hook that is missing, untrusted, changed or unproven should leave the environment not ready. | **Adopted,** in the gaps, the verdict and shape items 6 and 8. Its reading of the hook documentation is cited as its own. |
| 3 | Require independently pinned runtime trees, not copies. Copies are a reasonable start only if each client owns helper resolution, manifest, upgrade and rollback. Audit indirect, `PATH` and sourced calls. Show a script's digest change and review it before it counts. | **Adopted,** in shape items 2 and 6 and in what would change the verdict. This corrects my draft, which made the copy itself the requirement. |
| 4 | Keep the sentinel unregistered; do not fall back to the marker-dependent gate; qualify refusal, bad input and the right path together. The compaction substitute is only proposed. The rules check must cover the whole instruction chain and the profile's limit; user level is not the same scope. | **Adopted,** in shape items 4 and 7. |

**Disagreements left open:** none that I know of. It has not seen the revised text.
