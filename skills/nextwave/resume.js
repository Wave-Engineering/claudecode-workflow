// resume.js — the #686 resumability + idempotency seam helper for per-wave-workflow.js.
//
// Design of record: docs/wavemachine-workflows-migration.md
//   §3.3 resumability (rehydrate from wave-status; idempotent worker/reconcile — the crux)
//   §4.2 durable worktrees (idempotent create, reuse-branch-on-resume, never -b)
//   §4.3 cleanup discipline (the 3-point cleanup; prune BRANCHES too, shared wave-<id>/ stem)
// Seam contract: skills/nextwave/SEAMS.md (#686 — resumability / rehydrate / idempotency).
//
// WHY A HELPER MODULE: the workflow script cannot call MCP/CLI directly (§3.3) — every
// side-effect is an agent() call. This module owns the parts that make resume + idempotency
// honor their contracts WITHOUT bloating the loop, and — critically — keeps the PURE,
// deterministic half (blob parse → loop seed; git-command construction) separable and
// unit-testable WITHOUT a live sdlc-server:
//   1. rehydrate's blob → loop-seed reconstruction (the exact inverse of wave-status.js toBlob);
//   2. the rehydrate agent PROMPT (reads .claude/status/, returns the REHYDRATE blob);
//   3. the idempotent worktree setup + 3-point cleanup git-command builders + their agent prompts.
//
// IDEMPOTENCY (SEAMS invariant 3 + 5, §3.3): the crux of safe cross-session resume.
//   - rehydrate()'s `merged` set is AUTHORITATIVE for skip-on-resume. parseRehydrate is total:
//     a missing/corrupt blob degrades to a clean cold start (all issues pending), never throws.
//   - worktree setup reuses an existing branch on resume (`git worktree add <path> <branch>`,
//     never `-b`), so a killed-and-restarted run re-attaches the same worktree instead of failing.
//   - the worker half (status:"already-present") and the reconcile half ("skip if already in
//     kahuna") live in the workflow's agent prompts; this module supplies the structural pieces.

import { blobPath, statusDir, liveWaveLockPath, LIVE_WAVE_TTL_MIN } from './wave-status.js'

// ─────────────────────────────────────────────────────────────────────────────
// PURE — the rehydrate read-back half (no I/O, no agent; fully unit-testable).
// These are the exact inverse of wave-status.js toBlob(): blob → REHYDRATE loop seed.
// The loop (per-wave-workflow.js) seeds pending/merged/reworkCount/reworkContext/groupsRun from this.
// idleRounds is parsed and persisted for observability but NOT seeded: it counts within one
// run (#1204). reworkCount numeric keys are JSON-stringified in the blob and the loop
// Number-casts them — parseRehydrate returns them faithfully (string-keyed object).
// ─────────────────────────────────────────────────────────────────────────────

// The empty/initial state for a cold start (no prior blob): every issue pending, nothing merged.
export function coldStart(allIssues) {
  return { merged: [], pending: [...(allIssues ?? [])].map(Number), reworkCount: {}, reworkContext: {}, flightMerges: {}, idleRounds: 0, groupsRun: 0, droppedPending: [] }
}

