// wave-status.js — the #688 wave-status persistence seam helper for per-wave-workflow.js.
//
// Design of record: docs/wavemachine-workflows-migration.md §3.3 (resumability) + §6.
// Seam contract: skills/nextwave/SEAMS.md (#688 — wave-status persistence).
//
// WHY A HELPER MODULE: the workflow script cannot call MCP/CLI directly (§3.3) — every
// side-effect is an agent() call. This module owns the two things that make persistence
// honor its contract WITHOUT bloating the loop:
//   1. the canonical DURABLE BLOB shape + path — the exact `{merged, pending, reworkCount,
//      reworkContext, idleRounds, groupsRun}` that rehydrate() (#686) reads back (same shape as REHYDRATE).
//   2. the agent PROMPTS that perform the durable side-effects idempotently:
//        - per newly-merged issue: wave_record_mr + wave_close_issue (sdlc-server)
//        - then overwrite the single per-wave blob file under .claude/status/.
//
// IDEMPOTENCY (SEAMS invariant 5): re-running persistIteration/persistTerminal with the
// same state is a no-op-or-overwrite, never a duplicate side-effect:
//   - wave_record_mr / wave_close_issue are keyed on issue_number → recording an
//     already-recorded MR or closing an already-closed issue is an overwrite/no-op.
//   - the blob is a FULL OVERWRITE of one file per wave → replaying identical state
//     produces a file whose rehydrate-core fields ({merged,pending,reworkCount,reworkContext,idleRounds,
//     groupsRun}) are identical; only the `updatedAt` metadata timestamp may differ.
//   - the terminal record is a single keyed wave-completion entry → overwrite, not append.

// ── Durable location (§3.3 — .claude/status/, NEVER /tmp; lesson_tmp_identity_boot_wipe) ──
// Resume state belongs in the TARGET REPO clone's .claude/status/ (gitignored, durable,
// reboot-surviving), alongside the wave the worktrees attach to.
export const statusDir = (targetRepoDir) => `${targetRepoDir}/.claude/status`

// #1558: ONE live wave per target clone. Two waves in one clone are not a supported mode, and the worktree
// setup's crash-recovery sweep deletes every other wave's worktrees, so a second wave used to destroy the
// first one's live flights. The clone carries one lock file instead. Its first line is the id of the wave that
// holds it and its modification time is that wave's heartbeat (the setup node of each group refreshes it, the
// terminal node releases it). A lock older than LIVE_WAVE_TTL_MIN minutes is a wave that died without releasing
// it. This is a fail-loud backstop for a dispatch that started two waves in one clone, not concurrency support.
export const LIVE_WAVE_TTL_MIN = 360
export const liveWaveLockPath = (targetRepoDir) => `${targetRepoDir}/.claude/.worktrees/.live-wave`

// One blob file per wave. Sanitize the wave id for a filesystem-safe name (W-3 → W-3,
// but a slash-bearing id can't become a path separator).
export const blobPath = (targetRepoDir, waveId) =>
  `${statusDir(targetRepoDir)}/wave-${String(waveId).replace(/[^A-Za-z0-9._-]/g, '_')}.json`

