// plan_repo_seed.mjs — #1502 regression: seed the plan state into the code clone before wave_finalize.
//
// wave_finalize(root=<code clone>) builds the promotion MR body from <root>/.claude/status/; a wave that
// runs outside the plan repo has no plan state there, so the PR-open node must seed it first. These checks
// pin the prompt builder (absent / same-dir => unchanged; different dir => the seed step) and that the
// workflow forwards `planRepoDir` from its args.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { openPromotionPrPrompt } from '../../skills/nextwave/gate.js'

const here = dirname(fileURLToPath(import.meta.url))
const base = {
  waveId: 'P1W1',
  kahunaBranch: 'kahuna/3-P1W1',
  integrationBase: 'main',
  targetRepo: 'acme/svc/alpha',
  targetRepoDir: '/work/alpha',
  planId: '3-F3',
}

let failed = 0
function check(name, ok, detail = '') {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${ok || !detail ? '' : ` — ${detail}`}`)
  if (!ok) failed += 1
}

const none = openPromotionPrPrompt(base)
const same = openPromotionPrPrompt({ ...base, planRepoDir: '/work/alpha' })
const sameSlash = openPromotionPrPrompt({ ...base, planRepoDir: '/work/alpha/' })
const seeded = openPromotionPrPrompt({ ...base, planRepoDir: '/work/parent' })

console.log('plan_repo_seed')
console.log('──────────────────────────────────────────')

check('no planRepoDir: no seed step', !/SEED THE PLAN STATE/.test(none))
check('planRepoDir equal to targetRepoDir: prompt unchanged', same === none)
check('planRepoDir equal up to a trailing slash: prompt unchanged', sameSlash === none)
check('a different planRepoDir adds the seed step (#1502)', /0\. SEED THE PLAN STATE \(#1502\)/.test(seeded))
check('seed creates the status dir in the code clone', /mkdir -p \/work\/alpha\/\.claude\/status/.test(seeded))
check('seed excludes both state dirs from the code clone', /'\.claude\/status\/'/.test(seeded) && /'\.sdlc\/waves\/'/.test(seeded) && /info\/exclude/.test(seeded))
check(
  'seed copies both plan files from the plan clone into the code clone',
  /cp -f \/work\/parent\/\.claude\/status\/phases-waves\.json \/work\/parent\/\.claude\/status\/state\.json \/work\/alpha\/\.claude\/status\//.test(seeded),
)
check('seed failure returns opened=false and never writes the plan clone', /opened=false/.test(seeded) && /Only ever read from \/work\/parent; never write into it/.test(seeded))
check('the seeded prompt still passes root=targetRepoDir to wave_finalize', /root="\/work\/alpha"/.test(seeded))
check('the seed step comes before the wave_finalize step', seeded.indexOf('0. SEED') !== -1 && seeded.indexOf('0. SEED') < seeded.indexOf('1. Open'))
check('removing the seed step leaves exactly the unseeded prompt', seeded.replace(/0\. SEED[\s\S]*?do NOT fabricate a PR\)\.\n/, '') === none)

// The workflow must forward the arg: a prompt builder nobody calls with planRepoDir fixes nothing.
const wf = readFileSync(join(here, '../../skills/nextwave/per-wave-workflow.js'), 'utf8')
check('workflow reads params.planRepoDir', /const PLAN_REPO_DIR = params\.planRepoDir \?\? null/.test(wf))
check('workflow passes planRepoDir to openPromotionPrPrompt', /openPromotionPrPrompt\(\{[^}]*planRepoDir: PLAN_REPO_DIR/.test(wf))

console.log(failed === 0 ? '\n  all checks passed' : `\n  ${failed} check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