// Coerce one durable blob (as read from .claude/status/wave-<id>.json) into the REHYDRATE
// loop seed. TOTAL by construction — any missing/garbage field degrades safely so a resume
// never crashes on a half-written or schema-drifted blob (§3.3: a killed run must resume,
// not die again on its own resume). A terminal:'promoted' blob is NOT treated as resumable
// loop state by the per-wave workflow — that pruning is the campaign driver's job (§5) — but
// we still surface it so callers can decide; parseRehydrate only reconstructs the loop core.
//
// `allIssues` is the wave's full issue list: it backfills `pending` so an issue that is
// neither merged nor recorded-pending in a stale blob is still scheduled (never silently dropped).
// It is also the AUTHORITY on which issues the wave runs (#1567): the blob never adds to it. A blob
// `pending` entry that is not in `allIssues` (the issues were renumbered between launches, or the wave
// was narrowed) is not scheduled, its rework state is dropped with it, and its number comes back in
// `droppedPending` so the loop can say so. A MERGED issue outside `allIssues` stays merged.
export function parseRehydrate(blob, allIssues) {
  const all = [...(allIssues ?? [])].map(Number).filter(Number.isFinite)
  if (!blob || typeof blob !== 'object') return coldStart(all)

  const intList = (v) => (Array.isArray(v) ? v.map(Number).filter(Number.isFinite) : [])
  const merged = uniqSorted(intList(blob.merged))
  const mergedSet = new Set(merged)

  // pending = (blob.pending ∪ any allIssues not yet merged), minus anything already merged.
  // The union with allIssues is the safety net: a blob that forgot an issue still schedules it.
  // #1567: only entries inside the launch's issue list count; the rest are reported, not run.
  const allSet = new Set(all)
  const pendingBlob = intList(blob.pending)
  const droppedPending = uniqSorted(pendingBlob.filter((n) => !allSet.has(n) && !mergedSet.has(n)))
  const backfill = all.filter((n) => !mergedSet.has(n))
  const pending = uniqSorted([...pendingBlob.filter((n) => allSet.has(n)), ...backfill].filter((n) => !mergedSet.has(n)))
  const droppedSet = new Set(droppedPending)

  // reworkCount: keep string-keyed (JSON-native); values coerced to finite non-negative ints.
  // The loop Number-casts the keys — we return them faithfully (no cast here) so the round-trip
  // is exactly what wave-status.js documents.
  const reworkCount = {}
  for (const [k, v] of Object.entries(blob.reworkCount ?? {})) {
    const nk = Number(k)
    const nv = Number(v)
    if (Number.isFinite(nk) && Number.isFinite(nv) && !droppedSet.has(nk)) reworkCount[String(nk)] = Math.max(0, Math.trunc(nv))
  }

  // reworkContext (#1213): string-keyed like reworkCount. An entry needs a string reason; a head
  // that is not SHA-shaped becomes null. A merged issue's entry is dropped: its rework is done.
  const reworkContext = {}
  const ctxIn = blob.reworkContext && typeof blob.reworkContext === 'object' ? blob.reworkContext : {}
  for (const [k, v] of Object.entries(ctxIn)) {
    const nk = Number(k)
    if (!Number.isFinite(nk) || mergedSet.has(nk) || droppedSet.has(nk) || !v || typeof v.reason !== 'string') continue
    reworkContext[String(nk)] = { reason: v.reason, head: typeof v.head === 'string' && SHA_RE.test(v.head) ? v.head : null }
  }

  // flightMerges (#1544): how each merged flight landed, string-keyed {issue: label}. Only a merged issue
  // with a non-empty string label is kept; a blob from before #1544 simply has none.
  const flightMerges = {}
  for (const [k, v] of Object.entries(blob.flightMerges && typeof blob.flightMerges === 'object' ? blob.flightMerges : {})) {
    const nk = Number(k)
    if (Number.isFinite(nk) && mergedSet.has(nk) && typeof v === 'string' && v) flightMerges[String(nk)] = v
  }

  const idleRounds = clampNonNeg(blob.idleRounds)
  const groupsRun = clampNonNeg(blob.groupsRun)

  return { merged, pending, reworkCount, reworkContext, flightMerges, idleRounds, groupsRun, droppedPending }
}

// A git object name, abbreviated or full. The loop uses the same test before comparing heads.
export const SHA_RE = /^[0-9a-f]{7,40}$/i

function uniqSorted(arr) {
  return [...new Set(arr)].sort((a, b) => a - b)
}
function clampNonNeg(v) {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0
}

// ─────────────────────────────────────────────────────────────────────────────
// PURE — git command builders for the idempotent worktree lifecycle (§4.2/§4.3).
// Returned as argv-string commands so the agent prompt can run them verbatim AND a
// test can assert the exact shape (reuse-branch-not-`-b`, branch-prune, glob stem).
// All paths/branches share the `wave-<id>/` stem so one glob cleans dir + branch.
// ─────────────────────────────────────────────────────────────────────────────

