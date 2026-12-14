// plan_repo_seed.mjs — #1502 regression: seed the plan state into the code clone before wave_finalize.
//
// wave_finalize(root=<code clone>) builds the promotion MR body from <root>/.claude/status/; a wave that
// runs outside the plan repo has no plan state there, so the PR-open node must seed it first. These checks
// pin the prompt builder (absent / same-dir => unchanged; different dir => the seed step) and that the
// workflow forwards `planRepoDir` from its args.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
check('seed creates the status dir in the code clone', /D1="\/work\/alpha\/\.claude\/status"; mkdir -p "\$D1"/.test(seeded))
check('seed excludes both state dirs from the code clone', /'\.claude\/status\/'/.test(seeded) && /'\.sdlc\/waves\/'/.test(seeded) && /info\/exclude/.test(seeded))
check(
  'seed copies both plan files from the plan clone into the code clone',
  /SRC="\/work\/parent\/\.claude\/status"; if \[ -d "\/work\/parent\/\.sdlc" \]; then SRC="\/work\/parent\/\.sdlc\/waves"; fi/.test(seeded) &&
    /cp -f "\$SRC\/phases-waves\.json" "\$SRC\/state\.json" "\$D1\/"/.test(seeded) &&
    /cp -f "\$SRC\/phases-waves\.json" "\$SRC\/state\.json" "\$D2\/"/.test(seeded),
)
check('seed failure returns opened=false and never writes the plan clone', /opened=false/.test(seeded) && /Only ever read from \/work\/parent; never write into it/.test(seeded))
check('the seeded prompt still passes root=targetRepoDir to wave_finalize', /root="\/work\/alpha"/.test(seeded))
check('the seed step comes before the wave_finalize step', seeded.indexOf('0. SEED') !== -1 && seeded.indexOf('0. SEED') < seeded.indexOf('1. Open'))
check('removing the seed step leaves exactly the unseeded prompt', seeded.replace(/0\. SEED[\s\S]*?do NOT fabricate a PR\)\.\n/, '') === none)

