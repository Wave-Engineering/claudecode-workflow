// full_pipeline_verdict.mjs — #1504 regression: the trust gate refuses PASS unless the declared full
// pipeline is green on the promotion head.
//
// A promotion MR whose pipeline is a fast subset (lint, an image floor, no tests) is green while the
// repo's full gate jobs, run on the same head, are red. These checks pin the verdict (graded in CODE,
// never by the agent), the head binding to what CI graded, the malformed-arg HOLD, the prompt, and the
// workflow wiring (the arg is optional: absent, the gate weighs its four signals exactly as before).

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  FULL_PIPELINE_EVIDENCE,
  bindFullPipelineToGradedHead,
  fullPipelinePrompt,
  fullPipelineSpecError,
  fullPipelineVerdict,
} from '../../skills/nextwave/gate.js'

const here = dirname(fileURLToPath(import.meta.url))
let failed = 0
function check(name, ok, detail = '') {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${ok || !detail ? '' : ` — ${detail}`}`)
  if (!ok) failed += 1
}

const HEAD = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const GATES = ['static-gate', 'node-ansible-gate', 'unit-gate', 'image-gate']
const spec = { jobs: GATES, trigger: 'glab ci run --branch <kahuna> --variables RUN_GATES:true' }
const jobs = (status, names = GATES) => names.map((name) => ({ name, status }))
const fast = { id: 10, sha: HEAD, ref: 'kahuna/3-P1W2', status: 'success', jobs: jobs('success', ['lint', 'image-floor']) }
const ev = (runs, over = {}) => ({ head_sha: HEAD, head_sha_final: HEAD, runs, ...over })
const green = { id: 11, sha: HEAD, ref: 'kahuna/3-P1W2', status: 'success', jobs: jobs('success') }

console.log('full_pipeline_verdict')
console.log('──────────────────────────────────────────')

// ── PASS ──
const pass = fullPipelineVerdict(ev([fast, green]), spec)
check('every named job green in a run for the head: PASS', pass.passed === true && pass.head === HEAD && pass.signal === 'full-pipeline', pass.detail)
check('the PASS names the run and the head', /#11/.test(pass.detail) && /aaaaaaaa/.test(pass.detail))
check('extra jobs in the run beyond the named ones do not matter', fullPipelineVerdict(ev([{ ...green, jobs: [...jobs('success'), ...jobs('failed', ['optional-extra'])] }]), spec).passed === true)

// ── HOLD: the defect this fixes ──
const subsetGreenFullRed = fullPipelineVerdict(
  ev([fast, { id: 11, sha: HEAD, status: 'failed', jobs: [...jobs('success', ['unit-gate', 'image-gate']), ...jobs('failed', ['static-gate', 'node-ansible-gate'])] }]),
  spec,
)
check('fast subset green, full jobs red at the same head: HOLD', subsetGreenFullRed.passed === false, subsetGreenFullRed.detail)
check('the HOLD names the red jobs and their states', /static-gate=failed/.test(subsetGreenFullRed.detail) && /node-ansible-gate=failed/.test(subsetGreenFullRed.detail))
check('the HOLD prints the trigger', /RUN_GATES:true/.test(subsetGreenFullRed.detail))

// ── HOLD: each gap ──
const holds = {
  'a job missing from the only run': ev([{ ...green, jobs: jobs('success', GATES.slice(0, 3)) }]),
  'a skipped job': ev([{ ...green, jobs: [...jobs('success', GATES.slice(0, 3)), { name: 'image-gate', status: 'skipped' }] }]),
  'a cancelled job': ev([{ ...green, jobs: [...jobs('success', GATES.slice(0, 3)), { name: 'image-gate', status: 'cancelled' }] }]),
  'a job still running': ev([{ ...green, jobs: [...jobs('success', GATES.slice(0, 3)), { name: 'image-gate', status: 'running' }] }]),
  'a job with no status': ev([{ ...green, jobs: [...jobs('success', GATES.slice(0, 3)), { name: 'image-gate', status: null }] }]),
  'a green full run for ANOTHER sha': ev([fast, { ...green, sha: OTHER }]),
  'only the fast subset ran at the head': ev([fast]),
  'no run at all': ev([]),
  'runs not reported': { head_sha: HEAD, head_sha_final: HEAD },
  'null evidence': null,
  'the head not read': { head_sha_final: HEAD, runs: [green] },
  'a malformed head': ev([green], { head_sha: 'abc123' }),
  'the head moved while reading': ev([green], { head_sha_final: OTHER }),
  'a run without an integer id': ev([{ ...green, id: '11' }]),
}
for (const [name, evidence] of Object.entries(holds)) {
  const v = fullPipelineVerdict(evidence, spec)
  check(`HOLD for ${name}`, v.passed === false && v.signal === 'full-pipeline' && /HOLD/.test(v.detail) && /RUN_GATES:true/.test(v.detail), v.detail)
}
check('a missing job HOLD names the missing job', /lacks image-gate/.test(fullPipelineVerdict(holds['a job missing from the only run'], spec).detail))

// ── newest run that has the jobs decides ──
const olderGreen = { ...green, id: 5 }
const newerRed = { ...green, id: 9, status: 'failed', jobs: [...jobs('success', GATES.slice(0, 3)), { name: 'image-gate', status: 'failed' }] }
check('a newer red run that has the jobs beats an older green one', fullPipelineVerdict(ev([olderGreen, newerRed]), spec).passed === false)
const newerGreen = { ...green, id: 12 }
const olderRed = { ...newerRed, id: 6 }
check('a newer green run beats an older red one', fullPipelineVerdict(ev([olderRed, newerGreen]), spec).passed === true)
check('a newer run WITHOUT the jobs (the fast subset) never hides a green full run', fullPipelineVerdict(ev([green, { ...fast, id: 99 }]), spec).passed === true)
check('a job is graded by exact name', fullPipelineVerdict(ev([{ ...green, jobs: jobs('success', GATES.map((n) => n.toUpperCase())) }]), spec).passed === false)
check('a retried job that is still red anywhere in the run holds', fullPipelineVerdict(ev([{ ...green, jobs: [...jobs('success'), { name: 'static-gate', status: 'failed' }] }]), spec).passed === false)

// ── #1515: a merged-results MR pipeline runs on a merge commit, never on the head ──
// #1519, the SHARED RULE (the grant check applies the same one): a run counts for the head when its sha is
// the head, or its ref is refs/merge-requests/<n>/merge or /train and its commit has exactly two parents with
// the SECOND the head. No check on the first parent: this signal is not a freshness check.
const TIP = 'd'.repeat(40)
const MERGE = 'c'.repeat(40)
const mr = { id: 20, sha: MERGE, ref: 'refs/merge-requests/7/merge', status: 'success', jobs: jobs('success'), parent_ids: [TIP, HEAD] }
const evT = (runs, over = {}) => ev(runs, over)
const bound = fullPipelineVerdict(evT([fast, mr]), spec)
check('#1515: a merge-result run with parents [x, head] and every job green: PASS', bound.passed === true && bound.head === HEAD, bound.detail)
check('#1515: the PASS names the run, the head and that it came through a merge-ref commit', /#20/.test(bound.detail) && /aaaaaaaa/.test(bound.detail) && /merge-ref run/.test(bound.detail) && /cccccccc/.test(bound.detail))
check('#1519: a /train run (first parent = the car ahead) with the head as second parent: PASS', fullPipelineVerdict(evT([{ ...mr, ref: 'refs/merge-requests/7/train', parent_ids: ['e'.repeat(40), HEAD] }]), spec).passed === true)
check('#1519: the first parent is NOT checked: any first parent passes (no freshness requirement)', fullPipelineVerdict(evT([{ ...mr, parent_ids: [OTHER, HEAD] }]), spec).passed === true)
check('#1519: no target_sha is requested, read or needed', !('target_sha' in (FULL_PIPELINE_EVIDENCE.properties)) && !/target_sha/.test(fullPipelinePrompt({ waveId: 'W1', kahunaBranch: 'k', integrationBase: 'release/0.0', targetRepo: 'acme/app', prNumber: 7, jobs: GATES })))
check('#1515: the verdict still returns the HEAD (so the graded-head binding is unchanged)', bound.head === HEAD)
const mrHolds = {
  'the second parent is not the head': [evT([{ ...mr, parent_ids: [TIP, OTHER] }]), /no pipeline ran on the head/],
  'the parents are reversed': [evT([{ ...mr, parent_ids: [HEAD, TIP] }]), /no pipeline ran on the head/],
  'three parents': [evT([{ ...mr, parent_ids: [TIP, HEAD, OTHER] }]), /no pipeline ran on the head/],
  'one parent': [evT([{ ...mr, parent_ids: [HEAD] }]), /no pipeline ran on the head/],
  'no parent_ids at all': [evT([{ ...mr, parent_ids: undefined }]), /no pipeline ran on the head/],
  'a malformed parent': [evT([{ ...mr, parent_ids: [TIP, 'abc123'] }]), /no pipeline ran on the head/],
  'a malformed first parent': [evT([{ ...mr, parent_ids: ['abc', HEAD] }]), /no pipeline ran on the head/],
  'a non-string parent': [evT([{ ...mr, parent_ids: [TIP, 123] }]), /no pipeline ran on the head/],
  'a non-string FIRST parent beside the head (must HOLD, never throw)': [evT([{ ...mr, parent_ids: [123, HEAD] }]), /no pipeline ran on the head/],
  'a branch ref (not a merge-result ref) with the right parents': [evT([{ ...mr, ref: 'refs/heads/kahuna/3-P1W2' }]), /no pipeline ran on the head/],
  'a detached MR head ref with the right parents': [evT([{ ...mr, ref: 'refs/merge-requests/7/head' }]), /no pipeline ran on the head/],
  'no ref with the right parents': [evT([{ ...mr, ref: null }]), /no pipeline ran on the head/],
  'an unreadable commit (a 404: reported with no parent_ids)': [evT([{ ...mr, parent_ids: null }]), /no pipeline ran on the head/],
  'a ref that only looks like a merge ref': [evT([{ ...mr, ref: 'refs/merge-requests/7/merge/extra' }]), /no pipeline ran on the head/],
  'a /train-looking branch': [evT([{ ...mr, ref: 'refs/heads/refs/merge-requests/7/train' }]), /no pipeline ran on the head/],
  'a named job missing from the merge-result run': [evT([{ ...mr, jobs: jobs('success', GATES.slice(0, 3)) }]), /lacks image-gate/],
  'a named job red in the merge-result run': [evT([{ ...mr, jobs: [...jobs('success', GATES.slice(0, 3)), { name: 'image-gate', status: 'failed' }] }]), /image-gate=failed/],
  'a named job skipped in the merge-result run': [evT([{ ...mr, jobs: [...jobs('success', GATES.slice(0, 3)), { name: 'image-gate', status: 'skipped' }] }]), /image-gate=skipped/],
}
for (const [name, [evidence, why]] of Object.entries(mrHolds)) {
  const v = fullPipelineVerdict(evidence, spec)
  check(`#1515: HOLD for a merge-result run with ${name}`, v.passed === false && why.test(v.detail) && /RUN_GATES:true/.test(v.detail), v.detail)
}
check('#1515: a newer bound run that is red beats an older green bound run', fullPipelineVerdict(evT([{ ...mr, id: 18 }, { ...mr, id: 22, status: 'failed', jobs: [...jobs('success', GATES.slice(0, 3)), { name: 'image-gate', status: 'failed' }] }]), spec).passed === false)
check('#1515: an older run with a wrong second parent does not hide a bound green one', fullPipelineVerdict(evT([{ ...mr, id: 30, parent_ids: [TIP, OTHER] }, mr]), spec).passed === true)
check('#1515: parent_ids on a run whose sha IS the head change nothing', fullPipelineVerdict(evT([{ ...green, parent_ids: [OTHER, OTHER] }]), spec).passed === true)
check('#1515: a head-bound green run still passes (the old shape)', fullPipelineVerdict(ev([green]), spec).passed === true)
check('#1515/#1519: the prompt asks for the MR pipelines and the commit parents, and for an unreadable commit to be reported with none', (() => {
  const p = fullPipelinePrompt({ waveId: 'W1', kahunaBranch: 'kahuna/3-P1W2', integrationBase: 'release/0.0', targetRepo: 'acme/app', prNumber: 7, jobs: GATES })
  return /merge_requests\/7\/pipelines/.test(p) && /repository\/commits\/<run sha>" \| jq '\.parent_ids'/.test(p) && /cannot be\s+read \(a 404, a collected ref\), report that run with no parent_ids/.test(p)
})())
check('#1515: the evidence schema accepts parent_ids', /"parent_ids"/.test(JSON.stringify(FULL_PIPELINE_EVIDENCE)))