// fs-safe wave id (mirror wave-status.js blobPath sanitization so dir/branch/blob agree).
export const safeWaveId = (waveId) => String(waveId).replace(/[^A-Za-z0-9._-]/g, '_')
// The worktree DIR keeps the wave-<id>/issue-<n> stem — it is a local filesystem path, NOT a
// pushed ref, so branch_name_regex push policies never see it (#848: only the BRANCH changes).
export const wtRoot = (targetRepoDir, waveId) => `${targetRepoDir}/.claude/.worktrees/wave-${safeWaveId(waveId)}`
export const wtPathFor = (targetRepoDir, waveId, n) => `${wtRoot(targetRepoDir, waveId)}/issue-${n}`

// Allowed flight-branch types — the standard prefixes a conventional branch_name_regex accepts
// (`(release|feature|fix|doc|chore)/.*`). Anything else falls back to the deterministic default.
const FLIGHT_BRANCH_TYPES = new Set(['feature', 'fix', 'doc', 'chore'])
// slug: lowercase, non-alnum → '-', collapsed, trimmed, length-capped. Empty → '' (caller defaults).
function slugify(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
}
// #848/ENG-2 — flight branches use a STANDARD prefix `<type>/<issueNum>-<waveId>-<slug>` so a
// conventional branch_name_regex push policy (`(main|(release|feature|fix|doc|chore|kahuna)/.*)`)
// ACCEPTS the push (the old `wave-<id>/issue-<n>` was rejected → the flight branch never reached
// origin → reconcile HOLD, feeding ENG-1). `type` comes from the issue's label when threadable;
// it defaults DETERMINISTICALLY to 'chore' otherwise (issue labels are not yet threaded to this
// grain — tracked as a follow-up). `slug` comes from the issue title when available and defaults
// to 'flight' so the branch ALWAYS ends `-<waveId>-<slug>`, which keeps the wave-scoped cleanup
// glob's `-<waveId>-` delimiter reliable (never a bare `-<waveId>` tail that a sibling wave-id
// prefix-matches, e.g. W-1 vs W-12).
export const issueBranchFor = (waveId, n, { type, slug } = {}) => {
  const t = FLIGHT_BRANCH_TYPES.has(String(type)) ? String(type) : 'chore'
  const s = slugify(slug) || 'flight'
  return `${t}/${n}-${safeWaveId(waveId)}-${s}`
}

// Setup (§4.2 + the §4.3 setup-sweep): for ONE issue, the idempotent create sequence.
// `branchExists` lets the caller (or test) pick the reuse path vs the create path:
//   - branch exists (resume): `git worktree add <path> <branch>` — REUSE, never -b.
//   - branch absent locally but PUSHED (`remoteExists`, #1554): `git worktree add <path> -b <branch> origin/<branch>`
//     — ADOPT the pushed branch; a fresh cut would write another history that the server refuses (non-fast-forward).
//   - branch absent everywhere (fresh): `git worktree add <path> -b <branch> origin/<kahuna>`.
// Either way a `prune` precedes so a stale registration from a crash doesn't block the add.
export function worktreeSetupCmds({ targetRepoDir, waveId, kahunaBranch, issue, branchExists, remoteExists = false }) {
  const path = wtPathFor(targetRepoDir, waveId, issue)
  const branch = issueBranchFor(waveId, issue)
  const g = `git -C ${q(targetRepoDir)}`
  const add = branchExists
    ? `${g} worktree add ${q(path)} ${q(branch)}` // reuse existing branch on resume (NEVER -b)
    : remoteExists
      ? `${g} worktree add ${q(path)} -b ${q(branch)} ${q(`origin/${branch}`)}` // adopt the pushed branch (#1554)
      : `${g} worktree add ${q(path)} -b ${q(branch)} ${q(`origin/${kahunaBranch}`)}`
  return [
    `${g} worktree prune`, // crash recovery: drop stale registrations before (re)attaching
    add,
  ]
}

