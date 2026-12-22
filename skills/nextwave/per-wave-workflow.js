// per-wave-workflow.js — the production per-wave Workflow (§3 spine).
//
// Design of record: docs/wavemachine-workflows-migration.md
//   §3   the spine: rehydrate → flight loop → trust gate → promote
//   §3.1 the dynamic flight loop (closed legal exits + hard progress guarantee + halt sentinel + dynamic re-plan)
//   §3.2 must-preserve behaviors (surface-concern, defer-a-fix, intra/cross-flight fixes — recorded, never branch-to-halt)
//   §3.3 resumability (rehydrate from wave-status; idempotent workers/reconcile)
//   §3.4 trust gate (4 parallel signals, ff-or-hold)
//   §4   cross-repo (single-repo-per-wave; durable worktrees; 3-point cleanup)
//
// WHAT IS REAL HERE (the validated part — harden, do not reinvent):
//   - the closed-legal-exit while-loop, the halt sentinel, the deterministic
//     progress accounting, and the dynamic re-plan (a surfaced dependency
//     re-opens an issue and becomes the next group). This mirrors the two
//     validated pilots verbatim in control-flow shape:
//       wave-pilot-iter3-spine-wf  (flight → reconcile → gate)
//       wave-pilot-iter3b-replan-wf (the §3.1 dynamic re-plan loop)
//   - the trust gate's 4-signal parallel fan-out + ff-or-hold verdict.
//
// SEAM STATUS (filled by the wave-2 foundational issues):
//   - rehydrate / idempotency               → #686 (FILLED — resume.js)
//   - real gate signals via sdlc-server      → #687 (FILLED — gate.js)
//   - wave-status persistence (durable state) → #688 (FILLED — wave-status.js)
//   See SEAMS.md (this dir) for the exact function/return signatures each seam expects.
//
// The agent() prompts below are REAL (worker / Prime-plan / Prime-reconcile /
// signal). With #687 filled, the sdlc-server MCP TOOL CALLS those agents make are
// REAL too: the four trust signals name commutativity_verify / ci_wait_run (on the MR
// merge-result pipeline [#452]) / code-reviewer on a kahuna worktree [#667] / trivy,
// each errors CONSERVATIVE-FAIL (HOLD, never silent PASS), and the auto-mode promotion
// (wave_finalize → pr_merge) is wired as CODE that runs only on a live wave's success exit.

// #688 wave-status persistence seam helper: durable blob shape/path + the persist
// agent prompts (the MCP record/close calls + the .claude/status/ blob write). See
// wave-status.js + SEAMS.md (#688). The loop calls persistIteration/persistTerminal below.
import { blobPath, toBlob, persistIterationPrompt, persistTerminalPrompt } from './wave-status.js'
// #686 resumability + idempotency seam helper: the rehydrate read-back + agent prompt, and the
// idempotent worktree setup / 3-point cleanup builders + prompts (§3.3/§4.2/§4.3). The pure halves
// (parseRehydrate, the git-command builders) are unit-tested without a live sdlc-server. See resume.js.
import {
  parseRehydrate,
  coldStart,
  rehydratePrompt,
  setupWorktreesPrompt,
  cleanupMergedPrompt,
  cleanupTerminalPrompt,
  wtRoot,
  wtPathFor,
  issueBranchFor,
  SHA_RE,
} from './resume.js'
// #687 trust-gate seam helper: the four trust-signal agent prompts (each naming the real
// sdlc-server tool — commutativity_verify / ci_wait_run on the MR merge-result pipeline [#452] /
// code-reviewer on a kahuna worktree [#667] / trivy), the conservative-fail SIG that replaces the
// always-pass skeleton stub on a signal error (SEAMS invariant 6), and the auto-mode promotion
// prompt (wave_finalize → pr_merge — CODE ONLY, run solely on a live wave's success exit). See gate.js.
import {
  conservativeFail,
  openPromotionPrPrompt,
  OPEN_PR_RESULT,
  commutativitySignalPrompt,
  commutativityVerdict,
  COMMUTATIVITY_SIGNAL,
  ciSignalPrompt,
  CI_WAIT_DEFAULT_SEC,
  ciWaitBudget,
  ciVerdict,
  WAVE_GATE_STATUS_EVIDENCE,
  waveGateStatusDescription,
  waveGateStatusPrompt,
  waveGateStatusVerdict,
  FULL_PIPELINE_EVIDENCE,
  fullPipelinePrompt,
  fullPipelineSpecError,
  fullPipelineVerdict,
  bindFullPipelineToGradedHead,
  reviewStagePrompt,
  REVIEW_STAGE,
  reviewSignalPrompt,
  trivySignalPrompt,
  TRIVY_SIG,
  trivyCoverage,
  trivyTreeBound,
  bindScanToGradedHead,
  FLIGHT_CI_EVIDENCE,
  flightCiPrompt,
  flightCiVerdict,
  isCiRedReason,
  pinnedMergeVerdict,
  reconciledMerges,
  promotePrompt,
  PROMOTE_RESULT,
} from './gate.js'
// #1211: the CI signal's evidence shape, shared with the campaign release gate. ciVerdict() grades it.
import { MERGE_RESULT_EVIDENCE, isMergeSha } from './merge-result.js'
// #824 (Story 1.2, Plan #822) dispatch ceiling seam: the pure, deterministic enforcement of the
// wave `dispatch` hint /prepwaves (#823) writes into phases-waves.json. normalizeDispatch resolves
// absent→'serialize' (CT-01); applyDispatchCeiling clamps each planned flight-group toward more
// serial (fan → parallel group as-is; serialize/serialize-preferred/absent → single-file). Ceiling,
// never a floor — it only makes a wave MORE serial, never less safe. See dispatch.js.
import { normalizeDispatch, applyDispatchCeiling } from './dispatch.js'

