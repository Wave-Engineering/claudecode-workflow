// per_wave_loop.mjs — the per-wave Workflow's loop and gate, executed (#1210).
//
// Runs the bundled Workflow through per_wave_harness.mjs and pins what a failed agent node does.
// A failed plan or reconcile agent used to throw a TypeError and kill the run with no verdict and
// no terminal disposition (paresieve Plan #5, wave P1W3: "null is not an object (evaluating
// 'rec.concerns')"). Both are now legal exits: gate SKIPPED, integrated:false, a named haltReason,
// and persist:terminal run with disposition "held".
//
// The baseline case runs the defaults end to end and must integrate. Every other case changes one
// node, so an integrated:false there was caused by that node.

import assert from 'node:assert/strict'
import { runPerWave, HARNESS_DEFAULT, DEFAULT_ARGS } from './per_wave_harness.mjs'
import { setupWorktreesPrompt } from '../../skills/nextwave/resume.js'
import { flightCiVerdict, isCiRedReason } from '../../skills/nextwave/gate.js'

let failures = 0
async function check(name, fn) {
  try {
    await fn()
    console.log(`  [PASS] ${name}`)
  } catch (e) {
    failures++
    console.log(`  [FAIL] ${name}\n         ${String(e?.message || e).split('\n').join('\n         ')}`)
  }
}

// A responder that changes only the labels in `over`; a value may be a function (to throw).
const only = (over) => (label) => {
  for (const [key, value] of Object.entries(over)) {
    const hit = key.endsWith('*') ? label.startsWith(key.slice(0, -1)) : label === key
    if (hit) return typeof value === 'function' ? value(label) : value
  }
  return HARNESS_DEFAULT
}
const terminalPrompt = (calls) => calls.filter((c) => c.label === 'persist:terminal').map((c) => c.prompt)

// A halted run: no throw, gate SKIPPED, not integrated, a named reason, and a held terminal record.
function assertHalted(run, reasonPrefix) {
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.equal(run.result.gate, 'SKIPPED')
  assert.equal(run.result.integrated, false)
  assert.ok(String(run.result.haltReason).startsWith(reasonPrefix), `haltReason was '${run.result.haltReason}'`)
  // The reason the campaign surfaces leads with the halt; a halt before dispatch adds why (#1204).
  assert.ok(String(run.result.reason).startsWith(run.result.haltReason), `reason was '${run.result.reason}'`)
  const term = terminalPrompt(run.calls)
  assert.equal(term.length, 1, 'persist:terminal runs exactly once')
  assert.ok(term[0].includes('Disposition: "held"'), 'persist:terminal records disposition held')
  assert.ok(term[0].includes(reasonPrefix), 'the held detail names the failure')
  assert.ok(!run.calls.some((c) => c.label.startsWith('gate:') || c.label === 'promote'), 'a halted wave never reaches the gate')
}

console.log('per_wave_loop (#1210)')
console.log('──────────────────────────────────────────')

// The harness's own stubs must be able to fail the way the runtime does, or every case below could
// pass on a script the runtime would kill.
for (const [what, body] of [['Date.now()', 'return Date.now()'], ['new Date()', 'return new Date()'], ['Math.random()', 'return Math.random()']]) {
  await check(`harness: ${what} throws, as in the runtime`, async () => {
    const run = await runPerWave({ source: body })
    assert.ok(run.error && run.error.message.includes(what), `expected ${what} to throw, got ${run.error ?? run.result}`)
  })
}
await check('harness: deterministic Date and Math still work', async () => {
  const run = await runPerWave({ source: "return [new Date('2026-10-24T00:00:00Z').toISOString(), Math.max(1, 2)]" })
  assert.equal(run.error, null, String(run.error))
  assert.deepEqual(run.result, ['2026-10-24T00:00:00.000Z', 2])
})

// ── #1525: the commutativity signal's ORACLE_REQUIRED is waived on a merge-train project ──────────────
const oracle = (extra) => only({ 'gate:commutativity': { signal: 'commutativity', passed: false, detail: 'probe: oracle required', verdict: 'ORACLE_REQUIRED', warnings: [], ...extra } })

await check('#1525: ORACLE_REQUIRED on a merge-train project passes the gate and promotes, and the gate says why', async () => {
  const run = await runPerWave({ responder: oracle({ merge_trains_enabled: true, pipeline_must_succeed: true }) })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.equal(run.result.gate, 'PASS')
  assert.equal(run.result.integrated, true)
  const prompt = run.calls.find((c) => c.label === 'gate:commutativity').prompt
  assert.ok(prompt.includes('merge_trains_enabled') && prompt.includes('projects/<url-encoded'), 'the agent is asked for the train facts of the TARGET repo')
})

await check('#1525: ORACLE_REQUIRED without a train (or with either fact not true) still HOLDs the wave', async () => {
  for (const facts of [{}, { merge_trains_enabled: false, pipeline_must_succeed: true }, { merge_trains_enabled: true, pipeline_must_succeed: null }]) {
    const run = await runPerWave({ responder: oracle(facts) })
    assert.equal(run.error, null, String(run.error))
    assert.notEqual(run.result.gate, 'PASS', JSON.stringify(facts))
    assert.equal(run.result.integrated, false, JSON.stringify(facts))
    assert.ok(!run.calls.some((c) => c.label === 'promote'), 'a held wave never promotes')
  }
})

await check('#1525: a WEAK verdict, or a timeout posing as ORACLE_REQUIRED, still HOLDs on a train project', async () => {
  const train = { merge_trains_enabled: true, pipeline_must_succeed: true }
  for (const extra of [{ verdict: 'WEAK' }, { warnings: ['probe timed out after 60s'] }]) {
    const run = await runPerWave({ responder: oracle({ ...train, ...extra }) })
    assert.notEqual(run.result.gate, 'PASS', JSON.stringify(extra))
    assert.equal(run.result.integrated, false)
  }
})

await check('#1537: the engine hands the wave\'s issues to the PR-open prompt; #1535: and it carries the draft rule', async () => {
  const WAVE = { waveId: 'W1', planId: 'P1', targetRepo: 'Example-Org/harness-target', targetRepoDir: '/nonexistent/harness-target', mode: 'auto' }
  const run = await runPerWave({ args: { ...WAVE, issues: [5, 3] } })
  assert.equal(run.error, null, String(run.error))
  const p = run.calls.find((c) => c.label === 'gate:open-pr').prompt.replace(/\s+/g, ' ')
  assert.match(p, /This wave's issues are #3, #5 \(all in Example-Org\/harness-target\)/)
  assert.match(p, /LEAVE IT READY/)
  assert.match(p, /0\.5\. Look first \(#1535\)/)
})

await check('baseline: the defaults run a clean wave end to end and integrate', async () => {
  const run = await runPerWave()
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.equal(run.result.gate, 'PASS')
  assert.equal(run.result.integrated, true)
  assert.deepEqual([...run.result.merged].sort(), [1, 2])
  assert.ok(terminalPrompt(run.calls)[0].includes('Disposition: "promoted"'))
})

// ── reconcile ─────────────────────────────────────────────────────────────────────────────────
await check('reconcile returns null → reconcile agent failed: agent returned no result', async () => {
  const run = await runPerWave({ responder: only({ 'merge:*': null }) })
  assertHalted(run, 'reconcile agent failed: agent returned no result')
})

await check('reconcile throws → the error text is the reason', async () => {
  const run = await runPerWave({ responder: only({ 'merge:*': () => { throw new Error("You've hit your weekly limit") } }) })
  assertHalted(run, "reconcile agent failed: You've hit your weekly limit")
})

await check('reconcile returns {} → reconcile agent failed: schema-invalid result', async () => {
  const run = await runPerWave({ responder: only({ 'merge:*': {} }) })
  assertHalted(run, 'reconcile agent failed: schema-invalid result')
})

await check('reconcile fails in round 2 → round 1 stays merged, the failed round is not recorded', async () => {
  // dispatch is absent → serialize, so each round is one issue: round 1 merges #1, round 2 fails.
  const run = await runPerWave({ responder: only({ 'merge:2': null }) })
  assertHalted(run, 'reconcile agent failed')
  assert.deepEqual(run.result.merged, [1])
  assert.deepEqual(run.result.pending, [2])
  assert.equal(run.result.groups, 1, 'the failed round is not pushed to groupsRun')
  const blob = JSON.parse(terminalPrompt(run.calls)[0].match(/\n(\{\n[\s\S]*?\n\})\n/)[1])
  assert.deepEqual(blob.merged, [1], 'the terminal blob a fresh run rehydrates from keeps round 1')
  assert.deepEqual(blob.pending, [2])
})

// ── plan ──────────────────────────────────────────────────────────────────────────────────────
await check('plan returns null → plan agent failed: agent returned no result', async () => {
  const run = await runPerWave({ responder: only({ 'plan:*': null }) })
  assertHalted(run, 'plan agent failed: agent returned no result')
})

await check('plan throws → the error text is the reason', async () => {
  const run = await runPerWave({ responder: only({ 'plan:*': () => { throw new Error('subagent refused') } }) })
  assertHalted(run, 'plan agent failed: subagent refused')
})

// The budget is not one failed call: every agent() after it throws, persist:terminal included. The
// honest outcome is the verdict and a soft-failed terminal write, and no durable hold record.
await check('budget spent at the plan → SKIPPED with the reason, terminal write soft-fails, no throw', async () => {
  const run = await runPerWave({ exhaustBudgetAt: 'plan:' })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.equal(run.result.gate, 'SKIPPED')
  assert.equal(run.result.integrated, false)
  assert.ok(String(run.result.haltReason).startsWith('plan agent failed: budget exhausted'), `haltReason was '${run.result.haltReason}'`)
  assert.ok(run.logs.some((l) => l.includes('persistTerminal soft-fail')), 'the terminal write was attempted and soft-failed')
})

await check('budget spent at the reconcile → SKIPPED with the reason, no throw', async () => {
  const run = await runPerWave({ exhaustBudgetAt: 'merge:' })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.equal(run.result.gate, 'SKIPPED')
  assert.ok(String(run.result.haltReason).startsWith('reconcile agent failed: budget exhausted'), `haltReason was '${run.result.haltReason}'`)
})

await check('plan returns {} → plan agent failed: schema-invalid result', async () => {
  const run = await runPerWave({ responder: only({ 'plan:*': {} }) })
  assertHalted(run, 'plan agent failed: schema-invalid result')
})

await check('plan says done → still the impasse halt, not a plan failure', async () => {
  const run = await runPerWave({ responder: only({ 'plan:*': { done: true, group: [] } }) })
  assertHalted(run, 'impasse')
})

// ── retries (#1204) ───────────────────────────────────────────────────────────────────────────
// paresieve Plan #5, wave P1W2: the blob after a thrash exit. A retry must dispatch, not halt on a
// counter from the previous run; the per-issue rework count and the lifetime group bound carry over.
const RETRY_ARGS = { waveId: 'P1W2', planId: 'P5', targetRepo: 'Example-Org/harness-target', targetRepoDir: '/nonexistent/harness-target', issues: [31, 33], mode: 'auto' }
const rehydrated = (over) => ({ merged: [], pending: [31, 33], reworkCount: {}, idleRounds: 0, groupsRun: 0, ...over })

await check('retry after thrash (saved idleRounds:2) → dispatches flights instead of halting', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: only({ rehydrate: rehydrated({ idleRounds: 2, reworkCount: { 31: 2 }, groupsRun: 2 }) }) })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.ok(run.calls.some((c) => c.label.startsWith('flight:#')), `no flight dispatched; labels: ${run.calls.map((c) => c.label).join(' ')}`)
  assert.equal(run.result.exitedBeforeDispatch, false)
  assert.equal(run.result.integrated, true, 'the recoverable wave integrates')
})

await check('saved reworkCount {31:3} + reconcile flags #31 → rework:#31 after exactly one group', async () => {
  const run = await runPerWave({
    args: RETRY_ARGS,
    responder: only({
      rehydrate: rehydrated({ reworkCount: { 31: 3 } }),
      'merge:*': { merged: [], needs_rework: [{ issue: 31, reason: 'interface break' }] },
    }),
  })
  assertHalted(run, 'rework:#31')
  assert.equal(run.result.haltReason, 'rework:#31')
  assert.equal(run.calls.filter((c) => c.label.startsWith('plan:')).length, 1, 'exactly one group was planned')
  assert.equal(run.result.exitedBeforeDispatch, false)
})