// Per-merge cleanup (§4.3): the 4-point sequence for ONE just-merged issue.
// worktree remove --force → worktree prune → rm -rf → git branch -D <type>/<n>-<waveId>-<slug> (#848).
// `worktree remove` leaves the branch behind, so the explicit branch -D is load-bearing
// (pilot 1 accreted dead refs without it). Every step tolerates already-absent (idempotent).
export function cleanupMergedCmds({ targetRepoDir, waveId, issue }) {
  const path = wtPathFor(targetRepoDir, waveId, issue)
  const branch = issueBranchFor(waveId, issue)
  const g = `git -C ${q(targetRepoDir)}`
  return [
    `${g} worktree remove --force ${q(path)}`,
    `${g} worktree prune`,
    `rm -rf ${q(path)}`,
    `${g} branch -D ${q(branch)}`,
  ]
}

// Wave-terminal cleanup (§4.3): sweep the wave's REMAINING worktrees + prune + glob-delete every
// flight branch for THIS wave. Flight branches now carry a standard prefix (#848) — the wave id is
// an INFIX (`<type>/<issueNum>-<waveId>-<slug>`), not a path stem — so the branch glob keys on the
// `-<waveId>-` delimiter: `refs/heads/*/*-<waveId>-*` with FNM_PATHNAME (git's `*` never crosses `/`)
// matches exactly this wave's two-segment flight branches and NOTHING else. Verified: W-1's glob
// matches chore/846-W-1-slug + fix/847-W-1-slug but NOT chore/846-W-12-slug (sibling wave) nor a
// hand-authored feature/123-foo. The always-present `-<slug>` tail (issueBranchFor never emits a
// bare `-<waveId>` end) keeps the trailing delimiter reliable. The worktree DIR still shares the
// wave-<id> stem (local path, unaffected by push policy) so `rm -rf` of the wave root cleans it.
export function cleanupTerminalCmds({ targetRepoDir, waveId }) {
  const root = wtRoot(targetRepoDir, waveId)
  const branchGlob = `*/*-${safeWaveId(waveId)}-*` // <type>/<n>-<waveId>-<slug>; -<waveId>- delimiter scopes to this wave
  const g = `git -C ${q(targetRepoDir)}`
  return [
    // remove each remaining registered worktree under the wave root, then prune the registry
    `for wt in ${q(root)}/issue-*; do [ -e "$wt" ] && ${g} worktree remove --force "$wt" 2>/dev/null || true; done`,
    `${g} worktree prune`,
    `rm -rf ${q(root)}`,
    // delete every flight branch for this wave (worktree remove leaves branches behind).
    // SINGLE-QUOTE the refs pattern: it is a git ref-glob, NOT a shell glob — unquoted, a shell with
    // nullglob/failglob set would expand it against the cwd (→ empty/error → for-each-ref lists ALL
    // refs → branch -D nukes every local branch). safeWaveId guarantees [A-Za-z0-9._-], so the quote is safe.
    `${g} for-each-ref --format='%(refname:short)' 'refs/heads/${branchGlob}' | xargs -r ${g} branch -D`,
  ]
}

