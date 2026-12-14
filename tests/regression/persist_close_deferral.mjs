// persist_close_deferral.mjs — #1497 regression: which waves platform-close an issue at flight merge.
//
// persistIterationPrompt decides, per wave shape, whether the persist node closes the issue on the
// platform when its flight merges into the kahuna branch:
//   - campaign wave            -> never (the campaign's release node closes after the trunk merge)
//   - standalone, auto         -> yes   (the wave promotes straight to trunk; merge IS delivery)
//   - standalone, interactive  -> never (a person routes the promotion; #1497)
// The workflow derives the third from `mode`; this test pins the prompt builder's side and that the
// workflow's call site passes the right flag.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { persistIterationPrompt } from '../../skills/nextwave/wave-status.js'

const here = dirname(fileURLToPath(import.meta.url))
const base = {
  waveId: 'W1',
  targetRepo: 'acme/widgets',
  kahunaBranch: 'kahuna/7-W1',
  newlyMerged: [11, 12],
  blob: { wave: 'W1' },
  path: '/tmp/x/.claude/status/wave-W1.json',
  integrationBase: 'main',
}

let failed = 0
function check(name, ok, detail = '') {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${ok || !detail ? '' : ` — ${detail}`}`)
  if (!ok) failed += 1
}

const CLOSE = /gh issue close|glab issue close/
const auto = persistIterationPrompt({ ...base, inCampaign: false })
const interactive = persistIterationPrompt({ ...base, inCampaign: false, deferPlatformClose: true })
const campaign = persistIterationPrompt({ ...base, inCampaign: true, integrationBase: 'campaign/7' })

console.log('persist_close_deferral')
console.log('──────────────────────────────────────────')

// 'gh issue close' also appears in the "Do NOT run ..." sentence, so the discriminator is the
// instruction itself: the auto shape tells the agent to close, the deferring shapes tell it not to.
check('auto standalone wave still instructs the platform close', /Close the issue on BOTH surfaces/.test(auto) && CLOSE.test(auto))
check('auto standalone wave does not carry the do-not-close wording', !/do NOT close the issue on the platform/i.test(auto))
check('interactive wave does not instruct a platform close', !/Close the issue on BOTH surfaces/.test(interactive) && /do NOT close the issue on the platform/i.test(interactive))
check('interactive wave names the reason (#1497) and who closes later', /#1497/.test(interactive) && /after the promotion MR\/PR merges/.test(interactive))
check('interactive wave still records durable state', /wave_record_mr/.test(interactive) && /wave_close_issue/.test(interactive))
check('interactive wave header drops "+ close"', /STEP 1 — per newly-merged issue \(record MR\)/.test(interactive))
check('auto wave header keeps "+ close"', /\(record MR \+ close\)/.test(auto))
check('campaign wave defers and says the campaign closes', /do NOT close the issue on the platform/i.test(campaign) && /release node closes these issues/.test(campaign))
check('deferPlatformClose defaults to inCampaign', persistIterationPrompt({ ...base, inCampaign: true, integrationBase: 'campaign/7', deferPlatformClose: true }) === campaign)
check('an interactive wave never equals the auto wave', interactive !== auto)

// The workflow's call site: the flag must be derived from the campaign shape OR the interactive mode.
const wf = readFileSync(join(here, '../../skills/nextwave/per-wave-workflow.js'), 'utf8')
check(
  'per-wave-workflow.js passes deferPlatformClose: IN_CAMPAIGN || MODE === \'interactive\'',
  /deferPlatformClose:\s*IN_CAMPAIGN\s*\|\|\s*MODE\s*===\s*'interactive'/.test(wf),
)

console.log(failed === 0 ? '\n  all checks passed' : `\n  ${failed} check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