await check('resumed at groupsRun:24 → runaway before dispatch, and the reason says so', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: only({ rehydrate: rehydrated({ groupsRun: 24 }) }) })
  assertHalted(run, 'runaway')
  assert.equal(run.result.haltReason, 'runaway', 'halt keeps its string')
  assert.equal(run.result.loopOutcome, 'runaway', 'loopOutcome keeps its string')
  assert.equal(run.result.exitedBeforeDispatch, true)
  assert.ok(run.result.reason.includes('exited before dispatching any group this run (resumed groupsRun=24, maxGroups=24)'), run.result.reason)
  assert.ok(!run.calls.some((c) => c.label.startsWith('flight:#')))
})

await check('a reconcile failure in round 1 is NOT "before dispatch" — its flights ran', async () => {
  const run = await runPerWave({ responder: only({ 'merge:*': null }) })
  assertHalted(run, 'reconcile agent failed')
  assert.equal(run.result.exitedBeforeDispatch, false)
  assert.ok(!run.result.reason.includes('exited before dispatching'), run.result.reason)
})

await check('a plan failure in round 1 IS "before dispatch"; on a cold start the reason claims no resume', async () => {
  const run = await runPerWave({ responder: only({ 'plan:*': null }) })
  assertHalted(run, 'plan agent failed')
  assert.equal(run.result.exitedBeforeDispatch, true)
  assert.ok(run.result.reason.endsWith('exited before dispatching any group this run'), run.result.reason)
})

// The bound the per-run counter relies on: within a run, MAX_IDLE empty rounds still trip thrash,
// and every empty round still spends the lifetime groupsRun, so a stuck wave reaches runaway.
await check('a stuck retry still trips thrash in-run, and spends the lifetime groupsRun bound', async () => {
  const run = await runPerWave({
    args: RETRY_ARGS,
    responder: only({ rehydrate: rehydrated({ idleRounds: 2, groupsRun: 20 }), 'merge:*': { merged: [], needs_rework: [] } }),
  })
  assertHalted(run, 'thrash')
  assert.equal(run.result.haltReason, 'thrash')
  assert.equal(run.result.exitedBeforeDispatch, false)
  assert.equal(run.calls.filter((c) => c.label.startsWith('plan:')).length, 2, 'MAX_IDLE (2) empty rounds, counted from 0')
  const blob = JSON.parse(terminalPrompt(run.calls)[0].match(/\n(\{\n[\s\S]*?\n\})\n/)[1])
  assert.equal(blob.groupsRun, 22, 'both empty rounds are spent from the lifetime bound')
})

// runaway is checked before thrash, so the retry after that one runs out of lifetime first.
await check('the next stuck retry (resumed at groupsRun:22) halts runaway, not thrash', async () => {
  const run = await runPerWave({
    args: RETRY_ARGS,
    responder: only({ rehydrate: rehydrated({ groupsRun: 22 }), 'merge:*': { merged: [], needs_rework: [] } }),
  })
  assertHalted(run, 'runaway')
  assert.equal(run.result.haltReason, 'runaway')
  assert.equal(run.calls.filter((c) => c.label.startsWith('plan:')).length, 2, 'two rounds reach MAX_GROUPS (24)')
})

// ── rework (#1213) ────────────────────────────────────────────────────────────────────────────
// paresieve P3W3: reconcile sent a flight back with the exact fix, and the rework flight returned
// already-present on the same head, because its old commit was still on the branch and its prompt
// never carried the reason. Serialized (one issue per round): round 1 builds #31 at H1 and reconcile
// sends it back with REASON; round 2 is #31's rework flight, which returns `second`.
const H1 = '1'.repeat(40)
const H2 = '2'.repeat(40)
const REASON = 'REWORK-REASON-SENTINEL: pin the ZIP mtime to UTC'
function reworkScenario(second, merge2 = null) {
  let flights31 = 0
  return (label) => {
    if (label === 'flight:#31') return ++flights31 === 1 ? { issue: 31, status: 'implemented', head_sha: H1 } : { issue: 31, ...second }
    if (label === 'merge:1') return { merged: [], needs_rework: [{ issue: 31, reason: REASON }] }
    if (label === 'merge:2' && merge2) return merge2
    return HARNESS_DEFAULT
  }
}
const flightPrompts = (calls, n) => calls.filter((c) => c.label === `flight:#${n}`).map((c) => c.prompt)
const terminalBlob = (calls) => JSON.parse(terminalPrompt(calls)[0].match(/\n(\{\n[\s\S]*?\n\})\n/)[1])

await check('a rework dispatch carries the reason and the rejected head; the first dispatch does not', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  const [first, second] = flightPrompts(run.calls, 31)
  assert.ok(first.includes('IDEMPOTENT RESUME') && !first.includes('REWORK'), 'the first flight gets the resume check')
  assert.ok(second.includes(REASON), 'the rework flight is told the reason')
  assert.ok(second.includes(H1), 'the rework flight is told the rejected head')
  assert.ok(!second.includes('IDEMPOTENT RESUME'), 'the rework flight is not offered the already-present shortcut')
  assert.ok(second.includes('rework_not_applied'), 'the rework flight is offered rework_not_applied')
})

// ── #1539: `reopen` re-opens an issue that already merged into the kahuna ────────────────────────────
const ALL_MERGED = { merged: [31, 33], pending: [] }
const reopenArgs = (reopen) => ({ ...RETRY_ARGS, reopen })
const LATE = 'the ZIP mtime must be pinned to UTC (found by the gate review)'