// minimal single-quote shell-quoter (paths/branches here are repo-controlled, never user input,
// but quoting keeps spaces + the for-each-ref glob honest).
function q(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`
}

// ─────────────────────────────────────────────────────────────────────────────
// AGENT PROMPTS — the I/O half (the script can't read files / run git directly, §3.3).
// Each is a string the workflow hands to agent(); the structured return is asserted by
// the workflow's schema. These are NOT exercised by the unit test (they need a live
// agent/filesystem); the test pins the pure halves above.
// ─────────────────────────────────────────────────────────────────────────────

// rehydrate: read the durable blob and return the REHYDRATE loop seed. The agent reads the
// file (cheap read-only op); the per-wave workflow seeds its loop variables from the return.
// Cold start (no file) → all issues pending. Warm start → the persisted loop core, faithfully.
// #1542: `stateRepoDir` is the clone that holds the wave's state, the plan repo in a cross-repo run (else the wave's own
// clone, the default). An earlier engine wrote the blob into the target clone instead; that file is read as a fallback
// when the plan repo has none, so a wave halted before the fix still resumes.
export function rehydratePrompt({ waveId, allIssues, targetRepo, targetRepoDir, stateRepoDir = targetRepoDir }) {
  const path = blobPath(stateRepoDir, waveId)
  const dir = statusDir(stateRepoDir)
  const legacy = stateRepoDir !== targetRepoDir ? blobPath(targetRepoDir, waveId) : null
  return [
    `You are the wave REHYDRATE node for wave ${waveId} of ${targetRepo}. Your ONLY job: read the durable`,
    `wave-status blob and return the loop seed so a cold-started run resumes exactly where it died (§3.3).`,
    `Do NOT do any other work — no git, no MCP, no implementation. This is a cheap read-only read.`,
    ``,
    `STEP 1 — read the durable blob (durable resume state lives under .claude/status/, NEVER /tmp):`,
    `  Read the file: ${path}`,
    ...(legacy
      ? [
          `  If that file does NOT exist, read ${legacy} instead, the place an earlier engine wrote it (read it only: never write there).`,
          `  (Its parent dir is ${dir}. If neither file exists, this is a COLD START.)`,
        ]
      : [`  (Its parent dir is ${dir}. If the file does NOT exist, this is a COLD START.)`]),
    ``,
    `STEP 2 — return the loop seed:`,
    `  COLD START (file absent / empty / unparseable JSON): return`,
    `    merged=[], pending=[${[...(allIssues ?? [])].map(Number).join(', ')}], reworkCount={}, reworkContext={}, idleRounds=0, groupsRun=0.`,
    `  WARM START (file parses): return its fields VERBATIM —`,
    `    merged   = the blob's "merged" array (issues already on kahuna; the loop SKIPS these),`,
    `    pending  = the blob's "pending" array (issues still to do),`,
    `    reworkCount = the blob's "reworkCount" object EXACTLY (keys are issue numbers as strings —`,
    `                  do NOT renumber or drop them; the loop Number-casts the keys itself),`,
    `    reworkContext = the blob's "reworkContext" object EXACTLY (same string keys; each value is`,
    `                  {reason, head} — copy both, do NOT summarize the reason; the rework flight needs it),`,
    `    flightMerges = the blob's "flightMerges" object EXACTLY (string issue keys, string values; {} when the blob has none),`,
    `    idleRounds  = the blob's "idleRounds" (integer, default 0),`,
    `    groupsRun   = the blob's "groupsRun" (integer, default 0).`,
    `  If a field is missing from an otherwise-valid blob, default it (merged/pending → [], reworkCount/reworkContext → {},`,
    `  idleRounds/groupsRun → 0). Any issue in [${[...(allIssues ?? [])].map(Number).join(', ')}] that is`,
    `  neither merged nor pending in the blob MUST be added to pending (never silently dropped).`,
    ``,
    `Return: merged (int[]), pending (int[]), reworkCount (object), reworkContext (object), flightMerges (object), idleRounds (int), groupsRun (int).`,
  ].join('\n')
}

