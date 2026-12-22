---
name: nextwave
description: Execute one wave via the per-wave Workflow — the §3 spine (rehydrate → dynamic flight loop → trust gate → promote) as a deterministic JS Workflow, not an LLM orchestrator
---

# NextWave — Execute One Wave via the per-wave Workflow

> **The dynamic-workflows per-wave primitive (cut over #691).** Deterministic control flow
> lives in a JS Workflow script, and the LLM is called only for the steps that genuinely
> need judgment (plan / implement / reconcile / review). This replaced the legacy
> LLM-orchestrated `/nextwave` (Orchestrator/Prime/Flight on a filesystem bus). Design of
> record: `docs/wavemachine-workflows-migration.md`.
>
> **Source vs. runnable artifact (live-gate finding #2):** a Dynamic Workflow must be ONE
> self-contained file with `export const meta` first — cross-file `import`s do NOT run as a
> Workflow. So the engine's tested halves live in modules (`per-wave-workflow.js` +
> `wave-status.js`/`resume.js`/`gate.js`) and `bundle.mjs` inlines them into the single-file
> artifact **`per-wave-workflow.bundled.js`** — the file the Workflow tool actually invokes.
> Edit the source modules, then `node skills/nextwave/bundle.mjs`; a regression test
> (`test_bundle_in_sync.sh`) fails if the committed bundle drifts from its source.

**See Also:** `docs/executor-model-devspec.md` (Plan #822 — the executor model: `/nextwave` reads the per-wave `dispatch` hint that `/prepwaves` computes and fans or serializes accordingly; see §5.1 and Story 1.2).

## Axioms

Bound by WAVE_AXIOMS 2, 3, 4, 5, 6, 8, 9 (`WAVE_AXIOMS.md` at the repo root). The
closed-list legal-exits enumeration, the Concerns Channel pressure valve, the
cost-asymmetry default-forward stance, the approval-frequency rule, and the
user-attention-as-cost framing live in that file. In this successor those axioms are
no longer prose the orchestrator must remember — they are **loop guards in the
Workflow script it cannot forget or override** (`per-wave-workflow.js`, §3.1). When
justification prose seems missing, it is in `WAVE_AXIOMS.md` by design.

## What this is

`/nextwave` runs **one** Workflow — `per-wave-workflow.js` — for a single wave.
That script IS the §3 spine:

```
rehydrate (durable resume)
   → flight loop  [ serial groups; parallel issues; dynamic re-plan; CLOSED legal exits ]
       per group:  plan(Prime) → parallel issue-workers → flight CI (code-graded) → merge+reconcile(Prime)
   → trust gate   [ 4 signals in parallel → one more legal exit ]
   → integrate (kahuna→integration base)  OR  hold-for-review
```

**Where the wave lands (#1052).** The final node merges the kahuna branch into this wave's
**integration base**, which is *not* necessarily the protected branch:

- **inside a campaign** (`/wavemachine`) the base is the campaign's own long-lived branch, so the
  node performs an **integration**; the protected branch is written exactly once, by the campaign's
  release gate, after every wave has integrated *and* the DoD is met.
- **standalone** (a human running one wave) there is no campaign branch, the wave *is* the whole
  increment, and the base defaults to the protected branch — so integration and release coincide.

A wave never decides to write trunk; it writes whatever base it was handed. See the BRANCH TOPOLOGY
note in `campaign-loop.js` for why the interim merge-backs were removed.

Every halt is a coded condition; every judgment is an `agent()`; nothing can stall the
campaign on a question it did not need to ask. The skill's job is thin: resolve the
wave's inputs, launch the Workflow, and surface its verdict.

## Why a Workflow, not an LLM orchestrator

We ran the wave Orchestrator as an LLM doing deterministic control flow — a reasoner
forced to act as a state machine — and patched every recurring stall inside that frame
(WAVE_AXIOMS, the Concerns Channel, the Stop-hook `decision:block`, #78/#79/#90). The
guard-count was the tell: when you keep adding rules to make a tool behave against its
nature, question the tool (`lesson_cage_bars_signal_wrong_tool`). A Workflow relocates
the control flow into deterministic JS and calls the LLM only inside bounded sub-tasks
(a flight implements; a reconcile resolves a conflict), where a "distracted" agent can
only fail *its own task*, never halt the wave. See migration doc §1.

## Inputs (the Workflow's `args`)

The engine reads the Workflow runtime global **`args`** (live-gate finding #1 — NOT `input`;
the old engine read a non-existent `input`, silently got `{}`, and ran an empty wave). Pass
`args` as a **JSON object** (a JSON string is tolerated and parsed, but the object form is
canonical). An **empty / missing `issues` list is fail-loud** (#4): the engine refuses rather
than reaching the trust gate with nothing merged and opening/promoting at the protected branch.

Supplied by the caller (`/wavemachine` per wave, or a human launching one wave):

| Field | Meaning |
|---|---|
| `waveId` | the wave id (e.g. `W-3`) |
| `issues` | the wave's issue numbers (one repo — single-repo-per-wave axiom, §4.1). **Required, non-empty.** **Authoritative on resume (#1567):** a checkpoint's `pending` entry that is not in this list (the issues were renumbered between launches, or the wave was narrowed) is not scheduled and is dropped from the checkpoint; the run logs a `[#1567]` line and records one concern per dropped issue, and does not halt. An issue the checkpoint already merged stays merged. |
| `targetRepo` | `owner/repo` for `gh -R` scoping |
| `targetRepoDir` | the clone the durable worktrees attach to (§4.2) |
| `planRepoDir` | #1502: the clone that holds the wave plan (`phases-waves.json` and `state.json` in that clone's wave-status directory, the one `status_dir()` resolves), **only** when it is not `targetRepoDir`: a cross-repo feature, or a plan repo that owns no wave. The PR-open node copies the two files into `targetRepoDir`'s `.claude/status/` (and its `.sdlc/waves/` when that clone carries `.sdlc/`), and excludes those directories, before `wave_finalize`, which reads its plan from `targetRepoDir`. It is also where the wave's STATE lives (#1542): the loop blob under its `.claude/status/`, what rehydrate reads (the target clone's blob from an earlier engine is read as a fallback), and where `wave-status complete`, `hold-wave` and `trajectory-append` run, so a cross-repo halt leaves the plan repo's state saying so. Absent, or equal to `targetRepoDir`, none of this applies. `wave-plan-check <plan> --workspace <file> --plan-repo <slug> --launch-args` prints it in every wave's args. |
| `fullPipeline` | #1504: `{ jobs: ["<job name>", ...], trigger?: "<text shown in the HOLD>" }`, for a repo whose promotion-MR pipeline is a fast subset that does not run its full gate jobs. Absent: the gate weighs its four signals as before. Present: a fifth signal, `full-pipeline`, requires a pipeline on the promotion head that contains **every** named job, each green (the newest run that has them decides); a missing, red, skipped or cancelled job, a run for another sha, or no run is a HOLD that names the job and prints `trigger`. **Merged results (#1515):** on a GitLab project with merged results on, the promotion MR's own pipeline runs on a temporary merge commit, never on the head. It counts as "a pipeline on the head" when its sha is the head, or its ref is `refs/merge-requests/<n>/merge` or `/train` (a branch or detached run never counts) and that commit has exactly two parents with the **second** the head (#1519, the same rule the factory's grant check applies; a commit that cannot be read is skipped and never passes). There is deliberately **no check on the first parent**, so **this signal is not a freshness check**: on a repo with no merge train GitLab can merge on a stale merged-results pipeline, and freshness there is the merge guard's job (base == tip in `/precheck` and `/mmr`); the gate's separate `ci` signal keeps its own tip check (#1356). Every other requirement is unchanged. A malformed value HOLDs, never skips. Name only jobs that one pipeline run lists together: the rule is "every named job in ONE run", so jobs split across two GitHub workflows, or running in a GitLab child pipeline (its jobs are not listed under the parent), can never be satisfied and will HOLD every time. The gate does **not** start the pipeline: the dev agent runs it (its merge rule already requires the full lanes), and the merge-result CI signal must still be green too. |
| `kahunaBranch` | the wave's own integration target; every flight PR targets this, never the integration base and never the protected branch |
| `integrationBase` | #1052: where the kahuna branch merges on the success exit — the **campaign branch** in a campaign, the protected branch for a standalone wave. Defaults to `protectedBranch` (the standalone shape). A campaign driver ALWAYS passes it. |
| `preserveKahuna` | #722: `true` ⇒ persistent per-plan kahuna (shared across a plan's waves) — promote does NOT delete it. Default `false` = per-wave disposable. **Retired inside a campaign (#1052)** — accepted but ignored when `integrationBase !== protectedBranch`. See lifecycle below. |
| `dispatch` | #824: the wave's dispatch hint from `phases-waves.json` (written by `/prepwaves` #823). `fan` ⇒ the planner's conflict-free group runs in parallel; `serialize` / `serialize-preferred` / **absent** ⇒ single-file (one issue per flight-group). Threaded into the engine and **enforced** by the flight loop — see "Dispatch enforcement" below. Absent ⇒ `serialize` (CT-01). |
| `protectedBranch` | the trunk. Used to *recognize* trunk (the engine derives "am I in a campaign?" from `integrationBase !== protectedBranch`), and as the default `integrationBase` for a standalone wave. A campaign wave never writes it. |
| `ciWaitSec` | #1302: seconds the trust gate's CI signal waits on the merge-result pipeline, per phase (the `ci_wait_run` wait, then the direct `/merge` read's window, each up to this long), from `.claude-project.md`'s `CI wait budget` line. Pass it as a JSON **number** in [60, 3600]; absent ⇒ `420`, and anything else (a string, `"1800 s"`, out of range) falls back to `420` with a `[#1302] ignoring ciWaitSec` log line. CI still running when it runs out is a HOLD. Waits over 1800 s are unproven: none has been observed to survive one MCP call. It covers the per-wave gate only; the campaign release gate keeps its own 1800 s wait. |
| `flightMergeMethod` | #1544: how reconcile lands a flight in the kahuna: `"squash"` (the default; also `null` or absent) or `"merge"`. Anything else **throws before any dispatch**, never falling back to squash. `squash`: `pr_merge` gets a `squash_message` made of the flight PR's title, a `Rework: K` line when the flight is rework number K, and a `Flight commits:` list of one `<sha7> <subject>` line per commit (oldest first, read from the flight worktree's `git log`), so the per-commit history survives in text. `merge`: `pr_merge` gets `merge_method="merge"` (a merge commit, so each finding's fix and its paired red test commit stay reachable from the kahuna and the promotion MR); it needs sdlc ≥ v4.3.0, and a server without the parameter makes the wave halt `reconcile-blocked: flightMergeMethod merge needs sdlc pr_merge merge_method …`, never a squash. A repo that disallows merge commits refuses the merge the same way. **Graded and recorded:** each `merges` entry carries `pr_merge`'s own `merge_method`; a flight that landed any other way than configured (a `merge` wave that got `direct_squash`, a default wave that got `direct_merge`) is not counted and the wave halts `pinned-merge-unproven`. The labels are kept in the durable blob as `flightMerges` and the promotion PR body gets one `Flights landed as: …` line. `wave-plan-check … --record … --launch-args` emits it from a wave's `flight_merge: squash\|merge`, and for a `merge` wave it asks the repo's forge whether it takes merge commits into the kahuna branch (repo setting and rulesets on GitHub, fast-forward-only on GitLab): a refusal or an unreadable forge is a finding before launch (`--no-forge-probe` skips the question). Logs `[#1544] flight merge method: <m>` and, per flight, `[#1544] flight #N landed as <label> …`. |
| `ciAuthoritative` | #1510: JSON `true` only when required CI runs the **full suite and validate** on each flight's PR head and on the promotion MR's merge result, and the platform makes that the merge authority (`wave_ci_trust_level` reports `pre_merge_authoritative`). Absent or anything but `true` ⇒ `false`, every prompt exactly as before. Present: the worker runs only the tests that cover the files it changed (full suite and `validate.sh` only as its stated fallback, recorded as a concern); reconcile runs no local suite (when only one flight is landed in a round, it lands on its graded head; when two or more flights land in a round it keeps `commutativity_verify` and records `suite_summary` as `deferred to required CI`); the kahuna-bootstrap node runs no suite before cutting the branch. Logs `[#1510] CI authoritative: <bool>`. **The launcher decides, not the engine:** `wave_ci_trust_level` takes no repo argument and reads the *session's* repository, so it answers for the target only when the session is in that repo. A factory launch (the session sits in a plan repo) takes it from the feature's dispatch record instead: `wave-plan-check <plan.json> --workspace <ws> --record <dispatch record> --launch-args` emits `ciAuthoritative: true` for each wave whose record says `ci_authoritative: true`, and `fullPipeline` from its `full_pipeline`, and refuses a wave that sets both or a plan/record wave-id mismatch (#1522). Do not set it for a repo whose PR pipeline is a fast subset (the `fullPipeline` case above): there the full suite does not run on a flight's head. A flight-CI `timed_out` still blocks the flight (a timeout is never a verdict) and now logs `[#1510] CI wait budget <n>s is shorter than this pipeline; set "CI wait budget" in .claude-project.md` and records it as a concern. |
| `reopen` | #1539: `[{ "issue": <n>, "reason": "<what to fix>" }, ...]` re-opens issues that already **merged into the kahuna** (a late finding from the gate's review, a late CI failure, or a person). Each named issue moves from `merged` to `pending` with a rework context (`reason`, no head), its `reworkCount` goes up by one on the SAME counter and `maxRework` cap as reconcile's reworks (a count that would pass the cap throws), and the rework flight is told that the issue had already merged and a late finding re-opened it, branches from the current kahuna (#1521 merges it in), and goes through the normal flight-CI, reconcile and merge path; the gate then grades the new kahuna head. Validated at launch: an entry that is not an object, an issue that is not one of the wave's `issues`, an empty reason, or a duplicate throws before anything runs; an issue that has not merged, or one whose count would pass `maxRework`, throws once the rehydrated state is read (after the rehydrate and kahuna-bootstrap steps, before any flight). The re-open is persisted to the wave's blob before the first group runs, so a relaunch without the arg after a crash still runs the rework; applying it again is a no-op while the issue is still pending with its late-finding context (an issue pending with a reconcile rework context is not re-opened, and the log says so). **Pass it for ONE launch:** once the rework has merged, a stale `reopen` would re-open it again and burn the shared cap. If the wave's kahuna was already promoted and deleted, the bootstrap re-cuts it from the base, which holds the merged work. The engine does not touch the forge issue; the promotion MR's `Closes` lines (#1537) close it. The gate-driven form (a review finding sending an issue back) is a later item. |
| `mode` | `auto` (verdict drives promotion) \| `interactive` (verdict returned; human routes) |
| `planId` | wave plan id — the gate's PR-open node needs it to assemble the kahuna→protected MR body (#687/#5); also keys the FlightDeck activity id (`AID = PLAN_ID \|\| WAVE_ID`), so a standalone run without it degrades to a wave-scoped id (cc-workflow#1171). Read from `phases-waves.json`'s top-level `plan_id` (step 1), written by `/prepwaves`. |
| `budget` | optional `{ total, remaining() }` cost guard (the `cost` legal exit) |

The closed numeric guards (`maxGroups`, `maxRework`, `maxIdle`, `costFloor`) have
safe defaults in the script and rarely need overriding.

### Kahuna branch lifecycle — disposable again (#1052 supersedes #722)

**Inside a campaign, every wave's kahuna is disposable.** It is cut off the campaign branch, the
wave integrates it there, and the promote node deletes it. Nothing continues from a kahuna across
waves, so a **squash** merge is harmless — which is the whole reason the interim merge-backs went
away (#892: a persistent branch plus a squash merge cannot show equality with its base, because the
squash rewrites the history the equality check compares).

The cross-wave state that #722 needed a persistent kahuna for now lives on the **campaign branch**,
which is long-lived by design and never squashed onto (waves merge *into* it; it merges onto trunk
once). `preserveKahuna: true` is therefore **accepted but ignored** when `integrationBase !==
protectedBranch` — a stale launcher passing it cannot resurrect the divergence. The engine logs when
it ignores the flag.

**Standalone waves keep the old semantics.** With no campaign branch, `integrationBase` is the
protected branch, and `preserveKahuna` behaves exactly as #722 documented: `false` (default) ⇒ the
promote node deletes the kahuna after the merge; `true` ⇒ it survives.

### Dispatch enforcement — the `dispatch` hint governs flight parallelism (#824)

`/prepwaves` (#823) annotates every wave in `phases-waves.json` with a `dispatch` field
(`fan` / `serialize` / `serialize-preferred`). `/nextwave` — and `/wavemachine`'s per-wave
launch — **reads that field and threads it into the Workflow `args` (`args.dispatch`)**, and the
engine **enforces** it. This is not documentation-only: post-#691, the real executor is
`per-wave-workflow.js`, whose Prime planner partitions the pending issues into a conflict-free
parallel flight-group by **file conflict** (#705). The dispatch hint is applied on top of that
partition, as a **ceiling on parallelism** (`skills/nextwave/dispatch.js`, `applyDispatchCeiling`):

- **`dispatch: fan`** → the planner's conflict-free group runs **in parallel** as-is. Fan adds no
  parallelism of its own; the #705 file-conflict floor still applies underneath, so a `fan` wave is
  never *less* serialized than the file-conflict analysis demands. *(Asymmetric bias: fanning a wave
  that should have serialized risks a cross-flight conflict the reconcile loop must unwind;
  serializing a wave that could have fanned only costs a little wall-clock. The cheap mistake is
  over-serializing — so an absent or ambiguous hint biases to serialize, never to fan.)*
- **`dispatch: serialize` / `serialize-preferred` / absent** → **single-file**: the loop builds
  **one issue per flight-group**, the rest stay pending and schedule in the next iteration.
  `serialize-preferred` means "serialize unless the operator opts in to fan"; there is no operator
  opt-in signal at execution time, so the executor treats it as `serialize`.
- **If `dispatch` is absent, the default is `serialize` (CT-01)** — a backward-compatible default,
  so an older `phases-waves.json` written before this field existed still executes correctly.

**Ceiling, never a floor.** Dispatch can only make a wave *more* serial (safer) than #705's
file-conflict partitioning would — it never widens a group or adds an issue. The R-03 intra-dependency
hard gate is enforced upstream at plan time by `/prepwaves`, so an intra-dep wave already arrives
annotated `serialize` and never reaches the executor as `fan`.

### The gate's commit status — `wave-trust-gate` (#1506)

After the gate verdict, the Workflow records it on the commit it graded, the way `/precheck` records its pass (contract:
`docs/precheck-status.md`). A **PASS** posts `wave-trust-gate` = `success` on the head CI graded, with the one-line description
`<planId>-<waveId> PASS head=<sha8> signals=<names>`. A **HOLD** posts nothing, except that it replaces a `success` still
marked on the promotion head by an earlier PASS with a failure. The sha, the state and the description are decided in code and
handed to the node, the post is read back, and the node's report is graded in code. The status **never changes the
verdict**: a post that fails is logged and recorded as `gate.status.posted = false`, and a reader that finds no status
refuses, which is the safe direction. A moved head makes the mark stale by construction. It is evidence from the engine's
gate node, not proof against another session that holds the forge token, exactly as `precheck` is not.

## Procedure

1. **Resolve wave inputs.** Read the next pending wave for this Plan (`wave_next_pending`),
   its issue list, the `kahuna_branch` (always populated — `/wavemachine` bootstraps it
   at Plan launch), the target repo + clone dir, the protected branch (from
   `.claude-project.md`), the **`integrationBase`** (the campaign branch when running under
   `/wavemachine`; omit for a standalone wave and it defaults to the protected branch, #1052),
   and the wave's **`dispatch`** field (from `phases-waves.json`;
   absent ⇒ `serialize`, CT-01) to thread into `args.dispatch`, and the **`CI wait budget`** line
   of `.claude-project.md`, if present, as `args.ciWaitSec`, a JSON number (#1302; absent ⇒ omit it, and the gate
   waits 420 s), and `args.ciAuthoritative: true` when this session is in the target repo and
   `wave_ci_trust_level` reports `pre_merge_authoritative` for it (#1510; otherwise omit it). Refuse if `kahuna_branch` is
   unset — wave state was not bootstrapped through the campaign launch sequence.

   **Also read `plan_id`** (top-level, in the SAME persisted plan file this step already reads
   for `dispatch` — do not hardcode its path: `status_dir()` resolves `.sdlc/waves/` in a repo
   carrying `.sdlc/`, falling back to `.claude/status/` otherwise, and `/prepwaves`'s
   `campaign-head` call resolves it the same way, so hardcoding either path here would read a
   different plan than the one just prepped in a `.sdlc/`-carrying repo) and thread it into
   **`args.planId`** (cc-workflow#1171). `/prepwaves` writes this field for every plan it
   persists (step 7, backfilling it on an extend of a legacy plan that predates the
   convention), so it is present whether this run is orchestrated by `/wavemachine` or
   standalone — closing the gap where a bare `/nextwave` run left `per-wave-workflow.js`'s
   `AID = PLAN_ID || WAVE_ID` with no `PLAN_ID` and degraded to a wave-scoped (not
   campaign-scoped) FlightDeck activity id, a new id every wave. Absent field (a
   `phases-waves.json` written by something other than `/prepwaves`) ⇒ omit
   `args.planId` — the existing `WAVE_ID` fallback is unchanged, not an error.
2. **Validate specs.** Confirm every wave issue is structurally buildable
   (`spec_validate_structure`). Any INVALID → report and exit (not an error — a Legal Exit).
3. **Launch the Workflow.** Invoke the single-file artifact `per-wave-workflow.bundled.js`
   (via the Workflow tool's `scriptPath`) with the inputs above passed as **`args` (a JSON
   object)**. The script owns everything from here: rehydrate → flight loop → trust gate (which
   opens the kahuna→base DRAFT PR first, then runs the four signals on it, #5) → integrate.
4. **Consume the verdict.** The Workflow's return is the per-wave gate (§5): a Workflow
   cannot pause mid-run for human input, so its *ending with a verdict* IS the gate. The
   return carries `gate` ∈ `PASS | HOLD | SKIPPED`, **`integrated`** ∈ `true | false` (did the
   kahuna→base merge land — the field the campaign loop routes on), `promoted` (the same fact
   under its legacy name, kept so a mid-campaign engine upgrade doesn't strand in-flight
   records), `integrationBase`, plus `concerns`/`deferrals` (informational — surfaced and
   continued, never halted-on). **`gate` and `integrated` are distinct facts** — read both:
   - `auto` + `{ gate:'PASS', integrated:true }` ⇒ the promote node landed the kahuna→base
     merge. In a campaign the wave is on the **campaign branch**, not trunk — it is *integrated,
     not released*; the campaign's DoD gate decides release. Standalone, base *is* trunk, so the
     wave is done. Report which one it was.
   - `auto` + `{ gate:'PASS', integrated:false }` ⇒ the gate passed but the promote node
     **soft-failed — the merge did NOT land** (the wave is recorded HELD; `reason` carries the
     promote error). The code is sound but not on the integration base → surface as a HOLD for
     manual integration, NOT as success. (It can be retried on resume — the kahuna branch
     is gate-clean.)
   - `interactive` + `{ gate:'PASS', integrated:false }` ⇒ by design the Workflow never
     auto-promotes; surface the verdict + the kahuna→base diff and STOP for the human, who
     routes the merge. When the human lands it, the wave's terminal
     disposition is updated to `promoted` in wave-status — that durable record is what
     `/wavemachine`'s interactive branch reads (`waveDisposition`) to advance, so it never
     advances on the operator's word alone. (`/wavemachine` owns this branch in a campaign.)
     **Closing the wave's issues is part of landing it (#1497).** An interactive standalone wave
     does not platform-close an issue when its flight merges into the kahuna branch, because the
     promotion may still be rejected. Whoever lands the promotion MR/PR closes the issues: put a
     closing keyword in its body (`Closes <owner>/<repo>#N`; the body `wave_finalize` writes lists
     `Issue #N` lines and may carry no closing keyword, so check it), or close each by qualified
     ref after the merge, then read each issue back to confirm it closed.
   - `{ gate:'HOLD' }` / `{ gate:'SKIPPED' }` (always `integrated:false`) ⇒ a trust signal failed
     or the flight loop hit a HOLD exit before the gate; surface the failing signals / halt reason.

   **The durable disposition string is still `promoted | held`** and now means "landed on its
   integration base". It was deliberately not renamed: in-flight campaigns and the `wave-status`
   CLI both read that value, so renaming it would strand every existing record for a vocabulary
   improvement. `released` is a separate, campaign-level fact that only the release node asserts.
5. **Report.** Surface a human-readable summary: groups run, issues merged, any HOLD
   reason, collected concerns/deferrals. Post wave status to `#wave-status` if running
   under a campaign (`/owtx #wave-status "<summary>"`: by channel name, no `backend`).

## What is REAL vs SEAM in the Workflow

`per-wave-workflow.js` is the **anchor**: the loop / exits / re-plan / gate fan-out are
real and complete (the validated pilot shape, hardened). The sdlc-server tool calls the
agents make were originally staged as **seams** — now all **FILLED**: the bundle ships
real `agent()` calls plus real `pr_merge` / `wave_finalize` / `commutativity_verify`, not
placeholder stubs. The seam contracts (the interface each fill honors) live in
`skills/nextwave/SEAMS.md`:

- **#686** (FILLED) — rehydrate / idempotency (durable resume, worktree setup/cleanup)
- **#687** (FILLED) — real gate signals via sdlc-server (commutativity / CI / review / trivy + promote)
- **#688** (FILLED) — wave-status persistence (the durable resume substrate)
- **#1535 / #1536 / #1537** — three gate fixes from a factory dev agent's close-out. (1) The PR-OPEN node no
  longer turns an already-ready promotion MR back into a draft on a re-run: it drafts only an MR it created,
  and leaves a ready one ready unless auto-merge, merge-when-pipeline-succeeds or a train enrollment is set on
  it (the node first lists the open PRs for the pair, so it knows which case it is in, and drafts when it
  cannot tell or cannot read the auto-merge state). Residual risk, stated plainly: a draft also kept a person
  from turning on auto-merge between gate runs; a ready MR does not, so a person who enables auto-merge on a
  ready promotion MR after the node ran can merge it before the gate decides. (2) The `fullPipeline` wait (#1527) also applies when no run for the head has been listed yet, because a
  pipeline appears a short while after an MR opens or a head is pushed; no run after the `ciWaitSec` budget
  still HOLDs. (3) The PR-OPEN node appends a `Closes #<n>` line to the promotion MR's body for each wave
  issue that lacks one (body-only, idempotent, never blocks the PR-open), using the wave's `issues` arg; on
  GitLab it edits the description through REST, because the kit's ready gate refuses every `glab mr update`.
- **#1527** — the `fullPipeline` signal waits for runs still in progress. After reading the pipelines for the
  promotion head, its evidence agent re-reads them (the run list and every run's jobs) every 30 s while any
  run for the head is still going, up to the same `ciWaitSec` budget the CI signal uses (default 420 s, cap
  3600 s; a repo whose full gates take longer sets it higher), and reports the last read. A `manual` run is
  never waited on, the wait never starts or re-runs a pipeline, and grading is unchanged: a job still
  running when the budget ends HOLDs the wave, with the agent's note that the budget ran out.
- **#1525** — the gate's commutativity signal waives `ORACLE_REQUIRED` (the probe's verdict for a modified
  Dockerfile, lockfile or CI yaml) **only** on a GitLab project whose merge train is on with
  pipeline-must-succeed: the train re-runs the pipeline over the tree that lands and refuses a red one, which
  is the check `ORACLE_REQUIRED` asks for. The signal agent reports the verdict, its warnings and the two
  project facts as the forge printed them; `commutativityVerdict` decides in code. `WEAK`,
  `PROBE_UNAVAILABLE`, a timeout the probe's warnings or the agent's detail identify as one (best effort: a
  bare timeout body with neither is not recognisable), a fact that is not exactly `true`, and any GitHub
  project (no train fact) still HOLD. The CI signal still has to pass: the waiver removes the commutativity
  HOLD only. The promotion side is #1529 (below).
- **#1529** — a merge-train promotion waits for the merge and pins the merged head. A train's `pr_merge`
  returns `enrolled:true, merged:false` and the platform merges the MR itself, so the promote node now waits
  (`pr_merge_wait`, within the CI wait budget, never re-running or re-enrolling), then reads the MR's state and
  its head AFTER the merge. `pinnedMergeVerdict(…, { allowTrain: true })`, passed only by the promote step,
  counts that as landed only when `enrolled` is exactly `true`, the echoed pin is the graded head, the state
  reads `MERGED` with a well-formed merge commit that the wait call's own answer agrees with (#1531: two
  separate reads, `merge_commit_sha` from the PR/MR and `wait_merge_commit_sha` from the wait, must be equal),
  and the head read after the merge is the graded head (a head
  that moves after enrollment drops the MR from the train). Anything missing keeps `landed-unproven` and names
  what is missing. Reconcile's per-flight merges and a non-train `merged:true` are graded exactly as before.

## Must-preserve behaviors (§3.2)

All three live *inside* the Workflow and **none can halt the wave**:

1. **Surface a concern + keep going** — a `concerns[]` field on the worker/reconcile
   return; the script collects it (informational) and does NOT branch on it. "Keep
   going" is the default.
2. **Decide to defer a fix** — the agent decides; returns `deferrals:[{issue,reason,risk}]`;
   the script records and proceeds.
3. **Creatively fix mid-wave without asking** — intra-flight fixes inside the worker's
   worktree; cross-flight fixes in the reconcile agent (the only multi-branch view);
   surfaced dependencies re-open via the re-plan loop. `commutativity_verify` is the detector.

## Exhaustive Legal Exits

Per WAVE_AXIOMS Axiom 3 the legal-exits list is closed — and here it is **mechanically
closed**: the only ways the per-wave Workflow stops are the script's coded exits
(`per-wave-workflow.js` §3.1 loop + §3.4 gate). They are:

| Exit | Condition | Meaning |
|---|---|---|
| success | `pending` empty | all issues merged to kahuna → trust gate runs, then kahuna→integration base |
| runaway | `groupsRun ≥ MAX_GROUPS` | too many groups → human review |
| thrash | `idleRounds ≥ MAX_IDLE` | groups with zero net merges → not converging. Counted within one run: a retry starts at 0 (#1204) |
| cost | `budget` floor | stop before the ceiling |
| impasse | planner `done` with pending left | planner can't schedule remaining → human |
| plan-failed | the plan agent returned null, threw, or returned a result without `done`/`group` | `haltReason` `plan agent failed: <reason>` → gate SKIPPED, wave held (#1210) |
| reconcile-failed | the reconcile agent returned null, threw, or returned a result without `merged`/`needs_rework` | `haltReason` `reconcile agent failed: <reason>` → gate SKIPPED, wave held; that round is not recorded, so the durable blob keeps the last persisted state for a fresh run (#1210) |
| per-issue breaker | issue reworked > `MAX_REWORK` | one issue keeps breaking → human |
| rework-noop | a rework flight returned `already-present` or `rework_not_applied`, or the head reconcile rejected, or the branch head the kahuna merge left with no commit of the rework's own on it (a resumed rework whose fix an earlier launch already pushed is not this: the setup node counts those commits, #1546; nor is a CI-red rework whose kahuna merge moved the head off the rejected head: the red may have come from the base moving, so that head goes to flight CI as the fix, and a rework that is still red is counted by `maxRework`, #1562) | `haltReason` `rework-noop:#N (<why>)`, where `<why>` is `[<status>, ]head <sha> unchanged`, `<status> at head <sha>`, `<status> with no new head`, or the `not_applied_reason` → gate SKIPPED, wave held. The no-op is never sent to reconcile, anything reconcile reports about it is ignored, and it never counts as progress or as another rework cycle; the rest of its group still merges. The flight was given the reason, so re-dispatching it tends to repeat the refusal (#1213) |
| flight-ci-blocked | a flight's CI could not grade its head: no evidence, no run, cancelled, timed out, a failure with no failed jobs listed, failed jobs that never ran (an infra or billing failure), a rejected push, a PR that could not be opened (`PR open failed: <pr_create's code and error>`; the node adopts only an OPEN PR for the pair, never an earlier flight's merged one, and never probes the forge by creating anything, #1545), a head that moved, no PR number, a green run not bound to the flight head (on GitLab, a merge commit whose parents are not exactly [kahuna tip, flight head], a STALE tip included), a flight already in the kahuna that did not report a resume, or CI that cannot start (`pr_wait_ci` certifies `no_checks_configured`, or names a blocker of `conflicts`, `closed`, `merged`, `locked` or `mergeability_unknown`: `no run for head <sha>; mergeable=<state>[; blocker=<b>]`, #1357; a `draft`, `not_mergeable`, `checks_not_registered` or `evidence_unavailable` blocker still waits on `ci_wait_run`) | `haltReason` `flight-ci-blocked:#N (<reason>)` → gate SKIPPED, wave held; the group's green flights still merge. A code-red flight (its failed jobs really ran) is not this exit: it goes back to the flight as rework with the failed job names. "No CI run found" on every flight usually means the repo's CI does not trigger on PRs into `kahuna/*` (see `docs/operations/branch-protection-checklist.md`). A resumed flight (`already-present`, or a rework flight at its new head) whose content is already in the kahuna is counted as merged, not graded (#1356) |
| pinned-merge-unproven | a reconcile merge with no `pinned_head_sha` echo, an echo that is not the flight's graded head, no `merged:true` or no merge commit, a `merged` claim with no `merges` entry, or a `merges` entry with no `merged` claim and no `needs_rework` | `haltReason` `pinned-merge-unproven:#N (<reason>)` → gate SKIPPED, wave held; it leads any other halt that fired in the same group (`; also: …`). The merge may already be in the kahuna, and a resume counts it through flight-CI step 0 (`integrated`) with no pin proof, so check it before resuming. A host on sdlc before v5.2.0 hits this on every auto wave's first group: before v5.1.0 the pin is dropped, and v5.1.x pins without echoing (#1356) |
| worktree-setup-blocked | the worktree-setup node lists an issue under `blocked` because the server could not be read (`ls-remote` or the pruning fetch failed), so it can neither adopt a pushed flight branch nor tell there is none (#1554) | `haltReason` `worktree-setup-blocked:#N (<reason>)` → gate SKIPPED, wave held, before any flight of that group was dispatched. Never a fresh cut on a guess: a fresh cut over a pushed branch is the loop #1554 fixed. Relaunch once the server answers |
| live-wave-refused | the worktree-setup node's STEP 0A found the clone's lock (`<targetRepoDir>/.claude/.worktrees/.live-wave`) held by ANOTHER wave and fresher than 360 minutes (#1558). Two waves in one clone are not a supported mode: the setup sweep deletes every other wave's worktrees, so a second wave used to destroy the first one's live flights | `haltReason` `live-wave-refused:live-wave: <owner> holds <lock> (<n> min old) ...` → gate SKIPPED, wave held, before anything was swept, fetched or dispatched, so the other wave is untouched. The setup node of each group takes the lock atomically (a wave that loses a start-up race is refused too) and refreshes it, so one group that runs longer than the window would look dead; the terminal node releases it, first. Relaunch after the other wave returns; if it died (no run is live), remove the lock file, or wait out the 360 minutes. Same-clone independent work belongs in ONE wave (dispatch side), not in two |
| reconcile-blocked | reconcile returns `blocked` | a push to origin was rejected (pre-push gate / permissions / protected ref) → HOLD with the reason; reconcile never substitutes local merges (#724) |
| gate HOLD | a trust signal failed | post-success gate fired → human review |

When plan-failed or reconcile-failed is the spent token budget, every later `agent()` call throws
too, so the terminal hold record cannot be written (`persistTerminal` soft-fails and logs it). The
run still returns the SKIPPED verdict with its `haltReason`, and the last persisted blob has no
terminal disposition, so a fresh run resumes from it.

Unease that matches none of these is NOT an exit: it rides the `concerns[]` channel
(Axiom 4) and the loop continues. The dynamic-flight insight: a dependency that surfaces
mid-wave (reported by reconcile as `needs_rework`) re-opens the issue and becomes the
next group — **no human halt**. That is the failure class the LLM-orchestrator kept
stalling on (#78/#79/#90), now expressed as bounded control flow.

## Non-Negotiables

- EXECUTION primitive — NO design decisions. Workers are SPEC EXECUTORS.
- **Reconcile does not fix a flight's own defect (#1213).** It sends the flight back in
  `needs_rework` with the exact fix, and the rework flight is dispatched with that reason and the
  head that was rejected (persisted as `reworkContext`, so a resumed run carries it too). A rework
  reuses its old flight branch, which an earlier squash-merged pass leaves stale against the kahuna, so
  the worktree setup first merges `origin/<kahuna>` into that branch (a merge: never a rebase, reset or
  force-push, #1521); a merge that conflicts is aborted and the conflicted files are named to the rework
  worker, which resolves them as part of the rework. Cross-flight
  conflicts are still resolved in reconcile (`conflicts_resolved`). Code reconcile changes on one
  flight's behalf anyway is listed in `reconcile_applied_fix`, copied into `concerns`, and returned
  as `reconcileAppliedFixes` — never silent.
- **NEVER merge directly to the integration base from a flight.** Flight PRs target the kahuna
  branch; the kahuna→base merge is the only path off the kahuna branch and is gated by the
  four-signal trust gate (§3.4).
- **A wave inside a campaign NEVER writes the protected branch (#1052).** Its base is the campaign
  branch; the single trunk write belongs to the campaign's release gate, after the DoD. The engine
  forces this structurally — every gate node takes `integrationBase`, and no wave-level path takes
  `protectedBranch` as a merge target.
- **Single-repo per wave** (§4.1) — a wave resolves to exactly one `target_repo`.
- **Durable worktrees, not `/tmp`** (§4.2, `lesson_tmp_identity_boot_wipe`): the wave's
  worktrees live under `<target>/.claude/.worktrees/wave-<id>/`. Idempotent re-attach on
  resume (reuse the branch, never `-b`); 3-point cleanup; prune branches not just worktrees.
- Deterministic hooks (pre-push test gate, secret gate) fire inside each worker — the
  Workflow orchestrates, it does not enforce.
- One wave per invocation. `/wavemachine` drives the campaign loop over waves.

### Troubleshooting: docs/config waves + the pre-push test gate (#724)

`scripts/hooks/workflow/pre-push-test-gate.sh` blocks `git push` unless a per-session
test sentinel exists. A **docs/config wave** runs no test suite, so reconcile's push to
`kahuna/<N>` had no sentinel and was blocked — and reconcile used to *silently* fall back
to local merge commits, stranding the wave's work off origin and emitting a degenerate
`kahuna→release` MR (`has_conflicts` / `no_merge_result_pr`) that can never promote.

Fixed two ways (#724): (1) the gate now **exempts integration refs** — a push whose
destination refs are all `kahuna/*` or `wave-*/*` exits 0 without a sentinel (those refs
are governed by the four-signal trust gate, not the session heuristic; a push to a
protected branch is never allowed, #1468). (2) reconcile now **fails loud** — a rejected
push returns `blocked` and HOLDs the wave (the `reconcile-blocked` exit), never a local
merge. **Recovery for a wave stranded by the old behavior:**
`PUSH_GATE_DISABLED=1 git push origin kahuna/<N>` to fast-forward origin, then re-trigger
the promotion MR's gate — fix-forward into the gate, not a bypass.

## Pair

- `/prepwaves` — plans the waves.
- **`/nextwave` — executes one wave via `per-wave-workflow.js`. This skill.**
- `/wavemachine` — drives the campaign loop, one per-wave Workflow per pending wave.
- `/dod` — verifies the project at Plan end.

Successor pairing mirrors the legacy `/prepwaves` → `/nextwave` → `/wavemachine` chain;
`-next` skills are the Dynamic-Workflows variants and do not modify the originals.
