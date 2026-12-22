// resume_rehydrate_roundtrip.mjs — #686 resumability + idempotency round-trip test.
//
// Asserts the load-bearing #686 invariant: a wave-status blob representing a MID-RUN state
// (some issues merged, some pending, a reworkCount) rehydrates to the EXACT loop seed
// {merged, pending, reworkCount, reworkContext, idleRounds, groupsRun} the per-wave Workflow needs to SKIP
// finished work — including the numeric-key round-trip (reworkCount keys are JSON-stringified
// in the blob; the loop Number-casts them, parseRehydrate returns them faithfully string-keyed).
//
// WHAT THIS PROVES (the pure, deterministic half — no live sdlc-server needed):
//   1. toBlob (the #688 serializer persistIteration writes) → JSON file → parseRehydrate (the
//      #686 read-back rehydrate() drives) reconstructs the original loop state exactly. A resumed
//      loop seeds `merged` (authoritative skip set, SEAMS invariant 3) so it does NOT redo merged
//      issues — the kill-resume AC's "already-merged issues are skipped" at the state level.
//   2. Idempotency / stability: re-applying the same rehydrated state (re-serialize → re-parse) is
//      a fixed point — byte-identical blob, identical seed. A killed-and-restarted run that
//      re-rehydrates lands on the same state, never drifting.
//   3. Robustness: a missing / empty / corrupt / partial blob degrades to a clean COLD start (all
//      issues pending, nothing merged) — a killed run resumes, it never dies on its own restart.
//   4. The idempotent worktree-setup + 3-point-cleanup git COMMANDS are correctly shaped:
//      reuse-branch-on-resume (never -b), branch -D present (worktree remove leaves it behind),
//      and dir + branch + cleanup-glob share one wave-<id> stem (§4.2/§4.3, pilot-validated).
//
// WHAT THIS DOES NOT PROVE (needs a live sdlc-server — documented, not faked):
//   The FULL live kill-resume — start a real multi-group wave, kill it mid-reconcile, restart,
//   and observe the resumed run skip already-merged issues with no duplicate merges — is an
//   INTEGRATION test. It exercises the agent()-driven side-effects (wave_record_mr / wave_close_issue
//   on merge, the rehydrate/worktree/cleanup agents actually reading files + running git, the
//   worker's status:"already-present" re-entry, the reconcile "already in kahuna → skip"). Those
//   are NOT exercised here. To run it: see the HOW-TO block at the bottom of this file.

import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { toBlob, blobPath, statusDir } from '../../skills/nextwave/wave-status.js'
import {
  parseRehydrate,
  coldStart,
  worktreeSetupCmds,
  cleanupMergedCmds,
  cleanupTerminalCmds,
  issueBranchFor,
  wtPathFor,
} from '../../skills/nextwave/resume.js'

let failures = 0
const ok = (name) => console.log(`  [PASS] ${name}`)
const bad = (name, e) => { console.log(`  [FAIL] ${name}: ${e?.message || e}`); failures++ }

console.log('test_resume_rehydrate_roundtrip')
console.log('──────────────────────────────────────────')

// The wave's full issue list — backfill safety net (an issue absent from a stale blob must still schedule).
const ALL_ISSUES = [3, 8, 12, 45, 100]

// ── Fixture: a MID-RUN loop state (the live in-memory shape persistIteration receives) ──
// merged 3 issues, 2 still pending, with a reworkCount (numeric, loop-native keys), mid-thrash.
const midRun = {
  waveId: 'W-7',
  merged: new Set([12, 3, 45]), // unsorted on purpose — toBlob sorts deterministically
  pending: new Set([8, 100]),
  reworkCount: { 8: 2, 45: 1 }, // numeric keys (loop-native)
  // #1213: #8 was sent back and is pending; #45's entry is spent (it merged) and must not survive.
  reworkContext: { 8: { reason: 'interface break: rename parse()', head: 'abc1234def' }, 45: { reason: 'old', head: null } },
  // #1544: how each merged flight landed; #8 is pending (re-opened), so its entry must not survive.
  flightMerges: { 3: 'direct_merge', 12: 'direct_squash', 8: 'direct_merge' },
  idleRounds: 1,
  groupsRun: 4,
}