await check('#1539: a merged issue re-opened by `reopen` gets one rework flight with the late-finding reason, then the wave promotes', async () => {
  const flights = []
  const run = await runPerWave({
    args: reopenArgs([{ issue: 31, reason: LATE }]),
    responder: (label, prompt) => {
      if (label === 'rehydrate') return rehydrated(ALL_MERGED)
      if (label.startsWith('flight:#')) { flights.push(label); return { issue: Number(label.slice(8)), status: 'implemented', head_sha: '9'.repeat(40) } }
      return HARNESS_DEFAULT
    },
  })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.deepEqual(flights, ['flight:#31'], 'only the re-opened issue flies')
  const p = run.calls.find((c) => c.label === 'flight:#31').prompt.replace(/\s+/g, ' ')
  assert.match(p, /REWORK \(#1539\): this issue had ALREADY MERGED into the kahuna, and a late finding re-opened it/)
  assert.ok(p.includes(LATE) && !p.includes('LATE FINDING (re-opened'), 'the finding is quoted without the internal prefix')
  assert.doesNotMatch(p, /reconcile REJECTED/, 'nothing was rejected')
  assert.doesNotMatch(p, /IDEMPOTENT RESUME/, 'a re-open is never offered the already-present shortcut')
  assert.equal(run.result.gate, 'PASS'); assert.equal(run.result.integrated, true)
  assert.deepEqual(run.result.reworkCount, { 31: 1 })
  assert.ok(run.logs.some((l) => l.startsWith('[#1539] reopen #31 (rework #1)')))
  // the worktree setup merged the kahuna into the branch (#1521) because it is a rework
  assert.ok(run.calls.some((c) => c.label.startsWith('worktrees:') && c.prompt.includes('STEP 2 — REWORK branches (#1521)')))
})

await check('#1539: the count is shared with reconcile\'s: an issue at maxRework refuses a reopen before any dispatch', async () => {
  const run = await runPerWave({ args: reopenArgs([{ issue: 31, reason: LATE }]), responder: only({ rehydrate: rehydrated({ ...ALL_MERGED, reworkCount: { 31: 3 } }) }) })
  assert.ok(run.error && /reopen #31: it has already been reworked 3 time\(s\) and maxRework is 3/.test(run.error.message), String(run.error))
  assert.ok(!run.calls.some((c) => c.label.startsWith('flight:') || c.label.startsWith('gate:')), 'nothing dispatched')
  const ok = await runPerWave({ args: { ...reopenArgs([{ issue: 31, reason: LATE }]), maxRework: 5 }, responder: only({ rehydrate: rehydrated({ ...ALL_MERGED, reworkCount: { 31: 3 } }) }) })
  assert.equal(ok.error, null, String(ok.error)); assert.deepEqual(ok.result.reworkCount, { 31: 4 }, 'a raised maxRework allows it, on the same counter')
})

for (const [what, reopen, why] of [
  ['not an array', { issue: 31, reason: 'x' }, /it must be an array/],
  ['an entry that is not an object', ['31'], /entry 0 is not an object/],
  ['null entry', [null], /entry 0 is not an object/],
  ['a non-integer issue', [{ issue: '31', reason: 'x' }], /entry 0 has no positive integer issue/],
  ['a fractional issue', [{ issue: 3.5, reason: 'x' }], /entry 0 has no positive integer issue/],
  ['an issue outside the wave', [{ issue: 99, reason: 'x' }], /#99 is not one of this wave's issues \[31, 33\]/],
  ['an empty reason', [{ issue: 31, reason: '  ' }], /entry 0 \(#31\) has no reason/],
  ['a missing reason', [{ issue: 31 }], /entry 0 \(#31\) has no reason/],
  ['a non-string reason', [{ issue: 31, reason: 7 }], /entry 0 \(#31\) has no reason/],
  ['a duplicate issue', [{ issue: 31, reason: 'a' }, { issue: 31, reason: 'b' }], /#31 is listed twice/],
]) {
  await check(`#1539: a malformed reopen (${what}) throws before any dispatch, naming the problem`, async () => {
    const run = await runPerWave({ args: reopenArgs(reopen), responder: only({ rehydrate: rehydrated(ALL_MERGED) }) })
    assert.ok(run.error && /bad reopen launch arg/.test(run.error.message) && why.test(run.error.message), String(run.error))
    assert.equal(run.calls.length, 0, `nothing ran; labels: ${run.calls.map((c) => c.label).join(' ')}`)
  })
}

await check('#1539: reopening an issue that is already re-opened (pending with a context) is a no-op; one that never merged throws', async () => {
  const again = await runPerWave({
    args: reopenArgs([{ issue: 31, reason: LATE }]),
    responder: only({ rehydrate: rehydrated({ merged: [33], pending: [31], reworkCount: { 31: 1 }, reworkContext: { 31: { reason: 'LATE FINDING (re-opened after it merged into the kahuna): ' + LATE, head: null } } }) }),
  })
  assert.equal(again.error, null, String(again.error))
  assert.deepEqual(again.result.reworkCount, { 31: 1 }, 'the count is not bumped twice')
  assert.ok(again.logs.some((l) => l.includes('[#1539] reopen #31: already re-opened by an earlier launch')))
  const never = await runPerWave({ args: reopenArgs([{ issue: 31, reason: LATE }]), responder: only({ rehydrate: rehydrated({ merged: [], pending: [31, 33] }) }) })
  assert.ok(never.error && /reopen #31: it is not merged into \S+ .* so there is nothing to re-open/.test(never.error.message), String(never.error))
  assert.equal(never.calls.filter((c) => c.label.startsWith('flight:')).length, 0)
})

await check('#1539: the re-open is persisted BEFORE the first group runs, and the planner is told about it', async () => {
  const run = await runPerWave({ args: reopenArgs([{ issue: 31, reason: LATE }]), responder: only({ rehydrate: rehydrated(ALL_MERGED) }) })
  assert.equal(run.error, null, String(run.error))
  const labels = run.calls.map((c) => c.label)
  const firstPersist = labels.findIndex((l) => l.startsWith('persist:') && l !== 'persist:terminal')
  const firstFlight = labels.findIndex((l) => l.startsWith('flight:'))
  assert.ok(firstPersist !== -1 && firstPersist < firstFlight, `a persist comes before the first flight; labels: ${labels.join(' ')}`)
  const blob = JSON.parse(run.calls[firstPersist].prompt.match(/\n(\{\n[\s\S]*?\n\})\n/)[1])
  assert.deepEqual(blob.pending, [31]); assert.deepEqual(blob.merged, [33]); assert.deepEqual(blob.reworkCount, { 31: 1 })
  assert.ok(blob.reworkContext['31'].reason.startsWith('LATE FINDING (re-opened after it merged into the kahuna): ') && blob.reworkContext['31'].head === null, JSON.stringify(blob.reworkContext))
  const plan = run.calls.find((c) => c.label.startsWith('plan:')).prompt
  assert.ok(plan.includes(JSON.stringify([{ issue: 31, reason: LATE }])), 'the planner sees the re-open in lastRework')
  const noArg = await runPerWave({ args: RETRY_ARGS, responder: only({ rehydrate: rehydrated({ merged: [], pending: [31, 33] }) }) })
  const nl = noArg.calls.map((c) => c.label)
  assert.ok(nl.findIndex((l) => l.startsWith('persist:') && l !== 'persist:terminal') > nl.findIndex((l) => l.startsWith('flight:')), 'no reopen: the first persist is after the first flight, as before')
})

await check('#1539: a relaunch WITHOUT the arg from a persisted mid-rework blob (head null) still runs the late-finding rework', async () => {
  const persisted = rehydrated({ merged: [33], pending: [31], reworkCount: { 31: 1 }, reworkContext: { 31: { reason: 'LATE FINDING (re-opened after it merged into the kahuna): ' + LATE, head: null } } })
  const flights = []
  const run = await runPerWave({
    args: RETRY_ARGS,
    responder: (label) => {
      if (label === 'rehydrate') return persisted
      if (label.startsWith('flight:#')) { flights.push(label); return { issue: 31, status: 'implemented', head_sha: '9'.repeat(40) } }
      return HARNESS_DEFAULT
    },
  })
  assert.equal(run.error, null, String(run.error))
  assert.deepEqual(flights, ['flight:#31'])
  assert.match(run.calls.find((c) => c.label === 'flight:#31').prompt.replace(/\s+/g, ' '), /REWORK \(#1539\): this issue had ALREADY MERGED/)
  assert.equal(run.result.integrated, true)
})

await check('#1539: a reopen for an issue pending with a RECONCILE rework context is not applied, and says so (not "an earlier launch")', async () => {
  const run = await runPerWave({
    args: reopenArgs([{ issue: 31, reason: LATE }]),
    responder: only({ rehydrate: rehydrated({ merged: [33], pending: [31], reworkCount: { 31: 1 }, reworkContext: { 31: { reason: 'reconcile: fix the thing', head: '1'.repeat(40) } } }) }),
  })
  assert.equal(run.error, null, String(run.error))
  const l = run.logs.find((x) => x.includes('[#1539] reopen #31: NOT applied'))
  assert.ok(l && l.includes('reconcile: fix the thing') && l.includes(LATE.slice(0, 40)) && !l.includes('earlier launch'), String(l))
  assert.deepEqual(run.result.reworkCount, { 31: 1 })
})

await check('#1539: the re-open worker prompt has no rejected-head wording', async () => {
  const run = await runPerWave({ args: reopenArgs([{ issue: 31, reason: LATE }]), responder: only({ rehydrate: rehydrated(ALL_MERGED) }) })
  const p = run.calls.find((c) => c.label === 'flight:#31').prompt.replace(/\s+/g, ' ')
  assert.doesNotMatch(p, /rejected head/); assert.match(p, /as the kahuna merge left it, with no fix on top, halts the wave/)
})

await check('#1539: no reopen arg changes nothing; `reopen: []` and `null` are the same as absent', async () => {
  for (const reopen of [undefined, [], null]) {
    const run = await runPerWave({ args: reopenArgs(reopen), responder: only({ rehydrate: rehydrated({ merged: [], pending: [31, 33] }) }) })
    assert.equal(run.error, null, String(run.error)); assert.deepEqual(run.result.reworkCount, {})
    assert.ok(!run.logs.some((l) => l.includes('[#1539]')))
  }
})

// ── #1544: how reconcile lands a flight in the kahuna: squash with the commit list, or a merge commit ───────────
await check('#1544: the default flight merge is a squash whose message lists the flight\'s commits, read from git', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  const p = run.calls.find((c) => c.label === 'merge:1').prompt.replace(/\s+/g, ' ')
  assert.ok(p.includes('pr_merge(repo=Example-Org/harness-target, number=<its PR>, expected_head_sha="<its graded head>").') && p.includes('ALSO pass squash_message to that call'), 'the pinned pr_merge is untouched and a squash_message is asked for')
  assert.ok(p.includes('"Flight commits:"') && p.includes("log --reverse --no-merges --format='%h %s' origin/kahuna/"), 'the list is read from the flight worktree\'s git log, oldest first, without the flight\'s own merges of the kahuna')
  assert.ok(p.includes("--no-merges leaves out the flight's own merges"), 'and the prompt says why')
  assert.ok(p.includes('do not write the list from memory'), 'it is not written from memory')
  assert.ok(!p.includes('merge_method="merge"') && !p.includes('ALSO pass merge_method'), 'the default never asks pr_merge for a merge commit')
  assert.ok(run.logs.some((l) => l === '[#1544] flight merge method: squash'))
  for (const same of [{ flightMergeMethod: 'squash' }, { flightMergeMethod: null }]) {
    const r = await runPerWave({ args: { ...RETRY_ARGS, ...same }, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
    assert.equal(r.calls.find((c) => c.label === 'merge:1').prompt, run.calls.find((c) => c.label === 'merge:1').prompt, `${JSON.stringify(same)} is the default`)
  }
})

await check('#1544: flightMergeMethod "merge" asks pr_merge for a merge commit, never a squash, and halts cleanly on an old server', async () => {
  const run = await runPerWave({ args: { ...RETRY_ARGS, flightMergeMethod: 'merge' }, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  const p = run.calls.find((c) => c.label === 'merge:1').prompt.replace(/\s+/g, ' ')
  assert.ok(p.includes('pr_merge(repo=Example-Org/harness-target, number=<its PR>, expected_head_sha="<its graded head>").') && p.includes('ALSO pass merge_method="merge" to that call'), 'the pinned pr_merge is untouched and merge_method merge is asked for')
  assert.ok(!p.includes('ALSO pass squash_message') && p.includes('Pass no squash_message'), 'no squash message in merge mode')
  assert.ok(p.includes('merge NOTHING') && p.includes('sdlc >= 4.3.0') && p.includes('Never fall back to a squash'), 'a server without the parameter blocks the wave, never squashes')
  assert.ok(p.includes('or the merge method cannot be used'), 'the return doc names that blocked case')
  assert.ok(run.logs.some((l) => l === '[#1544] flight merge method: merge'))
  assert.ok(!/pr_merge\((?!repo=)/.test(p) && !/pr_merge_wait(?!\()/.test(p.replace(/pr_merge_wait\(repo=/g, '')), 'no bare pr_merge call (#1517)')
})

await check('#1544: a bad flightMergeMethod throws before any dispatch, never falling back to squash', async () => {
  for (const bad of ['rebase', 'Merge', 'SQUASH', '', true, 1, ['merge'], {}]) {
    const run = await runPerWave({ args: { ...RETRY_ARGS, flightMergeMethod: bad }, responder: reworkScenario({ status: 'implemented', head_sha: H2 }) })
    assert.ok(run.error && /bad flightMergeMethod/.test(run.error.message) && /"squash".*"merge"/.test(run.error.message), `${JSON.stringify(bad)}: ${run.error}`)
    assert.equal(run.calls.length, 0, `${JSON.stringify(bad)}: nothing was dispatched`)
  }
})

// reconcile as an sdlc pr_merge that names how it landed each flight: `method` goes in each merges entry as merge_method
const mergeAs = (method) => (label, prompt) => {
  if (!label.startsWith('merge:')) return HARNESS_DEFAULT
  const heads = Object.fromEntries([...String(prompt).matchAll(/^ {3}- issue #(\d+):.*, graded head ([0-9a-f]{40})$/gm)].map((m) => [Number(m[1]), m[2]]))
  const merged = Object.keys(heads).map(Number)
  return { merged, needs_rework: [], suite_summary: 'harness: green', merges: merged.map((n) => ({ issue: n, merged: true, merge_commit_sha: 'd'.repeat(40), pinned_head_sha: heads[n], ...(method ? { merge_method: method } : {}) })) }
}

await check('#1544: a rework flight\'s squash message carries "Rework: K"; a first flight\'s does not', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  const first = run.calls.find((c) => c.label === 'merge:1').prompt
  const second = run.calls.find((c) => c.label === 'merge:2').prompt
  assert.ok(!/REWORK #/.test(first.split('\n').filter((l) => /^ {3}- issue #/.test(l)).join('\n')), 'no flight is a rework in the first round')
  assert.ok(/ {3}- issue #31: .*\(status \w+\), REWORK #1, PR #\d+, graded head [0-9a-f]{40}$/m.test(second), 'the rework flight is named as one, with its number')
  assert.ok(second.replace(/\s+/g, ' ').includes('the line "Rework: K" and a blank line'), 'and the message is told to say so')
})

await check('#1544: a flight merged as the wave was told is recorded: in the durable blob, and as one line in the promotion PR body', async () => {
  for (const [method, label, words] of [['merge', 'direct_merge', 'merge commits'], [undefined, 'direct_squash', 'squash commits']]) {
    const run = await runPerWave({ args: { ...DEFAULT_ARGS, ...(method ? { flightMergeMethod: method } : {}) }, responder: mergeAs(label) })
    assert.equal(run.error, null, String(run.error))
    assert.equal(run.result.integrated, true, `${label}: the wave integrates`)
    assert.deepEqual(terminalBlob(run.calls).flightMerges, { 1: label, 2: label }, `${label}: every flight's method is in the blob`)
    assert.ok(run.logs.some((l) => l.startsWith(`[#1544] flight #1 landed as ${label}`)))
    assert.ok(run.calls.find((c) => c.label === 'gate:open-pr').prompt.includes(`Flights landed as: ${words}`), `${label}: the promotion body line`)
  }
})

await check('#1544: a flight pr_merge landed another way than configured is not counted and halts the wave, never a fallback', async () => {
  for (const [method, got] of [['merge', 'direct_squash'], ['merge', undefined], [undefined, 'direct_merge']]) {
    const run = await runPerWave({ args: { ...DEFAULT_ARGS, ...(method ? { flightMergeMethod: method } : {}) }, responder: mergeAs(got) })
    assertHalted(run, 'pinned-merge-unproven:')
    assert.deepEqual(run.result.merged, [], `${method ?? 'squash'} vs ${got}: nothing counts as merged`)
    assert.ok(String(run.result.haltReason).includes(method ? 'not direct_merge' : 'pr_merge reported merge_method direct_merge'), String(run.result.haltReason))
  }
})

// ── #1542: in a cross-repo run the wave's STATE lives in the plan repo, never the target clone ───────────────
// The loop blob was written into the target clone and `wave-status hold-wave` ran there, where no state.json
// exists: it exited 2 and the plan repo's state kept saying `pending` after a halt.
await check('#1542: with a plan repo, the blob, rehydrate and the wave-status CLI all use the plan clone, not the target clone', async () => {
  const PLAN = '/nonexistent/plan-clone'
  const TARGET = RETRY_ARGS.targetRepoDir
  const planned = (extra = {}) => ({ ...RETRY_ARGS, planRepoDir: PLAN, ...extra })
  const run = await runPerWave({ args: planned(), responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  const calls = (pred) => run.calls.filter(pred)
  const persisted = calls((c) => c.label.startsWith('persist:'))
  assert.ok(persisted.length >= 2, 'the loop persisted state')
  for (const c of persisted) {
    assert.ok(c.prompt.includes(`${PLAN}/.claude/status/wave-P1W2.json`), `${c.label}: the blob path is under the plan clone`)
    assert.ok(!c.prompt.includes(`${TARGET}/.claude/status/`), `${c.label}: nothing is written under the target clone's .claude/status/`)
  }
  const [terminal] = terminalPrompt(run.calls)
  assert.ok(terminal, 'a terminal persist ran')
  assert.ok(/cd \/nonexistent\/plan-clone && wave-status (complete|hold-wave) P1W2/.test(terminal), 'complete/hold-wave runs in the plan clone')
  assert.ok(terminal.includes(`cd ${PLAN} && wave-status trajectory-append P1W2`), 'trajectory-append runs in the plan clone')
  assert.ok(!terminal.includes(`cd ${TARGET} &&`), 'no wave-status command runs in the target clone')
  assert.ok(terminal.includes(`git -C ${TARGET} diff --name-only`), 'the files-touched diff is still the target clone\'s: that is where the files are')
  const [rehydrate] = run.calls.filter((c) => c.label === 'rehydrate').map((c) => c.prompt)
  assert.ok(rehydrate.includes(`${PLAN}/.claude/status/wave-P1W2.json`), 'rehydrate reads the plan clone')
  assert.ok(rehydrate.includes(`read ${TARGET}/.claude/status/wave-P1W2.json instead`) && rehydrate.includes('read it only: never write there'), 'it falls back to the legacy target-clone blob, read-only')
  // not cross-repo: absent, null, empty and equal to the target clone all leave every prompt as it was
  const baseline = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  for (const same of [{ planRepoDir: null }, { planRepoDir: '' }, { planRepoDir: TARGET }]) {
    const r = await runPerWave({ args: { ...RETRY_ARGS, ...same }, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
    for (const label of ['rehydrate', 'persist:terminal']) {
      const [a] = r.calls.filter((c) => c.label === label).map((c) => c.prompt)
      const [b] = baseline.calls.filter((c) => c.label === label).map((c) => c.prompt)
      assert.equal(a, b, `planRepoDir ${JSON.stringify(same.planRepoDir)}: the ${label} prompt is unchanged`)
    }
  }
  assert.ok(!baseline.calls.find((c) => c.label === 'rehydrate').prompt.includes('instead'), 'a single-repo rehydrate has no fallback line')
})

// ── #1521: a rework branch is merged up to the kahuna first (an earlier pass was squash-merged into it) ──
const wtPrompts = (calls) => calls.filter((c) => c.label === 'worktrees:31').map((c) => c.prompt)
const withWorktreeAnswer = (inner, answerOnSecond) => {
  let n = 0
  return (label, prompt) => (label === 'worktrees:31' && ++n === 2 ? answerOnSecond : inner(label, prompt))
}

await check('#1521: the rework worktree setup merges the kahuna into the branch; the first pass does not', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  const [first, second] = wtPrompts(run.calls)
  assert.ok(first && second, 'two worktree setups ran (first pass, rework)')
  assert.ok(!first.includes('STEP 2') && !first.includes('REWORK branches') && !first.includes('conflicts'), 'the first pass setup is the pre-#1521 text')
  assert.ok(second.includes('STEP 2 — REWORK branches (#1521)'), 'the rework setup has the merge step')
  assert.ok(/git -C \S+ fetch -q origin kahuna\/\S+/.test(second) && /git -C \S+ merge --no-edit origin\/kahuna\/\S+/.test(second), 'it fetches the kahuna and merges it')
  assert.ok(second.includes('merge --abort') && second.includes('NEVER rebase, reset or force-push'), 'a conflict is aborted, history is never rewritten')
  assert.ok(!/git [^\n]*(rebase|reset --hard|push --force|push -f)\b[^\n]*$/m.test(second.replace(/NEVER rebase, reset or force-push[^\n]*/g, '')), 'no history-rewriting command is instructed')
  assert.ok(second.includes('"conflicts"'), 'the return asks for conflicts')
})

await check('#1521: a conflict the setup reports is named to the rework worker; none reported means no such text', async () => {
  const files = ['src/a.py', 'docs/b.md']
  const inner = reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] })
  const conflicted = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(inner, { worktrees: {}, conflicts: { 31: files } }) })
  const [, second] = flightPrompts(conflicted.calls, 31)
  assert.ok(second.includes('CONFLICTS in: src/a.py, docs/b.md') && second.includes('merge --no-edit origin/kahuna/'), 'the worker is told the files and to merge')
  const [firstC] = flightPrompts(conflicted.calls, 31)
  assert.ok(!firstC.includes('CONFLICTS'), 'the first dispatch is never told of a conflict')
  const clean = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(inner, { worktrees: {}, conflicts: {} }) })
  assert.ok(!flightPrompts(clean.calls, 31)[1].includes('CONFLICTS'), 'no conflicts reported: no conflict text')
  const none = await runPerWave({ args: RETRY_ARGS, responder: inner })
  assert.ok(!flightPrompts(none.calls, 31)[1].includes('CONFLICTS'), 'a setup that answers with no conflicts field: no conflict text')
})

await check('#1521: setupWorktreesPrompt with no rework issues is byte-identical to the call without the argument', async () => {
  const base = { waveId: 'W1', targetRepo: 'o/r', targetRepoDir: '/clone', kahunaBranch: 'kahuna/1-W1', group: [31, 32] }
  const plain = setupWorktreesPrompt(base)
  assert.equal(setupWorktreesPrompt({ ...base, reworkIssues: [] }), plain)
  assert.equal(setupWorktreesPrompt({ ...base, reworkIssues: [99] }), plain, 'a rework issue outside the group changes nothing')
  const one = setupWorktreesPrompt({ ...base, reworkIssues: [32] })
  assert.ok(one.includes('Issues [32]') && !one.includes('Issues [31'), 'only the rework issue gets the merge step')
  assert.ok(/issue #32:\n\s+git -C \S+ fetch/.test(one) && !/issue #31:\n\s+git -C \S+ fetch/.test(one))
})

await check('#1554: worktree setup adopts a flight branch the server already has, before it ever cuts fresh', async () => {
  const p = setupWorktreesPrompt({ waveId: 'W1', targetRepo: 'o/r', targetRepoDir: '/clone', kahunaBranch: 'kahuna/1-W1', group: [31, 32] })
  assert.ok(p.includes('git -C /clone fetch --prune origin'), 'one pruning fetch first')
  for (const n of [31, 32]) {
    const branch = `chore/${n}-W1-flight`
    const i = p.indexOf(`issue #${n}: branch ${branch}`)
    const block = p.slice(i, p.indexOf('•', i + 5) > 0 ? p.indexOf('•', i + 5) : p.indexOf('STEP', i)).replace(/\s+/g, ' ')
    const order = ['reuse it as-is', 'ALREADY exists locally', `ls-remote --exit-code --heads origin refs/heads/${branch}`, `exit 0 → ADOPT it: git -C /clone worktree add /clone/.claude/.worktrees/wave-W1/issue-${n} -b ${branch} origin/${branch}`, 'exit 2 → (fresh) git -C /clone worktree add', `-b ${branch} origin/kahuna/1-W1`, 'any other exit']
    let at = -1
    for (const part of order) { const j = block.indexOf(part, at + 1); assert.ok(j > at, `#${n}: "${part}" is there, in order`); at = j }
    assert.ok(block.includes('never cut fresh') && block.includes('list it under "blocked"'), 'an unreadable server cuts nothing and is reported as blocked')
  }
})

await check('#1554: a reopened issue never adopts a pushed branch; the prompt asks for `blocked`, and a failed fetch is the same case', async () => {
  const base = { waveId: 'W1', targetRepo: 'o/r', targetRepoDir: '/clone', kahunaBranch: 'kahuna/1-W1', group: [31, 32] }
  const p = setupWorktreesPrompt({ ...base, reworkIssues: [32], reopenIssues: [32] })
  const at31 = p.indexOf('issue #31: branch'), at32 = p.indexOf('issue #32: branch'), end = p.indexOf('STEP 2')
  assert.ok(p.slice(at31, at32).includes('ls-remote --exit-code --heads origin refs/heads/chore/31-W1-flight'), 'an ordinary issue asks the server')
  const reopened = p.slice(at32, end)
  assert.ok(!reopened.includes('ls-remote') && !reopened.includes('ADOPT'), 'a reopened issue does not adopt')
  assert.ok(reopened.includes('(fresh) → git -C /clone worktree add') && reopened.includes('A REOPENED issue never adopts'), 'it keeps the fresh cut, and says why')
  const rework = setupWorktreesPrompt({ ...base, reworkIssues: [32] }) // a rejected-head rework (not a reopen) adopts like any other
  assert.ok(rework.slice(rework.indexOf('issue #32: branch'), rework.indexOf('STEP 2')).includes('ADOPT'), 'a plain rework adopts')
  assert.ok(p.includes('If that fetch fails, no issue below that needs the server can be set up'), 'a failed fetch is handled')
  assert.ok(p.includes('list it under "blocked" as {issue, reason}') && p.includes('Also "blocked" (#1554)'), 'the unreadable-server case is the explicit blocked list')
})

await check('#1554: an issue the setup node lists under `blocked` halts the wave before any flight, naming the issue and the reason', async () => {
  const run = await runPerWave({ responder: only({ 'worktrees:*': { worktrees: {}, blocked: [{ issue: 1, reason: 'ls-remote: could not resolve host' }] } }) })
  assertHalted(run, 'worktree-setup-blocked:#1 (ls-remote: could not resolve host)')
  assert.ok(!run.calls.some((c) => c.label.startsWith('flight')), 'no flight was dispatched into a worktree that was never set up')
  assert.ok(run.logs.some((l) => l.startsWith('[#1554] worktree setup blocked')), 'logged')
  assert.ok(String(run.result.reason).includes('before dispatching any group'), `a first-group halt says nothing launched: ${run.result.reason}`)
})

// ── #1558: one live wave per clone ───────────────────────────────────────────────────────────────────
// Two waves in one clone are not a supported mode, and the setup sweep deletes every other wave's worktrees. The setup
// node's STEP 0A refuses when another wave's fresh lock is in the clone; the loop turns that into one named exit.
await check('#1558: a setup node that finds another wave live halts the wave live-wave-refused, once, before any flight', async () => {
  const reason = 'live-wave: P1W1 holds /nonexistent/harness-target/.claude/.worktrees/.live-wave (12 min old); two waves cannot share a clone'
  const run = await runPerWave({ args: { ...RETRY_ARGS, dispatch: 'fan' }, responder: only({ 'worktrees:*': { worktrees: {}, blocked: [31, 33].map((issue) => ({ issue, reason })) } }) })
  assertHalted(run, 'live-wave-refused:live-wave: P1W1 holds')
  assert.ok(!run.result.haltReason.includes('worktree-setup-blocked'), 'its own exit, not the server-unreadable one')
  assert.equal((run.result.haltReason.match(/live-wave: P1W1/g) || []).length, 1, `named once, not once per issue: ${run.result.haltReason}`)
  assert.ok(!run.calls.some((c) => c.label.startsWith('flight')), 'no flight was dispatched')
  assert.ok(String(run.result.reason).includes('before dispatching any group'), String(run.result.reason))
})

await check('#1558: the setup prompt runs the live-wave guard first, with the lock path and the freshness window; the terminal prompt releases only its own lock', async () => {
  const run = await runPerWave({ args: RETRY_ARGS })
  const setup = run.calls.find((c) => c.label.startsWith('worktrees:')).prompt
  const lock = '/nonexistent/harness-target/.claude/.worktrees/.live-wave'
  assert.ok(setup.includes('STEP 0A — LIVE-WAVE GUARD (#1558)') && setup.includes(lock), 'the guard names the lock')
  assert.ok(setup.indexOf('STEP 0A') < setup.indexOf('STEP 0 — crash-recovery sweep'), 'the guard runs before the sweep')
  assert.ok(setup.includes('-mmin -360') && setup.includes('"live-wave: "'), 'a freshness window and the reason prefix the loop reads')
  assert.ok(setup.includes('( set -C; printf \'%s\\n\' "P1W2" >') && setup.includes('echo held || echo LOST'), 'it takes the lock for this wave atomically (noclobber), and says whether it held it')
  assert.ok(setup.includes('"LOST" → another wave took the'), 'a lost race is a refusal too')
  assert.ok(setup.includes('an EMPTY $owner counts') && setup.includes('(the find printed nothing, so it is stale): rm -f it first'), 'a fresh lock with no owner yet is live, and only a stale one is removed')
  const [terminal] = terminalPrompt(run.calls)
  assert.ok(terminal.includes('STEP 0 — release the clone\'s live-wave lock (#1558)') && terminal.includes(`= "P1W2" ] && rm -f ${lock}`), 'the terminal node removes the lock only when it is this wave\'s')
  assert.ok(terminal.indexOf('STEP 0 — release') < terminal.indexOf('STEP 1 — wave-completion record'), 'and it does so first, so a later failure cannot strand the lock')
})

// ── #1567: the launch's issue list decides what runs ─────────────────────────────────────────────────
await check('#1567: a checkpoint pending issue outside the launch\'s issues is not run, is logged once, and is a concern; nothing halts', async () => {
  // issues were renumbered between launches: the checkpoint says #7 (and #31), the launch says [31, 33]
  const run = await runPerWave({ args: RETRY_ARGS, responder: only({ rehydrate: { merged: [], pending: [7, 31], reworkCount: { 7: 1 }, idleRounds: 0, groupsRun: 0 } }) })
  assert.equal(run.error, null, String(run.error))
  assert.equal(run.result.integrated, true, 'the wave runs to the end, it does not halt')
  assert.ok(!run.calls.some((c) => c.label === 'flight:#7'), 'the stale number was never dispatched')
  assert.ok(run.calls.some((c) => c.label === 'flight:#31') && run.calls.some((c) => c.label === 'flight:#33'), 'the launch\'s issues ran')
  const lines = run.logs.filter((l) => l.startsWith('[#1567]'))
  assert.equal(lines.length, 1, `one log line: ${lines.join(' | ')}`)
  assert.ok(lines[0].includes('#7') && lines[0].includes('[31, 33]') && lines[0].includes('wave-P1W2.json'), `it names the issue, the launch's list and the checkpoint: ${lines[0]}`)
  const concerns = run.result.concerns.filter((c) => String(c.concern).includes('not in this launch\'s issues'))
  assert.equal(concerns.length, 1, JSON.stringify(run.result.concerns))
  assert.equal(concerns[0].issue, 7)
  assert.equal(run.result.reworkCount[7], undefined, 'its rework count did not carry into the wave')
})

await check('#1567: a checkpoint that agrees with the launch logs nothing and records no concern', async () => {
  const run = await runPerWave({ args: RETRY_ARGS })
  assert.equal(run.error, null, String(run.error))
  assert.ok(!run.logs.some((l) => l.startsWith('[#1567]')), 'no #1567 line')
  assert.ok(!run.result.concerns.some((c) => String(c.concern).includes('not in this launch\'s issues')), 'no concern')
})

await check('#1560: a flight that returns `blocked` halts the wave by name in that round, not re-dispatched into thrash', async () => {
  const notes = 'fetched bj-increments#1, not this wave\'s project'
  const run = await runPerWave({ responder: only({ 'flight:#1': { issue: 1, status: 'blocked', head_sha: '9'.repeat(40), notes } }) })
  assertHalted(run, `flight-blocked:#1 (${notes})`)
  assert.equal(run.calls.filter((c) => c.label === 'flight:#1').length, 1, 'the blocked flight ran once, never re-dispatched')
  assert.ok(run.logs.some((l) => l.startsWith('[#1560] flight #1 returned blocked')), 'logged')
})

await check('#1554: an issue left out of `worktrees` without a `blocked` entry still gets the canonical path (a forgetful node is not a block)', async () => {
  const run = await runPerWave({ responder: only({ 'worktrees:*': { worktrees: {} } }) })
  assert.equal(run.error, null, String(run.error))
  assert.equal(run.result.integrated, true)
})

await check('#1521: a rework that returns the post-merge head (no fix applied) is a no-op, not progress', async () => {
  const M = '3'.repeat(40)
  const scenario = (head) => reworkScenario({ status: 'implemented', head_sha: head }, { merged: [31], needs_rework: [] }) // fresh counter per run
  const run = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(scenario(M), { worktrees: {}, heads: { 31: M } }) })
  assertHalted(run, 'rework-noop:#31')
  assert.ok(run.result.haltReason.includes('after the kahuna merge'), run.result.haltReason)
  // without the head reported, the same return is a new head and goes on to reconcile
  const unreported = await runPerWave({ args: RETRY_ARGS, responder: scenario(M) })
  assert.ok(!String(unreported.result.haltReason || '').startsWith('rework-noop'), 'no reported merge head: not a no-op')
  // a head past the merge head (a real fix on top of the merge) is progress
  const fixed = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(scenario(H2), { worktrees: {}, heads: { 31: M } }) })
  assert.ok(!String(fixed.result.haltReason || '').startsWith('rework-noop'), 'a head past the merge head is progress')
  assert.ok(wtPrompts(fixed.calls)[1].includes('"heads"') && wtPrompts(fixed.calls)[1].includes('MERGE_HEAD'), 'the setup prompt asks for heads and guards a dirty tree')
})

// ── #1546: a RESUMED rework whose fix is already pushed is not a no-op ───────────────────────────────
// The interrupted launch pushed the fix; the re-launch merges the kahuna (a no-op or a merge commit) and reports
// the branch head, which now IS the fix. The worker is told to return it. The post-merge head is not a base then.
await check('#1546: a resumed rework with its own commits already on the branch reaches reconcile; a do-nothing one still halts', async () => {
  const M = '3'.repeat(40)
  const scenario = () => reworkScenario({ status: 'implemented', head_sha: M }, { merged: [31], needs_rework: [] }) // fresh counter per run
  const resumed = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(scenario(), { worktrees: {}, heads: { 31: M }, own: { 31: 1 } }) })
  assert.ok(!String(resumed.result.haltReason || '').startsWith('rework-noop'), `its own commit is on the branch: ${resumed.result.haltReason}`)
  assert.ok(resumed.calls.some((c) => c.label === 'merge:2'), 'the resumed rework went on to reconcile')
  assert.ok(resumed.logs.some((l) => l.startsWith('[#1546] rework #31: its branch already carries 1 commit(s) of its own')))
  // none of its own on the branch: the same head is the merge head with nothing on top, a no-op as before
  for (const own of [{ 31: 0 }, {}, null, { 31: '1' }, { 31: -2 }, { 31: 1.5 }]) {
    const empty = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(scenario(), { worktrees: {}, heads: { 31: M }, own }) })
    assertHalted(empty, 'rework-noop:#31')
    assert.ok(empty.result.haltReason.includes('after the kahuna merge'), `own=${JSON.stringify(own)}: ${empty.result.haltReason}`)
  }
  // the rejected head is still a no-op, with or without its own commits reported
  const rejected = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(reworkScenario({ status: 'implemented', head_sha: H1 }), { worktrees: {}, heads: { 31: M }, own: { 31: 1 } }) })
  assertHalted(rejected, 'rework-noop:#31 (head 1111111 unchanged)')
})

// ── #1562: a CI-red rework whose red came from the BASE moving is fixed by the kahuna merge alone ────
// Flight CI grades #31's first head red; the setup node merges the kahuna into the branch (the head moves to M);
// the worker has nothing of its own to add and returns M. That is the fix, so it goes to flight CI and reconcile.
// A reconcile or review rejection (reworkScenario) keeps the #1521 guard: the base moving answers no finding.
const redJob = { name: 'validate', conclusion: 'failure', started_at: '2026-12-17T20:00:00Z', finished_at: '2026-12-17T20:03:00Z' }
function ciRedScenario(second) {
  let flights = 0
  let cis = 0
  return (label) => {
    if (label === 'flight:#31') return ++flights === 1 ? { issue: 31, status: 'implemented', head_sha: H1 } : { issue: 31, ...second }
    if (label === 'flight-ci:#31' && ++cis === 1) {
      return { issue: 31, pr_number: 131, head_sha: H1, head_sha_final: H1, wait: { ok: true, final_status: 'failure', run_id: 7, url: 'https://ci/r/7' }, failed_jobs: [redJob] }
    }
    return HARNESS_DEFAULT
  }
}
const M1562 = '4'.repeat(40)

await check('#1562: the reason flightCiVerdict emits for a red flight is a CI-red reason; other reasons are not', async () => {
  const ev = { issue: 31, pr_number: 131, head_sha: H1, head_sha_final: H1, wait: { ok: true, final_status: 'failure', run_id: 7 }, failed_jobs: [redJob] }
  const v = flightCiVerdict(ev, 31, H1, 'implemented', false)
  assert.equal(v.outcome, 'needs_rework')
  assert.ok(isCiRedReason(v.reason), v.reason)
  for (const other of [REASON, '', null, undefined, 42, 'LATE FINDING (re-opened after it merged into the kahuna): x', 'the CI red on head abc']) assert.equal(isCiRedReason(other), false, String(other))
})

await check('#1562: a CI-red rework whose kahuna merge moved the head, returned as implemented, goes to flight CI instead of halting', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(ciRedScenario({ status: 'implemented', head_sha: M1562 }), { worktrees: {}, heads: { 31: M1562 } }) })
  assert.ok(!String(run.result.haltReason || '').startsWith('rework-noop'), `merge head is the fix: ${run.result.haltReason}`)
  assert.equal(run.calls.filter((c) => c.label === 'flight-ci:#31').length, 2, 'the merge head was graded by flight CI')
  assert.deepEqual(run.result.reworkCount, { 31: 1 }, 'it still counts as one rework, so maxRework bounds a red that stays red')
  assert.ok(run.logs.some((l) => l.startsWith('[#1562] rework #31: CI red, and the kahuna merge moved the branch to 44444444')), 'logged')
  const [, rework] = flightPrompts(run.calls, 31)
  assert.ok(rework.includes('#1562: the kahuna merge ALREADY moved your branch') && rework.includes('return status="implemented" with your branch\'s HEAD'), 'the worker is told the merge may be the fix')
  assert.ok(rework.includes('CI red on head 11111111'), 'and the CI reason is still in the prompt')
})

await check('#1562: the guard stays for a CI red the kahuna merge did NOT move, for a decline, and for a reconcile rejection', async () => {
  // merge did not move the head: the worker returning the rejected head is a no-op as before
  const unmoved = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(ciRedScenario({ status: 'implemented', head_sha: H1 }), { worktrees: {}, heads: { 31: H1 } }) })
  assertHalted(unmoved, 'rework-noop:#31 (head 1111111 unchanged)')
  // an explicit decline or an already-present is still a no-op, even with the head moved
  for (const second of [{ status: 'already-present', head_sha: M1562 }, { status: 'rework_not_applied', head_sha: M1562, not_applied_reason: 'cannot reproduce' }]) {
    const declined = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(ciRedScenario(second), { worktrees: {}, heads: { 31: M1562 } }) })
    assertHalted(declined, 'rework-noop:#31')
  }
  // a reconcile rejection: the base moving answers no finding, so the post-merge head with no fix on top is a no-op
  const rejected = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(reworkScenario({ status: 'implemented', head_sha: M1562 }, { merged: [31], needs_rework: [] }), { worktrees: {}, heads: { 31: M1562 } }) })
  assertHalted(rejected, 'rework-noop:#31')
  assert.ok(rejected.result.haltReason.includes('after the kahuna merge'), rejected.result.haltReason)
  assert.ok(!flightPrompts(rejected.calls, 31)[1].includes('#1562'), 'a rejection rework gets no merge-fix text')
})

await check('#1562: a CI-red rework with its own commits on the branch keeps the #1546 path (no merge-fix text)', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(ciRedScenario({ status: 'implemented', head_sha: M1562 }), { worktrees: {}, heads: { 31: M1562 }, own: { 31: 1 } }) })
  assert.ok(!String(run.result.haltReason || '').startsWith('rework-noop'), String(run.result.haltReason))
  assert.ok(!flightPrompts(run.calls, 31)[1].includes('#1562'), 'own commits: the worker is not told the merge may be the fix')
})