export const meta = {
  name: 'per-wave-workflow',
  description:
    'Production per-wave Workflow (§3 spine): rehydrate → dynamic flight loop (closed legal exits + dynamic re-plan) → trust gate → promote kahuna or hold-for-review. Parameterized by wave issue list, kahuna branch, target repo.',
  phases: [
    { title: 'Rehydrate', detail: 'durable resume — seed loop state from wave-status (§3.3)' },
    { title: 'Flight loop', detail: 'serial groups, parallel issues, dynamic re-plan, CLOSED legal exits (§3.1)' },
    { title: 'Trust gate', detail: '4 signals in parallel → ff-or-hold (success exit only) (§3.4)' },
    { title: 'Promote', detail: 'kahuna→protected-branch on PASS, else hold-for-review' },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// PARAMETERS — a per-wave Workflow is launched per wave with this input blob.
// The campaign driver (skills/wavemachine) supplies it from the approved
// phase/wave plan. Defaults make the script self-describing when run bare.
//
// #1/#3/#4 (live-gate findings) — INPUT HANDLING:
//   #1  Read the RUNTIME GLOBAL `args` — NOT `input`. A Dynamic Workflow exposes its input as
//       `args`; the engine read a non-existent `input`, silently got {}, and proceeded with an
//       empty wave (see #4). `input` is never the right global.
//   #3  `args` may arrive as an OBJECT or a JSON STRING (tool-call quoting). parseArgs tolerates
//       both and fails loud on a non-JSON string rather than silently degrading to {}.
//   #4  An empty/missing wave ISSUE LIST is a HARD ERROR. An empty wave makes `pending` empty,
//       so the loop takes the success exit on group 0 and the trust gate opens/promotes at the
//       PROTECTED branch with NOTHING merged — exactly the silent-default-at-real-main the live
//       gate hit. Refuse to run instead (fail-loud); the campaign driver must pass a real wave.
// ─────────────────────────────────────────────────────────────────────────────
function parseArgs(raw) {
  if (raw == null) return {}
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (!s) return {}
    try {
      return JSON.parse(s)
    } catch (e) {
      throw new Error(`per-wave-workflow: \`args\` is a string but not valid JSON: ${e?.message || e}. Pass args as a JSON OBJECT.`)
    }
  }
  if (typeof raw === 'object') return raw
  throw new Error(`per-wave-workflow: \`args\` must be an object or JSON string, got ${typeof raw}.`)
}
const params = parseArgs(typeof args !== 'undefined' ? args : undefined) // #1: the runtime global is `args`, never `input`
// #1543: the engine's own fingerprint. bundle.mjs replaces this placeholder with the md5 of the bundle taken with the
// placeholder still in it. Unbundled, it stays a non-hash and persist:terminal is told to write null: the agent is
// never asked to find the engine script.
const ENGINE_FINGERPRINT = '__ENGINE_FINGERPRINT__'
const WAVE_ID = params.waveId ?? 'W-?'
const TARGET_REPO = params.targetRepo ?? 'Wave-Engineering/ccwork-testtarget' // owner/repo for gh -R scoping
const TARGET_REPO_DIR = params.targetRepoDir ?? '/home/bakerb/sandbox/github/ccwork-testtarget' // clone the worktrees attach to
const KAHUNA_BRANCH = params.kahunaBranch ?? `kahuna/${WAVE_ID}` // this wave's integration target; never the protected branch
const PROTECTED_BRANCH = params.protectedBranch ?? 'main' // the trunk — see INTEGRATION_BASE: this wave never writes it
// #1052 — WHERE THIS WAVE INTEGRATES TO. The wave lands on the CAMPAIGN branch, not the protected
// branch; the protected branch is written exactly once, by the campaign's release gate, after every
// wave has integrated AND the DoD is met (routeRelease in campaign-loop.js). A wave has no license
// to touch trunk — see docs/campaign-workflow-design.md and the topology note in campaign-loop.js.
//
// The fallback is PROTECTED_BRANCH, which preserves the legacy single-wave shape for a bare
// /nextwave run (one wave, no campaign, no campaign branch to integrate onto) — there the wave IS
// the whole increment, so promoting to trunk is correct. A campaign driver ALWAYS passes this.
const INTEGRATION_BASE = params.integrationBase ?? PROTECTED_BRANCH
// True when this wave is part of a campaign (integrating onto a campaign branch) rather than a
// standalone /nextwave run. Governs the terminal vocabulary: a campaign wave reports `integrated`,
// a standalone wave reports `released` too, because for it the two events coincide.
const IN_CAMPAIGN = INTEGRATION_BASE !== PROTECTED_BRANCH
// #722/#1052: `preserveKahuna` is RETIRED for campaign waves. It existed because a per-plan kahuna
// had to survive across waves, which is precisely the persistent-branch-plus-squash combination
// that broke (#892). The campaign branch now holds cross-wave state, so every wave's kahuna is
// disposable again — deleted on integration, nothing continues from it, so a squash is harmless.
// Accepted-but-ignored in campaign mode (a stale launcher passing true must not resurrect the
// divergence); still honored for a standalone wave, where no campaign branch exists.
// #1302: seconds the gate:ci node waits on merge-result CI, from the repo's `CI wait budget` in
// .claude-project.md. ciSignalPrompt re-validates it, so a bad value falls back to the default,
// loudly: a slow repo that HOLDs on a rejected budget must be told why.
const CI_WAIT_SEC = params.ciWaitSec ?? CI_WAIT_DEFAULT_SEC
if (ciWaitBudget(CI_WAIT_SEC) !== CI_WAIT_SEC) {
  log(`[#1302] ignoring ciWaitSec=${JSON.stringify(params.ciWaitSec)}: not an integer in [60, 3600] seconds; the CI signal waits ${CI_WAIT_DEFAULT_SEC}s. Fix the CI wait budget line in .claude-project.md.`)
}
// #1510: when the target repo's required CI is the merge authority (wave_ci_trust_level reports
// `pre_merge_authoritative`), the flight CI node and the trust gate already run the FULL suite and validate
// on the exact head being merged, so the worker, reconcile and kahuna-bootstrap prompts stop re-running them
// locally (measured ~74% of engine step time, up to three local runs per issue). It is a LAUNCH argument,
// strictly `true`, absent => false => every prompt is exactly what it was before. wave_ci_trust_level takes
// no repo argument and reads the SESSION's repository, so only the launcher can say whether it describes
// TARGET_REPO; the engine does not guess.
const CI_AUTHORITATIVE = params.ciAuthoritative === true
if (params.ciAuthoritative !== undefined && typeof params.ciAuthoritative !== 'boolean') {
  log(`[#1510] ignoring ciAuthoritative=${JSON.stringify(params.ciAuthoritative)}: not a boolean, so local suites run as before.`)
}
log(`[#1510] CI authoritative: ${CI_AUTHORITATIVE}`)
// #1544: how reconcile lands a flight in the kahuna. `squash` (the default) is one commit whose body lists the flight's
// commits; `merge` keeps them, each with its paired red test commit, so a reviewer can read the pairs on the promotion MR.
// Anything else THROWS: a typo that fell back to squash would lose the very evidence the launcher asked to keep.
const FLIGHT_MERGE_METHOD = params.flightMergeMethod ?? 'squash'
if (FLIGHT_MERGE_METHOD !== 'squash' && FLIGHT_MERGE_METHOD !== 'merge') {
  throw new Error(`per-wave-workflow: bad flightMergeMethod ${JSON.stringify(params.flightMergeMethod)}: it must be "squash" (the default) or "merge"`)
}
log(`[#1544] flight merge method: ${FLIGHT_MERGE_METHOD}`)
const PRESERVE_KAHUNA = IN_CAMPAIGN ? false : (params.preserveKahuna ?? false)
if (IN_CAMPAIGN && params.preserveKahuna === true) {
  log(`[#1052] ignoring preserveKahuna:true — this wave integrates onto ${INTEGRATION_BASE}, so its kahuna is disposable (the campaign branch carries cross-wave state; see #892).`)
}
const ALL_ISSUES = (params.issues ?? []).map(Number).filter(Number.isFinite) // the wave's issue numbers
// #1539: `reopen: [{ issue, reason }]` re-opens issues that already merged into the kahuna (a late finding).
// Validated here, before anything dispatches, and failing loud: a typo must never quietly drop a finding.
const REOPEN_PREFIX = 'LATE FINDING (re-opened after it merged into the kahuna): '
const REOPEN = (() => {
  if (params.reopen === undefined || params.reopen === null) return []
  const bad = (why) => { throw new Error(`per-wave-workflow: bad reopen launch arg: ${why} (reopen=${JSON.stringify(params.reopen)}). Expected [{ "issue": <a wave issue number>, "reason": "<what to fix>" }, ...].`) }
  if (!Array.isArray(params.reopen)) bad('it must be an array')
  const seen = new Set()
  return params.reopen.map((e, i) => {
    if (e === null || typeof e !== 'object' || Array.isArray(e)) bad(`entry ${i} is not an object`)
    if (!Number.isInteger(e.issue) || e.issue <= 0) bad(`entry ${i} has no positive integer issue`)
    if (!ALL_ISSUES.includes(e.issue)) bad(`entry ${i}: #${e.issue} is not one of this wave's issues [${ALL_ISSUES.join(', ')}]`)
    if (typeof e.reason !== 'string' || e.reason.trim() === '') bad(`entry ${i} (#${e.issue}) has no reason: the rework flight is told only what it says`)
    if (seen.has(e.issue)) bad(`#${e.issue} is listed twice`)
    seen.add(e.issue)
    return { issue: e.issue, reason: e.reason.trim() }
  })
})()
// #4 fail-loud: refuse an empty wave rather than silently defaulting the gate at the protected branch.
if (ALL_ISSUES.length === 0) {
  throw new Error(
    `per-wave-workflow: empty wave issue list (params.issues=${JSON.stringify(params.issues ?? null)}). ` +
      `Refusing to run — an empty wave reaches the trust gate with nothing merged and would open/promote ` +
      `at ${INTEGRATION_BASE}. Launch with {issues:[...]} (and waveId/kahunaBranch/targetRepo) via the ` +
      `Workflow tool's \`args\` as a JSON OBJECT.`,
  )
}
const MODE = params.mode ?? 'auto' // 'auto' (gate verdict drives promotion) | 'interactive' (verdict returned, human routes)
// #824 R-06/CT-01: the wave's dispatch hint (from phases-waves.json via /prepwaves #823, threaded by
// the launcher into args.dispatch). Governs the flight-group planner as a parallelism CEILING below —
// 'fan' → parallel group as-is; 'serialize'/'serialize-preferred'/absent → single-file. Absent → 'serialize'.
const DISPATCH = normalizeDispatch(params.dispatch)
const PLAN_ID = params.planId ?? null // wave plan id — wave_finalize needs it to assemble the kahuna→protected MR body (#687 promote)
// #1502: the clone that holds the wave plan, when it is not this wave's clone (cross-repo feature, or a plan
// repo that owns no wave). The PR-open node seeds the plan state from it into TARGET_REPO_DIR. Absent: no seed.
const PLAN_REPO_DIR = params.planRepoDir ?? null
// #1542: the clone that holds this wave's STATE (the loop blob, and what `wave-status complete|hold-wave|trajectory-append`
// write): the plan repo when there is a separate one, else the wave's own clone. Writing it into the target clone left the
// plan repo's state saying `pending` after a halt, and `hold-wave` (run in a clone with no state.json) exiting 2.
const STATE_REPO_DIR = typeof PLAN_REPO_DIR === 'string' && PLAN_REPO_DIR.length > 0 ? PLAN_REPO_DIR : TARGET_REPO_DIR
// #1504: the repo's declared full gate jobs, `{ jobs: [...], trigger?: '...' }`. Absent (undefined or null): the
// gate weighs its four signals as before. Present, in ANY shape, it adds a fifth: a malformed value HOLDs
// (fullPipelineVerdict), so a typo in the launch args can never turn the check off.
const FULL_PIPELINE = params.fullPipeline ?? null
// FlightDeck activity id (#1026): key telemetry on the CAMPAIGN (planId), not the
// wave — a per-WAVE_ID activity spawned a separate card per wave. Falls back to
// WAVE_ID only for a bare/test run with no planId. `--wave` still tags the wave.
const AID = PLAN_ID || WAVE_ID
const budget = params.budget ?? { total: 0, remaining: () => Infinity } // optional cost guard
const budgetRemaining = typeof budget.remaining === 'function' ? budget.remaining : () => (budget.remaining ?? Infinity) // tolerate `remaining` passed as a number, not a fn

// Closed numeric guards (§3.1) — the whole safety story is these + the exit set.
const MAX_GROUPS = params.maxGroups ?? 24
const MAX_REWORK = params.maxRework ?? 3
const MAX_IDLE = params.maxIdle ?? 2
const COST_FLOOR = params.costFloor ?? 80_000

// Durable worktree root (§4.2) — NOT /tmp (reboot-wiped, resume-hostile). Gitignored, hyphenated
// stem shared by dir+branch. The path/branch helpers live in resume.js (the #686 seam owner) so
// the dir, branch, and the cleanup glob all derive from ONE fs-safe wave-id sanitization (§4.3).
const WT_ROOT = wtRoot(TARGET_REPO_DIR, WAVE_ID)
const issueBranch = (n) => issueBranchFor(WAVE_ID, n) // #848: <type>/<n>-<waveId>-<slug> (deterministic default type/slug), so the push policy accepts it; the -<waveId>- infix scopes cleanup

// ─────────────────────────────────────────────────────────────────────────────
// STRUCTURED-RETURN SCHEMAS (real — these are the agent contracts)
// ─────────────────────────────────────────────────────────────────────────────
const REHYDRATE = {
  type: 'object',
  additionalProperties: false,
  required: ['merged', 'pending'],
  properties: {
    merged: { type: 'array', items: { type: 'integer' } },
    pending: { type: 'array', items: { type: 'integer' } },
    reworkCount: { type: 'object', additionalProperties: { type: 'integer' } },
    reworkContext: { // #1213: {issue: {reason, head}} — why reconcile sent each issue back
      type: 'object',
      additionalProperties: {
        type: 'object',
        additionalProperties: false,
        required: ['reason'],
        properties: { reason: { type: 'string' }, head: { type: ['string', 'null'] } },
      },
    },
    flightMerges: { type: 'object', additionalProperties: { type: 'string' } }, // #1544: {issue: pr_merge's merge_method label}
    idleRounds: { type: 'integer' },
    groupsRun: { type: 'integer' },
  },
}
const NEXTGROUP = {
  type: 'object',
  additionalProperties: false,
  required: ['done', 'group'],
  properties: {
    done: { type: 'boolean' }, // planner can schedule nothing more from current state
    group: { type: 'array', items: { type: 'integer' } }, // the next flight-group (parallel issues)
    rationale: { type: 'string' },
  },
}
const WORK = {
  type: 'object',
  additionalProperties: false,
  required: ['issue', 'status'],
  properties: {
    issue: { type: 'integer' },
    // already-present = idempotent resume hit (§3.3); rework_not_applied = a rework flight declined the fix (#1213)
    status: { type: 'string', enum: ['implemented', 'blocked', 'already-present', 'rework_not_applied'] },
    head_sha: { type: 'string' }, // #1213: the branch HEAD after the flight's last commit
    not_applied_reason: { type: 'string' }, // #1213: why, when status is rework_not_applied
    branch: { type: 'string' },
    worktree: { type: 'string' },
    files_changed: { type: 'array', items: { type: 'string' } },
    // §3.2 must-preserve: structured fields the SCRIPT RECORDS but does NOT branch-to-halt on.
    concerns: { type: 'array', items: { type: 'string' } }, // surface-a-concern-and-continue
    deferrals: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['issue', 'reason'],
        properties: { issue: { type: 'integer' }, reason: { type: 'string' }, risk: { type: 'string' } },
      },
    },
    notes: { type: 'string' },
  },
}
const RECONCILE = {
  type: 'object',
  additionalProperties: false,
  required: ['merged', 'merges', 'needs_rework'],
  properties: {
    merged: { type: 'array', items: { type: 'integer' } }, // issues now on kahuna this round (a claim; merges is the proof)
    merges: { // #1356 review: one per pr_merge that merged, as returned; reconciledMerges() grades them
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['issue'],
        properties: { issue: { type: 'integer' }, merged: { type: 'boolean' }, merge_commit_sha: { type: 'string' }, pinned_head_sha: { type: 'string' }, merge_method: { type: 'string' } }, // #1544: pr_merge's own merge_method, as returned
      },
    },
    needs_rework: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['issue', 'reason'],
        properties: { issue: { type: 'integer' }, reason: { type: 'string' } }, // surfaced dep / interface break
      },
    },
    conflicts_resolved: { type: 'array', items: { type: 'string' } }, // cross-flight fixes done here (§3.2.3)
    reconcile_applied_fix: { // #1213: code reconcile changed on ONE flight's behalf — recorded, never silent
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['issue', 'summary'],
        properties: { issue: { type: 'integer' }, summary: { type: 'string' } },
      },
    },
    concerns: { type: 'array', items: { type: 'string' } },
    suite_summary: { type: 'string' },
    blocked: { type: 'boolean' }, // #724: true ⇒ a push to origin was REJECTED (gate/permissions/protected ref) → HOLD; reconcile must NOT local-merge
    block_reason: { type: 'string' }, // #724: the rejection text, surfaced in the wave HOLD
    notes: { type: 'string' },
  },
}
const SIG = {
  type: 'object',
  additionalProperties: false,
  required: ['signal', 'passed'],
  properties: { signal: { type: 'string' }, passed: { type: 'boolean' }, detail: { type: 'string' } },
}
// #686 — the worktree-setup agent's structured return: issue→path map (string-keyed, JSON-native).
const WORKTREES = {
  type: 'object',
  additionalProperties: false,
  required: ['worktrees'],
  properties: {
    worktrees: { type: 'object', additionalProperties: { type: 'string' } }, // { "<issue>": "<absPath>" }
    conflicts: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } } }, // #1521: { "<issue>": [files] } a rework's kahuna merge hit
    heads: { type: 'object', additionalProperties: { type: 'string' } }, // #1521: { "<issue>": "<sha>" } a rework branch's HEAD after the merge
    own: { type: 'object', additionalProperties: { type: 'integer' } }, // #1546: { "<issue>": n } commits of the rework's OWN already on its branch (a resumed run pushed its fix)
    blocked: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['issue', 'reason'], properties: { issue: { type: 'integer' }, reason: { type: 'string' } } } }, // #1554: an issue that could not be set up because the server could not be read
    notes: { type: 'string' },
  },
}
// #686 — the cleanup agent's structured return (side-effects, not judgment; never halts the wave).
const CLEANUP_RESULT = {
  type: 'object',
  additionalProperties: false,
  required: ['persisted'],
  properties: {
    persisted: { type: 'boolean' },
    recorded: { type: 'array', items: { type: 'integer' } }, // issues cleaned this call
    notes: { type: 'string' },
  },
}
// #688 — the persist agent's structured return (it does side-effects, not judgment).
const PERSIST_RESULT = {
  type: 'object',
  additionalProperties: false,
  required: ['persisted'],
  properties: {
    persisted: { type: 'boolean' }, // the durable blob file was written
    recorded: { type: 'array', items: { type: 'integer' } }, // issues whose MR+close ran this call
    disposition: { type: 'string' }, // terminal only: promoted | held
    path: { type: 'string' }, // the blob path written
    trajectory_appended: { type: 'boolean' }, // #748 terminal only: the cross-wave trajectory entry was upserted
    notes: { type: 'string' }, // includes any soft tool error (never halts the wave)
  },
}

// ─────────────────────────────────────────────────────────────────────────────
// FlightDeck runtime tee (S1.6 / #856). Emit phase/step (+ a token-metric STUB)
// at each spine agent() node, for the operator's FlightDeck. HARD CONSTRAINT
// (TC-2): the Workflow SCRIPT does NO file-I/O and NO Date/Math.random — so these
// helpers are PURE STRING BUILDERS; the actual emit runs INSIDE the agent as a
// fire-and-forget `wave-status emit` Bash call NAMED IN THE PROMPT, never in the
// script body. Node latency is derived downstream from consecutive step
// timestamps (Dev Spec S2.3 — FREE); per-node TOKEN usage is gated on #853 and
// emitted here ONLY as an explicit null stub (R-19 — never a fabricated number).
// Applied to the SPINE nodes (rehydrate / plan / reconcile / open-pr / promote);
// per-node teeing of the parallel workers + the 4 trust signals co-delivers with
// the #853 token instrumentation (those trust/merge-critical prompts stay
// untouched here).
function flightdeckTee(opts) {
  const ph = (opts && opts.phase) || ''
  const label = (opts && opts.label) || ''
  return [
    ``,
    `── FlightDeck telemetry (fire-and-forget; do NOT report on it and do NOT let it affect your task) ──`,
    `As a side action, run these best-effort commands ONCE, ignore any error, then proceed with your real task:`,
    `  wave-status emit step --activity-id '${AID}' --wave '${WAVE_ID}' --phase '${ph}' --label '${label}' || true`,
    `  # SEAM #853: per-node token usage is not yet available — emit the token metric with NO value (an honest null stub), never a fabricated number.`,
    `  wave-status emit metric --activity-id '${AID}' --wave '${WAVE_ID}' --phase '${ph}' --metric tokens --label '${label}' || true`,
  ].join('\n')
}

// #1026 AC5 — the trust gate's vitals as FlightDeck metrics, emitted ONCE at the wave
// terminal (the gate has resolved by promote/hold). Both are HONEST derivations from the
// gate's REAL signal results — never fabricated (R-19), same discipline as the #853 token
// stub above (which stays value-less):
//   • confidence = fraction of the trust signals that passed (0..1) — how solid the verdict is.
//   • drift      = did the commutativity / intent-drift signal flag drift? ("true"|"false").
// A gate with no signals (SKIPPED / non-gate exit) emits NEITHER — an honest absence, not a
// zero. The card already renders both cells (flightdeck card.ts) — this fills them.
function flightdeckGateMetrics(gate) {
  const signals = (gate && gate.signals) || []
  const lines = []
  if (signals.length > 0) {
    const confidence = (signals.filter((s) => s.passed).length / signals.length).toFixed(2)
    lines.push(`  wave-status emit metric --activity-id '${AID}' --wave '${WAVE_ID}' --phase 'Promote' --metric confidence --value '${confidence}' || true`)
  }
  const commutativity = signals.find((s) => s.signal === 'commutativity')
  if (commutativity) {
    // drift detected ⇔ the commutativity / intent-drift signal did NOT pass.
    const drift = commutativity.passed ? 'false' : 'true'
    lines.push(`  wave-status emit metric --activity-id '${AID}' --wave '${WAVE_ID}' --phase 'Promote' --metric drift --value '${drift}' || true`)
  }
  if (lines.length === 0) return ''
  return [
    ``,
    `── FlightDeck trust-gate vitals (#1026 AC5; fire-and-forget; do NOT report on it and do NOT let it affect your task) ──`,
    `As a side action, run these best-effort commands ONCE, ignore any error, then proceed with your real task:`,
    ...lines,
  ].join('\n')
}

// teeAgent(prompt, opts): run a real agent() node with the FlightDeck tee appended
// to its prompt. PURE delegation — string concat + the runtime `agent`; no I/O, no
// Date. Returns agent()'s promise so any existing `.catch(...)` still chains.
function teeAgent(prompt, opts) {
  return agent(prompt + '\n' + flightdeckTee(opts), opts)
}

