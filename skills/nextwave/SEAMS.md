# SEAMS — interface contract for `per-wave-workflow.js`

This is the **anchor's interface contract**. `per-wave-workflow.js` (#689) ships the
real, validated spine — the closed-legal-exit flight loop, the dynamic re-plan, and the
trust-gate fan-out. The pieces that touch the real sdlc-server MCP, the durable
wave-status store, and the durable worktrees are **seams**: each is a named function (or
inline `agent()` prompt) with a fixed return shape and an obvious-placeholder stub, so
the skeleton runs end-to-end today and the foundational wave-2 issues fill each seam
**without changing the loop**.

Every seam is marked in the script with a `// TODO(#…)` comment matching the table below.
Filling a seam means: replace the stub body with the real sdlc-server-backed
implementation, keep the **signature and return shape** identical. The loop/exits/re-plan
depend only on the return shapes here — not on how they are produced.

---

## Seam → issue map

| Seam | Issue | What it provides |
|---|---|---|
| rehydrate / idempotency | **#686** (FILLED) | durable resume: seed loop state from wave-status; idempotent worktree setup + 3-point cleanup |
| real gate signals | **#687** (FILLED) | the four trust signals via sdlc-server, the plan/worker/reconcile MCP tool calls, and promotion |
| wave-status persistence | **#688** (FILLED) | the durable resume substrate: per-iteration loop blob + per-issue MR/close + terminal disposition |

---

## #686 — resumability / rehydrate / idempotency

The script cannot call MCP/CLI directly (§3.3), so a cheap rehydrate **agent** reads
wave-status and returns the loop blob; worktree setup/cleanup are idempotent file ops.

### `rehydrate() → REHYDRATE`

```js
// REHYDRATE schema (in per-wave-workflow.js):
{
  merged:      number[],                       // issues already on kahuna (skip them)
  pending:     number[],                       // issues still to do
  reworkCount: { [issueNum: string]: number }, // optional; per-issue rework tally
  reworkContext: { [issueNum: string]: { reason: string, head: string | null } },
                                               // optional; why reconcile sent each issue back + the rejected head (#1213)
  idleRounds:  number,                         // optional; persisted for observability, NOT restored (#1204)
  groupsRun:   number,                         // optional; lifetime group count, seeds the MAX_GROUPS bound across retries
}
```