// setupWorktrees: idempotent create of one worktree PER issue in the group, as a single awaited
// step before parallel() (race-safety is structural, §4.2). Reuse an existing branch on resume
// (never -b). First sweep PRIOR wave-ids' dirs + prune (crash recovery, §4.3). Returns issue→path.
// #1521: `reworkIssues` are the group's issues being re-dispatched after reconcile rejected an earlier pass. Their
// reused branch is stale against the kahuna (an earlier pass may have been squash-merged into it, which leaves
// the flight's commits out of the kahuna's history), so a PR from it conflicts. Those issues get their branch
// brought up to the kahuna's tip by a MERGE (never a rebase, reset or force-push). Empty: the prompt is unchanged.
// #1546: `reworkHeads` is issue → the head reconcile rejected (null for a `reopen`, which has none). It is the floor
// for counting the rework's OWN commits: a resumed rework whose fix is already pushed has them on its branch, so
// the post-merge head is not a no-op base for it.
// #1554: `reopenIssues` is the subset of reworkIssues that are a `reopen` (an issue that merged, then got a late finding):
// they never adopt a pushed flight branch, whose work already merged.
export function setupWorktreesPrompt({ waveId, targetRepo, targetRepoDir, kahunaBranch, group, reworkIssues = [], reworkHeads = {}, reopenIssues = [] }) {
  const reopen = (reopenIssues ?? []).map(Number)
  const root = wtRoot(targetRepoDir, waveId)
  const rework = group.filter((n) => reworkIssues.map(Number).includes(Number(n)))
  const pairs = group.map((n) => ({
    issue: n,
    path: wtPathFor(targetRepoDir, waveId, n),
    branch: issueBranchFor(waveId, n),
  }))
  return [
    `You are the wave WORKTREE-SETUP node for wave ${waveId} of ${targetRepo}. Pre-create one durable`,
    `worktree per issue in this group, IDEMPOTENTLY, then return the issue→path map. This is the SINGLE`,
    `awaited step before the parallel workers run — workers are HANDED a path, they never create one (§4.2).`,
    `Do NOT implement anything. Operate in the TARGET clone: ${targetRepoDir}.`,
    ``,
    `STEP 0A — LIVE-WAVE GUARD (#1558). Run this FIRST, before STEP 0 and before anything else: two waves must never run in this clone at`,
    `  once, and STEP 0 below deletes every other wave's worktrees. The clone has ONE lock file, ${liveWaveLockPath(targetRepoDir)}. Its first line`,
    `  is the id of the wave that holds it, and its modification time is that wave's heartbeat. Run:`,
    `    mkdir -p ${targetRepoDir}/.claude/.worktrees`,
    `    owner=$(head -n 1 ${liveWaveLockPath(targetRepoDir)} 2>/dev/null)`,
    `    find ${liveWaveLockPath(targetRepoDir)} -mmin -${LIVE_WAVE_TTL_MIN} 2>/dev/null   # prints the path only if the lock is fresher than ${LIVE_WAVE_TTL_MIN} minutes`,
    `  • The lock exists, $owner is NOT "${waveId}" (an EMPTY $owner counts: another wave may be writing the lock this very moment), AND that find`,
    `    printed the path → ANOTHER WAVE IS LIVE in this clone.`,
    `    Do NOT sweep, prune, fetch, create or remove anything, and do NOT touch the lock. Return "worktrees" as {} and list EVERY issue of this`,
    `    group [${group.join(', ')}] under "blocked" as {issue, reason}, the reason beginning exactly "live-wave: " and then naming $owner,`,
    `    the lock path, and its age in minutes (from stat -c %Y), and saying that two waves cannot share a clone: wait for that wave to`,
    `    return, or, if it is dead, remove the lock file and launch again.`,
    `  • Otherwise (no lock, the lock is this wave's own, or the find printed nothing, so its holder died without releasing it) → TAKE the lock,`,
    `    atomically, because another wave may be starting in this clone at this very moment. If the lock exists and $owner is not "${waveId}", it is`,
    `    a dead holder's (the find printed nothing, so it is stale): rm -f it first. Then run this ONE command and read its last line:`,
    `    ( set -C; printf '%s\\n' "${waveId}" > ${liveWaveLockPath(targetRepoDir)} ) 2>/dev/null; [ "$(head -n 1 ${liveWaveLockPath(targetRepoDir)} 2>/dev/null)" = "${waveId}" ] && touch ${liveWaveLockPath(targetRepoDir)} && echo held || echo LOST`,
    `    set -C (noclobber) makes the write fail when the file already exists, so of two waves racing for a free clone exactly one creates it, and`,
    `    the touch refreshes the heartbeat of a lock that is already this wave's own. "held" → go on to STEP 0. "LOST" → another wave took the`,
    `    lock first: refuse exactly as in the first bullet (do not sweep, return every issue under "blocked" with the "live-wave: " reason, $owner being`,
    `    the first line the lock holds now).`,
    ``,
    `STEP 0 — crash-recovery sweep (§4.3): prune stale registrations and remove any PRIOR wave's worktree`,
    `  dirs under ${targetRepoDir}/.claude/.worktrees/ whose stem is NOT wave-${safeWaveId(waveId)} (the`,
    `  CURRENT wave's dir is PRESERVED + re-attached, not swept). Run: git -C ${targetRepoDir} worktree prune.`,
    ``,
    `STEP 1 — per issue, create-or-reuse-or-adopt (idempotent, §4.2). First, ONCE: git -C ${targetRepoDir} fetch --prune origin`,
    `  If that fetch fails, no issue below that needs the server can be set up: treat it as the "any other exit" case for each of them.`,
    `  Then for EACH issue below, in order:`,
    ...pairs.map((p) => {
      const head =
        `  • issue #${p.issue}: branch ${p.branch}, path ${p.path}.\n` +
        `      If ${p.path} is ALREADY a registered worktree → reuse it as-is (no-op).\n` +
        `      Else if branch ${p.branch} ALREADY exists locally → git -C ${targetRepoDir} worktree add ${p.path} ${p.branch}  (REUSE the branch — NEVER -b).\n`
      // #1554 review: a reopened issue's earlier branch was merged into the kahuna, so a pushed copy of it (a
      // failed remote delete) is stale work, never to be adopted. It keeps the old fresh cut.
      if (reopen.includes(Number(p.issue))) {
        return head + `      Else (fresh) → git -C ${targetRepoDir} worktree add ${p.path} -b ${p.branch} origin/${kahunaBranch}.  (A REOPENED issue never adopts a pushed branch: its earlier work already merged.)`
      }
      return (
        head +
        `      Else ask the SERVER whether the flight branch is already pushed (#1554): git -C ${targetRepoDir} ls-remote --exit-code --heads origin refs/heads/${p.branch}\n` +
        `        exit 0 → ADOPT it: git -C ${targetRepoDir} worktree add ${p.path} -b ${p.branch} origin/${p.branch}  (an earlier run pushed work; a fresh cut would write another history and its push would be refused).\n` +
        `        exit 2 → (fresh) git -C ${targetRepoDir} worktree add ${p.path} -b ${p.branch} origin/${kahunaBranch}.\n` +
        `        any other exit (the server could not be read) → create nothing for this issue, leave it out of "worktrees", and list it under "blocked" as {issue, reason} with the error. Never guess and never cut fresh.`
      )
    }),
    ``,
    ...(rework.length
      ? [
          `STEP 2 — REWORK branches (#1521). Issues [${rework.join(', ')}] are being re-dispatched after reconcile rejected an earlier`,
          `  pass. Their branch is stale against ${kahunaBranch}: an earlier pass was squash-merged into it, and a squash leaves the`,
          `  flight's commits out of the kahuna's history, so a PR from the old branch would CONFLICT. For EACH of those issues,`,
          `  bring its branch up to the kahuna's current tip WITHOUT rewriting history:`,
          ...pairs
            .filter((p) => rework.map(Number).includes(Number(p.issue)))
            .flatMap((p) => [
              `  • issue #${p.issue}:`,
              `      git -C ${p.path} fetch -q origin ${kahunaBranch}`,
              `      git -C ${p.path} merge --no-edit origin/${kahunaBranch}`,
            ]),
          `  If a worktree has an unfinished merge (git -C <path> rev-parse -q --verify MERGE_HEAD succeeds) or uncommitted changes, do NOT`,
          `  merge and do NOT discard anything: leave it as it is and say so in "notes" (a worker will find it).`,
          `  If a merge reports conflicts: first list the conflicted files (git -C <path> diff --name-only --diff-filter=U), then`,
          `  git -C <path> merge --abort so the branch is left exactly as it was, and report those files under "conflicts" for that`,
          `  issue. NEVER rebase, reset or force-push, and never push anything. A clean merge (or "Already up to date") needs no`,
          `  more. Do not resolve a conflict yourself: the rework worker is told which files conflicted and resolves them.`,
          ``,
        ]
      : []),
    `Worktree root for this wave: ${root} (durable, gitignored — NOT /tmp). The dir + branch share the`,
    `wave-${safeWaveId(waveId)}/ stem so a later glob cleans both.`,
    ``,
    `Return: a "worktrees" object mapping each issue number (as a string key) to its ABSOLUTE worktree path,`,
    `e.g. ${JSON.stringify(Object.fromEntries(pairs.map((p) => [String(p.issue), p.path])))}.`,
    `Also "blocked" (#1554): an array of {issue, reason}, ONLY for an issue you could not set up because the server could not be read.`,
    `  The wave halts on any entry, so never put an issue there that you did set up, and never leave one out of both lists. Omit it, or [], when none.`,
    `  Also (#1558): when STEP 0A found another wave live, EVERY issue of the group goes there with a "live-wave: ..." reason, and "worktrees" is {}.`,
    ...(rework.length
      ? [
          `Also "conflicts": an object mapping the string issue number to its conflicted file list, ONLY for issues whose merge conflicted (omit it or leave it {} when none did).`,
          `Also "heads": for EACH rework issue [${rework.join(', ')}], its branch's full 40-hex HEAD after STEP 2 (git -C <path> rev-parse HEAD), whether or not the merge changed anything.`,
          `Also "own": for EACH rework issue, an integer: how many commits of the rework's OWN are already on its branch (an earlier, interrupted launch may have pushed its fix).`,
          `  Count only commits that are not a merge and not from the kahuna: git -C <path> rev-list --first-parent --no-merges --count <floor>..HEAD ^origin/${kahunaBranch},`,
          `  with the floor for each issue as follows. A merge of the kahuna into the branch is not one, and neither is a commit the kahuna already holds`,
          `  (a fast-forward merge makes HEAD the kahuna's tip), so a branch that holds only that merge counts 0.`,
          ...pairs
            .filter((p) => rework.map(Number).includes(Number(p.issue)))
            .map((p) => {
              const rejected = reworkHeads?.[Number(p.issue)] ?? reworkHeads?.[String(p.issue)]
              return `  • issue #${p.issue}: floor ${typeof rejected === 'string' && /^[0-9a-f]{7,40}$/i.test(rejected) ? rejected : `origin/${kahunaBranch}`}`
            }),
        ]
      : []),
  ].join('\n')
}