await check('#1546: the same holds for a `reopen` rework (no rejected head to compare with)', async () => {
  const M = '4'.repeat(40)
  const respond = (own) => (label) => {
    if (label === 'rehydrate') return rehydrated(ALL_MERGED)
    if (label.startsWith('flight:#')) return { issue: 31, status: 'implemented', head_sha: M }
    if (label === 'worktrees:31') return { worktrees: {}, heads: { 31: M }, own }
    return HARNESS_DEFAULT
  }
  const resumed = await runPerWave({ args: reopenArgs([{ issue: 31, reason: LATE }]), responder: respond({ 31: 2 }) })
  assert.equal(resumed.error, null, String(resumed.error))
  assert.ok(!String(resumed.result.haltReason || '').startsWith('rework-noop'), String(resumed.result.haltReason))
  assert.equal(resumed.result.gate, 'PASS'); assert.equal(resumed.result.integrated, true)
  const empty = await runPerWave({ args: reopenArgs([{ issue: 31, reason: LATE }]), responder: respond({ 31: 0 }) })
  assertHalted(empty, 'rework-noop:#31')
})

await check('#1546: the setup prompt asks for the rework\'s own commits, floored at the rejected head (reconcile) or the kahuna (reopen)', async () => {
  const base = { waveId: 'W1', targetRepo: 'o/r', targetRepoDir: '/clone', kahunaBranch: 'kahuna/1-W1', group: [31, 32] }
  const none = setupWorktreesPrompt({ ...base, reworkIssues: [31, 32] })
  assert.ok(none.includes('Also "own"') && none.includes('rev-list --first-parent --no-merges --count <floor>..HEAD ^origin/kahuna/1-W1'), 'it asks for the count, merges and anything the kahuna already holds excluded')
  assert.ok(none.includes('fast-forward'), 'the prompt says why: a fast-forward merge makes HEAD the kahuna tip, whose commits are not the rework\'s')
  assert.ok(none.includes('issue #31: floor origin/kahuna/1-W1') && none.includes('issue #32: floor origin/kahuna/1-W1'), 'no rejected head: the kahuna is the floor')
  const mixed = setupWorktreesPrompt({ ...base, reworkIssues: [31, 32], reworkHeads: { 31: H1, 32: null } })
  assert.ok(mixed.includes(`issue #31: floor ${H1}`) && mixed.includes('issue #32: floor origin/kahuna/1-W1'), 'a rejected head is the floor for its issue only')
  const hostile = setupWorktreesPrompt({ ...base, reworkIssues: [31], reworkHeads: { 31: 'x; rm -rf /' } })
  assert.ok(!hostile.includes('rm -rf') && hostile.includes('issue #31: floor origin/kahuna/1-W1'), 'a non-SHA head never reaches the prompt')
  assert.ok(!setupWorktreesPrompt({ ...base }).includes('"own"'), 'the first pass asks nothing about it')
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  assert.ok(wtPrompts(run.calls)[1].includes(`issue #31: floor ${H1}`), 'the engine hands the head reconcile rejected')
})