// ── The canonical durable blob (the EXACT shape rehydrate() reads back) ──────────────
// state-in uses Sets + numeric-keyed reworkCount (loop-native). toBlob() normalizes to
// the JSON-round-trippable REHYDRATE shape: integer arrays + a plain object. Keys are
// kept numeric-as-string only where JSON forces it (object keys); rehydrate() Number-casts
// them back (per-wave-workflow.js seeds reworkCount with Number(k)). Arrays stay integers.
export function toBlob(state) {
  const intList = (v) => [...(v ?? [])].map(Number).sort((a, b) => a - b)
  const rework = {}
  for (const [k, v] of Object.entries(state.reworkCount ?? {})) {
    const n = Number(k)
    if (Number.isFinite(n)) rework[String(n)] = Number(v) // string keys: JSON-stable; rehydrate Number-casts
  }
  // #1213: why each re-opened issue was sent back, and the head reconcile rejected, so a resumed
  // run hands the rework flight its reason. A merged issue's entry is spent, so it is dropped.
  const mergedSet = new Set(intList(state.merged))
  const reworkContext = {}
  for (const [k, v] of Object.entries(state.reworkContext ?? {})) {
    const n = Number(k)
    if (!Number.isFinite(n) || mergedSet.has(n) || !v || typeof v.reason !== 'string') continue
    reworkContext[String(n)] = { reason: v.reason, head: typeof v.head === 'string' ? v.head : null }
  }
  // #1544: how each merged flight actually landed ({issue: pr_merge's merge_method label}), so the
  // promotion body and a resumed run can say which method was used. Only a still-merged issue keeps one.
  const flightMerges = {}
  for (const [k, v] of Object.entries(state.flightMerges ?? {})) {
    const n = Number(k)
    if (Number.isFinite(n) && mergedSet.has(n) && typeof v === 'string' && v) flightMerges[String(n)] = v
  }
  return {
    waveId: state.waveId ?? null,
    schema: 1, // blob schema version — lets rehydrate() (#686) detect/upgrade old shapes
    updatedAt: state.updatedAt ?? null, // stamped by the persist agent at write time (wall clock)
    // ── the REHYDRATE-shaped loop blob ──
    merged: intList(state.merged),
    pending: intList(state.pending),
    reworkCount: rework,
    reworkContext,
    flightMerges,
    idleRounds: Number(state.idleRounds) || 0,
    groupsRun: Number(state.groupsRun) || 0,
    // ── terminal disposition (written by persistTerminal; absent until the wave ends) ──
    terminal: state.terminal ?? null, // { disposition: 'promoted'|'held', detail, at } | null
  }
}