// cleanupMerged: per just-merged issue, the 4-point removal (§4.3). Keeps peak disk ≈ current group.
export function cleanupMergedPrompt({ waveId, targetRepo, targetRepoDir, issues }) {
  const blocks = issues.map((n) => ({ issue: n, cmds: cleanupMergedCmds({ targetRepoDir, waveId, issue: n }) }))
  return [
    `You are the wave CLEANUP node (per-merge) for wave ${waveId} of ${targetRepo}. Remove the worktree`,
    `AND branch for each just-merged issue so peak disk stays ≈ the current group (§4.3). IDEMPOTENT:`,
    `every step tolerates already-absent — never fail the wave on a missing worktree/branch.`,
    ``,
    `For EACH issue below, run the 4-point sequence in order (worktree remove --force → worktree prune →`,
    `rm -rf → branch -D; the branch -D is load-bearing — worktree remove leaves the branch behind):`,
    ...blocks.flatMap((b) => [`  • issue #${b.issue}:`, ...b.cmds.map((c) => `      ${c}`)]),
    ``,
    `Return: persisted=true once done; recorded = the issue numbers you cleaned; notes (any soft error).`,
  ].join('\n')
}

// cleanupTerminal: wave-terminal sweep (§4.3) — remaining worktrees + prune + glob-delete every branch.
export function cleanupTerminalPrompt({ waveId, targetRepo, targetRepoDir }) {
  const cmds = cleanupTerminalCmds({ targetRepoDir, waveId })
  return [
    `You are the wave CLEANUP node (terminal) for wave ${waveId} of ${targetRepo}. The wave has ended`,
    `(promoted or held) — reclaim disk: remove the wave's REMAINING worktrees + prune + delete every`,
    `wave-${safeWaveId(waveId)}/* branch (§4.3). IDEMPOTENT: tolerate already-absent. Operate in ${targetRepoDir}.`,
    ``,
    `Run, in order (the branch glob is load-bearing — worktree remove leaves branches behind):`,
    ...cmds.map((c) => `  ${c}`),
    ``,
    `Return: persisted=true once done; notes (any soft error — never halt on one).`,
  ].join('\n')
}
