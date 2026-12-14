// wave_gate_status.mjs — #1506 regression: the trust gate records its verdict as a `wave-trust-gate`
// commit status on the head it graded.
//
// The sha, the state and the description are decided in CODE and handed to the status node; the node's
// report is graded in code; and nothing the node does can change the gate's verdict. These checks pin
// the description (one line, at most 140 characters, safe inside single quotes), the two prompts, the
// grading of the node's report, and the workflow wiring.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  WAVE_GATE_STATUS_CONTEXT,
  WAVE_GATE_STATUS_EVIDENCE,
  waveGateStatusDescription,
  waveGateStatusPrompt,
  waveGateStatusVerdict,
} from '../../skills/nextwave/gate.js'

const here = dirname(fileURLToPath(import.meta.url))
let failed = 0
function check(name, ok, detail = '') {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${ok || !detail ? '' : ` — ${detail}`}`)
  if (!ok) failed += 1
}

const HEAD = 'c'.repeat(40)
const OTHER = 'd'.repeat(40)
const SIGNALS = ['commutativity', 'ci', 'review', 'trivy', 'full-pipeline']

console.log('wave_gate_status')
console.log('──────────────────────────────────────────')

// ── the description ──
check('the context is wave-trust-gate', WAVE_GATE_STATUS_CONTEXT === 'wave-trust-gate')
const pass = waveGateStatusDescription({ planId: '3-F2', waveId: 'P1W2', verdict: 'PASS', head: HEAD, signals: SIGNALS })
check('PASS description: <planId>-<waveId> PASS head=<sha8> signals=<names>', pass === '3-F2-P1W2 PASS head=cccccccc signals=commutativity,ci,review,trivy,full-pipeline', pass)
const hold = waveGateStatusDescription({ planId: '3-F2', waveId: 'P1W2', verdict: 'HOLD', head: null, signals: ['ci', 'trivy'] })
check('HOLD description names the failing signals', hold === '3-F2-P1W2 HOLD: ci,trivy', hold)
check('no planId: just the wave id', waveGateStatusDescription({ planId: null, waveId: 'W1', verdict: 'PASS', head: HEAD, signals: ['ci'] }).startsWith('W1 PASS head='))
const long = waveGateStatusDescription({ planId: 'p'.repeat(200), waveId: 'w', verdict: 'PASS', head: HEAD, signals: SIGNALS })
check('a description is cut at 140 characters', long.length === 140, String(long.length))
const hostile = waveGateStatusDescription({ planId: "x'; rm -rf / #`id`$(id)\n\"", waveId: 'w', verdict: 'PASS', head: HEAD, signals: ['ci'] })
check('quotes, backticks, $ and newlines never reach the description', !/['"`$\n\r\\]/.test(hostile), hostile)