// ── #1527: the evidence agent waits (bounded, read-only) for runs still in progress ──
{
  const P = (extra = {}) => fullPipelinePrompt({ waveId: 'W1', kahunaBranch: 'kahuna/3-P1W2', integrationBase: 'release/0.0', targetRepo: 'acme/app', prNumber: 7, jobs: GATES, ...extra })
  const flat = (s) => s.replace(/\s+/g, ' ')
  const def = flat(P()), big = flat(P({ ciWaitSec: 2400 })), bad = flat(P({ ciWaitSec: 5 }))
  check('#1527: the prompt has a bounded wait step before the final head read', /3b\. WAIT for runs still in progress \(#1527\), for at most 420 seconds/.test(def) && def.indexOf('3b. WAIT') < def.indexOf('4. LAST, the head again'))
  check('#1527: the budget is the CI wait budget: default 420, an override is used, a bad one falls back', /at most 2400 seconds/.test(big) && /the 2400s are spent/.test(big) && /at most 420 seconds/.test(bad))
  check('#1527: it names the in-progress and the terminal statuses, and never waits on manual', /created, pending, preparing, waiting_for_resource, scheduled, queued, in_progress, waiting, running/.test(def) && /success, failed, failure, canceled, cancelled, skipped/.test(def) && /it will not progress when it is manual: never wait on a manual or a terminal run/.test(def))
  check('#1527: it re-reads the run list AND every run\'s jobs after a wait, and reports the last read', /re-read steps 2 and 3 IN FULL/.test(def) && /ALL the jobs of EVERY run/.test(def) && /Report what your LAST read printed, never a status from an earlier read/.test(def))
  check('#1527: the wait is read-only and says so when the budget runs out', /never start, re-run, retry or cancel a pipeline/.test(def) && /waited 420s; run #<id> still <status>/.test(def))
  check('#1527: the head-moved read comes after the final read', /4\. LAST, the head again, in case it moved while you read \(after the final read of step 3b\)/.test(def))
  check('#1536: the wait also covers a head with NO run listed yet, within the same budget and interval', /THE SAME WAIT applies when step 2 listed NO run for the head at all \(#1536\)/.test(def) && /a pipeline appears a short while after a merge request is opened or a head is pushed/.test(def) && /sleep 30 seconds/.test(def) && /until a run for the head exists and none is in progress, or the 420s are spent/.test(def))
  check('#1536: the step is skipped only when a run exists and none is in progress', /If NO run for the head is in progress AND at least one run for the head exists, skip this step/.test(def))
  check('#1536: it says what to put in notes when no run ever appeared', /waited 420s; no run for the head appeared/.test(def) && /and if it ran out with NO run for the head, say so too/.test(def))
  check('#1536: the budget override reaches the no-run wait too', /or the 2400s are spent/.test(big))
  check('#1536: no run for the head after the budget is still a HOLD, unchanged', (() => {
    const v = fullPipelineVerdict(ev([]), spec)
    return v.passed === false && /no pipeline ran on the head/.test(v.detail)
  })())
  check('#1527: a run still running after the budget is still a HOLD, unchanged', (() => {
    const v = fullPipelineVerdict(ev([{ ...green, jobs: [...jobs('success', GATES.slice(0, 3)), { name: GATES[3], status: 'running' }] }]), spec)
    return v.passed === false && new RegExp(`${GATES[3]}=running`).test(v.detail)
  })())
}

// ── a malformed arg HOLDs, never skips ──
const badSpecs = {
  'a string': 'static-gate',
  'an array': ['static-gate'],
  'false': false,
  'no jobs key': {},
  'empty jobs': { jobs: [] },
  'jobs not a list': { jobs: 'static-gate' },
  'a non-string job': { jobs: ['static-gate', 7] },
  'a blank job': { jobs: ['static-gate', '  '] },
  'a non-string trigger': { jobs: ['static-gate'], trigger: 5 },
}
for (const [name, bad] of Object.entries(badSpecs)) {
  const v = fullPipelineVerdict(ev([green]), bad)
  check(`a malformed fullPipeline (${name}) HOLDs and says so`, fullPipelineSpecError(bad) !== null && v.passed === false && /malformed launch arg/.test(v.detail), v.detail)
}
check('a well-formed fullPipeline has no spec error', fullPipelineSpecError(spec) === null && fullPipelineSpecError({ jobs: ['x'] }) === null)

// ── the binding to the head CI graded ──
const ciPass = { signal: 'ci', passed: true, detail: 'PASS', head: HEAD }
const fullPass = { signal: 'full-pipeline', passed: true, detail: 'PASS', head: HEAD }
check('full pipeline for the graded head stays PASS', bindFullPipelineToGradedHead([ciPass, fullPass])[1].passed === true)
const unbound = bindFullPipelineToGradedHead([ciPass, { ...fullPass, head: OTHER }])[1]
check('full pipeline for another head than CI graded HOLDs', unbound.passed === false && /NOT OF THE GRADED HEAD/.test(unbound.detail), unbound.detail)
check('a full pass with no head HOLDs', bindFullPipelineToGradedHead([ciPass, { ...fullPass, head: undefined }])[1].passed === false)
check('signals other than the full pipeline pass through untouched', bindFullPipelineToGradedHead([ciPass, fullPass])[0] === ciPass)
check('no full-pipeline signal: nothing changes', JSON.stringify(bindFullPipelineToGradedHead([ciPass])) === JSON.stringify([ciPass]))

// ── the gate's aggregate: a green fast-subset CI signal plus a red full pipeline HOLDs ──
const aggregate = (signals) => (signals.filter((s) => !s.passed).length === 0 ? 'PASS' : 'HOLD')
check('aggregate: green CI + HOLD full pipeline = HOLD', aggregate([ciPass, subsetGreenFullRed]) === 'HOLD')
check('aggregate: green CI + PASS full pipeline = PASS', aggregate([ciPass, pass]) === 'PASS')

// ── the prompt ──
const prompt = fullPipelinePrompt({ waveId: 'P1W2', kahunaBranch: 'kahuna/3-P1W2', integrationBase: 'main', targetRepo: 'acme/svc/alpha', prNumber: 77, jobs: GATES })
check('the prompt reads the head first and again last', /head_sha[\s\S]*head_sha_final/.test(prompt) && prompt.indexOf('head_sha_final') > prompt.indexOf('EVERY pipeline'))
check('the prompt asks for every pipeline for the sha and every job of each, on both forges', /actions\/runs\?head_sha=/.test(prompt) && /pipelines\?sha=/.test(prompt) && /actions\/runs\/<id>\/jobs/.test(prompt) && /pipelines\/<id>\/jobs/.test(prompt))
check('the prompt names the jobs, tells the agent not to filter, decide or trigger', GATES.every((g) => prompt.includes(g)) && /do NOT filter/.test(prompt) && /do not decide pass or fail/.test(prompt) && /do not run, re-run or trigger/.test(prompt))

// ── the workflow wiring ──
const wf = readFileSync(join(here, '../../skills/nextwave/per-wave-workflow.js'), 'utf8')
check('workflow reads params.fullPipeline, absent => null', /const FULL_PIPELINE = params\.fullPipeline \?\? null/.test(wf))
check('the fifth signal exists only when fullPipeline is set', /\.\.\.\(FULL_PIPELINE === null \? \[\] : \[\(\) =>/.test(wf))
check('a malformed spec HOLDs without calling the agent', /fullPipelineSpecError\(FULL_PIPELINE\) !== null\s*\? Promise\.resolve\(fullPipelineVerdict\(null, FULL_PIPELINE\)\)/.test(wf))
check('the signal is graded by fullPipelineVerdict in code and errors conservative-fail', /\.then\(\(ev\) => fullPipelineVerdict\(ev, FULL_PIPELINE\)\)/.test(wf) && /conservativeFail\('full-pipeline', e\)/.test(wf))
check('a null slot maps to a conservative-fail for the fifth signal too', /'trivy', 'full-pipeline'\]\[i\]/.test(wf))
check('the head binding runs over the signals', /bindFullPipelineToGradedHead\(bindScanToGradedHead\(rawSignals\)\)/.test(wf))
const cw = readFileSync(join(here, '../../skills/nextwave/campaign-workflow.js'), 'utf8')
check('the campaign workflow threads fullPipeline into each wave', /fullPipeline: params\.fullPipeline,/.test(cw))

console.log(failed === 0 ? '\n  all checks passed' : `\n  ${failed} check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