// ── persistIteration agent prompt ───────────────────────────────────────────────────
// Performs BOTH durable side-effects in one agent turn (the script can't do them itself):
//   1. per newly-merged issue, the sdlc-server MCP calls (idempotent),
//   2. the full-overwrite blob write.
// `newlyMerged` is the issues merged THIS iteration that still need their MR recorded +
// issue closed; `blob` is the already-normalized object to write verbatim.
// #1046/#1052 — WHERE THE ISSUE CLOSES. Until #1052 this node closed the issue on the platform at
// the moment its flight merged into kahuna. Under the campaign shape that is factually wrong: the
// work is on a campaign branch, the protected branch has not been written, and nothing has shipped.
// A closed issue is the board's claim that the work is delivered, and closing here would make that
// claim N waves early — then a campaign abort would leave a trail of closed issues for work that
// was deleted. So: durable engine state (wave_close_issue) is recorded HERE, because the flight
// genuinely did land on the integration base; the PLATFORM close moves to the campaign's release
// node (campaign-loop.js releaseMergePrompt step 2), which runs after the one trunk merge.
//
// `inCampaign` selects between the two. A standalone /nextwave wave in `auto` mode promotes straight
// to the protected branch, so for it merge and release coincide and the platform close still belongs
// here — there is no later node to do it, and omitting it would silently stop closing issues.
//
// `deferPlatformClose` (#1497) is the third shape: a standalone wave in `interactive` mode. The engine
// returns `promoted: false` and a person routes the promotion, which may be rejected, so the flight's
// merge into the kahuna branch is NOT the delivery either. It defaults to `inCampaign`, so every
// existing caller keeps its behavior; the workflow passes true for interactive mode.
export function persistIterationPrompt({ waveId, targetRepo, kahunaBranch, newlyMerged, blob, path, inCampaign = false, deferPlatformClose = inCampaign, integrationBase }) {
  const closeStep = inCampaign
    ? [
        `    c. Record the merge in DURABLE ENGINE STATE ONLY — do NOT close the issue on the platform:`,
        `         - wave_close_issue(issue_number=<n>) — updates durable wave state (NO-OP if already`,
        `           closed). This records that the flight LANDED, which it did.`,
        `         - Do NOT run 'gh issue close' / 'glab issue close'. This wave landed on`,
        `           ${integrationBase || 'the campaign branch'}, NOT the protected branch — the work has`,
        `           not shipped yet, and a closed issue would claim it had (#1046/#1052). The campaign's`,
        `           release node closes these issues after the single protected-branch merge. If the`,
        `           campaign is later aborted, these issues must still be open.`,
        `         - Leave the issue in its in-review/In Test marker if the project has one; never set a`,
        `           terminal state by hand before the merge that earns it.`,
      ]
    : deferPlatformClose
      ? [
          `    c. Record the merge in DURABLE ENGINE STATE ONLY — do NOT close the issue on the platform:`,
          `         - wave_close_issue(issue_number=<n>) — updates durable wave state (NO-OP if already`,
          `           closed). This records that the flight LANDED on ${kahunaBranch}, which it did.`,
          `         - Do NOT run 'gh issue close' / 'glab issue close'. This is an INTERACTIVE wave: the`,
          `           promotion into the protected branch is routed by a person after the gate, and may be`,
          `           rejected, so nothing has been delivered yet and a closed issue would claim it had`,
          `           (#1497). The issue is closed after the promotion MR/PR merges, by the person or agent who`,
          `           lands it: a closing keyword ("Closes <owner>/<repo>#N") in the promotion MR/PR body, or`,
          `           'gh issue close' / 'glab issue close' by qualified ref once it has merged.`,
          `         - Leave the issue in its in-review/In Test marker if the project has one; never set a`,
          `           terminal state by hand before the merge that earns it.`,
        ]
      : [
        `    c. Close the issue on BOTH surfaces (idempotent; runs for EVERY newly-merged issue,`,
        `       regardless of which merge path A/B/C landed it). This is a STANDALONE wave — it promotes`,
        `       straight to the protected branch, so its merge IS the delivery:`,
        `         - wave_close_issue(issue_number=<n>) — updates durable wave state (NO-OP if already closed).`,
        `         - Platform-close the issue itself: a kahuna-targeted MR/PR does NOT auto-close via`,
        `           "Closes #N" because the kahuna branch is not the protected base, so close it explicitly —`,
        `           GitHub: gh issue close <n> -R ${targetRepo} ; GitLab: glab issue close <n> (use the`,
        `           project's platform). Closing an already-closed issue is a NO-OP (#633).`,
      ]
  return [
    `You are the wave-status PERSISTENCE node for wave ${waveId} of ${targetRepo}. You perform two`,
    `DURABLE, IDEMPOTENT side-effects, then return. Do NOT do any other work.`,
    ``,
    `STEP 1 — per newly-merged issue (record MR${deferPlatformClose ? '' : ' + close'}), idempotent:`,
    `  Newly-merged issues this iteration: [${newlyMerged.join(', ') || 'none'}].`,
    `  For EACH, in order:`,
    `    a. Resolve the merge reference into ${kahunaBranch}: the PR/MR that merged the issue's`,
    `       flight branch (<type>/<n>-${waveId}-<slug>, #848) into ${kahunaBranch}. Use the merge-commit or`,
    `       PR ref if discoverable (gh -R ${targetRepo}); else fall back to the ref "${kahunaBranch}".`,
    `    b. Call wave_record_mr(issue_number=<n>, mr_ref=<resolved ref>). This is keyed on the issue —`,
    `       re-recording an already-recorded issue is an OVERWRITE, not a duplicate. Safe to repeat.`,
    ...closeStep,
    `  If a tool errors, record it in notes and CONTINUE — persistence must not halt the wave.`,
    ``,
    `STEP 2 — write the durable loop blob (full overwrite, idempotent):`,
    `  Write EXACTLY this JSON to the file ${path} (create parent dirs as needed; mkdir -p the`,
    `  .claude/status/ directory first). Overwrite any existing content — do NOT merge or append.`,
    `  This file is the resume substrate rehydrate() (#686) reads back. Write the object EXACTLY as`,
    `  given, changing ONLY the "updatedAt" field to the current ISO-8601 time — every other field verbatim:`,
    ``,
    JSON.stringify(blob, null, 2),
    ``,
    `Return: persisted (true if the blob file was written), recorded (array of issue numbers whose`,
    `MR+close you performed), path ("${path}"), notes (1-2 sentences; include any tool error).`,
  ].join('\n')
}

