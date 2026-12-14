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