await check('#1521: a malformed conflicts answer is ignored, never a throw', async () => {
  const inner = reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] })
  for (const bad of [{ worktrees: {}, conflicts: { 31: 'src/a.py' } }, { worktrees: {}, conflicts: { 31: [] } }, { worktrees: {}, conflicts: null }]) {
    const run = await runPerWave({ args: RETRY_ARGS, responder: withWorktreeAnswer(inner, bad) })
    assert.equal(run.error, null, `threw on ${JSON.stringify(bad)}: ${run.error}`)
    assert.ok(!flightPrompts(run.calls, 31)[1].includes('CONFLICTS in'), 'no conflict text from a malformed answer')
  }
})

await check('rework returns already-present on the rejected head → rework-noop:#31, never sent to reconcile', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'already-present', head_sha: H1 }) })
  assertHalted(run, 'rework-noop:#31')
  assert.ok(run.result.haltReason.includes('head 1111111 unchanged'), run.result.haltReason)
  // With the no-op the round's only flight, nothing is green to reconcile, so merge:2 is skipped (#1356).
  const merge2 = run.calls.find((c) => c.label === 'merge:2')
  assert.ok(!merge2 || !merge2.prompt.includes('issue #31'), 'the no-op is not handed to reconcile')
  assert.ok(!run.calls.some((c) => c.label === 'flight-ci:#31' && run.calls.indexOf(c) > run.calls.findIndex((x) => x.label === 'plan:2')), 'the no-op is not sent to flight CI either')
  assert.deepEqual(run.result.reworkCount, { 31: 1 }, 'the no-op dispatch does not count as a rework cycle')
  assert.equal(terminalBlob(run.calls).reworkContext['31'].reason, REASON, 'the held blob keeps the reason for the retry')
})