// ── persistTerminal agent prompt ────────────────────────────────────────────────────
// Records the wave's terminal disposition into BOTH (a) wave-status's wave-completion
// record (so the campaign driver's cold-start rehydrate can prune an integrated wave, §5),
// and (b) the durable blob's `terminal` field (so a resume sees the same disposition).
//
// #1052: the disposition vocabulary stays `promoted | held` — it is a persisted durable value that
// mid-campaign resumes and the wave-status CLI both read, so renaming it would strand every
// in-flight campaign's records for a vocabulary improvement. What changed is what it MEANS:
// "landed on the integration base", which the campaign loop reads through isIntegrated(). The
// campaign's release is recorded separately, once, by the release node.
// #1543: the engine's own fingerprint is computed at build time (bundle.mjs) and handed in, so the agent never has to
// find the engine script. 32 lowercase hex, or null (an unbundled source run, or anything else).
export const ENGINE_FINGERPRINT_RE = /^[0-9a-f]{32}$/
// #1542: `stateRepoDir` is the clone that holds the wave's state (`path`, and the .claude/status/ the CLI resolves): the
// plan repo in a cross-repo run, else the wave's own clone (the default, so a single-repo prompt is unchanged). The git
// diff in STEP 3a is still the target clone's: that is where the wave's files are.
export function persistTerminalPrompt({ waveId, targetRepo, targetRepoDir, stateRepoDir = targetRepoDir, kahunaBranch, integrationBase, disposition, detail, blob, path, trajectoryEntry, engineFingerprint = null }) {
  const stateClone = stateRepoDir === targetRepoDir ? 'the target clone' : 'the plan clone (not the target clone: the wave state lives there)'
  return [
    `You are the wave-status PERSISTENCE node for wave ${waveId} of ${targetRepo}. Record the wave's`,
    `TERMINAL disposition durably + idempotently, then return. Do NOT do any other work.`,
    ``,
    `Disposition: "${disposition}" (one of promoted | held). Detail: ${JSON.stringify(detail)}.`,
    `"promoted" here means the wave LANDED ON ITS INTEGRATION BASE (${integrationBase}) — inside a`,
    `campaign that is the campaign branch, not the protected branch (#1052). The wave-completion`,
    `record is what lets the campaign advance and prune on resume; it is NOT a delivery claim.`,
    ``,
    `STEP 0 — release the clone's live-wave lock (#1558), FIRST and best-effort: this wave is no longer running, whatever its disposition, and a`,
    `  later step that fails must not leave the next wave of a campaign locked out. The lock is ${liveWaveLockPath(targetRepoDir)}. Remove it ONLY if`,
    `  its first line is exactly "${waveId}":`,
    `    [ "$(head -n 1 ${liveWaveLockPath(targetRepoDir)} 2>/dev/null)" = "${waveId}" ] && rm -f ${liveWaveLockPath(targetRepoDir)}`,
    `  If it names another wave, or there is no lock, leave it alone: it is not yours (this wave may be the one that was refused).`,
    ``,
    ...(disposition === 'promoted'
      ? [
          `STEP 1 — wave-completion record (idempotent, PROMOTED): the wave landed on ${integrationBase},`,
          `  so mark it COMPLETED and advance the campaign pointer. Run FROM ${stateClone}`,
          `  so the CLI resolves the same .claude/status/ that holds the blob (the pre-flight`,
          `  'command -v wave-status' probe guarantees the deployed console command is on PATH):`,
          `    cd ${stateRepoDir} && wave-status complete ${waveId}`,
          `  Pass the waveId EXPLICITLY (never rely on current_wave — ENG-1/#846: keying off a drifted`,
          `  current_wave marks the wrong wave). 'complete' is idempotent for an already-completed wave.`,
        ]
      : [
          `STEP 1 — wave-completion record (idempotent, HELD): the wave did NOT land on ${integrationBase}`,
          `  (gate HOLD/SKIPPED, reconcile-blocked, or PASS-not-promoted). Mark it HELD and do`,
          `  NOT advance the campaign pointer — NEVER call 'complete' on a held wave (ENG-1/#846: a`,
          `  'completed' write on a non-promoted exit corrupts durable resume/prune state). Run FROM`,
          `  ${stateClone} so the CLI resolves the same .claude/status/ (the pre-flight`,
          `  'command -v wave-status' probe guarantees the deployed console command is on PATH):`,
          `    cd ${stateRepoDir} && wave-status hold-wave ${waveId} --detail <detail>`,
          `  Pass the waveId EXPLICITLY. Quote <detail> safely for your shell (it may contain colons/`,
          `  apostrophes); the exact detail is: ${JSON.stringify(detail)}. 'hold-wave' is idempotent`,
          `  (re-holding only refreshes the detail).`,
        ]),
    ``,
    `STEP 2 — stamp the durable blob (full overwrite): write EXACTLY this JSON to ${path} (mkdir -p`,
    `  the .claude/status/ dir first; overwrite, do not merge). Its "terminal" field carries the`,
    `  disposition so a resume sees it. Write EXACTLY as given, changing ONLY "updatedAt" and`,
    `  "terminal.at" to the current ISO-8601 time — every other field verbatim:`,
    ``,
    JSON.stringify(blob, null, 2),
    ``,
    `STEP 3 — append this wave's entry to the DURABLE CROSS-WAVE TRAJECTORY (#748 — the #750 wave-`,
    `  oversight judgment seed). The base entry below is authored by the loop; you ADD two best-effort,`,
    `  shell-derived fields, then upsert it. The append is idempotent per wave (keyed on the wave id —`,
    `  re-running OVERWRITES this wave's entry, never duplicates), so it is safe on resume.`,
    `    a. Compute "files_touched": the changed-file set of THIS WAVE — diffed against its own`,
    `       integration base, so in a campaign it is what this wave added on top of the waves before`,
    `       it, not the whole campaign re-attributed to every wave (which would make the oversight`,
    `       judge's per-wave file sets monotonically grow and read as a hotspot, #1052):`,
    `         git -C ${targetRepoDir} diff --name-only ${integrationBase}...${kahunaBranch}`,
    `       and put the resulting path list (JSON array of strings) on the entry. On any git error,`,
    `       set files_touched to [] and note it — do NOT fail the step.`,
    ...(ENGINE_FINGERPRINT_RE.test(engineFingerprint || '')
      ? [
          `    b. Set "engine_fingerprint" to EXACTLY "${engineFingerprint}" (the engine computed it; copy it verbatim).`,
          `       This is a CONFOUND-CONTROL annotation (engine drift mid-campaign), best-effort only.`,
        ]
      : [
          `    b. Set "engine_fingerprint" to null. The engine has no fingerprint to give you.`,
          `       This is a CONFOUND-CONTROL annotation (engine drift mid-campaign), best-effort only.`,
        ]),
    `       Do NOT look for the engine script, hash it, or search for it: never run find, bfs, fd, du, or a recursive grep/rg`,
    `       from / or $HOME, or on any mount. Network and FUSE mounts make that walk unbounded (#1543).`,
    `    c. Merge a + b into this base entry (every other field verbatim), then upsert it. To avoid`,
    `       ANY shell-quoting hazard — the entry carries free-text concerns/deferrals/detail that`,
    `       routinely contain apostrophes ("doesn't", "can't"), which would break an inline '...'`,
    `       command — WRITE the merged JSON to a temp file (e.g. ${path}.traj.json) and pass that`,
    `       FILE PATH to the CLI (trajectory-append accepts a path OR '-'). Use the deployed`,
    `       'wave-status' console command run FROM ${stateClone} so it resolves the same`,
    `       .claude/status/ that holds the blob above (NOT 'python3 -m wave_status', which only`,
    `       resolves inside the kit repo; the pre-flight 'command -v wave-status' probe guarantees it):`,
    `         printf '%s' <merged-entry-json> > ${path}.traj.json   # write via your file-write tool, not shell`,
    `         cd ${stateRepoDir} && wave-status trajectory-append ${waveId} ${path}.traj.json`,
    `       The upsert is idempotent per wave id (re-running OVERWRITES this wave's entry); the temp`,
    `       file may be left in place or removed.`,
    `       Base entry (do NOT change these fields; only ADD files_touched + engine_fingerprint):`,
    ``,
    JSON.stringify(trajectoryEntry, null, 2),
    ``,
    `Return: persisted (true if the blob was written), disposition ("${disposition}"), path ("${path}"),`,
    `trajectory_appended (true if STEP 3's CLI upsert succeeded), notes (1-2 sentences; include any tool`,
    `error — persistence must NEVER halt the wave, so a soft-fail is a note, not a throw).`,
  ].join('\n')
}