// cc-workflow#1138 step 2 / #1170: idempotently own the FlightDeck
// activity_start HEAD ROW for AID (distinct from `wave-status campaign-head`
// — that command additionally declares activityType/label/planTotal; this
// one deliberately never does, see below). Called ONCE per wave, from
// rehydrate() only (the one node that runs exactly once per Workflow
// PROCESS — cold start or resume) — deliberately NOT folded into
// flightdeckTee/teeAgent's generic per-node helper, which fires on every
// spine node and would re-fire this needlessly.
// Root cause this closes: AID = PLAN_ID || WAVE_ID degrades to a wave-scoped
// key on a bare/standalone run, and nothing ever emitted an activity_start
// ROW for that degraded key at all — its steps rendered as an orphaned tail
// with no head row (fold.ts backfills startedAt from whatever event happened
// to arrive first instead). Unconditional (no branching on which value AID
// resolved to) closes BOTH ways that happens: a real campaign's already-real
// head (from `wave-status campaign-head`, now called from BOTH `/prepwaves`'s
// persist step and `/wavemachine`'s launch sequence, cc-workflow#1171) gets
// an idempotent no-op re-fire; a standalone `/nextwave` run — AID is now a
// real plan id whenever `/prepwaves` prepped the plan (#1171) — gets a real
// head row where none existed. `wave-begin`'s narrow CLI surface (no
// --label/--detail-json/--activity-type) is what makes the re-fire case
// safe — see _cmd_wave_begin's docstring in __main__.py. NOT claimed: this
// function alone does not move a headless-classified activity (flightdeck's
// fold.ts activityType, flightdeck#31/#42) out of the headless UI bucket —
// that is #1171's fix, in `/prepwaves`, not here.
function flightdeckWaveBegin() {
  return [
    ``,
    `── FlightDeck telemetry: activity head row (fire-and-forget; do NOT report on it and do NOT let it affect your task) ──`,
    `As a side action, run this best-effort command ONCE, ignore any error, then proceed with your real task:`,
    `  wave-status wave-begin '${AID}' '${WAVE_ID}' || true`,
  ].join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// SEAM STUBS — return obvious placeholders. The foundational wave-2 issues
// replace each body with the real sdlc-server-backed implementation. The exact
// function names + return shapes here ARE the interface contract (see SEAMS.md).
// ─────────────────────────────────────────────────────────────────────────────

// SEAM #686 — durable resume (FILLED). The script can't call MCP/CLI directly (§3.3), so a
// cheap rehydrate agent READS the durable wave-status blob (.claude/status/, NEVER /tmp) and
// returns the REHYDRATE loop seed: {merged, pending, reworkCount, reworkContext, idleRounds, groupsRun}. On a
// COLD start (no blob) it returns all issues pending / nothing merged; on a WARM start it returns
// the persisted core so the loop SKIPS finished work (SEAMS invariant 3 — `merged` is authoritative
// for skip-on-resume). reworkCount keys come back JSON-string-keyed; the loop Number-casts them
// (see the `Object.fromEntries(... Number(k) ...)` seed below). The pure read-back logic is
// resume.js parseRehydrate (unit-tested); the agent is the file read the script can't do itself.
async function rehydrate() {
  const seed = await teeAgent(
    rehydratePrompt({ waveId: WAVE_ID, allIssues: ALL_ISSUES, targetRepo: TARGET_REPO, targetRepoDir: TARGET_REPO_DIR, stateRepoDir: STATE_REPO_DIR }) + '\n' + flightdeckWaveBegin(),
    { label: 'rehydrate', phase: 'Rehydrate', schema: REHYDRATE, agentType: 'general-purpose' },
  ).catch((e) => {
    // A rehydrate failure must NOT kill the resume — degrade to cold start (re-do, never crash on
    // your own restart, §3.3). Idempotent workers/reconcile make the re-run safe.
    log(`[#686] rehydrate soft-fail → cold start: ${e?.message || e}`)
    return null
  })
  if (!seed) return coldStart(ALL_ISSUES)
  // Structural defense (#686 review): normalize the AGENT return through parseRehydrate — excludes
  // merged from pending (so a resume never re-does merged work even if the agent hallucinates an
  // overlap), clamps counters, string-keys reworkCount, backfills dropped issues. The live path now
  // gets the same guarantee the test pins, not the raw agent seed.
  const norm = parseRehydrate(seed, ALL_ISSUES)
  log(`[#686] rehydrated — merged=[${norm.merged.join(',') || 'none'}] pending=[${norm.pending.join(',') || 'none'}] groups=${norm.groupsRun} (saved idle=${norm.idleRounds} is not restored; it counts within one run, #1204)`)
  return norm
}

// SEAM #688 — persistence (FILLED). Runs right after Prime(reconcile) each iteration (§3.3):
// per newly-merged issue record its MR + close it, then full-overwrite the durable loop blob.
// Both side-effects ride one persist agent() (the script can't call MCP/CLI directly); the
// blob is the exact REHYDRATE-shape rehydrate() (#686) reads back. Implementation: wave-status.js.
async function persistIteration(state) {
  // #688 wave-status persistence (folded into the reconcile step, §3.3): per newly-merged
  // issue record its MR + close it, then full-overwrite the durable loop blob under
  // .claude/status/ — the EXACT shape rehydrate() (#686) reads back. The script can't call
  // MCP/CLI directly, so both side-effects ride one persist agent() (wave-status.js prompt).
  // Idempotent (SEAMS invariant 5): record/close are issue-keyed (overwrite/no-op); the blob
  // is a full file overwrite — replaying the same state is a no-op-or-overwrite, never a dup.
  const blob = toBlob({
    waveId: WAVE_ID,
    merged: state.merged, pending: state.pending,
    reworkCount: state.reworkCount, reworkContext: state.reworkContext, flightMerges, idleRounds: state.idleRounds, groupsRun: state.groupsRun,
  })
  const newlyMerged = [...(state.newlyMerged || [])].map(Number)
  const path = blobPath(STATE_REPO_DIR, WAVE_ID)
  await agent(
    // #1046/#1052: inCampaign moves the PLATFORM issue-close to the campaign's release node (the
    // work is not delivered until trunk is written); durable engine state is still recorded here.
    // #1497: an interactive standalone wave defers it too: a person routes the promotion, so the
    // flight's merge into the kahuna branch is not the delivery.
    persistIterationPrompt({ waveId: WAVE_ID, targetRepo: TARGET_REPO, kahunaBranch: KAHUNA_BRANCH, newlyMerged, blob, path, inCampaign: IN_CAMPAIGN, deferPlatformClose: IN_CAMPAIGN || MODE === 'interactive', integrationBase: INTEGRATION_BASE }),
    {
      label: `persist:${state.groupsRun}`,
      phase: 'Flight loop',
      schema: PERSIST_RESULT,
      agentType: 'general-purpose',
      // Persistence must never halt the wave (§3.2): a failed mirror falls back to a log line,
      // and the loop carries on — the in-memory state is still authoritative this run.
    },
  ).catch((e) => { log(`[#688] persistIteration soft-fail (loop continues): ${e?.message || e}`); return null })
  log(`[#688] persisted iter — merged=[${blob.merged.join(',') || 'none'}] pending=[${blob.pending.join(',') || 'none'}] idle=${blob.idleRounds} groups=${blob.groupsRun} → ${path}`)
}

// SEAM #688 — terminal persistence (FILLED): promote OR hold disposition recorded durably
// (wave-completion record + the blob's `terminal` field). Implementation: wave-status.js.
async function persistTerminal(disposition, detail) {
  // #688 wave-status persistence: record the wave's terminal disposition (promoted | held)
  // + detail into wave-status's wave-completion record (so the campaign driver's cold-start
  // rehydrate, §5, can prune a promoted wave) AND stamp it into the durable blob's `terminal`
  // field (so a resume sees the same disposition). Idempotent: a single keyed wave-completion
  // entry + a full blob overwrite — re-running with the same disposition is a no-op-or-overwrite.
  // The terminal blob carries the FINAL loop state via closure (initialized before any call).
  const blob = toBlob({
    waveId: WAVE_ID,
    merged, pending, reworkCount, reworkContext: reworkCtx, flightMerges, idleRounds, groupsRun: groupsRunBase + groupsRun.length,
    terminal: { disposition, detail, at: null }, // `at` stamped by the persist agent at write time
  })
  const path = blobPath(STATE_REPO_DIR, WAVE_ID)
  // #748 — the wave's terminal entry for the durable cross-wave trajectory (the #745/#750
  // judgment seed). The SCRIPT authors every field it already knows (reliable, no agent
  // guesswork); the persist agent adds ONLY the two shell-derived catalog fields
  // (files_touched, engine_fingerprint) best-effort in STEP 3. `signals` carries all four
  // trust signals; `commutativity` lifts that signal's verdict out for the intent-drift lens.
  const trajectoryEntry = {
    gate: gate?.verdict ?? null,                 // PASS | HOLD | SKIPPED
    // #1052: BOTH fields, deliberately. `integrated` is the current vocabulary ("landed on this
    // wave's integration base"); `promoted` is retained for readers not yet upgraded. Writing only
    // `promoted` would make THIS engine's records indistinguishable from pre-#1052 ones, and the
    // campaign's rehydrate prompt — which is told to be conservative and omit anything ambiguous —
    // would decline to count the wave as integrated. That re-runs an already-integrated wave, whose
    // diff is now empty, and an empty review stage conservative-fails: a HOLD on a wave that in fact
    // landed, stalling the campaign short of its release gate.
    integrated: disposition === 'promoted',
    promoted: disposition === 'promoted',
    detail,
    signals: (gate?.signals || []).map((s) => ({ signal: s.signal, passed: s.passed, detail: s.detail })),
    commutativity: (gate?.signals || []).find((s) => s.signal === 'commutativity')?.detail ?? null,
    concerns: allConcerns,                        // [{issue, concern}] — §3.2 surfaced-and-continued
    deferrals: allDeferrals,                      // §3.2 decided-and-recorded
    rework: reworkCount,                          // {issue: count} — re-open events (catalog C)
    issues: [...merged].map(Number).sort((a, b) => a - b), // issues shipped this wave (catalog A/B)
    groups: groupsRunBase + groupsRun.length,
  }
  await agent(
    // #1026: append a disposition-labeled FlightDeck step. A `promoted` label
    // increments the campaign card's wave NUMERATOR (fold: completed++ on
    // label==='promoted'); `held` is a plain step. Keyed on AID (the campaign),
    // so it lands on the same card as the activity_start denominator.
    persistTerminalPrompt({
      waveId: WAVE_ID, targetRepo: TARGET_REPO, targetRepoDir: TARGET_REPO_DIR, stateRepoDir: STATE_REPO_DIR,
      kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE,
      disposition, detail, blob, path, trajectoryEntry, engineFingerprint: ENGINE_FINGERPRINT,
    }) + '\n' + flightdeckTee({ phase: 'Promote', label: disposition })
       + '\n' + flightdeckGateMetrics(gate), // #1026 AC5: confidence + drift from the resolved gate
    { label: `persist:terminal`, phase: 'Promote', schema: PERSIST_RESULT, agentType: 'general-purpose' },
  ).catch((e) => { log(`[#688] persistTerminal soft-fail: ${e?.message || e}`); return null })
  log(`[#688] persisted terminal — wave ${WAVE_ID} ${disposition}: ${detail} → ${path}`)
}

// SEAM #687 — FILLED. The always-pass gateSignalStub() is GONE: a signal that ERRORS now
// returns conservativeFail() (passed:false → HOLD), never a silent PASS (SEAMS invariant 6).
// The real signal prompts + the conservative-fail SIG + the promotion prompt live in gate.js.

// SEAM #686 — idempotent worktree setup (FILLED). Awaited as a SINGLE step before parallel()
// so workers are HANDED a path, never asked to create one (race-safety is structural, §4.2).
// The agent runs the create-or-reuse git commands (the script can't run git itself, §3.3):
// reuse an existing branch on resume (`git worktree add <path> <branch>`, NEVER -b), after a
// crash-recovery prune/sweep (§4.3). Returns the issue→path map the worker prompt is handed.
// Defensive: if the agent omits a path, fall back to the canonical wtPathFor() so the loop
// always hands every worker a path (the dirs are durable + idempotent regardless).
async function setupWorktrees(group) {
  const reworkIssues = group.filter((n) => reworkCtx[Number(n)] !== undefined) // #1521: their branch is merged up to the kahuna first
  const res = await agent(
    setupWorktreesPrompt({ waveId: WAVE_ID, targetRepo: TARGET_REPO, targetRepoDir: TARGET_REPO_DIR, kahunaBranch: KAHUNA_BRANCH, group, reworkIssues, reworkHeads: Object.fromEntries(reworkIssues.map((n) => [n, reworkCtx[Number(n)]?.head ?? null])), reopenIssues: reworkIssues.filter((n) => String(reworkCtx[Number(n)]?.reason ?? '').startsWith(REOPEN_PREFIX)) }),
    { label: `worktrees:${group.join(',')}`, phase: 'Flight loop', schema: WORKTREES, agentType: 'general-purpose' },
  ).catch((e) => {
    log(`[#686] setupWorktrees soft-fail (using canonical paths): ${e?.message || e}`)
    return null
  })
  const got = (res && res.worktrees) || {}
  // #1521: the files a rework's kahuna merge conflicted in (the merge was aborted); the worker is told them.
  for (const n of reworkIssues) {
    const files = res?.conflicts?.[String(n)] ?? res?.conflicts?.[n]
    if (Array.isArray(files) && files.length) reworkConflicts[Number(n)] = files.map(String)
    else delete reworkConflicts[Number(n)]
    // The merge moves the branch head. A worker that applies no fix returns THAT head, not the one reconcile
    // rejected, so isNoopRework needs it too (else a do-nothing rework would look like progress).
    // #1546: not when the branch already carries the rework's own commits (an interrupted launch pushed its fix).
    // Then the post-merge head IS the fix, and the worker is told to return it, so it cannot also be the no-op
    // base. What is left to catch a do-nothing worker is its own status and the rejected head. An unreported or
    // malformed `own` counts as none: the base stays and a no-op is still caught.
    const head = res?.heads?.[String(n)] ?? res?.heads?.[n]
    const own = res?.own?.[String(n)] ?? res?.own?.[n]
    const ownCommits = Number.isInteger(own) && own > 0
    // #1562: a CI red can come from the BASE moving (the kahuna gained a fix after this flight was cut). Then the
    // kahuna merge IS the fix: the head moved off the rejected head, the worker rightly has nothing of its own to
    // add, and the flight CI node pushes the merge head so CI re-runs on the new base. Treating that head as a
    // no-op base would halt a rework whose fix has landed, every relaunch alike. A reconcile or review rejection
    // is different (the base moving does not answer a finding), so the #1521 base stays for those, and for a CI
    // red the merge did not move. If the red is still there, flight CI grades it and the rework counter bounds it.
    const ctx = reworkCtx[Number(n)]
    const mergeMoved = typeof head === 'string' && SHA_RE.test(head) && SHA_RE.test(ctx?.head || '') && !sameHead(head, ctx.head)
    const mergeIsFix = !ownCommits && mergeMoved && isCiRedReason(ctx?.reason)
    if (mergeIsFix) reworkMergeFix[Number(n)] = true
    else delete reworkMergeFix[Number(n)]
    if (typeof head === 'string' && SHA_RE.test(head) && !ownCommits && !mergeIsFix) reworkBaseHead[Number(n)] = head
    else delete reworkBaseHead[Number(n)]
    if (ownCommits) log(`[#1546] rework #${n}: its branch already carries ${own} commit(s) of its own (a resumed run); the post-merge head is not a no-op base`)
    if (mergeIsFix) log(`[#1562] rework #${n}: CI red, and the kahuna merge moved the branch to ${head.slice(0, 8)}; that head is the fix to grade, not a no-op base`)
  }
  // #1554: an issue the node could not set up (the server could not be read) is reported under `blocked`, never
  // inferred from a missing path: the canonical fallback below is for a node that answered nothing or forgot a path.
  const blocked = (Array.isArray(res?.blocked) ? res.blocked : []).filter((b) => b && Number.isInteger(Number(b.issue)) && group.map(Number).includes(Number(b.issue)))
  const map = {}
  for (const n of group) map[n] = got[String(n)] || got[n] || wtPathFor(TARGET_REPO_DIR, WAVE_ID, n) // canonical fallback
  if (blocked.length) log(`[#1554] worktree setup blocked: ${blocked.map((b) => `#${b.issue} (${String(b.reason).slice(0, 160)})`).join(', ')}`)
  else log(`[#686] worktrees ready — group [${group.join(', ')}] → ${WT_ROOT}/issue-<n>`)
  return { map, blocked }
}

// SEAM #686 — per-merge cleanup (FILLED). 4-point sequence per just-merged issue (§4.3):
// `worktree remove --force` → `worktree prune` → `rm -rf` → `git branch -D <type>/<n>-<waveId>-<slug>` (#848).
// Keeps peak disk ≈ current group. The branch -D is load-bearing (worktree remove leaves the
// branch behind — pilot 1 accreted dead refs without it). Never halts the wave on a soft error.
async function cleanupMerged(issues) {
  if (!issues.length) return
  await agent(
    cleanupMergedPrompt({ waveId: WAVE_ID, targetRepo: TARGET_REPO, targetRepoDir: TARGET_REPO_DIR, issues }),
    { label: `cleanup:${issues.join(',')}`, phase: 'Flight loop', schema: CLEANUP_RESULT, agentType: 'general-purpose' },
  ).catch((e) => { log(`[#686] cleanupMerged soft-fail (loop continues): ${e?.message || e}`); return null })
  log(`[#686] cleaned worktrees+branches for [${issues.join(', ')}]`)
}

// SEAM #686 — wave-terminal cleanup (FILLED). Sweep the wave's remaining worktrees + prune +
// glob-delete every wave-<id>/* branch (§4.3) — clean at BOTH ends, not end-only. Idempotent.
async function cleanupTerminal() {
  await agent(
    cleanupTerminalPrompt({ waveId: WAVE_ID, targetRepo: TARGET_REPO, targetRepoDir: TARGET_REPO_DIR }),
    { label: 'cleanup:terminal', phase: 'Promote', schema: CLEANUP_RESULT, agentType: 'general-purpose' },
  ).catch((e) => { log(`[#686] cleanupTerminal soft-fail: ${e?.message || e}`); return null })
  log(`[#686] swept remaining wave-${WAVE_ID} worktrees+branches`)
}

// ─────────────────────────────────────────────────────────────────────────────
// REAL agent() PROMPTS (the judgment nodes — these are not seams).
// The sdlc-server tool calls inside them are seams; the prompt shape is real.
// ─────────────────────────────────────────────────────────────────────────────

// Prime(plan): sees CURRENT state (merged/pending/lastRework) and partitions the pending
// issues into the next conflict-free parallel group via flight_overlap/flight_partition.
//
// #705 (re-home of finding #7): the planner does NOT reason about declared `## Dependencies`.
// The wave was already dependency-ordered upstream by wave_compute (prepwaves) — issues WITHIN
// one computed wave are mutually independent by construction, and any external dep is already
// merged in an earlier wave / the base branch. So declared deps are irrelevant at this grain.
// The ONLY ordering that matters here is (a) file conflicts (flight_partition) and (b) a
// dependency that SURFACES at runtime (reconcile reports it in `lastRework`); the dynamic
// re-plan loop is the safety net for any latent intra-wave ordering. Re-deriving dep
// satisfaction from spec_dependencies in prose is what caused the #701 false-impasse — removed.
function primePlanPrompt(merged, pending, lastRework) {
  return [
    `You are the wave PRIME planner for wave ${WAVE_ID} of ${TARGET_REPO}. Pick the NEXT flight-group`,
    `(a set of issues to build IN PARALLEL) from the pending set. This wave was ALREADY dependency-ordered`,
    `upstream (wave_compute / prepwaves), so its issues are independent by construction — you do NOT need to`,
    `read or reason about any issue's declared "## Dependencies"; treat them as already satisfied. Your only`,
    `job is conflict-free parallel batching + scheduling surfaced rework.`,
    `  merged so far: [${[...merged].join(', ') || 'none'}]`,
    `  pending:       [${[...pending].join(', ') || 'none'}]`,
    `  just re-opened by reconcile (surfaced rework — schedule FIRST): ${JSON.stringify(lastRework)}`,
    ``,
    `1. Fetch each pending issue's FILE MANIFEST (sdlc-server spec_get / work_item — files it creates/modifies).`,
    `   Pass each issue as the QUALIFIED ref ${TARGET_REPO}#<n>, never a bare #<n>: a bare number resolves against`,
    `   this session's cwd repo, which may hold a different issue with the same number (oaw-factory#70).`,
    `2. Run flight_overlap + flight_partition over those manifests to pick a maximal NON-CONFLICTING parallel`,
    `   group (issues that do not touch the same source files). Do not guess a partition you can compute.`,
    `3. Any issue in "just re-opened" is a surfaced dependency reconcile reset — put it in THIS group so it`,
    `   re-runs against the now-merged provider.`,
    `Note: a runtime dependency you cannot see here will surface at integration — reconcile detects the break`,
    `and re-opens the consumer (the §3.1 dynamic re-plan loop). You do NOT pre-empt that with declared-dep`,
    `reasoning; you just keep partitioning the pending set.`,
    ``,
    `Return: done (true ONLY if you genuinely cannot form ANY group from a non-empty pending set — a real`,
    `IMPASSE, which should essentially never happen since the wave is pre-ordered; it is NOT a success state),`,
    `group (issue numbers for the next parallel flight-group), rationale (1-2 sentences).`,
  ].join('\n')
}

// Worker: per-issue, worktree-isolated. SPEC EXECUTOR. Idempotent on resume.
// Carries the §3.2 must-preserve fields (concerns/deferrals) as STRUCTURED RETURN.
// #1213: `rework` = {reason, head} when reconcile sent this issue back. The flight's earlier commit is
// usually still on its branch, so the resume check would find it and return already-present without the fix.
// A rework dispatch therefore drops that check and carries the reason and the rejected head instead.
function workerPrompt(n, worktree, rework = null) {
  const branch = issueBranch(n)
  const opening = rework
    ? [
        ...(String(rework.reason).startsWith(REOPEN_PREFIX)
          ? [
              `REWORK (#1539): this issue had ALREADY MERGED into the kahuna, and a late finding re-opened it. Nothing was rejected: the`,
              `work on your branch is in the kahuna already. The finding to fix:`,
              `  ${String(rework.reason).slice(REOPEN_PREFIX.length)}`,
              `Start from the current kahuna (your branch is brought up to it first). That the issue's original work is present is expected.`,
            ]
          : [
              `REWORK (#1213): reconcile REJECTED this flight's previous head ${rework.head || '(head not recorded)'}. Its reason:`,
              `  ${rework.reason}`,
              `Your branch may already hold an implementation — that is expected; the rejected head is what reconcile saw.`,
            ]),
        `Do NOT return status="already-present". Apply the fix the reason describes, then return status="implemented"`,
        ...(String(rework.reason).startsWith(REOPEN_PREFIX)
          ? [
              `with the new head_sha. If your branch ALREADY has a commit, after the kahuna merge, that makes this fix (a`,
              `resumed run), verify it and return status="implemented" with that HEAD — do not redo it. If you cannot or will`,
              `not apply the fix, return status="rework_not_applied" and say why in not_applied_reason. Returning the`,
              `branch's head as the kahuna merge left it, with no fix on top, halts the wave.`,
            ]
          : [
              `with the new head_sha. If your branch ALREADY has a commit after the rejected head that makes this fix (a`,
              `resumed run), verify it and return status="implemented" with that HEAD — do not redo it. If you cannot or will`,
              `not apply the fix, return status="rework_not_applied" and say why in not_applied_reason. Returning the`,
              `rejected head unchanged halts the wave.`,
            ]),
        ...(rework.mergeFix === true
          ? [
              `#1562: the kahuna merge ALREADY moved your branch past the rejected head, and the red above may have come from the base`,
              `moving (the kahuna gained a fix after your flight was cut). Check whether it did: if the failed jobs' cause is fixed by what`,
              `the kahuna merge brought in, you need no commit of your own. Then return status="implemented" with your branch's HEAD (the`,
              `merge head): the flight CI node pushes it and CI re-runs on the new base, and a head that is still red comes back as a`,
              `rework. If a fix of yours is still needed, apply it as above. Returning the merge head is not returning the rejected head`,
              `unchanged: the head moved because the base did.`,
            ]
          : []),
        ...(Array.isArray(rework.conflicts) && rework.conflicts.length
          ? [
              `The kahuna ${KAHUNA_BRANCH} has moved on since your branch was cut (an earlier pass was squash-merged into it), and`,
              `merging origin/${KAHUNA_BRANCH} into your branch CONFLICTS in: ${rework.conflicts.join(', ')}. That merge was aborted, so`,
              `your branch is as it was. As part of this rework run git merge --no-edit origin/${KAHUNA_BRANCH} in your worktree and`,
              `resolve those conflicts, keeping both sides' intent. NEVER rebase, reset or force-push (the flight CI node pushes).`,
            ]
          : []),
        ``,
        `SPEC EXECUTOR rules (the fix must still satisfy the issue's spec):`,
      ]
    : [
        `IDEMPOTENT RESUME (§3.3): FIRST check if your branch already contains this implementation (e.g. the spec's`,
        `target files exist + the acceptance test passes). If so, return status="already-present" and do NOT redo work.`,
        ``,
        `Otherwise — SPEC EXECUTOR rules:`,
      ]
  return [
    `You are a FLIGHT worker for issue #${n} of ${TARGET_REPO}, wave ${WAVE_ID}.`,
    `Working directory: ${worktree} (handed to you — do NOT create your own worktree). Branch: ${branch}`,
    `(already checked out: cut from origin/${KAHUNA_BRANCH}, or the branch an earlier run already pushed, #1554). Your branch lands on ${KAHUNA_BRANCH} through`,
    `the flight CI node, which opens its PR and grades its CI, and Prime(reconcile), which merges it — NEVER`,
    `${INTEGRATION_BASE}${IN_CAMPAIGN ? ` (this wave's integration base)` : ''} and NEVER ${PROTECTED_BRANCH} (the trunk).`,
    ``,
    ...opening,
    `1. Fetch the spec + acceptance criteria via the REAL sdlc-server tools for ${TARGET_REPO}#${n}: spec_get,`,
    `   spec_acceptance_criteria, work_item (the issue body + AC are the executable contract). Pass that QUALIFIED`,
    `   ref (${TARGET_REPO}#${n}) to every tool, never a bare #${n}: a bare number resolves against this session's`,
    `   cwd repo, which may hold a different issue with the same number (oaw-factory#70). If the issue you fetched`,
    `   is not in ${TARGET_REPO} (check its URL or project), STOP and return status="blocked" with that mismatch`,
    `   in notes: never implement or defer another project's issue.`,
    `2. Implement EXACTLY what the issue specifies. Where the story has a canonical acceptance test, run it as an`,
    `   ORACLE (self-authored tests are necessary but not sufficient — §9 verification ladder).`,
    ...(CI_AUTHORITATIVE
      ? [
          `3. Run only the tests that cover the files you changed (their test modules, or the project's targeted test`,
          `   command). Do NOT run the full suite or ./scripts/ci/validate.sh: the flight CI node's required pipeline runs`,
          `   both on your head, and its verdict is the gate (#1510). If a targeted run is impossible, say so in concerns`,
          `   and run the full suite. The pre-push test gate + secret gate are deterministic HOOKS — they fire regardless;`,
          `   do not bypass.`,
        ]
      : [
          `3. Run the project gate in your worktree (./scripts/ci/validate.sh + the test suite). The pre-push test gate`,
          `   + secret gate are deterministic HOOKS — they fire regardless; do not bypass.`,
        ]),
    `4. Commit in your worktree (do NOT push — the flight CI node pushes it): use a wave-pattern commit message.`,
    `   You MAY make intra-flight fixes freely inside your worktree without asking (§3.2.3).`,
    `5. Do NOT run /precheck, /scp, /scpmr, /scpmmr or /mmr, and do NOT call pr_create, pr_ready or pr_merge (#1209).`,
    `   The wave trust gate's review signal is this change's review, and the sdlc server exempts flight→kahuna`,
    `   merges from the precheck status. The repo CLAUDE.md's "run /scpmr" rule and its Kahuna Sandbox exception do`,
    `   not apply to flights. Skipping /precheck is not a concern to report.`,
    ``,
    `§3.2 must-preserve — return these as DATA (the script records, it does NOT halt on them):`,
    `  concerns:  things that feel off but are not blockers — "surface a concern and keep going" is the DEFAULT.`,
    `  deferrals: fixes you DECIDE to defer — {issue, reason, risk}. You decide; the script records and proceeds.`,
    ``,
    `Return: issue (${n}), status ("implemented"|"blocked"|"already-present"${rework ? '|"rework_not_applied"' : ''}), head_sha (ALWAYS: the`,
    `output of "git -C ${worktree} rev-parse HEAD" after your last commit), branch, worktree, files_changed,`,
    `concerns (array), deferrals (array),${rework ? ' not_applied_reason (with rework_not_applied),' : ''} notes (1-2 sentences).`,
  ].join('\n')
}

// Prime(reconcile): the ONLY cross-flight view. Merges to kahuna, resolves
// conflicts + interface breaks (cross-flight fixes, §3.2.3), reports surfaced deps
// as needs_rework. commutativity_verify is the detector. Folds in persistence (§3.3).
// #1356: `built` is only the flights the flight CI node graded green; each carries pr_number and the
// graded head, and reconcile merges each PR pinned to that head. It no longer opens PRs.
function primeReconcilePrompt(built, merged) {
  const list = built.map((w) => `   - issue #${w.issue}: branch ${w.branch} in ${w.worktree} (status ${w.status})${reworkCount[Number(w.issue)] > 0 ? `, REWORK #${reworkCount[Number(w.issue)]}` : ''}, PR #${w.pr_number}, graded head ${w.head}`).join('\n')
  return [
    `You are the wave PRIME reconcile node for wave ${WAVE_ID} of ${TARGET_REPO} — the ONLY node with the`,
    `cross-flight view. Integrate this group's flights into ${KAHUNA_BRANCH} and detect interface breaks.`,
    `Already merged: [${[...merged].join(', ') || 'none'}]. This group's flights, each CI-green on the head shown:`,
    list || '   (none built)',
    `Merge ONLY the PRs listed above. A flight not listed here is not green, and must not be merged.`,
    ``,
    `1. Merge each flight's PR into ${KAHUNA_BRANCH} in dependency order (providers before consumers).`,
    `2. Resolve conflicts coherently — combine, do not drop. A shared interface two issues touch is a CROSS-FLIGHT`,
    `   fix you make HERE (you have the multi-branch view); record it in conflicts_resolved (§3.2.3).`,
    `   Do NOT fix a flight's OWN defect (its red CI, a bug only its code has) — that is the flight's work.`,
    `   Report it in needs_rework with the EXACT fix as the reason; the flight is re-dispatched with it (#1213).`,
    `   If you do change code on ONE flight's behalf anyway, list it in reconcile_applied_fix as`,
    `   {issue, summary} — never silently, so authorship and review stay visible.`,
    ...(CI_AUTHORITATIVE
      ? built.length === 1
        ? [
            `3. Only ONE flight is being landed this round, so the composed result is exactly its branch, whose head the flight CI node already`,
            `   graded green on the full suite: land it on that graded head and run NO local suite (#1510). Set`,
            `   suite_summary to "deferred to required CI (<the flight's CI run url, if you have it>)".`,
          ]
        : [
            `3. Run the REAL sdlc-server tools: commutativity_verify (PAIRWISE mode across this group's branches —`,
            `   base_ref=${KAHUNA_BRANCH} — to prove the composed diff is safe to land) BEFORE merging. Run NO local suite:`,
            `   required CI runs the full suite on the composed result in the promotion PR's merge-result pipeline (the trust`,
            `   gate's CI signal) (#1510). Set suite_summary to "deferred to required CI (<run url, if you have it>)".`,
          ]
      : [
          `3. Run the REAL sdlc-server tools: commutativity_verify (PAIRWISE mode across this group's branches —`,
          `   base_ref=${KAHUNA_BRANCH} — to prove the composed diff is safe to land) BEFORE merging, then the FULL suite.`,
        ]),
    `   The flight CI node opened each PR and graded its CI green on the head shown: do NOT open PRs. Land each`,
    `   with sdlc-server pr_merge(repo=${TARGET_REPO}, number=<its PR>, expected_head_sha="<its graded head>").`,
    ...(FLIGHT_MERGE_METHOD === 'merge'
      ? [
          `   ALSO pass merge_method="merge" to that call (#1544): a MERGE COMMIT, not a squash, so the flight's own commits (each finding's`,
          `   fix and its paired red test) stay reachable from ${KAHUNA_BRANCH} for the reviewer. Pass no squash_message. If pr_merge's schema`,
          `   has no merge_method parameter (sdlc older than v4.3.0) or refuses the argument, merge NOTHING: return blocked=true with`,
          `   block_reason "flightMergeMethod merge needs sdlc pr_merge merge_method (sdlc >= 4.3.0): <the refusal>". Never fall back to a squash.`,
          `   A repo that does not allow merge commits refuses the call: that is a merge refusal (below), not a reason to squash.`,
        ]
      : [
          `   ALSO pass squash_message to that call (#1544), which keeps the flight's history in text: the flight PR's title, a blank line,`,
          `   then, ONLY for a flight whose line above says REWORK #K, the line "Rework: K" and a blank line, then`,
          `   "Flight commits:", then one "<sha7> <subject>" line per commit of the flight, oldest first, from`,
          `     git -C <its worktree> fetch -q origin ${KAHUNA_BRANCH} && git -C <its worktree> log --reverse --no-merges --format='%h %s' origin/${KAHUNA_BRANCH}..<its graded head>`,
          `   (--no-merges leaves out the flight's own merges of ${KAHUNA_BRANCH} into its branch: those are not its commits.)`,
          `   Read that output; do not write the list from memory. If the log cannot be read, merge with the title alone and say so in notes.`,
        ]),
    `   If a merge refuses`,
    `   for ANY reason (ok=false: head_moved on GitLab, gh_pr_merge_failed on GitHub, where a stale pin is not`,
    `   classified, or any other error), that flight did not land: report it in needs_rework with reason`,
    `   "pinned merge refused: <the error>". Never retry it without expected_head_sha, and never merge it any other way.`,
    `   A flight is merged ONLY when pr_merge reports it merged; ok=true with merged=false (enrolled, queued,`,
    `   pending) is not a merge: leave that flight out of merged and report it in needs_rework the same way.`,
    `   For each flight you list in merged, put {issue, merged, merge_commit_sha, pinned_head_sha} in merges,`,
    `   copied from pr_merge's response as returned; leave pinned_head_sha out if the response has none.`,
    `   Also copy pr_merge's merge_method into that entry as returned, and leave it out if the response has none (#1544): the workflow`,
    `   checks it against the configured method${FLIGHT_MERGE_METHOD === 'merge' ? ', and a flight not merged with a merge commit is refused' : ', and a flight a merge commit or a rebase landed is refused'}.`,
    `   sdlc v5.1.x pins but does not echo, and anything before v5.1.0 drops the pin without a word and`,
    `   merges unpinned, so no echo means no pin: the workflow checks each echo itself.`,
    `4. If a flight's code BREAKS another's interface (signature mismatch surfaced at integration): UNDO just that`,
    `   flight's merge (keep integration green) and report it in needs_rework ONLY (never in merged or merges`,
    `   too) with the precise reason — the loop`,
    `   re-opens it as a surfaced dependency and re-schedules it next group (§3.1 dynamic re-plan).`,
    `   // #688 wave-status persistence is FILLED as a standalone step the LOOP runs right after you return`,
    `   //   (persistIteration → wave_record_mr + wave_close_issue per newly-merged issue, then the durable`,
    `   //   loop blob). Do NOT record MRs / close issues here — just return merged; the loop persists it (§3.3).`,
    `5. FAIL LOUD on a REJECTED push (#724): if pushing a flight branch or ${KAHUNA_BRANCH} to origin is rejected —`,
    `   pre-push test gate, permissions, or a protected-ref guard — STOP and return blocked=true + block_reason`,
    `   (the rejection text). Do NOT substitute LOCAL merge commits / local-only branches to "keep going": that`,
    `   strands the wave off origin and produces a degenerate ${KAHUNA_BRANCH}→release MR that can never promote.`,
    `   A blocked push HOLDs the wave with a clear cause — the loop never promotes work that never reached origin.`,
    ``,
    `Return: merged (issues now green in ${KAHUNA_BRANCH} this round), merges (list of {issue, merged,`,
    `merge_commit_sha, pinned_head_sha}, one per flight in merged, step 3), needs_rework (list of {issue, reason} you`,
    `reset), conflicts_resolved (files + 1-line how), reconcile_applied_fix (list of {issue, summary}, usually`,
    `empty), concerns (array), suite_summary (final test line),`,
    `blocked (true ONLY if a push to origin was rejected — see step 5${FLIGHT_MERGE_METHOD === 'merge' ? ', or the merge method cannot be used — see step 3' : ''}) + block_reason, notes.`,
  ].join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 1 — REHYDRATE (§3.3): seed loop state from durable wave-status.
// ─────────────────────────────────────────────────────────────────────────────
phase('Rehydrate')
const seed = await rehydrate() // SEAM #686

// ── #1052 KAHUNA BOOTSTRAP — establish this wave's integration branch off the BASE ────────────
// Every downstream node assumes `origin/<KAHUNA_BRANCH>` exists: the worktree setup bases each
// flight on it (`worktree add -b <flight> origin/<kahuna>`), the gate diffs
// `origin/<base>...origin/<kahuna>`, and the promote node merges it. Nothing in this engine created
// it — before #1052 the only creator was server-side `wave_init`, which cuts ONE plan-scoped
// `kahuna/<plan>-<slug>` off the plan's base_branch. Inside a campaign that is doubly wrong: the
// branch is shared across waves (so the disposable-kahuna model deletes wave N+1's base when wave N
// promotes) and it is cut off TRUNK, not the campaign branch — so wave 2's flights would build on a
// baseline missing wave 1's integrated work. This node makes the wave's kahuna real and correctly
// based, which is what lets the branch be genuinely disposable (#892).
//
// Create-or-reuse, never re-cut: an existing branch carries this wave's already-integrated flights,
// so re-cutting it would silently discard them. Fail loud rather than fall back — a wave whose
// kahuna could not be established must not proceed to open a PR from a ref that does not exist.
const KAHUNA_BOOTSTRAP = {
  type: 'object',
  additionalProperties: false,
  required: ['ready'],
  properties: {
    ready: { type: 'boolean' }, // origin/<kahuna> verifiably exists, based on origin/<base>
    created: { type: 'boolean' }, // true = cut fresh this run; false = reused an existing branch
    head_sha: { type: 'string' }, // REQUIRED in practice — see the sha guard below
    based_on_base: { type: 'boolean' }, // reuse path: is origin/<base> an ancestor of origin/<kahuna>?
    notes: { type: 'string' },
  },
}
const kahunaBootstrap = await agent(
  [
    `You are the wave KAHUNA-BOOTSTRAP node for wave ${WAVE_ID} of ${TARGET_REPO}. Establish this`,
    `wave's integration branch ${KAHUNA_BRANCH} off ${INTEGRATION_BASE}, then return. Do NOT do any`,
    `other work — do not touch issues, flights, or PRs.`,
    ``,
    `Run every command FROM ${TARGET_REPO_DIR}.`,
    ``,
    ...(CI_AUTHORITATIVE
      ? [
          `This push publishes no new code. Do not run the test suite or validate before it: the repo's local-testing`,
          `rule does not apply to cutting the integration branch (#1510).`,
          ``,
        ]
      : []),
    `1. Fetch AND prune (#1552): git -C ${TARGET_REPO_DIR} fetch --prune origin`,
    `   Without --prune a clone keeps the tracking ref of a kahuna branch the server deleted when an earlier run`,
    `   of this wave promoted, and a stale ref reads as a branch that exists.`,
    `   Then ask the SERVER, never the tracking ref, whether the branch exists:`,
    `     git -C ${TARGET_REPO_DIR} ls-remote --exit-code --heads origin refs/heads/${KAHUNA_BRANCH}`,
    `   exit 0 (it prints "<sha>  refs/heads/${KAHUNA_BRANCH}") = it exists; exit 2 = it does not; any other exit`,
    `   (the server could not be read) = return ready:false with the error in notes. Never guess.`,
    `2. If ${KAHUNA_BRANCH} ALREADY EXISTS on the server — REUSE it. Return created:false. Do NOT re-cut,`,
    `   reset, or force-push it: it carries the flights this wave already integrated (a resume), and`,
    `   re-cutting would silently discard them. Then CHECK its ancestry and report it — do not assume it:`,
    `     git -C ${TARGET_REPO_DIR} merge-base --is-ancestor origin/${INTEGRATION_BASE} origin/${KAHUNA_BRANCH}`,
    `   exit 0 → based_on_base:true; non-zero → based_on_base:false (say so in notes; this is NOT fatal —`,
    `   the base may simply have advanced since the branch was cut, and the gate's commutativity +`,
    `   merge-result CI signals are what adjudicate a genuinely divergent base).`,
    `3. Otherwise (the server has no such branch) cut it from the integration base and publish it. A LOCAL branch of`,
    `   that name left from an earlier run, with no remote counterpart, is stale and must be cleared out of the way, but`,
    `   NEVER deleted: the server may be missing it for a reason other than a promotion, and the local branch could then`,
    `   be the only copy. Only now that the server has said the branch is absent, check whether a local one exists:`,
    `     git -C ${TARGET_REPO_DIR} rev-parse --verify -q refs/heads/${KAHUNA_BRANCH}`,
    `   Exit non-zero = there is none: skip to the cut below. Otherwise FIRST make sure no worktree has it checked out`,
    `   (git renames a checked-out branch without complaint, which would leave a worktree on the stale name):`,
    `     git -C ${TARGET_REPO_DIR} worktree list --porcelain`,
    `   If a "branch refs/heads/${KAHUNA_BRANCH}" line is there, return ready:false naming that worktree. Do not improvise.`,
    `   Then move it aside, both commands in ONE shell invocation (the variable does not survive between calls):`,
    `     s=$(git -C ${TARGET_REPO_DIR} rev-parse --short=7 refs/heads/${KAHUNA_BRANCH}) && git -C ${TARGET_REPO_DIR} branch -m ${KAHUNA_BRANCH} stale/${KAHUNA_BRANCH}-$s`,
    `   and say in notes that you moved it and to what. If the rename fails (a ref of that name already exists), return`,
    `   ready:false with the error.`,
    `     git -C ${TARGET_REPO_DIR} branch ${KAHUNA_BRANCH} origin/${INTEGRATION_BASE}`,
    `     git -C ${TARGET_REPO_DIR} push -u origin ${KAHUNA_BRANCH}`,
    `   Run these as TWO separate Bash calls, and run the push EXACTLY as printed (#1565): ONE plain command, by`,
    `   itself. The pre-push gate exempts a ${KAHUNA_BRANCH} push only in that shape; put the cut, a "cd", "&&", ";",`,
    `   "||", a pipe, a variable, "$?" or an "echo" around it and the gate reads a compound command, refuses it`,
    `   and aborts the wave. Do not read the push's result with "echo $?" either: the push's own output and exit`,
    `   status are the result, and step 4's ls-remote (its own call, never chained to the push) is the proof.`,
    `   If the push is REJECTED, return ready:false with the rejection text in notes and nothing else. NEVER`,
    `   suggest a change to the toolchain, the hooks, the push policy or any config as the way out: the only`,
    `   remedy you may name is running that one plain push again.`,
    `   The base is ${INTEGRATION_BASE} — NEVER the protected branch (${PROTECTED_BRANCH}) when those`,
    `   differ. Inside a campaign, basing on trunk would give this wave a baseline missing every`,
    `   previously-integrated wave's work (#1052).`,
    `4. VERIFY by reading it back from the SERVER, and report the sha you actually observed there (#1552):`,
    `     git -C ${TARGET_REPO_DIR} ls-remote --exit-code --heads origin refs/heads/${KAHUNA_BRANCH}`,
    `   Then check the tracking ref agrees with it:`,
    `     git -C ${TARGET_REPO_DIR} rev-parse refs/remotes/origin/${KAHUNA_BRANCH}`,
    `   head_sha is the server's sha: the FIRST whitespace-separated field of the ls-remote line, not the whole line. If the two differ, or the tracking ref is missing, run`,
    `   git -C ${TARGET_REPO_DIR} fetch --prune origin once and compare again; if they still differ, return ready:false.`,
    ``,
    `Return ready:true ONLY if step 4's ls-remote printed a sha and the tracking ref agrees. If the branch could not be established, return`,
    `ready:false with notes — do NOT substitute another ref (least of all ${PROTECTED_BRANCH}) and do`,
    `not report success on an unverified push. The wave will abort, which is correct: every later node`,
    `assumes origin/${KAHUNA_BRANCH} exists.`,
  ].join('\n'),
  { label: `kahuna-bootstrap:${WAVE_ID}`, phase: 'Rehydrate', schema: KAHUNA_BOOTSTRAP, agentType: 'general-purpose' },
).catch((e) => ({ ready: false, notes: `kahuna bootstrap threw: ${e?.message || e}` }))
// The sha is what makes `ready` mean "verified", not "reported". `head_sha` is optional in the schema,
// so a schema-valid `{ready:true}` with no sha would pass a bare `ready` check on an unobserved branch —
// the same defect the promotion-PR node closes by requiring a concrete `pr_number`. Requiring a
// sha-shaped value keeps the read-back structural instead of a behavioral request in the prompt.
const bootstrapSha = String(kahunaBootstrap?.head_sha ?? '')
if (!kahunaBootstrap?.ready || !/^[0-9a-f]{7,40}$/.test(bootstrapSha)) {
  throw new Error(
    `per-wave-workflow: could not establish the wave's integration branch ${KAHUNA_BRANCH} off ` +
      `${INTEGRATION_BASE} (${kahunaBootstrap?.notes || 'no detail'}${kahunaBootstrap?.ready && !bootstrapSha ? '; ready:true but no verified head sha' : ''}). ` +
      `Refusing to run the wave — the flight worktrees, the trust gate's diff and the promote merge all ` +
      `read origin/${KAHUNA_BRANCH}, so proceeding would fail later and less clearly. Nothing has been ` +
      `written; re-run once the base is reachable.`,
  )
}
// A kahuna that IS the base (or trunk) would send every flight merge straight into the branch the
// gate is supposed to protect, with the gate's own diff empty by the time it looked. campaign-workflow
// makes the symmetric assertion for the campaign branch; this is the per-wave half, and the bootstrap
// is the right chokepoint — it is the last node before anything writes.
for (const [label, ref] of [['the integration base', INTEGRATION_BASE], ['the protected branch', PROTECTED_BRANCH]]) {
  if (KAHUNA_BRANCH === ref) {
    throw new Error(
      `per-wave-workflow: kahunaBranch (${KAHUNA_BRANCH}) must not equal ${label} (${ref}). Flights merge ` +
        `into the kahuna and the trust gate diffs it AGAINST the base — if they are the same ref, every ` +
        `flight lands on the base ungated and the gate's diff is empty (#1052).`,
    )
  }
}
// Report the ancestry the node actually observed — never assert it from the fact that a branch exists.
const kahunaBasing = kahunaBootstrap.created
  ? `cut from ${INTEGRATION_BASE}`
  : `reused (${kahunaBootstrap.based_on_base === true ? `${INTEGRATION_BASE} is an ancestor` : kahunaBootstrap.based_on_base === false ? `NOT descended from current ${INTEGRATION_BASE} — the gate's commutativity + merge-result CI adjudicate` : 'ancestry unverified'})`
log(`[#1052] kahuna ${KAHUNA_BRANCH} ${kahunaBasing} @ ${bootstrapSha.slice(0, 8)}`)

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 2 — THE DYNAMIC FLIGHT LOOP (§3.1) — REAL, complete. The validated part.
// ─────────────────────────────────────────────────────────────────────────────
phase('Flight loop')

// state (script-held, free); mirrored durably to wave-status each iteration (§3.3)
const pending = new Set(seed.pending)
const merged = new Set(seed.merged)
const reworkCount = Object.fromEntries(Object.entries(seed.reworkCount || {}).map(([k, v]) => [Number(k), v])) // numeric keys (JSON resume returns them as strings)
let lastRework = []
// #1213: per issue, why reconcile last sent it back and the head it rejected. The rework flight is
// dispatched with it, and it is persisted, because lastRework (the planner's view) lives only in memory.
const reworkConflicts = {} // #1521: issue → files its kahuna merge conflicted in (set by setupWorktrees, read by workerPrompt)
const reworkBaseHead = {} // #1521: issue → the rework branch's head AFTER the kahuna merge (a worker that changes nothing returns it)
const reworkMergeFix = {} // #1562: issue → true when a CI-red rework's kahuna merge moved the head (the merge may itself be the fix)
const reworkCtx = Object.fromEntries(Object.entries(seed.reworkContext || {}).map(([k, v]) => [Number(k), v]))
const flightMerges = Object.fromEntries(Object.entries(seed.flightMerges || {}).filter(([, v]) => typeof v === 'string' && v)) // #1544: {issue: how pr_merge landed it}; persisted so a resume and the promotion body can say which method
// #1539: apply the `reopen` launch arg to the rehydrated state, before the loop plans anything. An issue in
// `merged` goes back to `pending` with a rework context and ONE more count on the SAME counter reconcile's
// reworks use, so a late finding cannot loop forever. Applying it twice is a no-op (already pending with a
// context). Anything else throws: an issue that never merged has nothing to re-open.
const reopenApplied = [] // the issues this launch actually re-opened (persisted once, before the loop)
for (const { issue, reason } of REOPEN) {
  if (pending.has(issue) && reworkCtx[issue]) {
    const earlier = String(reworkCtx[issue].reason ?? '')
    if (earlier.startsWith(REOPEN_PREFIX)) log(`[#1539] reopen #${issue}: already re-opened by an earlier launch (pending with its late-finding context), left alone`)
    else log(`[#1539] reopen #${issue}: NOT applied: it is pending with a rework context from reconcile (${earlier.slice(0, 120)}); its new finding is not carried (${reason.slice(0, 120)}). Fix it in that rework, or relaunch after it merges.`)
    continue
  }
  if (!merged.has(issue)) throw new Error(`per-wave-workflow: reopen #${issue}: it is not merged into ${KAHUNA_BRANCH} (merged: [${[...merged].join(', ')}], pending: [${[...pending].join(', ')}]), so there is nothing to re-open. A pending issue's first flight already does the work.`)
  const next = (reworkCount[issue] || 0) + 1
  if (next > MAX_REWORK) throw new Error(`per-wave-workflow: reopen #${issue}: it has already been reworked ${reworkCount[issue] || 0} time(s) and maxRework is ${MAX_REWORK}; the count is shared with reconcile's reworks, so a late finding cannot loop forever. Raise maxRework deliberately, or fix it by hand.`)
  reworkCount[issue] = next
  merged.delete(issue)
  pending.add(issue)
  reworkCtx[issue] = { reason: `${REOPEN_PREFIX}${reason}`, head: null }
  lastRework.push({ issue, reason })
  reopenApplied.push(issue)
  log(`[#1539] reopen #${issue} (rework #${next}) — ${reason}`)
}
const flightHead = {} // issue → the head its latest flight returned (SHA-shaped values only)
const sameHead = (a, b) => {
  if (!SHA_RE.test(a || '') || !SHA_RE.test(b || '')) return false
  const [x, y] = [a.toLowerCase(), b.toLowerCase()]
  return x.startsWith(y) || y.startsWith(x) // tolerate one side abbreviated
}
// A rework flight that did nothing: it said already-present or rework_not_applied, or returned the
// head reconcile rejected. It never goes to reconcile and never counts as progress.
const isNoopRework = (w) => {
  const ctx = reworkCtx[Number(w.issue)]
  if (!ctx) return false
  return w.status === 'already-present' || w.status === 'rework_not_applied' || sameHead(w.head_sha, ctx.head) || sameHead(w.head_sha, reworkBaseHead[Number(w.issue)])
}
const noopWhy = (w) => {
  if (w.status === 'rework_not_applied') return w.not_applied_reason || 'rework_not_applied, no reason given'
  const ctx = reworkCtx[Number(w.issue)]
  // "unchanged" only when it is: an already-present at a NEW head did commit something, and says so.
  if (sameHead(w.head_sha, ctx?.head)) return `${w.status === 'implemented' ? '' : `${w.status}, `}head ${ctx.head.slice(0, 7)} unchanged`
  if (sameHead(w.head_sha, reworkBaseHead[Number(w.issue)])) return `${w.status === 'implemented' ? '' : `${w.status}, `}head ${w.head_sha.slice(0, 7)} is the rework branch after the kahuna merge: no fix on top of it`
  return SHA_RE.test(w.head_sha || '') ? `${w.status} at head ${w.head_sha.slice(0, 7)}` : `${w.status} with no new head`
}
// #1204: idleRounds counts consecutive no-progress rounds WITHIN ONE RUN. It is persisted for
// observability but never restored: a retried wave whose blob says idleRounds:2 used to hit the
// thrash exit before planning anything, so every retry spent itself on a run that could not move.
// reworkCount (per issue) and groupsRunBase (lifetime MAX_GROUPS bound) DO carry across retries —
// they are what bound a genuinely stuck issue and an endless rework loop.
let idleRounds = 0
const groupsRun = [] // running record; length seeds from seed.groupsRun for the bound
let groupsRunBase = Math.max(0, Number(seed.groupsRun) || 0) // rehydration-proof: corrupt/missing/negative seed → 0, so the runaway guard always fires
let groupsDispatched = 0 // groups whose flights launched THIS run (a failed reconcile still dispatched)
let halt = null // null = still converging; else a HOLD reason (NEVER a success)

// Collected §3.2 must-preserve data — recorded, never branched-on.
const allConcerns = []
const allDeferrals = []
const reconcileAppliedFixes = [] // #1213: code reconcile changed on one flight's behalf

// #1567: the launch's issue list decides what the wave runs. A checkpoint `pending` entry outside it (the issues
// were renumbered between launches, or the wave was narrowed) was not scheduled; say so once, where the run's report
// carries it, so the operator sees a renumber instead of a refusal with no cause. Nothing halts: the list is a
// deliberate input. The first persist overwrites the checkpoint from the loop's state, so the entry leaves the file.
if ((seed.droppedPending || []).length) {
  const dropped = seed.droppedPending.map((n) => `#${n}`).join(', ')
  log(`[#1567] the checkpoint ${blobPath(STATE_REPO_DIR, WAVE_ID)} lists ${dropped} as pending, but this launch's issues are [${ALL_ISSUES.join(', ')}]: not scheduled, dropped from the checkpoint. If the issues were renumbered or removed on purpose that is expected; if not, relaunch with the full issue list.`)
  for (const n of seed.droppedPending) allConcerns.push({ issue: n, concern: `#${n} was pending in the checkpoint but is not in this launch's issues [${ALL_ISSUES.join(', ')}]: not run, dropped from the checkpoint (renumbered or removed?)` })
}

// #1539: make the re-open DURABLE now. Until the first iteration persists, it lives only in this run's memory, and a
// relaunch WITHOUT the arg would read the blob (merged, nothing pending) and promote without the fix.
if (reopenApplied.length) await persistIteration({ merged, pending, reworkCount, reworkContext: reworkCtx, idleRounds, groupsRun: groupsRunBase + groupsRun.length, newlyMerged: [] })

while (true) {
  // ── CLOSED LEGAL EXITS (the whole safety story) ──
  if (pending.size === 0) break // success (halt stays null)
  if (groupsRunBase + groupsRun.length >= MAX_GROUPS) { halt = 'runaway'; break } // → human review
  if (idleRounds >= MAX_IDLE) { halt = 'thrash'; break } // groups with zero net merges → not converging
  if (budget.total && budgetRemaining() < COST_FLOOR) { halt = 'cost'; break } // stop before the ceiling

  // ── PLAN next group from CURRENT state (Prime; judgment) ──
  // #1210: agent() returns null when the subagent dies (an account limit, a refusal) and throws past
  // the budget ceiling. Either one is a legal exit, not a TypeError that kills the run with no
  // verdict and no terminal disposition: halt → the gate is SKIPPED → persistTerminal('held').
  let planErr = null
  const plan = await teeAgent(primePlanPrompt(merged, pending, lastRework), {
    label: `plan:${groupsRunBase + groupsRun.length + 1}`,
    phase: 'Flight loop',
    schema: NEXTGROUP,
    agentType: 'general-purpose',
  }).catch((e) => { planErr = e?.message || String(e); return null })
  if (!plan || typeof plan.done !== 'boolean' || !Array.isArray(plan.group)) {
    halt = `plan agent failed: ${planErr || (plan ? 'schema-invalid result' : 'agent returned no result')}`
    break
  }
  if (plan.done || plan.group.length === 0) { halt = 'impasse'; break } // planner can't schedule remaining → human

  const planned = plan.group.filter((n) => pending.has(n)) // defensive: only schedule still-pending issues
  if (planned.length === 0) { halt = 'impasse'; break }
  // #824 R-06: apply the wave's dispatch as a CEILING on this group. 'fan' keeps the planner's
  // conflict-free parallel batch (the #705 file-conflict floor already applied); serialize/
  // serialize-preferred/absent force ONE issue (single-file) — the rest stay pending and schedule
  // next iteration. Never widens the group: only ever equal-or-more-serial than the planner (CT-01).
  const group = applyDispatchCeiling(planned, DISPATCH)
  log(`Group ${groupsRunBase + groupsRun.length + 1}: building [${group.join(', ')}] (dispatch: ${DISPATCH}; planned: [${planned.join(', ')}]; merged: [${[...merged].join(', ') || 'none'}])`)

  // ── SETUP: await a single worktree-creation step BEFORE parallel() (race-safe, §4.2) ──
  const { map: wtMap, blocked: wtBlocked } = await setupWorktrees(group) // SEAM #686 (idempotent)
  // #1554: no flight is dispatched into a worktree the node could not set up. HOLD with the reason, before
  // anything launched (so `exitedBeforeDispatch` stays true when this is the first group).
  // #1558: another wave holds this clone (the setup node's STEP 0A found a fresh lock). That is one named exit with one
  // reason, never one entry per issue, and it is also before anything launched. Nothing was swept, so the other wave is untouched.
  const liveWave = wtBlocked.find((b) => String(b.reason).startsWith('live-wave:'))
  if (liveWave) { halt = `live-wave-refused:${String(liveWave.reason).slice(0, 300)}`; break }
  if (wtBlocked.length) { halt = `worktree-setup-blocked:${wtBlocked.map((b) => `#${b.issue} (${String(b.reason).slice(0, 160)})`).join(', ')}`; break }
  groupsDispatched++

  // ── RUN group issues in PARALLEL (isolated workers; intra-flight fixes inside) ──
  const built = (await parallel(group.map((n) => () =>
    agent(workerPrompt(n, wtMap[n], reworkCtx[n] ? { ...reworkCtx[n], conflicts: reworkConflicts[Number(n)] ?? [], mergeFix: reworkMergeFix[Number(n)] === true } : null), {
      label: `flight:#${n}`,
      phase: 'Flight loop',
      schema: WORK,
      agentType: 'general-purpose',
      // Cross-repo wave (§4.2): the pre-created target-repo worktree IS the isolation —
      // do NOT pass isolation:'worktree' (that worktrees the PLAN repo, wrong codebase).
      // Same-repo waves would set isolation:'worktree' here instead.
    }))))
    .filter(Boolean)

  // Collect §3.2 must-preserve data from workers (record; do not branch).
  for (const w of built) {
    for (const c of w.concerns || []) allConcerns.push({ issue: w.issue, concern: c })
    for (const d of w.deferrals || []) allDeferrals.push(d)
  }
  // #1213: a no-op rework stays out of reconcile; the rest of the group still merges, then the wave halts.
  const noops = built.filter(isNoopRework)
  for (const w of built) if (SHA_RE.test(w.head_sha || '')) flightHead[Number(w.issue)] = w.head_sha
  const implemented = built.filter((w) => !noops.includes(w) && (w.status === 'implemented' || w.status === 'already-present'))
  // #1560: a flight that returned `blocked` (e.g. the wrong-project guard) halts the wave by name after
  // the rest of the group lands. Left pending, it was re-dispatched until MAX_IDLE tripped an unexplained
  // `thrash` (oaw-factory#70).
  const flightBlocked = built.filter((w) => w.status === 'blocked')
  for (const w of flightBlocked) log(`[#1560] flight #${w.issue} returned blocked: ${String(w.notes || 'no notes').slice(0, 200)}`)

  // ── FLIGHT CI (#1356, triage #39) — every flight is graded on its own head BEFORE reconcile ──
  // The node pushes the flight, opens its PR into the kahuna and reports CI; flightCiVerdict grades it
  // in code. Only `proceed` flights reach reconcile. `needs_rework` (code-red) goes back to its flight
  // through the same path as reconcile's rework; `blocked` (infra-red, no verdict, a rejected push, a
  // moved head) stays out, the rest of the group still merges, and the wave halts after persisting.
  // A thrown or null node is evidence `null`, which grades as blocked: absence of evidence holds.
  const flightCi = await parallel(implemented.map((w) => () =>
    agent(flightCiPrompt({ waveId: WAVE_ID, issue: Number(w.issue), branch: issueBranch(w.issue), worktree: wtMap[w.issue], kahunaBranch: KAHUNA_BRANCH, targetRepo: TARGET_REPO, ciWaitSec: CI_WAIT_SEC, flightHead: w.head_sha }), {
      label: `flight-ci:#${w.issue}`,
      phase: 'Flight loop',
      schema: FLIGHT_CI_EVIDENCE,
      agentType: 'general-purpose',
    }).catch(() => null)))
  const graded = implemented.map((w, i) => ({ w, ev: flightCi[i] ?? null, v: flightCiVerdict(flightCi[i] ?? null, Number(w.issue), w.head_sha, w.status, Boolean(reworkCtx[Number(w.issue)])) }))
  // §3.3 resume: a flight already in the kahuna merged in a run that died before persisting. It is
  // counted as merged here, as reconcile's "already in kahuna, SKIP it" rule used to report it.
  const integrated = graded.filter((g) => g.v.outcome === 'integrated').map(({ v }) => v.issue)
  for (const n of integrated) log(`[#1356] flight #${n} is already in ${KAHUNA_BRANCH} (resumed): counted as merged`)
  const proceeding = graded.filter((g) => g.v.outcome === 'proceed').map(({ w, ev, v }) => ({ ...w, pr_number: ev.pr_number, head: v.head }))
  const ciRework = graded.filter((g) => g.v.outcome === 'needs_rework').map(({ v }) => ({ issue: v.issue, reason: v.reason }))
  const ciBlocked = graded.filter((g) => g.v.outcome === 'blocked').map(({ v }) => v)
  for (const b of ciBlocked) log(`[#1356] flight #${b.issue} held out of reconcile: ${b.reason}`)
  // #1510: a timeout is never a CI verdict (the flight stays blocked above), but a repo whose pipeline
  // routinely outlasts the wait budget should be told so: `ciWaitSec` (#1302) is the knob, and nothing
  // else says it exists. The warning goes to the log and to the run's concerns.
  for (const b of ciBlocked.filter((x) => /final_status=timed_out/.test(String(x.reason)))) {
    const msg = `CI wait budget ${ciWaitBudget(CI_WAIT_SEC)}s is shorter than this pipeline; set "CI wait budget" in .claude-project.md`
    log(`[#1510] ${msg} (flight #${b.issue})`)
    allConcerns.push({ issue: b.issue, concern: msg })
  }

  // ── MERGE + RECONCILE (Prime(post-flight) — the ONLY cross-flight view) ──
  // #1210: same guard as the plan node. A failed reconcile tells us nothing about what landed, so
  // this round is not pushed to groupsRun and nothing is merged; the durable blob keeps the last
  // persisted state, which a fresh run rehydrates from (merged is authoritative, §3.3).
  // #1356: with no green flight there is nothing to reconcile; the round reads as merged: [].
  let recErr = null
  const rec = proceeding.length === 0
    ? { merged: [], needs_rework: [] }
    : await teeAgent(primeReconcilePrompt(proceeding, merged), {
      label: `merge:${groupsRunBase + groupsRun.length + 1}`,
      phase: 'Flight loop',
      schema: RECONCILE,
      agentType: 'general-purpose',
    }).catch((e) => { recErr = e?.message || String(e); return null })
  if (!rec || !Array.isArray(rec.merged) || !Array.isArray(rec.needs_rework)) {
    halt = `reconcile agent failed: ${recErr || (rec ? 'schema-invalid result' : 'agent returned no result')}`
    break
  }
  for (const c of rec.concerns || []) allConcerns.push({ issue: 'reconcile', concern: c })
  for (const f of rec.reconcile_applied_fix || []) {
    reconcileAppliedFixes.push(f)
    allConcerns.push({ issue: f.issue, concern: `reconcile_applied_fix: ${f.summary}` })
  }

  // #724: a push rejected by the pre-push gate / permissions / protected-ref guard HOLDs the wave
  // LOUDLY. Reconcile is instructed never to substitute local merge commits (which strand work off
  // origin + emit a degenerate kahuna→release MR), so a blocked reconcile means nothing landed this
  // round. Set halt + break → the gate is skipped and the campaign driver surfaces the block reason.
  if (rec.blocked) { halt = `reconcile-blocked: ${rec.block_reason || 'push to origin rejected'}`; break }

  // ── DETERMINISTIC state update + progress accounting ──
  // #1213 / #1356: reconcile was handed only the green flights, so it cannot have merged or re-flagged
  // any other (a no-op rework, a red or ungraded flight). Ignoring any claim that it did keeps those out
  // of merged and out of reworkCount. A code-red flight's rework comes from its CI verdict instead.
  const handed = new Set(proceeding.map((w) => Number(w.issue)))
  const ignored = [...(rec.merged || []), ...(rec.needs_rework || []).map((r) => r.issue)].filter((n) => !handed.has(Number(n)))
  if (ignored.length) log(`[#1213/#1356] ignoring reconcile's report on flight(s) it was not given: #${[...new Set(ignored)].join(', #')}`)
  // #1356 review: reconcile's merged list is a claim. A flight counts only on a merges entry with its
  // merge commit and a pin echo equal to its graded head; a claim without one halts the wave below.
  const pinned = reconciledMerges(rec, proceeding, FLIGHT_MERGE_METHOD)
  for (const r of pinned.refused) log(`[#1356] flight #${r.issue} not counted merged: ${r.reason}`)
  for (const n of pinned.merged) { flightMerges[n] = pinned.methods[n]; log(`[#1544] flight #${n} landed as ${pinned.methods[n]} (flightMergeMethod ${FLIGHT_MERGE_METHOD})`) }
  const newlyMerged = [...new Set([...integrated, ...pinned.merged])].filter((n) => !merged.has(n))
  const reworked = [...ciRework, ...(rec.needs_rework || []).filter((r) => handed.has(Number(r.issue)))]
  newlyMerged.forEach((n) => { merged.add(n); pending.delete(n); delete reworkCtx[n] })
  idleRounds = newlyMerged.length ? 0 : idleRounds + 1 // thrash detector
  await cleanupMerged(newlyMerged) // SEAM #686 — per-merge worktree+branch removal (§4.3)

  lastRework = []
  for (const r of reworked) {
    const ri = Number(r.issue) // normalize: pending/merged/reworkCount are numeric-keyed (string keys leak in via JSON resume)
    reworkCtx[ri] = { reason: String(r.reason ?? ''), head: flightHead[ri] ?? null } // #1213: what the next flight is told
    if ((reworkCount[ri] = (reworkCount[ri] || 0) + 1) > MAX_REWORK) {
      halt = `rework:#${ri}` // per-issue breaker → HOLD, NOT success
      break
    }
    pending.add(ri) // surfaced dep → re-opened → next group
    merged.delete(ri)
    delete flightMerges[ri] // #1544: a re-opened flight has not landed; its next merge records afresh
    lastRework.push(r)
    log(`Surfaced dependency: #${ri} re-opened (rework #${reworkCount[ri]}) — ${r.reason}`)
  }

  groupsRun.push({ group, merged: newlyMerged, needs_rework: reworked, suite: rec.suite_summary })
  // SEAM #688 — newlyMerged are the issues that need their MR recorded + issue closed THIS
  // iteration; merged/pending/etc. are the full loop blob (the rehydrate substrate, §3.3).
  await persistIteration({ merged, pending, reworkCount, reworkContext: reworkCtx, idleRounds, groupsRun: groupsRunBase + groupsRun.length, newlyMerged: newlyMerged.filter((n) => merged.has(n)) }) // defensive: drop any newlyMerged that the rework loop re-opened
  // Every halt that fired is reported, the first leading. An unproven merge leads (#1356 review): it may
  // already be in the kahuna, where a resume counts it through flight-CI step 0 with no pin proof, so it
  // must never sit behind another reason in logs alone.
  const halts = [
    pinned.refused.length && `pinned-merge-unproven:${pinned.refused.map((r) => `#${r.issue} (${r.reason})`).join(', ')}`, // #1356 review
    halt, // the per-issue breaker, set inside the rework loop
    noops.length && `rework-noop:${noops.map((w) => `#${w.issue} (${noopWhy(w)})`).join(', ')}`, // #1213
    ciBlocked.length && `flight-ci-blocked:${ciBlocked.map((b) => `#${b.issue} (${b.reason})`).join(', ')}`, // #1356
    flightBlocked.length && `flight-blocked:${flightBlocked.map((w) => `#${w.issue} (${String(w.notes || 'no notes').slice(0, 160)})`).join(', ')}`, // #1560
  ].filter(Boolean)
  if (halts.length) halt = halts.join('; also: ')
  if (halt) break // breaker tripped inside the for-loop → leave the while with pending still non-empty
}

const loopOutcome = halt || (pending.size === 0 ? 'success' : 'incomplete')
// #1204: a halt before any flight launched this run is a different fact from the same halt after
// work was tried — a retry that cannot move says so, instead of reading as one more ordinary
// thrash/runaway. `halt` and `loopOutcome` keep their strings (downstream code reads them).
const exitedBeforeDispatch = !!halt && groupsDispatched === 0
log(`Flight loop done: ${loopOutcome} in ${groupsRun.length} groups (concerns: ${allConcerns.length}, deferrals: ${allDeferrals.length})`)

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 3 — TRUST GATE (§3.4) — REAL fan-out. Runs ONLY on the success exit.
// Any HOLD reason (incl. per-issue breaker) skips the gate.
// ─────────────────────────────────────────────────────────────────────────────
phase('Trust gate')
let gate
let promotionPrNumber = null // #5: the draft promotion PR the gate opens; the promote step merges THIS one (never a 2nd)
if (!halt && pending.size === 0) {
  // #5 (live-gate finding, BLOCKING) — OPEN THE PROMOTION PR (DRAFT) FIRST, before the signals.
  // The CI signal waits on the kahuna→base MERGE-RESULT pipeline (#452); that pipeline only
  // exists once the PR exists. The old order created the PR at promotion (AFTER the gate), so
  // ci_wait_run found `no_merge_result_pr` and the signal had nothing to verify. Opening a DRAFT
  // PR here gives the CI signal a real pipeline AND prevents a green CI from auto-merging before
  // the gate has weighed all four signals. If the PR can't be opened (kahuna branch/artifacts
  // missing), the gate HOLDs — we cannot prove a wave we cannot even PR (conservative, §3.4).
  const prOpen = await teeAgent(
    openPromotionPrPrompt({ waveId: WAVE_ID, kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE, targetRepo: TARGET_REPO, targetRepoDir: TARGET_REPO_DIR, planId: PLAN_ID, planRepoDir: PLAN_REPO_DIR, issues: ALL_ISSUES, flightMerges }),
    { label: 'gate:open-pr', phase: 'Trust gate', schema: OPEN_PR_RESULT, agentType: 'general-purpose' },
  ).catch((e) => {
    log(`[#5] open promotion PR soft-fail → gate HOLDs (no PR to verify): ${e?.message || e}`)
    return { opened: false, notes: `open-pr error: ${e?.message || e}` }
  })
  promotionPrNumber = prOpen?.opened ? (prOpen.pr_number ?? null) : null
  // HOLD if there is no usable PR. Two ways that happens: (a) the PR didn't open at all, or (b) it
  // reported opened:true but WITHOUT a pr_number. Case (b) matters: `pr_number` is optional in
  // OPEN_PR_RESULT, so a schema-valid `{opened:true}` with no number would leave promotionPrNumber
  // null — the CI signal would then fall back to SEARCH-for-the-PR (re-introducing the very
  // no_merge_result_pr race #5 closed) and the no-2nd-PR guarantee would degrade to agent behavior.
  // Requiring a concrete number here keeps both structural (#699 independent review).
  if (!prOpen || !prOpen.opened || promotionPrNumber == null) {
    const detail = !prOpen || !prOpen.opened
      ? `could not open ${KAHUNA_BRANCH}→${INTEGRATION_BASE} draft PR: ${prOpen?.notes || 'unknown'}`
      : `PR-open returned opened:true but no pr_number — cannot identify the merge-result pipeline to verify`
    gate = { verdict: 'HOLD', failing: [{ signal: 'open-pr', passed: false, detail }], signals: [] }
  } else {
    log(`[#5] promotion draft PR open — #${promotionPrNumber} (${prOpen.pr_ref || 'ref n/a'}); CI signal will wait on its merge-result pipeline`)

    // The 4 canonical signals run in PARALLEL (independent), aggregate to a verdict. The agent()
    // prompts (gate.js) name the REAL sdlc-server tools; each signal's `.catch` now returns
    // conservativeFail() (passed:false → HOLD), NOT an always-pass stub — an agent/tool error is
    // the absence of evidence, and a trust gate HOLDs on absence of evidence (SEAMS invariant 6).
    const rawSignals = (await parallel([
      // 1. commutativity — kahuna composed-diff safety vs the integration base (single-target mode)
      () => agent(
        commutativitySignalPrompt({ waveId: WAVE_ID, kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE, targetRepoDir: TARGET_REPO_DIR, targetRepo: TARGET_REPO }),
        { label: 'gate:commutativity', phase: 'Trust gate', schema: COMMUTATIVITY_SIGNAL, agentType: 'general-purpose' },
      ).then(commutativityVerdict).catch((e) => conservativeFail('commutativity', e)),
      // 2. CI on the MR MERGE-RESULT pipeline of the draft PR opened above — NOT the merge-commit branch HEAD (sdlc #452, #5).
      //    The agent reports evidence; ciVerdict grades it against this PR in code (#1211).
      () => agent(
        ciSignalPrompt({ waveId: WAVE_ID, kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE, targetRepo: TARGET_REPO, prNumber: promotionPrNumber, ciWaitSec: CI_WAIT_SEC }),
        { label: 'gate:ci', phase: 'Trust gate', schema: MERGE_RESULT_EVIDENCE, agentType: 'general-purpose' },
      ).then((ev) => ciVerdict(ev, promotionPrNumber)).catch((e) => conservativeFail('ci', e)),
      // 3. review the kahuna-vs-base diff via a 2-STEP stage→review sub-pipeline (#847/ENG-5):
      //    a Bash-capable general-purpose STAGE agent fetches + diffs origin/<base>...origin/<kahuna>
      //    and materializes the changed-file set into a durable workspace; then the SPECIALIZED
      //    feature-dev:code-reviewer reviews that workspace. code-reviewer is PRESERVED (NOT swapped to
      //    general-purpose — the EC-1 shortcut): it has no Bash to fetch the diff, so the stage step feeds
      //    it. The diff is ALWAYS origin/<INTEGRATION_BASE>...origin/<kahuna>, never a hard-coded `main`
      //    (the empty-tree provisioning bug: an origin/main worktree reviews nothing on release-branch
      //    repos) — and inside a campaign the base is the campaign branch, so this is the diff the wave
      //    actually adds on top of the waves before it, not a re-review of the whole campaign (#1052).
      () => (async () => {
        const staged = await agent(
          reviewStagePrompt({ waveId: WAVE_ID, kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE, targetRepo: TARGET_REPO, targetRepoDir: TARGET_REPO_DIR }),
          { label: 'gate:review:stage', phase: 'Trust gate', schema: REVIEW_STAGE, agentType: 'general-purpose' },
        )
        // Conservative-fail on a failed/empty stage (fetch error or zero changed files): the reviewer has
        // nothing sound to read, so the signal HOLDs — it never PASSes on an unmaterialized diff (ENG-5).
        if (!staged || !staged.staged || !(Array.isArray(staged.changedFiles) && staged.changedFiles.length)) {
          return conservativeFail('review', `stage step produced no diff to review: ${staged?.notes || 'staged=false'}`)
        }
        return agent(
          reviewSignalPrompt({ waveId: WAVE_ID, kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE, targetRepoDir: TARGET_REPO_DIR, workspaceDir: staged.workspaceDir, changedFiles: staged.changedFiles }),
          { label: 'gate:review', phase: 'Trust gate', schema: SIG, agentType: 'feature-dev:code-reviewer' },
        )
      })().catch((e) => conservativeFail('review', e)),
      // 4. trivy HIGH/CRITICAL dependency scan of kahuna. trivyCoverage HOLDs a pass over part of
      //    the lockfiles found (#1247); the agent reports the counts, code applies the rule.
      //    trivyTreeBound HOLDs a scan not proven to be of the kahuna tip (#1206).
      () => agent(
        trivySignalPrompt({ waveId: WAVE_ID, kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE, targetRepoDir: TARGET_REPO_DIR }),
        { label: 'gate:trivy', phase: 'Trust gate', schema: TRIVY_SIG, agentType: 'general-purpose' },
      // The label is forced in code (#1356 review): bindScanToGradedHead finds the scan by it, and the
      // agent writes its own.
      ).then((s) => ({ ...s, signal: 'trivy' })).then(trivyTreeBound).then(trivyCoverage).catch((e) => conservativeFail('trivy', e)),
      // 5. (#1504, only when `fullPipeline` is set) the repo's declared full gate jobs, green on the promotion
      //    head. The agent reads the pipelines for the head and copies each job's status; fullPipelineVerdict
      //    grades them in code. A malformed `fullPipeline` skips the agent and HOLDs straight away.
      ...(FULL_PIPELINE === null ? [] : [() => (fullPipelineSpecError(FULL_PIPELINE) !== null
        ? Promise.resolve(fullPipelineVerdict(null, FULL_PIPELINE))
        : agent(
          fullPipelinePrompt({ waveId: WAVE_ID, kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE, targetRepo: TARGET_REPO, prNumber: promotionPrNumber, jobs: FULL_PIPELINE.jobs.map((j) => j.trim()), ciWaitSec: CI_WAIT_SEC }),
          { label: 'gate:full-pipeline', phase: 'Trust gate', schema: FULL_PIPELINE_EVIDENCE, agentType: 'general-purpose' },
        ).then((ev) => fullPipelineVerdict(ev, FULL_PIPELINE))
      ).catch((e) => conservativeFail('full-pipeline', e))]),
      // A null/undefined slot (an SDK-level failure upstream of the per-signal .catch) must become a
      // conservative-fail, NEVER be dropped — the gate must always weigh every signal it was given (4, or 5
      // with `fullPipeline`), or a missing signal silently becomes a PASS (absence-of-evidence-as-safety). #687 review.
    ])).map((s, i) => s ?? conservativeFail(['commutativity', 'ci', 'review', 'trivy', 'full-pipeline'][i], 'signal slot returned null/undefined'))
    // #1356 (triage #25): the scan must be of the head CI graded, compared across the two agents.
    // #1504: so must the full pipeline, when there is one.
    const signals = bindFullPipelineToGradedHead(bindScanToGradedHead(rawSignals))

    const failed = signals.filter((s) => !s.passed)
    // #1356 (triage #6): a PASS carries the head CI graded; the promote merge is pinned to it.
    gate = failed.length === 0
      ? { verdict: 'PASS', promote: `${KAHUNA_BRANCH}→${INTEGRATION_BASE}`, prNumber: promotionPrNumber, gradedHead: signals.find((s) => s.signal === 'ci')?.head ?? null, signals }
      : { verdict: 'HOLD', failing: failed, signals }
  }
} else {
  gate = {
    verdict: 'SKIPPED',
    // The resumed count only means something on a resume (it is what explains a runaway retry).
    reason: exitedBeforeDispatch
      ? `${halt} — exited before dispatching any group this run${groupsRunBase > 0 ? ` (resumed groupsRun=${groupsRunBase}, maxGroups=${MAX_GROUPS})` : ''}`
      : halt || 'loop did not reach clean success',
  }
}

// #1506: record the verdict on the commit it graded, as a `wave-trust-gate` commit status (the way /precheck
// records its pass). A PASS marks the head CI graded; a HOLD supersedes an earlier PASS still marked on the
// promotion head. A gate that graded nothing (open-pr failed, SKIPPED) marks nothing. The sha, the state and
// the description are decided here and handed to the node; the node's report is graded in code. This NEVER
// changes the verdict: a post that fails is logged and recorded on the gate, and a reader that finds no
// status refuses, which is the safe direction.
if ((gate.verdict === 'PASS' || gate.verdict === 'HOLD') && Array.isArray(gate.signals) && gate.signals.length > 0) {
  const statusHead = gate.verdict === 'PASS' ? gate.gradedHead : null
  let status
  try {
    if (gate.verdict === 'PASS' && !isMergeSha(statusHead)) {
      status = { posted: false, detail: 'the gate PASSed with no graded head, so there is no commit to mark' }
    } else {
      const names = (gate.verdict === 'PASS' ? gate.signals : gate.failing ?? []).map((s) => s.signal)
      status = await agent(
        waveGateStatusPrompt({
          verdict: gate.verdict,
          waveId: WAVE_ID,
          targetRepo: TARGET_REPO,
          targetRepoDir: TARGET_REPO_DIR,
          prNumber: promotionPrNumber,
          head: statusHead,
          description: waveGateStatusDescription({ planId: PLAN_ID, waveId: WAVE_ID, verdict: gate.verdict, head: statusHead, signals: names }),
        }),
        { label: 'gate:status', phase: 'Trust gate', schema: WAVE_GATE_STATUS_EVIDENCE, agentType: 'general-purpose' },
      ).then((ev) => waveGateStatusVerdict(ev, { verdict: gate.verdict, head: statusHead }))
    }
  } catch (e) {
    // Building the prompt, the agent call and the grading all land here: nothing in this block may throw
    // out of the workflow or touch the verdict.
    status = { posted: false, detail: `the status step errored: ${e?.message || e}` }
  }
  log(`[#1506] wave-trust-gate status (${gate.verdict}): ${status.posted ? 'ok' : 'NOT recorded'} — ${status.detail}`)
  gate = { ...gate, status }
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 4 — PROMOTE (INTEGRATE) or HOLD-FOR-REVIEW.
//   AUTO: promote kahuna→INTEGRATION_BASE on PASS. In a campaign that base is the campaign
//         branch, so this is integration, never a trunk write (#1052).
//   INTERACTIVE: the workflow ENDS returning the verdict (the return IS the human gate, §5).
// ─────────────────────────────────────────────────────────────────────────────
phase('Promote')
let result
if (gate.verdict === 'PASS') {
  if (MODE === 'auto') {
    // #687/#5 promotion (CODE, runs ONLY here — a live wave's auto+PASS success exit, itself gated
    // by the human cutover #691). The kahuna→base DRAFT PR (#${promotionPrNumber}) was already
    // opened by the gate's PR-OPEN node and its merge-result CI already validated — so promotion
    // marks THAT SAME PR ready and pr_merge lands it (commutativity already proved the composed diff
    // safe); the kahuna branch is deleted. It never opens a second PR. The script can't call MCP/CLI
    // directly (§3.3) — the promote agent does it.
    const promo = await teeAgent(
      promotePrompt({ waveId: WAVE_ID, kahunaBranch: KAHUNA_BRANCH, integrationBase: INTEGRATION_BASE, targetRepo: TARGET_REPO, prNumber: promotionPrNumber, headSha: gate.gradedHead, preserveKahuna: PRESERVE_KAHUNA, ciWaitSec: CI_WAIT_SEC }),
      { label: 'promote', phase: 'Promote', schema: PROMOTE_RESULT, agentType: 'general-purpose' },
    ).catch((e) => {
      // A promotion error must NOT be reported as a successful promote (conservative): record HELD,
      // surface the error, and let the campaign driver / human route it (§5). The gate PASSed, so the
      // kahuna branch is sound — promotion can be retried on resume; we never claim a merge that failed.
      log(`[#687] promote soft-fail — wave HELD for manual promotion: ${e?.message || e}`)
      return { promoted: false, notes: `promote error: ${e?.message || e}` }
    })
    // #1356 review: promoted counts only when pr_merge itself returned merged:true and echoed the pin
    // as the graded head. The node's `promoted` (its poll of the base) is required too, but it is not
    // pr_merge's merged: the echo is proof only paired with pr_merge's own merged:true.
    const pin = pinnedMergeVerdict(promo, gate.gradedHead, { allowTrain: true }) // #1529: a train promotion that waited and read MERGED at the graded head
    const promoted = !!(promo && promo.promoted) && pin.landed
    // A merge that LANDED with no proven pin is not "did not land": the code is on the base and the
    // kahuna is likely gone. The durable disposition stays `held` (a closed, persisted vocabulary), and
    // the detail and the result say what happened.
    const landedUnproven = promo?.promoted === true && !pin.landed
    const g8 = typeof gate.gradedHead === 'string' ? gate.gradedHead.slice(0, 8) : 'missing'
    const unprovenWhy = landedUnproven
      ? `landed-unproven: merged on ${INTEGRATION_BASE} as ${promo.merge_commit_sha || '<no merge_commit_sha reported>'}; pin not proven against graded head ${g8} (${pin.reason}) — verify or revert`
      : null
    await persistTerminal(promoted ? 'promoted' : 'held',
      promoted
        ? `gate PASS, promoted ${KAHUNA_BRANCH}→${INTEGRATION_BASE}${promo.mr_ref ? ` (${promo.mr_ref})` : ''}`
        : landedUnproven
          ? `gate PASS, ${unprovenWhy}`
          : `gate PASS, promotion did not land — ${promo?.notes || 'see promote node'}; HELD for manual promotion`) // SEAM #688
    // #1052: report BOTH fields. `integrated` is what the campaign loop routes and prunes on;
    // `promoted` is kept for the pre-#1052 campaign engine and any consumer still reading it, and
    // is the SAME boolean — this merge landed on the integration base, which is the only merge a
    // wave ever performs. `released` is deliberately absent: only the campaign's release node can
    // assert that, and a wave claiming it would be the exact conflation #1052 exists to remove.
    result = promoted
      ? { gate: 'PASS', integrated: true, promoted: true, wave: WAVE_ID, integrationBase: INTEGRATION_BASE, mr_ref: promo.mr_ref, merge_commit_sha: promo.merge_commit_sha ?? null }
      : landedUnproven
        ? { gate: 'PASS', integrated: false, promoted: false, landedUnproven: true, wave: WAVE_ID, integrationBase: INTEGRATION_BASE, mr_ref: promo.mr_ref, merge_commit_sha: promo.merge_commit_sha ?? null, reason: unprovenWhy }
        : { gate: 'PASS', integrated: false, promoted: false, wave: WAVE_ID, integrationBase: INTEGRATION_BASE, reason: `promotion did not land: ${promo?.notes || 'see promote node'}` }
  } else {
    // INTERACTIVE: do NOT promote — return the verdict; the campaign driver surfaces it + the human routes.
    await persistTerminal('held', 'gate PASS, interactive — awaiting human promotion') // SEAM #688
    result = { gate: 'PASS', integrated: false, promoted: false, wave: WAVE_ID, integrationBase: INTEGRATION_BASE, reason: 'interactive: human routes promotion' }
  }
} else if (gate.verdict === 'HOLD') {
  await persistTerminal('held', `gate HOLD: ${(gate.failing || []).map((s) => s.signal).join(', ')}`) // SEAM #688
  result = { gate: 'HOLD', integrated: false, promoted: false, wave: WAVE_ID, failing: gate.failing }
} else {
  await persistTerminal('held', `gate SKIPPED: ${gate.reason}`) // SEAM #688
  result = { gate: 'SKIPPED', integrated: false, promoted: false, wave: WAVE_ID, reason: gate.reason, haltReason: halt }
}

// Wave-terminal cleanup (§4.3): remove remaining worktrees + prune (both ends, not end-only).
await cleanupTerminal() // SEAM #686

// The return IS the per-wave gate the campaign driver (§5) consumes and routes on.
return {
  wave: WAVE_ID,
  kahunaBranch: KAHUNA_BRANCH,
  targetRepo: TARGET_REPO,
  loopOutcome,
  exitedBeforeDispatch,
  groups: groupsRunBase + groupsRun.length,
  groupsRun,
  merged: [...merged],
  pending: [...pending],
  reworkCount,
  concerns: allConcerns, // §3.2 surfaced-and-continued — informational
  reconcileAppliedFixes, // #1213: [{issue, summary}] — fixes reconcile made for a single flight
  deferrals: allDeferrals, // §3.2 decided-and-recorded — informational
  gate: result.gate,
  ...result,
}