await check('rework returns "implemented" on the rejected head (abbreviated) → still a no-op', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'implemented', head_sha: H1.slice(0, 12) }) })
  assertHalted(run, 'rework-noop:#31 (head 1111111 unchanged)')
})

await check('rework returns already-present at a NEW head → still a no-op, and the reason does not say "unchanged"', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'already-present', head_sha: H2 }) })
  assertHalted(run, 'rework-noop:#31 (already-present at head 2222222)')
  assert.ok(!run.result.haltReason.includes('unchanged'), run.result.haltReason)
})

// Fanned out, a no-op leaves its group: the sibling still merges, and whatever reconcile claims about
// the no-op it was never given is ignored, so it neither merges nor counts as another rework cycle.
await check('fan: a no-op rework next to a sibling — the sibling merges, reconcile\'s claims about the no-op are ignored', async () => {
  let flights31 = 0
  const run = await runPerWave({
    args: { ...RETRY_ARGS, issues: [31, 33, 35], dispatch: 'fan' },
    responder: (label) => {
      if (label === 'flight:#31') return ++flights31 === 1 ? { issue: 31, status: 'implemented', head_sha: H1 } : { issue: 31, status: 'already-present', head_sha: H1 }
      if (label === 'merge:1') return { merged: [33], needs_rework: [{ issue: 31, reason: REASON }] }
      if (label === 'merge:2') return { merged: [35, 31], needs_rework: [{ issue: 31, reason: 'reconcile re-flags it anyway' }] }
      return HARNESS_DEFAULT
    },
  })
  assertHalted(run, 'rework-noop:#31')
  const merge2 = run.calls.find((c) => c.label === 'merge:2').prompt
  assert.ok(merge2.includes('issue #35') && !merge2.includes('issue #31'), 'only the sibling goes to reconcile')
  assert.deepEqual([...run.result.merged].sort((a, b) => a - b), [33, 35], 'the sibling merged; the no-op did not')
  assert.deepEqual(run.result.reworkCount, { 31: 1 }, 'the re-flag of a no-op is not another rework cycle')
  assert.ok(run.logs.some((l) => l.includes('ignoring reconcile') && l.includes('#31')), 'the ignored claim is logged')
})

await check('rework returns rework_not_applied → halts with its reason', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'rework_not_applied', not_applied_reason: 'the fix needs a schema change' }) })
  assertHalted(run, 'rework-noop:#31 (the fix needs a schema change)')
})

await check('rework returns a new head → reconciled and merged; the spent context is dropped', async () => {
  const run = await runPerWave({ args: RETRY_ARGS, responder: reworkScenario({ status: 'implemented', head_sha: H2 }, { merged: [31], needs_rework: [] }) })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.ok(run.calls.find((c) => c.label === 'merge:2').prompt.includes('issue #31'), 'the rework goes to reconcile')
  assert.equal(run.result.integrated, true)
  assert.deepEqual([...run.result.merged].sort((a, b) => a - b), [31, 33])
  assert.deepEqual(run.result.reworkCount, { 31: 1 })
  assert.deepEqual(terminalBlob(run.calls).reworkContext, {}, 'a merged issue keeps no rework context')
})

await check('a first-time flight that returns already-present still goes to reconcile (resume is unchanged)', async () => {
  const run = await runPerWave({
    responder: only({ 'flight:#1': { issue: 1, status: 'already-present', head_sha: H1 }, 'merge:1': { merged: [1], needs_rework: [] } }),
  })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.ok(run.calls.find((c) => c.label === 'merge:1').prompt.includes('issue #1'))
  assert.equal(run.result.integrated, true)
})

await check('reconcile_applied_fix is recorded in concerns and returned as reconcileAppliedFixes', async () => {
  const fix = { issue: 1, summary: 'pinned the ZIP mtime to UTC in the packer' }
  const run = await runPerWave({ responder: only({ 'merge:1': { merged: [1], needs_rework: [], reconcile_applied_fix: [fix] } }) })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.deepEqual(run.result.reconcileAppliedFixes, [fix])
  assert.ok(run.result.concerns.some((c) => c.issue === 1 && c.concern === `reconcile_applied_fix: ${fix.summary}`), JSON.stringify(run.result.concerns))
  assert.ok(run.calls.find((c) => c.label === 'merge:1').prompt.includes('reconcile_applied_fix'), 'reconcile is told to record such a fix')
})

await check('a resumed run hands the rework flight the persisted reason and head', async () => {
  const run = await runPerWave({
    args: RETRY_ARGS,
    responder: only({ rehydrate: rehydrated({ reworkCount: { 31: 1 }, reworkContext: { 31: { reason: REASON, head: H1 } } }) }),
  })
  const [first] = flightPrompts(run.calls, 31)
  assert.ok(first.includes(REASON) && first.includes(H1), 'the first flight after a resume is the rework, with its context')
  assert.ok(!flightPrompts(run.calls, 33)[0].includes('REWORK'), 'an issue with no context gets the ordinary prompt')
})

// ── the null sweep: every other dereferenced agent result ─────────────────────────────────────
// Nodes after the gate decision cannot block integration, and the flight loop's soft-fail seams
// carry on, so for those the claim is only "no throw". The gate and promote nodes must also leave
// the wave not integrated.
const MUST_NOT_INTEGRATE = ['gate:open-pr', 'gate:commutativity', 'gate:ci', 'gate:review:stage', 'gate:review', 'gate:trivy', 'promote']
const MUST_NOT_THROW = ['rehydrate', 'worktrees:*', 'flight:*', 'flight-ci:*', 'persist:*', 'cleanup:*']

for (const label of MUST_NOT_INTEGRATE) {
  await check(`${label} returns null → no throw, not integrated`, async () => {
    const run = await runPerWave({ responder: only({ [label]: null }) })
    assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
    assert.equal(run.result.integrated, false)
    assert.equal(terminalPrompt(run.calls).length, 1, 'persist:terminal still runs')
    assert.ok(terminalPrompt(run.calls)[0].includes('Disposition: "held"'))
  })
}

for (const label of MUST_NOT_THROW) {
  await check(`${label} returns null → no throw, and the run still ends with a verdict`, async () => {
    const run = await runPerWave({ responder: only({ [label]: null }) })
    assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
    assert.ok(['PASS', 'HOLD', 'SKIPPED'].includes(run.result.gate), `gate was '${run.result.gate}'`)
  })
}

// ── flight CI (#1356, triage #39) ─────────────────────────────────────────────────────────────
const BUDGET_ARGS_BASE = { waveId: 'W1', planId: 'P1', targetRepo: 'Example-Org/harness-target', targetRepoDir: '/nonexistent/harness-target', issues: [1, 2], mode: 'auto' }
// Wave-Engineering/mattermost-crew#72 merged into its kahuna with every check-run failed: reconcile
// opened and merged flight PRs with no CI condition. Each flight is now graded on its own head first.
const FAN_ARGS = { ...BUDGET_ARGS_BASE, dispatch: 'fan' }
const ranJob = { name: 'unit', conclusion: 'failure', started_at: '2026-10-25T04:30:00Z', finished_at: '2026-10-25T04:33:00Z' }
const defaultHead = (n) => n.toString(16).padStart(40, 'e') // the head the harness's default flight returns
const ciFor = (n, over) => ({ issue: n, pr_number: 100 + n, head_sha: defaultHead(n), head_sha_final: defaultHead(n), ...over })

await check('flight CI: a code-red flight is never handed to reconcile, and is re-opened with the CI reason', async () => {
  let ci2 = 0
  let flights2 = 0
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: (label) => {
      if (label === 'flight-ci:#2' && ++ci2 === 1) return ciFor(2, { wait: { ok: true, final_status: 'failure', run_id: 7, url: 'https://ci/r/7' }, failed_jobs: [ranJob] })
      // the rework flight commits its fix, so it returns a new head (the default CI then grades it green)
      if (label === 'flight:#2' && ++flights2 === 2) return { issue: 2, status: 'implemented', head_sha: H2 }
      return HARNESS_DEFAULT
    },
  })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  const merge1 = run.calls.find((c) => c.label === 'merge:1').prompt
  assert.ok(merge1.includes('issue #1') && !merge1.includes('issue #2'), 'only the green flight goes to reconcile')
  assert.ok(merge1.includes(`PR #101, graded head ${defaultHead(1)}`), 'reconcile is told the PR and the graded head')
  assert.ok(run.calls.find((c) => c.label === 'merge:2').prompt.includes(`graded head ${H2}`), 'the reworked flight is reconciled on its new head')
  const [, rework2] = flightPrompts(run.calls, 2)
  assert.ok(rework2 && rework2.includes('CI red on head eeeeeeee: failed jobs unit (https://ci/r/7)'), 'the rework flight is told the CI reason')
  assert.deepEqual(run.result.reworkCount, { 2: 1 })
  assert.equal(run.result.integrated, true, 'the reworked flight goes green next round and the wave integrates')
})

await check('flight CI: a blocked flight halts flight-ci-blocked after the green one merges', async () => {
  const billing = { ...ranJob, started_at: '2026-10-25T04:39:44Z', finished_at: '2026-10-25T04:39:44Z' }
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: only({ 'flight-ci:#2': ciFor(2, { wait: { ok: true, final_status: 'failure' }, failed_jobs: [billing, billing, billing] }) }),
  })
  assertHalted(run, 'flight-ci-blocked:')
  assert.ok(run.result.haltReason.includes('#2 (CI could not grade head eeeeeeee: failed jobs never ran'), run.result.haltReason)
  assert.deepEqual(run.result.merged, [1], 'the green flight merged')
  assert.deepEqual(run.result.pending, [2], 'the blocked flight is still pending')
  assert.deepEqual(terminalBlob(run.calls).merged, [1], 'and the merge was persisted before the halt')
  assert.deepEqual(run.result.reworkCount, {}, 'a blocked flight is not a rework cycle')
})