const root = mkdtempSync(join(tmpdir(), 'wave-686-rt-'))
try {
  // ── 1. write the durable mid-run blob, then rehydrate it back to the loop seed ──────────
  try {
    const blob = toBlob(midRun)
    const dir = statusDir(root)
    const path = blobPath(root, midRun.waveId)
    assert.ok(path.startsWith(dir) && !path.includes('/tmp/wavemachine'), 'resume state under .claude/status/, not the tmp bus')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path, JSON.stringify(blob, null, 2))

    // rehydrate = read back + parseRehydrate (what rehydrate() returns from the agent's file read)
    const reread = JSON.parse(readFileSync(path, 'utf8'))
    const seed = parseRehydrate(reread, ALL_ISSUES)

    // the loop seeds Sets + Number-casts reworkCount keys exactly as per-wave-workflow.js does
    assert.deepEqual(seed.merged, [3, 12, 45], 'merged set reconstructed (the authoritative skip set)')
    assert.deepEqual(seed.pending, [8, 100], 'pending set reconstructed')
    assert.deepEqual(seed.reworkCount, { 8: 2, 45: 1 }, 'reworkCount round-trips (numeric ↔ JSON-string keys)')
    assert.equal(seed.idleRounds, 1, 'idleRounds round-trips (persisted for observability; the loop does not seed it, #1204)')
    assert.equal(seed.groupsRun, 4, 'groupsRun (MAX_GROUPS bound seed) restored')
    assert.deepEqual(seed.reworkContext, { 8: { reason: 'interface break: rename parse()', head: 'abc1234def' } },
      'reworkContext round-trips, and the merged issue\'s entry is dropped (#1213)')
    assert.deepEqual(seed.flightMerges, { 3: 'direct_merge', 12: 'direct_squash' },
      'flightMerges round-trips for merged flights, and a pending (re-opened) flight\'s entry is dropped (#1544)')
    assert.deepEqual(parseRehydrate({ merged: [3], pending: [] }, [3]).flightMerges, {}, 'a blob from before #1544 has none')

    // the load-bearing resume guarantee: a resumed loop SKIPS the merged issues.
    for (const m of [3, 12, 45]) assert.ok(!seed.pending.includes(m), `merged #${m} is NOT re-scheduled`)
    ok('mid-run state rehydrates to a loop seed that skips finished work (merged/pending/reworkCount/groupsRun; idleRounds round-trips but is not seeded, #1204)')

    // reworkCount keys survive as clean integers (JSON stringifies them; the loop Number-casts)
    for (const k of Object.keys(seed.reworkCount)) {
      assert.equal(typeof k, 'string')
      assert.ok(Number.isInteger(Number(k)) && Number(k) >= 0)
    }
    ok('reworkCount keys survive as clean non-negative integers (JSON-string ↔ numeric)')
  } catch (e) { bad('mid-run rehydrate', e) }

  // ── 2. idempotency / stability: re-applying the rehydrated state is a fixed point ───────
  try {
    const blob = toBlob(midRun)
    const seed = parseRehydrate(blob, ALL_ISSUES)
    // feed the rehydrated seed straight back through the serializer → re-parse: must be stable.
    const reseed = parseRehydrate(toBlob({
      waveId: 'W-7',
      merged: seed.merged,
      pending: seed.pending,
      reworkCount: seed.reworkCount,
      reworkContext: seed.reworkContext,
      flightMerges: seed.flightMerges,
      idleRounds: seed.idleRounds,
      groupsRun: seed.groupsRun,
    }), ALL_ISSUES)
    assert.deepEqual(reseed, seed, 're-rehydrating the same state is a fixed point (no drift on resume)')
    // and the blob itself is byte-identical on replay (the #688 idempotent-overwrite contract)
    assert.equal(JSON.stringify(toBlob(midRun)), JSON.stringify(blob), 'replaying same state → byte-identical blob')
    ok('rehydrate is idempotent — a killed-and-restarted run re-rehydrates to the identical state')
  } catch (e) { bad('idempotent reseed', e) }

  // ── 3. robustness: missing / empty / corrupt / partial blob → clean COLD start ──────────
  try {
    const cold = coldStart(ALL_ISSUES)
    assert.deepEqual(parseRehydrate(null, ALL_ISSUES), cold, 'no blob (cold start) → all pending, nothing merged')
    assert.deepEqual(parseRehydrate({}, ALL_ISSUES), cold, 'empty blob → all pending')
    assert.deepEqual(parseRehydrate('garbage', ALL_ISSUES), cold, 'non-object blob → cold start, never throws')
    // a partial blob (merged only) backfills pending from ALL_ISSUES minus merged (never drops an issue)
    const partial = parseRehydrate({ merged: [3, 12] }, ALL_ISSUES)
    assert.deepEqual(partial.merged, [3, 12])
    assert.deepEqual(partial.pending, [8, 45, 100], 'partial blob backfills pending from the wave issue list')
    // a blob that merged an issue NOT in ALL_ISSUES keeps it merged (still skipped) without crashing
    const extra = parseRehydrate({ merged: [3, 999], pending: [8] }, ALL_ISSUES)
    assert.ok(extra.merged.includes(999) && !extra.pending.includes(999), 'unknown merged issue stays skipped')
    // adversarial: a blob (or hallucinated agent return) with a merged issue ALSO in pending must never re-schedule it
    const overlap = parseRehydrate({ merged: [3, 12], pending: [3, 8, 100] }, ALL_ISSUES)
    assert.ok(!overlap.pending.includes(3), 'overlap: a merged issue is removed from pending (no re-do of merged work)')
    assert.ok(overlap.pending.includes(8) && overlap.pending.includes(100), 'overlap: non-merged pending preserved')
    // #1213: a hand-edited or drifted reworkContext degrades entry by entry, never throws
    const ctx = parseRehydrate({
      merged: [3],
      reworkContext: { 3: { reason: 'spent' }, 8: { reason: 'r8', head: 'not-a-sha' }, 12: { head: 'abc1234' }, x: { reason: 'nan' }, 45: 'garbage' },
    }, ALL_ISSUES).reworkContext
    assert.deepEqual(ctx, { 8: { reason: 'r8', head: null } }, 'merged/reasonless/non-numeric/non-object entries dropped; a non-SHA head is null')
    assert.deepEqual(parseRehydrate({ reworkContext: 'garbage' }, ALL_ISSUES).reworkContext, {}, 'a non-object reworkContext → {}')
    ok('a missing/empty/corrupt/partial blob degrades to a safe state — a killed run resumes, never dies on restart')
  } catch (e) { bad('robust cold start', e) }

  // ── 3b. #1567: the launch's issue list is authoritative; a stale checkpoint `pending` is dropped and reported ──
  try {
    // the reported case: issues renumbered between launches (checkpoint says #1, this launch says #2)
    const renumbered = parseRehydrate({ merged: [], pending: [1] }, [2])
    assert.deepEqual(renumbered.pending, [2], 'the old number is not scheduled; the launch\'s is')
    assert.deepEqual(renumbered.droppedPending, [1], 'and it is reported')
    // its rework state goes with it; a kept issue's stays
    const orphan = parseRehydrate({
      merged: [],
      pending: [1, 2],
      reworkCount: { 1: 2, 2: 1 },
      reworkContext: { 1: { reason: 'r1', head: null }, 2: { reason: 'r2', head: null } },
    }, [2])
    assert.deepEqual(orphan.reworkCount, { 2: 1 }, 'the dropped issue\'s rework count is gone, the kept one stays')
    assert.deepEqual(orphan.reworkContext, { 2: { reason: 'r2', head: null } }, 'and its rework context')
    assert.deepEqual(orphan.droppedPending, [1])
    // the normal case is unchanged: every pending entry is inside the launch's issues
    const normal = parseRehydrate({ merged: [3], pending: [8, 100] }, ALL_ISSUES)
    assert.deepEqual(normal.droppedPending, [], 'nothing dropped when the checkpoint agrees with the launch')
    assert.deepEqual(normal.pending, [8, 12, 45, 100], 'and pending is exactly what it was: the checkpoint plus the backfill')
    // a LANDED issue outside the launch's issues stays landed and is not reported as dropped
    const landed = parseRehydrate({ merged: [999], pending: [8] }, ALL_ISSUES)
    assert.ok(landed.merged.includes(999) && !landed.droppedPending.includes(999), 'a merged issue outside the list stays merged, never "dropped"')
    // an entry both merged and pending is the overlap case: merged wins, nothing reported
    assert.deepEqual(parseRehydrate({ merged: [999], pending: [999] }, ALL_ISSUES).droppedPending, [], 'merged beats pending: not reported')
    // duplicates and junk in the checkpoint do not duplicate or crash the report
    assert.deepEqual(parseRehydrate({ pending: [7, 1, 1, 'x'] }, [2]).droppedPending, [1, 7], 'sorted, unique, numbers only')
    // a cold start (no blob) has nothing to drop, and the field is always there
    assert.deepEqual(coldStart(ALL_ISSUES).droppedPending, [])
    assert.deepEqual(parseRehydrate(null, ALL_ISSUES).droppedPending, [])
    ok('a checkpoint pending issue outside the launch\'s issues is dropped with its rework state and reported (#1567)')
  } catch (e) { bad('stale pending dropped', e) }

  // ── 4. idempotent worktree-setup + 3-point cleanup git commands are correctly shaped ────
  try {
    const targetRepoDir = '/home/x/ccwork-testtarget'
    const waveId = 'W-7'
    const kahunaBranch = 'kahuna/W-7'

    // RESUME path: branch already exists → reuse it, NEVER -b (the §4.2 idempotency crux)
    const reuse = worktreeSetupCmds({ targetRepoDir, waveId, kahunaBranch, issue: 8, branchExists: true })
    assert.ok(reuse.some((c) => c.includes('worktree prune')), 'setup prunes stale registrations first (crash recovery)')
    const reuseAdd = reuse.find((c) => c.includes('worktree add'))
    assert.ok(!reuseAdd.includes(' -b '), 'resume reuses the existing branch — NEVER -b (would fail if branch exists)')
    assert.ok(reuseAdd.includes(issueBranchFor(waveId, 8)), 'reuse add names the existing wave branch')

    // FRESH path: branch absent → create with -b off origin/<kahuna>
    const fresh = worktreeSetupCmds({ targetRepoDir, waveId, kahunaBranch, issue: 8, branchExists: false })
    const freshAdd = fresh.find((c) => c.includes('worktree add'))
    assert.ok(freshAdd.includes(' -b '), 'fresh create uses -b')
    assert.ok(freshAdd.includes(`origin/${kahunaBranch}`), 'fresh branch is based on origin/<kahuna>')
    // #1554: branch absent locally but pushed → ADOPT origin/<flight>, never the kahuna cut
    const adopt = worktreeSetupCmds({ targetRepoDir, waveId, kahunaBranch, issue: 8, branchExists: false, remoteExists: true })
    const adoptAdd = adopt.find((c) => c.includes('worktree add'))
    assert.ok(adoptAdd.includes(' -b ') && adoptAdd.includes(`origin/${issueBranchFor(waveId, 8)}`), 'adopt: -b <flight> from origin/<flight>')
    assert.ok(!adoptAdd.includes(`origin/${kahunaBranch}`), 'adopt: never based on the kahuna')
    assert.deepEqual(worktreeSetupCmds({ targetRepoDir, waveId, kahunaBranch, issue: 8, branchExists: true, remoteExists: true }), reuse, 'a local branch wins over the remote one')
    ok('worktree setup is idempotent: reuse-branch-on-resume (never -b), adopt a pushed branch, -b off the kahuna only on fresh create')

    // per-merge cleanup = the 4-point sequence, branch -D included, correct order
    const cm = cleanupMergedCmds({ targetRepoDir, waveId, issue: 45 })
    assert.equal(cm.length, 4, '4-point cleanup')
    assert.ok(cm[0].includes('worktree remove --force'), '1: worktree remove --force')
    assert.ok(cm[1].includes('worktree prune'), '2: worktree prune')
    assert.ok(cm[2].startsWith('rm -rf'), '3: rm -rf')
    assert.ok(cm[3].includes('branch -D') && cm[3].includes(issueBranchFor(waveId, 45)),
      '4: branch -D the wave branch (worktree remove leaves the branch behind — pilot-1 dead-ref bug)')
    assert.ok(cm.some((c) => c.includes(wtPathFor(targetRepoDir, waveId, 45))), 'cleanup targets the issue worktree path')
    ok('per-merge cleanup is the 4-point §4.3 sequence with the load-bearing branch -D')

    // #848/ENG-2: flight branches use a STANDARD prefix — the wave id is an infix, and the terminal
    // branch glob keys on the -<waveId>- delimiter (`refs/heads/*/*-<waveId>-*`).
    const ct = cleanupTerminalCmds({ targetRepoDir, waveId })
    assert.ok(ct.some((c) => c.includes('worktree prune')), 'terminal prunes the registry')
    assert.ok(ct.some((c) => c.includes(`refs/heads/*/*-${waveId}-*`)), 'terminal branch glob keys on the -<waveId>- infix (#848)')
    assert.ok(ct.some((c) => c.includes('branch -D')), 'terminal deletes wave branches, not just worktrees')
    assert.ok(ct.some((c) => c.includes(`rm -rf`) && c.includes(`wave-${waveId}`)), 'the worktree DIR still shares the wave-<id> stem (local path, unaffected by push policy)')
    ok('terminal cleanup sweeps remaining worktrees + glob-deletes this wave\'s flight branches (both ends, §4.3, #848)')

    // #848: flight-branch naming — allowed standard prefix; wave-scoped, never matches a sibling wave.
    const ALLOWED = /^(feature|fix|doc|chore)\//
    const dflt = issueBranchFor(waveId, 8)
    assert.match(dflt, ALLOWED, 'default flight branch has an allowed standard prefix (feature|fix|doc|chore)/')
    assert.match(dflt, /^chore\/8-W-7-flight$/, 'default is <chore>/<n>-<waveId>-<slug> with deterministic chore/flight defaults')
    const typed = issueBranchFor(waveId, 8, { type: 'fix', slug: 'Trust Gate: review!' })
    assert.equal(typed, 'fix/8-W-7-trust-gate-review', 'type threads through; slug is sanitized (lowercase, non-alnum→-, trimmed)')
    assert.match(issueBranchFor(waveId, 8, { type: 'bogus' }), /^chore\//, 'an unknown type falls back to chore (deterministic)')
    // cleanup-glob scoping: the wave's own branches match; a SIBLING wave's + a hand-authored branch do NOT.
    const globRe = new RegExp('^refs/heads/[^/]+/[^/]*-' + waveId + '-.+$') // mirror git FNM_PATHNAME */*-<waveId>-*
    const asRef = (b) => `refs/heads/${b}`
    assert.ok(globRe.test(asRef(issueBranchFor(waveId, 8))), 'this wave\'s flight branch matches the cleanup glob')
    assert.ok(globRe.test(asRef(issueBranchFor(waveId, 45, { type: 'fix', slug: 'x' }))), 'another issue in this wave matches')
    assert.ok(!globRe.test(asRef(issueBranchFor('W-71', 8))), 'a sibling wave (W-71) does NOT match W-7\'s glob')
    assert.ok(!globRe.test('refs/heads/feature/123-foo'), 'a hand-authored feature/123-foo does NOT match')
    ok('flight-branch naming: allowed prefix, threaded type, sanitized slug; cleanup glob scopes to exactly this wave (#848)')
  } catch (e) { bad('worktree/cleanup command shape', e) }
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log('')
if (failures) { console.log(`  ${failures} assertion group(s) failed`); process.exit(1) }
console.log('  all #686 resume + idempotency round-trip checks passed')

// ─────────────────────────────────────────────────────────────────────────────────────────
// HOW TO RUN THE FULL LIVE KILL-AND-RESUME INTEGRATION TEST (requires a live sdlc-server)
// ─────────────────────────────────────────────────────────────────────────────────────────
// The pure half above proves the SERIALIZATION + idempotency contract. The end-to-end AC —
// "a killed run resumes to an identical final state with no duplicated side effects" — is an
// integration test that the unit harness CANNOT cover, because it needs the agent()-driven
// side-effects against a real sdlc-server + a real target repo. To run it manually:
//
//   1. Provision a throwaway target repo + a multi-group wave (e.g. ccwork-testtarget, 4-5 issues
//      with one cross-group dependency so the loop runs ≥2 groups).
//   2. Launch the per-wave Workflow (skills/nextwave/per-wave-workflow.js) via the SDK
//      Workflow({ scriptPath }) with { waveId, targetRepo, targetRepoDir, kahunaBranch, issues }.
//   3. KILL the process mid-reconcile of group 2 (after group 1's issues merged + persistIteration
//      wrote .claude/status/wave-<id>.json, before the wave completes). Confirm the durable blob on
//      disk shows group-1 issues in `merged`.
//   4. RESTART the same Workflow with the same input (cold start — no resumeFromRunId). rehydrate()
//      reads the blob; the loop seeds `merged` and SKIPS group 1; setupWorktrees reuses the existing
//      branches (never -b); the worker returns status:"already-present" for anything already done;
//      reconcile SKIPS branches already in kahuna.
//   5. ASSERT: the resumed run's final merged set == an uninterrupted run's; NO issue's MR is
//      recorded twice (wave_record_mr is issue-keyed/idempotent); NO branch is double-merged; the
//      target repo has no duplicate commits on kahuna.
//
// This file deliberately does NOT claim that path is automated. It is the remaining manual gate.