// Run the seed commands the prompt gives, for real, against temp git repos. Text assertions cannot catch a
// wrong git invocation; this does. Paths contain a space on purpose, and the target is both a plain clone
// and a linked worktree (git reads info/exclude from the COMMON dir, which --absolute-git-dir misses).
function seedCommandsFor(prompt) {
  const src = prompt.match(/^ {6}(SRC="[^\n]*; fi)$/m)
  const ex = prompt.match(/^ {3}b\. .*?(EX="\$\(git [^\n]*info\/exclude[^\n]*?");$/m)
  const d1 = prompt.match(/^ {3}c\. (D1=[^\n]*)$/m)
  const d2 = prompt.match(/^ {3}d\. (if [^\n]*; fi)$/m)
  if (!src || !ex || !d1 || !d2) return null
  const line = (l) => `grep -qxF '${l}' "$EX" || printf '%s\\n' '${l}' >> "$EX"`
  return [src[1], ex[1], 'mkdir -p "$(dirname "$EX")"', line('.claude/status/'), line('.sdlc/waves/'), d1[1], d2[1]].join('\n')
}
const tmp = mkdtempSync(join(tmpdir(), 'plan-seed-'))
try {
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: 'pipe' })
  // Plan clone A keeps its plan under .claude/status. Plan clone B carries .sdlc/, so wave-status keeps the
  // real plan under .sdlc/waves and a stale decoy sits under .claude/status: the seed must read the former.
  const planA = join(tmp, 'plan repo')
  mkdirSync(join(planA, '.claude/status'), { recursive: true })
  writeFileSync(join(planA, '.claude/status/phases-waves.json'), '{"p":1}')
  writeFileSync(join(planA, '.claude/status/state.json'), '{"s":1}')
  const planB = join(tmp, 'plan sdlc')
  mkdirSync(join(planB, '.sdlc/waves'), { recursive: true })
  mkdirSync(join(planB, '.claude/status'), { recursive: true })
  writeFileSync(join(planB, '.sdlc/waves/phases-waves.json'), '{"p":2}')
  writeFileSync(join(planB, '.sdlc/waves/state.json'), '{"s":2}')
  writeFileSync(join(planB, '.claude/status/phases-waves.json'), '{"p":"stale"}')
  writeFileSync(join(planB, '.claude/status/state.json'), '{"s":"stale"}')
  // One fresh clone per case: the exclude file is shared by a clone and its worktrees, so a second case in
  // the same clone would pass on the first case's lines.
  const fresh = (name, linked, sdlc) => {
    const clone = join(tmp, `${name} clone`)
    execFileSync('git', ['init', '-q', clone])
    git(clone, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    if (sdlc) mkdirSync(join(clone, '.sdlc'))
    if (!linked) return { clone, dir: clone }
    const dir = join(tmp, `${name} worktree`)
    git(clone, 'worktree', 'add', '-q', dir, '-b', 'wt')
    return { clone, dir }
  }
  const cases = [
    { label: 'plain clone', linked: false, plan: planA, sdlcTarget: false, want: '{"s":1}', wantPhases: '{"p":1}' },
    { label: 'linked worktree', linked: true, plan: planA, sdlcTarget: false, want: '{"s":1}', wantPhases: '{"p":1}' },
    { label: 'plan clone carrying .sdlc', linked: false, plan: planB, sdlcTarget: false, want: '{"s":2}', wantPhases: '{"p":2}' },
    { label: 'code clone carrying .sdlc', linked: false, plan: planA, sdlcTarget: true, want: '{"s":1}', wantPhases: '{"p":1}' },
  ]
  for (const { label, linked, plan, sdlcTarget, want, wantPhases } of cases) {
    const { clone, dir } = fresh(label.replace(/ /g, '-'), linked, sdlcTarget)
    const prompt = openPromotionPrPrompt({ ...base, targetRepoDir: dir, planRepoDir: plan })
    const script = seedCommandsFor(prompt)
    check(`${label}: the seed commands are present in the prompt`, script !== null)
    if (!script) continue
    const runIt = () => execFileSync('bash', ['-ec', script], { stdio: 'pipe' })
    runIt()
    runIt() // idempotent: a second run changes nothing
    const exclude = readFileSync(join(clone, '.git/info/exclude'), 'utf8').split('\n')
    check(`${label}: both state files land in the code clone's .claude/status (what wave_finalize reads)`, readFileSync(join(dir, '.claude/status/state.json'), 'utf8') === want && readFileSync(join(dir, '.claude/status/phases-waves.json'), 'utf8') === wantPhases)
    if (sdlcTarget) {
      check(`${label}: and into .sdlc/waves, where wave-status would look`, readFileSync(join(dir, '.sdlc/waves/state.json'), 'utf8') === want && readFileSync(join(dir, '.sdlc/waves/phases-waves.json'), 'utf8') === wantPhases)
    } else {
      check(`${label}: no .sdlc/ is created in a code clone that had none`, !existsSync(join(dir, '.sdlc')))
    }
    check(`${label}: each exclude line appears exactly once after two runs`, exclude.filter((l) => l === '.claude/status/').length === 1 && exclude.filter((l) => l === '.sdlc/waves/').length === 1)
    check(`${label}: git treats the seeded state as ignored`, git(dir, 'status', '--porcelain', '--', '.claude').toString().trim() === '')
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

// The workflow must forward the arg: a prompt builder nobody calls with planRepoDir fixes nothing.
const wf = readFileSync(join(here, '../../skills/nextwave/per-wave-workflow.js'), 'utf8')
check('workflow reads params.planRepoDir', /const PLAN_REPO_DIR = params\.planRepoDir \?\? null/.test(wf))
check('workflow passes planRepoDir to openPromotionPrPrompt', /openPromotionPrPrompt\(\{[^}]*planRepoDir: PLAN_REPO_DIR/.test(wf))

console.log(failed === 0 ? '\n  all checks passed' : `\n  ${failed} check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