// ── the prompts ──
const base = { waveId: 'P1W2', targetRepo: 'acme/svc/alpha', targetRepoDir: '/work/alpha', prNumber: 77 }
const pp = waveGateStatusPrompt({ ...base, verdict: 'PASS', head: HEAD, description: pass })
check('PASS prompt posts and reads back the exact head, in the exact context', pp.includes(`PRECHECK_STATUS_CONTEXT=wave-trust-gate "$STATUS" post "/work/alpha" ${HEAD} '${pass}'`) && pp.includes(`"$STATUS" get "/work/alpha" ${HEAD}`))
check('PASS prompt never offers post-failure, and tells the node to change nothing', !/post-failure/.test(pp) && /change none of them/.test(pp) && /post to no other sha/.test(pp))
check('PASS prompt finds the status tool on the same ladder /precheck uses', /command -v precheck-status\.sh/.test(pp) && /\.claude\/bin\/precheck-status\.sh/.test(pp) && /scripts\/precheck-status\.sh/.test(pp))
check('PASS prompt reports a missing tool as exit 127, not as success', /exit 127/.test(pp))
const hp = waveGateStatusPrompt({ ...base, verdict: 'HOLD', head: null, description: hold })
check('HOLD prompt reads the PR head, then runs post-failure on it, in the exact context', /headRefOid/.test(hp) && hp.includes(`PRECHECK_STATUS_CONTEXT=wave-trust-gate "$STATUS" post-failure "/work/alpha" <that sha> '${hold}'`))
check('HOLD prompt never posts a success', !/"\$STATUS" post "/.test(hp))
check('HOLD prompt says nothing-to-replace is a normal answer', /nothing to replace/.test(hp))
check('the evidence schema asks for sha, state and exit', WAVE_GATE_STATUS_EVIDENCE.required.join() === 'sha,state,exit')

// ── grading the node's report: PASS ──
const ok = { sha: HEAD, state: 'success', exit: 0, output: `success ${HEAD}` }
check('PASS: the graded head posted and read back as success', waveGateStatusVerdict(ok, { verdict: 'PASS', head: HEAD }).posted === true)
check('PASS: a status on another sha is not recorded', waveGateStatusVerdict({ ...ok, sha: OTHER }, { verdict: 'PASS', head: HEAD }).posted === false)
check('PASS: a read-back that is not success is not recorded', ['failure', 'pending', 'none', ''].every((s) => waveGateStatusVerdict({ ...ok, state: s }, { verdict: 'PASS', head: HEAD }).posted === false))
check('PASS: a non-zero exit is not recorded, even with a success read-back', waveGateStatusVerdict({ ...ok, exit: 3 }, { verdict: 'PASS', head: HEAD }).posted === false)
check('PASS: the kit missing (exit 127) is not recorded', waveGateStatusVerdict({ sha: '', state: 'none', exit: 127, output: 'precheck-status.sh not found' }, { verdict: 'PASS', head: HEAD }).posted === false)
check('PASS: no answer at all is not recorded', waveGateStatusVerdict(null, { verdict: 'PASS', head: HEAD }).posted === false && waveGateStatusVerdict(undefined, { verdict: 'PASS', head: HEAD }).posted === false)
const bad = waveGateStatusVerdict({ ...ok, sha: OTHER }, { verdict: 'PASS', head: HEAD })
check('the not-recorded detail says what differed', /not the graded head/.test(bad.detail), bad.detail)

// ── grading the node's report: HOLD ──
const held = (state, exit = 0, sha = OTHER) => waveGateStatusVerdict({ sha, state, exit, output: 'x' }, { verdict: 'HOLD', head: null })
check('HOLD: no status on the head is a clean outcome', held('none').posted === true)
check('HOLD: a replaced success reads back failure, clean', held('failure').posted === true)
const standing = held('success')
check('HOLD: a success still standing is NOT clean and says so', standing.posted === false && /STILL STANDS/.test(standing.detail), standing.detail)
check('HOLD: a non-zero exit is not clean', held('none', 3).posted === false)
check('HOLD: a head that was not read cannot be checked', held('none', 0, '').posted === false && held('none', 0, 'abc').posted === false)

// ── the workflow wiring ──
const wf = readFileSync(join(here, '../../skills/nextwave/per-wave-workflow.js'), 'utf8')
const start = wf.indexOf('// #1506: record the verdict on the commit it graded')
const end = wf.indexOf('// PHASE 4 — PROMOTE')
const block = start >= 0 && end > start ? wf.slice(start, end) : ''
check('the status block sits between the gate verdict and the promote phase', block.length > 0)
check('it runs only for a gate that graded something (PASS or HOLD with signals)', /gate\.verdict === 'PASS' \|\| gate\.verdict === 'HOLD'\) && Array\.isArray\(gate\.signals\) && gate\.signals\.length > 0/.test(block))
check('a PASS marks the head CI graded, and none without one', /gate\.verdict === 'PASS' \? gate\.gradedHead : null/.test(block) && /!isMergeSha\(statusHead\)/.test(block))
check('the node is graded in code by waveGateStatusVerdict', /waveGateStatusVerdict\(ev, \{ verdict: gate\.verdict, head: statusHead \}\)/.test(block))
check('everything in the block, the prompt building included, sits inside a try whose catch records the error and does not rethrow', /try \{[\s\S]*waveGateStatusPrompt\([\s\S]*\} catch \(e\) \{[\s\S]*status = \{ posted: false/.test(block) && !/throw /.test(block))
check('the result is recorded on the gate', /gate = \{ \.\.\.gate, status \}/.test(block))
check('NOTHING in the block can change the verdict', !/verdict\s*[:=]\s*['"](PASS|HOLD|SKIPPED)['"]/.test(block) && !/gate\.verdict\s*=[^=]/.test(block) && !/passed\s*=[^=]/.test(block))
check('the imports are present', ['waveGateStatusPrompt', 'waveGateStatusVerdict', 'waveGateStatusDescription', 'WAVE_GATE_STATUS_EVIDENCE'].every((n) => new RegExp(`\\b${n},`).test(wf)) && /import \{ MERGE_RESULT_EVIDENCE, isMergeSha \}/.test(wf))

console.log(failed === 0 ? '\n  all checks passed' : `\n  ${failed} check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