await check('loop: a flight whose CI never started halts flight-ci-blocked naming "no run for head" (#1357)', async () => {
  const probe = { status: 'no_checks_yet', blocker: 'conflicts', mergeable_state: 'CONFLICTING/DIRTY' }
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: only({ 'flight-ci:#2': ciFor(2, { wait: {}, probe }) }),
  })
  assertHalted(run, 'flight-ci-blocked:#2')
  assert.ok(run.result.haltReason.includes(`no run for head ${'2'.padStart(40, 'e')}; mergeable=CONFLICTING/DIRTY; blocker=conflicts`), run.result.haltReason)
  assert.deepEqual(run.result.merged, [1], 'the green flight still merges')
  assert.deepEqual(run.result.reworkCount, {}, 'a flight CI never graded is not a rework cycle')
})

await check('flight CI: reconcile\'s claim to merge a flight it was not handed is ignored', async () => {
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: only({
      'flight-ci:#2': ciFor(2, { wait: { ok: false, error: 'No CI run found' } }),
      'merge:1': { merged: [1, 2], needs_rework: [] },
    }),
  })
  assertHalted(run, 'flight-ci-blocked:#2')
  assert.deepEqual(run.result.merged, [1])
  assert.deepEqual(run.result.pending, [2])
  assert.ok(run.logs.some((l) => l.includes('ignoring reconcile') && l.includes('#2')), 'the ignored claim is logged')
})

await check('flight CI: a resumed already-present flight already in the kahuna counts as merged without reconcile', async () => {
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: only({
      'flight:#2': { issue: 2, status: 'already-present', head_sha: defaultHead(2) },
      'flight-ci:#2': { issue: 2, already_integrated: true, integrated_head: defaultHead(2), integrated_exit: 0 },
    }),
  })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  const merge1 = run.calls.find((c) => c.label === 'merge:1').prompt
  assert.ok(merge1.includes('issue #1') && !merge1.includes('issue #2'), 'the integrated flight is not sent to reconcile')
  assert.deepEqual([...run.result.merged].sort(), [1, 2], 'it is counted as merged')
  assert.equal(run.result.integrated, true, 'and the wave integrates')
  assert.ok(run.logs.some((l) => l.includes('flight #2 is already in')), 'the resume is logged')
})

await check('flight CI: a resumed rework flight already in the kahuna at its new head counts as merged', async () => {
  let ci2 = 0
  let flights2 = 0
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: (label) => {
      if (label === 'flight-ci:#2' && ++ci2 === 1) return ciFor(2, { wait: { ok: true, final_status: 'failure', run_id: 7 }, failed_jobs: [ranJob] })
      if (label === 'flight:#2' && ++flights2 === 2) return { issue: 2, status: 'implemented', head_sha: H2 }
      if (label === 'flight-ci:#2') return { issue: 2, already_integrated: true, integrated_head: H2, integrated_exit: 0 }
      return HARNESS_DEFAULT
    },
  })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.ok(!run.calls.some((c) => c.label === 'merge:2'), 'nothing left to reconcile in round 2')
  assert.deepEqual([...run.result.merged].sort(), [1, 2])
  assert.equal(run.result.integrated, true)
})

await check('flight CI: an implemented flight whose head is already in the kahuna is blocked, not merged', async () => {
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: only({ 'flight-ci:#2': { issue: 2, already_integrated: true, integrated_head: defaultHead(2), integrated_exit: 0 } }),
  })
  assertHalted(run, 'flight-ci-blocked:#2')
  assert.ok(run.result.haltReason.includes('committed nothing new'), run.result.haltReason)
  assert.deepEqual(run.result.merged, [1])
})

await check('flight CI: a group with no green flight skips reconcile', async () => {
  const run = await runPerWave({ responder: only({ 'flight-ci:#1': null }) })
  assertHalted(run, 'flight-ci-blocked:#1 (no CI evidence for #1)')
  assert.ok(!run.calls.some((c) => c.label.startsWith('merge:')), 'no reconcile ran')
})