- **Cold start (no prior state):** `{ merged: [], pending: [...ALL_ISSUES] }` — the stub's behavior.
- **Real impl:** an `agent()` that reads `.claude/status/` (durable, NOT `/tmp`) for this
  `WAVE_ID` and returns the persisted loop blob. The loop seeds `pending`/`merged`/
  `reworkCount`/`reworkContext` and the `groupsRunBase` bound from it. `reworkContext` is what
  the rework flight is dispatched with; it lived only in memory before #1213, so a resumed run
  sent a rework flight out with no reason. A merged issue's entry is dropped on write and on read. `idleRounds` is NOT seeded: it counts
  consecutive no-progress rounds within one run, so a retry after a `thrash` exit starts at 0
  instead of halting before it plans anything (#1204). **Idempotency is the
  crux** (§3.3): on resume the loop must skip finished work — which it does as long as
  `rehydrate()` reports the already-merged set accurately.

### `setupWorktrees(group: number[]) → { [issueNum]: worktreePath }`

- Awaited as a **single step before `parallel()`** — workers are *handed* a path, never
  asked to create one (race-safety is structural, §4.2).
- **Idempotent:** reuse an existing branch on resume (`git worktree add <path> <branch>`),
  **never `-b`** (which fails if the branch exists). First, sweep prior wave-ids' worktree
  dirs + `git worktree prune` (crash recovery, §4.3).
- Returns the issue→path map the worker prompt is handed. Paths live under
  `<targetRepoDir>/.claude/.worktrees/wave-<id>/issue-<n>` (durable, gitignored).
- Branch name `wave-<id>/issue-<n>` **shares the `wave-<id>/` stem with the dir** so a
  single glob (`git branch -D wave-<id>/*`) cleans both.

### `cleanupMerged(issues: number[]) → void` and `cleanupTerminal() → void`

3-point cleanup (§4.3), clean at **both ends**:
- `cleanupMerged` — per just-merged issue: `worktree remove --force` → `worktree prune` →
  `rm -rf` → `git branch -D wave-<id>/issue-<n>`. Keeps peak disk ≈ current group.
- `cleanupTerminal` — wave-terminal: remove remaining `wave-<id>` worktrees + prune +
  `git branch -D wave-<id>/*`.
- Removal order is defensive + idempotent. **Prune branches, not just worktrees**
  (`worktree remove` leaves the branch behind).

> The worker's `status: "already-present"` return is the worker-side half of #686
> idempotency: a worker whose branch already carries the implementation returns
> `already-present` and does no work, so a killed run resumes exactly where it died.
> The reconcile-side half is the flight CI node's step 0 (#1356): a flight whose head is already
> in the kahuna grades `integrated` and never reaches reconcile, which no longer skips anything.
> A **rework** dispatch is the exception (#1213): the branch usually still holds the
> implementation reconcile rejected, which the resume check would accept, so the worker is not
> offered `already-present`. It is given the reason and the rejected head, and either commits a
> new head or returns `rework_not_applied`. A rework that returns `already-present`,
> `rework_not_applied` or the rejected head halts as `rework-noop:#N`. The no-op is not handed to
> reconcile, and any merge or re-flag reconcile reports for it is ignored.

---

## #687 — real gate signals via sdlc-server (+ plan/worker/reconcile MCP + promote) — FILLED

The `agent()` **prompts** for plan / worker / reconcile / the four gate signals are
**real and shipped** (not seams). The seam was the **sdlc-server tool calls those agents
make**. #687 **FILLED** it: the four trust-signal prompts + the conservative-fail SIG +
the promotion prompt live in `gate.js`; the `// TODO(#687 gate wiring)` lines are gone, the
`gateSignalStub()` always-pass placeholder is **deleted**, and each signal's `.catch` now
returns `conservativeFail()` (passed:false → HOLD). The plan/worker/reconcile prompts name
the real `spec_get` / `flight_partition` / `commutativity_verify` / `pr_create` / `pr_merge`
calls. Promotion is wired as CODE that runs only on a live wave's auto+PASS success exit.

### The four trust signals (§3.4) — each returns `SIG`

```js
// SIG schema:
{ signal: string, passed: boolean, detail?: string }
// TRIVY_SIG (trivy only, cc-workflow#1247): SIG plus the coverage counts
{ ...SIG, found: integer, ingested: integer, unscanned: string[], declared: boolean }
// MERGE_RESULT_EVIDENCE (ci only, cc-workflow#1211; merge-result.js): facts, not a verdict.
// The schema leaves both head reads optional, but no pass without both: head_sha (read before
// ci_wait_run) and head_sha_final (read after the last read), equal. Either missing HOLDs.
{ pr_number: integer, pr_ref?, head_sha?, head_sha_final?, wait: <ci_wait_run's answer>, merge_pipelines?: [{id, ref, status, sha}], merge_commit?: {sha, parent_ids}, notes? }
```

Trivy's result then runs through `trivyCoverage()` in code before the gate counts it. It HOLDs
when `0 < ingested < found`, when `ingested > 0` and `unscanned` names a path, when locks were
found and none ingested, and when nothing was found without a `.no-scannable-dependencies`
declaration (`declared`). A declaration applies only when no lock is found, as in
`scripts/ci/check-scannable.sh`. Each HOLD keeps the agent's own `detail` after its rule. Only
missing or inconsistent counts conservative-fail, and `found` 0 beside a named `unscanned` lock
is inconsistent. It never turns a fail into a pass. The persisted signal is still projected to
`{signal, passed, detail}`.

The CI agent returns evidence, and `ciVerdict()` grades it into a `SIG` with `mergeResultVerdict()`
(`merge-result.js`), the rule the campaign release gate shares (#1211). It grades against the PR
the gate opened, so evidence about another PR HOLDs. A graded `failure`/`cancelled` is final. Any
pass needs the head read twice, before `ci_wait_run` and after the last read, and equal: a head that
moved while it was graded HOLDs, so `ci_wait_run`'s own "moved while waiting" refusal can never
become a pass on the previous head's pipeline. A `ci_wait_run` success then passes. Only when
`ci_wait_run` gives no verdict (not found, the sdlc#585 signature; `timed_out`; `not_merge_result`)
does a direct GitLab read decide: the newest `refs/merge-requests/<n>/merge` pipeline must be green
and bound to the head, its sha being the head or its merge commit's second parent being the head.
A merged-results pipeline runs on an ephemeral merge commit, so #1035's "sha equals the head"
could never pass on green (0 of 15 measured). Every gap HOLDs, and a HOLD keeps the agent's notes.

**Order (live-gate finding #5 — reorders §3.4):** the gate FIRST opens the kahuna→**integration
base** draft PR (`openPromotionPrPrompt` → `wave_finalize`, idempotent), THEN runs the four signals
in **parallel** (single `parallel([...])` block). The draft PR exists before the CI signal so
`ci_wait_run` has a real merge-result pipeline to wait on — the old order created the PR at
promotion (after the gate), so `ci_wait_run` returned `no_merge_result_pr`. If the PR cannot be
opened (kahuna branch / artifacts missing), the gate **HOLDs** (no PR ⇒ no evidence ⇒ no PASS).
Each signal is an `agent()` whose prompt names the real sdlc-server call:

**The base is `integrationBase`, never "the protected branch" (#1052).** Inside a campaign that is
the campaign branch; for a standalone `/nextwave` run the two coincide. `gate.js` takes no
`protectedBranch` parameter at all — `tests/test_gate_contract.py` asserts its absence, because
passing a campaign branch in a parameter named `protectedBranch` is how a wrong-target merge gets
written. A wave never decides to write trunk; it writes whatever base it was handed.

| Signal | `agentType` | Real sdlc-server call | pass = |
|---|---|---|---|
| commutativity | `general-purpose` | `commutativity_verify(base_ref=<integrationBase>, changesets=[{id:"kahuna", head_ref:<kahuna>}])` | verdict ∈ {STRONG, MEDIUM}; `PROBE_UNAVAILABLE` **and** `ORACLE_REQUIRED` = **conservative-fail** (#6 — the gate HOLDs on what the probe can't prove safe; reconcile may adjudicate ORACLE_REQUIRED during integration, the gate does not; one exception, #1525: on a GitLab project with a merge train and pipeline-must-succeed, `commutativityVerdict` waives ORACLE_REQUIRED in code) |
| ci | `general-purpose` | `ci_wait_run(require_merge_result=true)` on the **gate-opened draft PR's merge-result pipeline** (passed in by number — NOT merge-commit branch HEAD) [sdlc #452, #476, #5]; with no verdict, a direct read of the MR's `/merge` pipelines (GitLab, #1211) | `ciVerdict`: `final_status == "success"`, or a green `/merge` pipeline bound to the current head; either way the head read before the wait and after the last read, equal; a graded red is final, and every gap HOLDs |
| review | `feature-dev:code-reviewer` (`isolation:'worktree'` on kahuna [#667]) | code-reviewer over the **kahuna-vs-integration-base diff**, diff-scoped (§3.4) | no critical/important findings |
| trivy | `general-purpose` | `trivy fs --scanners vuln --severity HIGH,CRITICAL --include-dev-deps --list-all-pkgs --ignorefile /dev/null --config /dev/null --format json --quiet` plus the `--skip-dirs` prune on kahuna (#1169, #1358), plus each other pinned pip requirements file (`*requirements*.txt`, `*requirements*.lock`, `*constraints*.txt`, `requirements/*.txt`: `scripts/ci/lock-predicate.sh`'s `REQ_NAMES`/`REQ_PATHS`; the find and main-scan lines are generated from it by `gen-lock-find.sh`) scanned alone as `requirements.txt` (#1247). Each run's JSON goes to its own file, never to the tool output (which is cut at ~30k characters), and is read from there with jq; a run with no `exit=`, a non-zero one, or an unparseable file is UNSCANNED (#1277) | no HIGH/CRITICAL with available fixes, over FULL coverage: a partial run HOLDs (`trivyCoverage`). Out of the denominator, as `check-scannable.sh` leaves them out: a requirements file with no `==` pin, and a `bun.lockb` beside a `bun.lock` |

- The gate is a **unanimous** gate: `failed.length === 0` ⇒ PASS, else HOLD.
- Static analysis must be **diff-scoped (kahuna-vs-integration-base), never tree-scoped** (§3.4) — or
  pre-existing baseline debt spuriously HOLDs an otherwise-clean wave. Lint/typecheck are
  **not** a fifth signal; they ride inside the CI signal.

### plan / worker / reconcile MCP calls

Inside the (real) prompts, replace the `// TODO(#687 gate wiring)` lines with real calls:
- **plan:** `spec_get`, `work_item`, `flight_overlap`, `flight_partition`. Returns `NEXTGROUP`.
- **worker:** `spec_get`, `spec_acceptance_criteria`. Implements + commits in the handed
  worktree. Returns `WORK` (incl. the §3.2 `concerns`/`deferrals` fields). Inherits the
  sdlc-server MCP + deterministic hooks; preload skills via the agent's `skills:`.
- **flight CI (#1356):** first checks whether the flight head's content is already in the kahuna
  (`merge-tree --write-tree` leaves the kahuna's tree unchanged, which also holds after a squash merge;
  the §3.3 resume case), then pushes the flight branch, `pr_create` (flight→kahuna),
  `ci_wait_run(require_merge_result)` and, on a red, `ci_failed_jobs`; on GitLab, the merge commit of a
  green run whose sha is not the head; and last, the kahuna tip (`target_sha`). Returns `FLIGHT_CI_EVIDENCE`,
  graded in code by `flightCiVerdict` (`proceed` / `needs_rework` / `blocked` / `integrated`). A green run
  binds to the flight head directly (GitHub) or, as `mergeResultVerdict` binds it, through a merge commit
  with parents exactly [kahuna tip, flight head] (GitLab merged results). Only
  `proceed` flights reach reconcile, and an `integrated` one (an `already-present` flight, or a rework
  flight at its new head, whose content is in the kahuna) counts as merged. The target repo's CI must run on PRs into `kahuna/*`, or every
  flight is `blocked` with "No CI run found".
- **reconcile:** `commutativity_verify`, `pr_merge(expected_head_sha)` to kahuna, with no `pr_create`. Returns `RECONCILE`
  (`merged`, `merges:[{issue,merged,merge_commit_sha,pinned_head_sha}]`, `needs_rework:[{issue,reason}]`,
  `conflicts_resolved`, `concerns`). `merged` is a claim: `reconciledMerges` counts a flight only when it
  is in `merged` AND has a `merges` entry with `merged:true`, its merge commit and a `pinned_head_sha`
  equal to its graded head. A flight in `needs_rework` is neither merged nor refused (an undone merge
  goes there only). Any other claim halts the wave `pinned-merge-unproven`, ahead of every other halt
  that fired. pr_merge's schema strips unknown keys, so an sdlc server before v5.1.0 drops
  `expected_head_sha` silently, and v5.1.x pins but does not echo: no echo means no pin, so the host
  needs sdlc v5.2.0. Persistence folds in here (see #688).

### Promotion (the success-exit terminal step)

`#687` made it real; `#5` reordered it. The kahuna→**integration base** draft PR was already opened by
the gate's PR-OPEN node** and its merge-result CI already validated by the CI signal — so the
`MODE === 'auto'` PASS branch (`promotePrompt`) no longer opens a PR. It **marks that same draft
PR ready** (`gh pr ready`) and `pr_merge` lands it on all-green, then confirms the merge is
actually observable on the integration base (`pr_merge_wait`) before reporting `promoted`, which
the workflow counts only when `pinnedMergeVerdict` finds pr_merge's `pinned_head_sha` equal to the
graded head (#1356 review). A merge that landed without that proof is reported `landedUnproven`
with its `merge_commit_sha` (durable disposition `held`, detail `landed-unproven: … — verify or
revert`), never as "did not land";
then deletes the kahuna branch and records disposition. It never opens a second PR. `interactive`
mode never promotes — it returns the verdict (the return IS the human gate, §5), leaving the
draft PR as the human's review artifact.

---

## #688 — wave-status persistence (the durable resume substrate)

Persistence is **folded into the reconcile node** (it already writes wave-status, §3.3).
Three call sites in the script, all currently log-only stubs:

### `persistIteration(state) → void` — called every loop iteration

```js
// state shape passed in:
{ merged: Set<number>, pending: Set<number>,
  reworkCount: { [issue]: number }, reworkContext: { [issue]: { reason, head } },
  idleRounds: number, groupsRun: number }
```

- **Per merged issue:** `wave_record_mr(issue_number, mr_ref)` + `wave_close_issue(issue)`.
- **Then write the loop blob** durably to `.claude/status/` (the exact blob `rehydrate()`
  reads back — same shape as `REHYDRATE`). This is what makes a killed run resumable.

### `persistTerminal(disposition, detail) → void` — at promote/hold

- `disposition ∈ {"promoted", "held"}`. Record the wave's terminal disposition + `detail`
  into wave-status's wave-completion record, so the **campaign driver's** rehydrate (§5,
  `/wavemachine`) can prune a promoted wave on cold start.

> **Durable state must NOT live in `/tmp`** (`lesson_tmp_identity_boot_wipe`). The
> `/tmp/wavemachine/` bus is fine for within-run comms; resume state belongs in
> `.claude/status/`.

---

## Invariants the seams must not break

These hold for the skeleton today and must keep holding after every seam is filled —
they are what make the loop deterministic and resumable:

1. **The loop reads only the return shapes above** — never how they were produced. A seam
   fill changes the body, never the signature.
2. **Workers are handed a worktree path; they never create one.** Setup is a single
   awaited step before `parallel()`.
3. **`rehydrate()`'s `merged` set is authoritative for skip-on-resume.** If it is accurate,
   the loop resumes correctly; idempotent workers/reconcile make re-runs safe even if not.
4. **The trust gate runs ONLY on the success exit** (`!halt && pending.size === 0`). Any
   HOLD reason (incl. per-issue breaker) skips it — that is by construction, not a seam.
5. **Persistence is idempotent** — re-running `persistIteration` / `persistTerminal` with
   the same state is a no-op-or-overwrite, never a duplicate-side-effect.
6. **A gate signal that ERRORS HOLDs the wave — it never silently PASSes** (#687 FILLED).
   The skeleton's always-pass `gateSignalStub()` is deleted; each signal's `.catch` now
   returns `conservativeFail()` (passed:false). An agent/tool error is the absence of
   evidence, and a trust gate HOLDs on absence of evidence. The gate stays unanimous:
   `failed.length === 0` ⇒ PASS. Any future signal added here MUST keep this property —
   no `.catch` may resolve to a passing SIG.