await check('reconcile prompt: pr_merge carries expected_head_sha, and reconcile opens no PRs', async () => {
  const run = await runPerWave()
  const p = run.calls.find((c) => c.label === 'merge:1').prompt
  assert.ok(p.includes('pr_merge(repo=Example-Org/harness-target, number=<its PR>, expected_head_sha="<its graded head>")'), p)
  assert.ok(!/pr_merge\((?!repo=)/.test(p), '#1517: no pr_merge call in the reconcile prompt without the wave repo')
  assert.ok(!p.includes('pr_create'), 'reconcile never opens a PR')
  assert.ok(p.includes('Merge ONLY the PRs listed above'), p)
  assert.ok(/for ANY reason \(ok=false: head_moved on GitLab, gh_pr_merge_failed on GitHub/.test(p), 'any non-ok pinned merge is a refusal, not only head_moved')
  assert.ok(p.includes('Never retry it without expected_head_sha'), p)
  assert.ok(p.includes('A flight is merged ONLY when pr_merge reports it merged'), 'ok=true without a merge is not a merge')
})

// ── the gate binds promote and the scan to the graded head (#1356, triage #6 and #25) ────────
await check('promote: the prompt passes expected_head_sha = the CI-graded head', async () => {
  const run = await runPerWave()
  assert.equal(run.result.integrated, true)
  const p = run.calls.find((c) => c.label === 'promote').prompt
  assert.ok(p.includes(`expected_head_sha="${'a'.repeat(40)}"`), p)
})

await check('gate HOLDs when gate:trivy kahuna_sha differs from gate:ci head_sha', async () => {
  const older = 'c'.repeat(40)
  const run = await runPerWave({
    responder: only({ 'gate:trivy': { signal: 'trivy', passed: true, found: 1, ingested: 1, unscanned: [], declared: false, scanned_sha: older, kahuna_sha: older } }),
  })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.equal(run.result.gate, 'HOLD')
  assert.equal(run.result.integrated, false)
  const trivy = run.result.failing.find((s) => s.signal === 'trivy')
  assert.ok(trivy && /SCAN NOT OF THE GRADED HEAD/.test(trivy.detail), JSON.stringify(run.result.failing))
  assert.ok(!run.calls.some((c) => c.label === 'promote'), 'a HOLD never promotes')
})

// ── #1356 review: a pinned merge counts only on pr_merge's echo of the pin (mocked v5.2.0 / older) ──
const MC = 'c'.repeat(40) // the merge commit the promote node reports
for (const [what, promo, why] of [
  ['an old server (no pinned_head_sha)', { promoted: true, merged: true, mr_ref: '#99', merge_commit_sha: MC }, /pr_merge returned no pinned_head_sha/],
  ['a pin echo that is not the graded head', { promoted: true, merged: true, mr_ref: '#99', merge_commit_sha: MC, pinned_head_sha: 'e'.repeat(40) }, /pr_merge pinned eeeeeeee, not the graded head/],
  // m2: the node's poll says it landed, but pr_merge's own merged is not reported, so the echo is unpaired.
  ['a right echo with no pr_merge merged:true', { promoted: true, mr_ref: '#99', merge_commit_sha: MC, pinned_head_sha: 'a'.repeat(40) }, /pr_merge did not report merged:true/],
]) {
  await check(`promote: ${what} → landed-unproven, not "did not land"`, async () => {
    const run = await runPerWave({ responder: only({ promote: promo }) })
    assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
    assert.equal(run.result.gate, 'PASS')
    assert.equal(run.result.integrated, false)
    assert.equal(run.result.landedUnproven, true)
    assert.equal(run.result.merge_commit_sha, MC)
    assert.match(run.result.reason, new RegExp(`^landed-unproven: merged on \\S+ as ${MC}; pin not proven against graded head aaaaaaaa`))
    assert.match(run.result.reason, why)
    assert.match(run.result.reason, /— verify or revert$/)
    const terminal = run.calls.find((c) => c.label.startsWith('persist:') && c.prompt.includes('TERMINAL'))
    assert.ok(terminal && terminal.prompt.includes('landed-unproven: merged on'), 'the durable record says it landed')
    assert.ok(!terminal.prompt.includes('promotion did not land'), 'never "did not land" for a merge that landed')
  })
}

// ── #1529: a merge-train promotion that waited and read MERGED at the graded head lands cleanly ──
const TRAIN = { promoted: true, merged: false, enrolled: true, mr_ref: '#99', merge_commit_sha: MC, wait_merge_commit_sha: MC, pinned_head_sha: 'a'.repeat(40), final_state: 'MERGED', final_head_sha: 'a'.repeat(40) }

await check('#1529: an enrolled train promotion with the evidence promotes, with no landed-unproven', async () => {
  const run = await runPerWave({ args: { ...BUDGET_ARGS_BASE, ciWaitSec: 1800 }, responder: only({ promote: TRAIN }) })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.equal(run.result.gate, 'PASS')
  assert.equal(run.result.integrated, true)
  assert.equal(run.result.promoted, true)
  assert.equal(run.result.landedUnproven, undefined)
  assert.equal(run.result.merge_commit_sha, MC)
  assert.match(run.calls.find((c) => c.label === 'promote').prompt.replace(/\s+/g, ' '), /timeout_sec=1800,/)
})

for (const [what, patch] of [['no final_head_sha', { final_head_sha: undefined }], ['a final head that is not the graded head', { final_head_sha: 'e'.repeat(40) }], ['a state that is not MERGED', { final_state: 'OPEN' }], ['no enrolled', { enrolled: undefined }], ['no wait_merge_commit_sha (#1531)', { wait_merge_commit_sha: undefined }], ['a wait merge commit that differs (#1531)', { wait_merge_commit_sha: 'd'.repeat(40) }]]) {
  await check(`#1529: a train promotion with ${what} is still landed-unproven`, async () => {
    const run = await runPerWave({ responder: only({ promote: { ...TRAIN, ...patch } }) })
    assert.equal(run.error, null, String(run.error))
    assert.equal(run.result.integrated, false)
    assert.equal(run.result.landedUnproven, true)
    assert.match(run.result.reason, /^landed-unproven: merged on \S+ as /)
  })
}

await check('promote that did not merge → "did not land", not landed-unproven', async () => {
  const run = await runPerWave({ responder: only({ promote: { promoted: false, notes: 'head_moved' } }) })
  assert.equal(run.result.landedUnproven, undefined)
  assert.match(run.result.reason, /^promotion did not land: head_moved/)
})

await check('reconcile on an old server (merges without pinned_head_sha) → pinned-merge-unproven, nothing merged', async () => {
  const proof = (issue) => ({ issue, merged: true, merge_commit_sha: 'd'.repeat(40) })
  const run = await runPerWave({
    responder: only({ 'merge:1': { merged: [1, 2], merges: [proof(1), proof(2)], needs_rework: [] } }),
  })
  assertHalted(run, 'pinned-merge-unproven:#1 (pr_merge returned no pinned_head_sha')
  assert.deepEqual(run.result.merged, [], 'no unproven flight is counted merged')
  assert.deepEqual([...run.result.pending].sort(), [1, 2], 'both stay pending')
})

await check('an unproven merge beside a blocked flight leads the halt; the other reason is kept', async () => {
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: only({
      'flight-ci:#2': ciFor(2, { wait: { ok: false, error: 'No CI run found' } }),
      'merge:1': { merged: [1], merges: [{ issue: 1, merged: true, merge_commit_sha: 'd'.repeat(40) }], needs_rework: [] },
    }),
  })
  assertHalted(run, 'pinned-merge-unproven:#1 (')
  assert.match(run.result.haltReason, /; also: flight-ci-blocked:#2 \(/)
})

await check('an undone merge in needs_rework is not counted merged, even with a valid proof', async () => {
  const run = await runPerWave({
    args: FAN_ARGS,
    responder: (label, prompt) => {
      if (label === 'merge:1') {
        const head = (n) => prompt.match(new RegExp(`issue #${n}:.*, graded head ([0-9a-f]{40})$`, 'm'))[1]
        const proof = (n) => ({ issue: n, merged: true, merge_commit_sha: 'd'.repeat(40), pinned_head_sha: head(n) })
        return { merged: [2], merges: [proof(1), proof(2)], needs_rework: [{ issue: 1, reason: 'interface break' }] }
      }
      return HARNESS_DEFAULT
    },
  })
  const g1 = run.result.groupsRun[0]
  assert.deepEqual(g1.merged, [2], 'only #2 merged in group 1')
  assert.deepEqual(g1.needs_rework.map((r) => r.issue), [1])
  const firstCleanup = run.calls.find((c) => c.label.startsWith('cleanup:'))
  assert.ok(firstCleanup, 'round 1 cleans up its merged flight')
  assert.deepEqual(firstCleanup.label.slice('cleanup:'.length).split(','), ['2'], 'the reworked flight #1 is not cleaned up in round 1')
})

await check('a passing trivy signal labelled "dependency-scan" is still bound (its label is forced)', async () => {
  const older = 'c'.repeat(40)
  const run = await runPerWave({
    responder: only({ 'gate:trivy': { signal: 'dependency-scan', passed: true, found: 1, ingested: 1, unscanned: [], declared: false, scanned_sha: older, kahuna_sha: older } }),
  })
  assert.equal(run.result.gate, 'HOLD')
  assert.ok(run.result.failing.some((s) => s.signal === 'trivy' && /SCAN NOT OF THE GRADED HEAD/.test(s.detail)), JSON.stringify(run.result.failing))
})

// ── CI wait budget (#1302) ────────────────────────────────────────────────────────────────────
// The budget reaches the live gate:ci prompt; a rejected one falls back to 420 and says so.
const ciPrompt = (run) => run.calls.find((c) => c.label === 'gate:ci').prompt
const budgetLog = (run) => run.logs.filter((l) => l.startsWith('[#1302]'))
const BUDGET_ARGS = { waveId: 'W1', planId: 'P1', targetRepo: 'Example-Org/harness-target', targetRepoDir: '/nonexistent/harness-target', issues: [1, 2], mode: 'auto' }

await check('ciWaitSec 1800 → the gate:ci prompt waits 1800s, nothing logged', async () => {
  const run = await runPerWave({ args: { ...BUDGET_ARGS, ciWaitSec: 1800 } })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  assert.match(ciPrompt(run), /timeout_sec=1800 \+ poll_interval_sec=15/)
  assert.deepEqual(budgetLog(run), [])
})

await check('#1527: ciWaitSec reaches the full-pipeline prompt, which waits that long; without fullPipeline there is no such call', async () => {
  const FP = { jobs: ['unit', 'integration'], trigger: 'push to kahuna' }
  const withFp = await runPerWave({ args: { ...BUDGET_ARGS, ciWaitSec: 2400, fullPipeline: FP } })
  const call = withFp.calls.find((c) => c.label === 'gate:full-pipeline')
  assert.ok(call, 'the full-pipeline agent ran')
  assert.match(call.prompt.replace(/\s+/g, ' '), /3b\. WAIT for runs still in progress \(#1527\), for at most 2400 seconds/)
  const dflt = await runPerWave({ args: { ...BUDGET_ARGS, fullPipeline: FP } })
  assert.match(dflt.calls.find((c) => c.label === 'gate:full-pipeline').prompt.replace(/\s+/g, ' '), /at most 420 seconds/)
  const none = await runPerWave({ args: { ...BUDGET_ARGS, ciWaitSec: 2400 } })
  assert.ok(!none.calls.some((c) => c.label === 'gate:full-pipeline'), 'no fullPipeline arg: no full-pipeline agent')
})

await check('no ciWaitSec → the gate:ci prompt waits 420s, nothing logged', async () => {
  const run = await runPerWave({ args: BUDGET_ARGS })
  assert.match(ciPrompt(run), /timeout_sec=420 \+ poll_interval_sec=15/)
  assert.deepEqual(budgetLog(run), [])
})

for (const bad of ['1800 s', '1800', 99999, 30]) {
  await check(`ciWaitSec ${JSON.stringify(bad)} → falls back to 420 and logs why`, async () => {
    const run = await runPerWave({ args: { ...BUDGET_ARGS, ciWaitSec: bad } })
    assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
    assert.match(ciPrompt(run), /timeout_sec=420 \+ poll_interval_sec=15/)
    const logged = budgetLog(run)
    assert.equal(logged.length, 1, `expected one [#1302] log line, got ${JSON.stringify(run.logs)}`)
    assert.ok(logged[0].includes(`ciWaitSec=${JSON.stringify(bad)}`), logged[0])
    assert.ok(logged[0].includes('CI wait budget'), 'the log points at the line to fix')
  })
}

// The one deliberate throw: a wave whose integration branch could not be established refuses to run
// before anything writes, rather than fail later and less clearly (#1052).
await check('kahuna-bootstrap returns null → refuses loudly before any write', async () => {
  const run = await runPerWave({ responder: only({ 'kahuna-bootstrap:*': null }) })
  assert.ok(run.error && /could not establish the wave's integration branch/.test(run.error.message), `error was: ${run.error}`)
  assert.ok(!run.calls.some((c) => /^(plan|flight|merge|persist|gate):/.test(c.label)), 'nothing ran after the bootstrap')
})

// ── #1510: trust required CI for the full suite; drop the redundant local runs ──────────────────
// The launcher says CI is authoritative (`ciAuthoritative: true`); the engine never guesses. Every
// prompt is byte-for-byte what it was before unless that is strictly `true`.
const promptOf = (run, prefix) => run.calls.find((c) => c.label.startsWith(prefix))?.prompt ?? ''
const flat = (s) => String(s).split(/\s+/).join(' ')
const FULL_GATE_LINE = '3. Run the project gate in your worktree (./scripts/ci/validate.sh + the test suite).'
const FULL_SUITE_LINE = 'BEFORE merging, then the FULL suite.'
const BOOTSTRAP_LINE = 'This push publishes no new code. Do not run the test suite or validate before it'
const authoritative = { ...DEFAULT_ARGS, ciAuthoritative: true }

await check('ci authoritative: the worker prompt runs targeted tests only, with a stated fallback', async () => {
  const run = await runPerWave({ args: authoritative })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  const p = promptOf(run, 'flight:#1')
  assert.ok(p.length > 0, 'a flight prompt was sent')
  assert.ok(!p.includes(FULL_GATE_LINE) && !p.includes('validate.sh + the test suite'), 'no instruction to run validate.sh and the full suite')
  assert.ok(p.includes('Run only the tests that cover the files you changed'), 'names the targeted run')
  assert.ok(flat(p).includes('say so in concerns and run the full suite'), 'keeps the stated fallback')
  assert.ok(run.logs.some((l) => l.includes('[#1510] CI authoritative: true')), 'the mode is logged')
})

for (const [what, value] of [['absent', undefined], ['false', false], ['the string "true"', 'true'], ['1', 1], ['null', null]]) {
  await check(`ci not authoritative (${what}): all three prompts are exactly the pre-#1510 text`, async () => {
    const args = value === undefined ? DEFAULT_ARGS : { ...DEFAULT_ARGS, ciAuthoritative: value }
    const run = await runPerWave({ args })
    assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
    assert.ok(promptOf(run, 'flight:#1').includes(FULL_GATE_LINE), 'worker: the full gate line is intact')
    assert.ok(flat(promptOf(run, 'flight:#1')).includes(`${FULL_GATE_LINE} The pre-push test gate + secret gate are deterministic HOOKS — they fire regardless; do not bypass.`), 'worker: the whole original step 3, both lines')
    assert.ok(promptOf(run, 'merge:').includes(FULL_SUITE_LINE), 'reconcile: the full suite is still run')
    const kahuna = /base_ref=(\S+)/.exec(promptOf(run, 'merge:'))?.[1]
    assert.ok(kahuna, 'reconcile names its base_ref')
    assert.ok(flat(promptOf(run, 'merge:')).includes(`3. Run the REAL sdlc-server tools: commutativity_verify (PAIRWISE mode across this group's branches — base_ref=${kahuna} — to prove the composed diff is safe to land) ${FULL_SUITE_LINE} The flight CI node opened each PR`), 'reconcile: the whole original step 3, both lines')
    assert.ok(!promptOf(run, 'kahuna-bootstrap:').includes(BOOTSTRAP_LINE), 'bootstrap: no no-suite line')
    assert.ok(run.logs.some((l) => l.includes('[#1510] CI authoritative: false')), 'the mode is logged')
    if (value !== undefined && typeof value !== 'boolean') {
      assert.ok(run.logs.some((l) => l.includes('ignoring ciAuthoritative')), 'a non-boolean value is logged and ignored')
    }
  })
}

await check('reconcile, one flight: no local full suite, landed on its graded head', async () => {
  const run = await runPerWave({ args: { ...authoritative, issues: [1] } })
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  const p = promptOf(run, 'merge:')
  assert.ok(p.length > 0, 'reconcile ran')
  assert.ok(!p.includes('then the FULL suite') && !p.includes(FULL_SUITE_LINE), 'no local full suite')
  assert.ok(p.includes('ONE flight') && p.includes('deferred to required CI'), 'says why, and what suite_summary records')
  assert.ok(p.includes('pr_merge(repo=Example-Org/harness-target, number=<its PR>, expected_head_sha="<its graded head>")'), 'the pinned merge is untouched (and names the wave repo, #1517)')
})

await check('reconcile, two flights: commutativity_verify kept, the suite deferred to CI', async () => {
  const run = await runPerWave({ args: { ...authoritative, dispatch: 'fan' } }) // 'fan' puts both issues in one group
  assert.equal(run.error, null, `the run threw: ${run.error?.stack || run.error}`)
  const p = promptOf(run, 'merge:')
  assert.ok(p.includes('commutativity_verify (PAIRWISE mode across this group'), 'commutativity_verify is still required')
  assert.ok(p.includes('BEFORE merging. Run NO local suite'), 'before merging, and no local suite')
  assert.ok(!p.includes('then the FULL suite'), 'the full suite is not run locally')
  assert.ok(p.includes('deferred to required CI'), 'suite_summary records the deferral')
})

await check('bootstrap: the prompt forbids a suite before the push when CI is authoritative', async () => {
  const run = await runPerWave({ args: authoritative })
  assert.ok(promptOf(run, 'kahuna-bootstrap:').includes(BOOTSTRAP_LINE), 'the no-suite line is present')
})

await check('flight-ci timeout: logs the CI wait budget warning and a concern, and nothing merges', async () => {
  const run = await runPerWave({
    args: { ...DEFAULT_ARGS, ciWaitSec: 420 },
    responder: only({ 'flight-ci:#2': ciFor(2, { wait: { ok: true, final_status: 'timed_out' } }) }),
  })
  assertHalted(run, 'flight-ci-blocked:')
  assert.ok(run.logs.some((l) => l.includes('[#1510] CI wait budget 420s is shorter than this pipeline; set "CI wait budget" in .claude-project.md')), 'the warning is logged')
  assert.ok(run.result.concerns.some((c) => c.issue === 2 && /CI wait budget 420s is shorter than this pipeline/.test(c.concern)), 'and recorded as a concern')
  assert.ok(!promptOf(run, 'merge:').includes('issue #2:'), 'the timed-out flight is not handed to reconcile')
})

await check('flight-ci timeout with an invalid ciWaitSec: the warning names the budget actually waited (420s)', async () => {
  const run = await runPerWave({
    args: { ...DEFAULT_ARGS, ciWaitSec: '1800 s' },
    responder: only({ 'flight-ci:#2': ciFor(2, { wait: { ok: true, final_status: 'timed_out' } }) }),
  })
  assert.ok(run.logs.some((l) => l.includes('[#1510] CI wait budget 420s is shorter than this pipeline')), 'names 420s, not the invalid value')
})

await check('flight-ci red (not a timeout): no budget warning', async () => {
  const billing = { ...ranJob, started_at: '2026-10-25T04:39:44Z', finished_at: '2026-10-25T04:39:44Z' }
  const run = await runPerWave({
    responder: only({ 'flight-ci:#2': ciFor(2, { wait: { ok: true, final_status: 'failure' }, failed_jobs: [billing, billing, billing] }) }),
  })
  assert.ok(!run.logs.some((l) => l.includes('CI wait budget')), 'only a timeout warns about the budget')
})

console.log('')
if (failures) {
  console.log(`  ${failures} failure(s)`)
  process.exit(1)
}
console.log('  all checks passed')
