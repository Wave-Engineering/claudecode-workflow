# Portability assessments

How the kit judges, slice by slice, what it would take to work under more than one agent
tool. (#1466)

| Document | What it holds |
|---|---|
| [assessment-method.md](assessment-method.md) | The method. Start here. |
| [slice-inventory.md](slice-inventory.md) | The slices and a proposed order |
| **Pilot 1, publishing tested code** | |
| [push-gate-babelfish.md](push-gate-babelfish.md) | First assessor, on Claude Code |
| [push-gate-semaphore.md](push-gate-semaphore.md) | Second assessor, on Codex |
| [push-gate-comparison.md](push-gate-comparison.md) | Where they agreed, disagreed and settled |
| **Slice S1, protected branches, release branches and tags** | |
| [protected-refs.md](protected-refs.md) | Detailed assessment: what reminds an agent today, and server and credential options held for later |
| **Slice S2, checking commits and pushes for secrets** | |
| [secrets.md](secrets.md) | What the two secret hooks and a throwaway Git-run check stop on Codex, what gets past both, and what neither covers |
| [s2-trial/](s2-trial/README.md) | The trial's harness |
| **Slice S3, installing for one client without disturbing another** | |
| [install.md](install.md) | What `./install` writes, three routes to Codex tried, which hooks act there, and the installer shape proposed |
| [s3-trial/](s3-trial/README.md) | The trial's harness |
| **Slice S4, telling whether the safeguards are loaded** | |
| [safeguards-loaded.md](safeguards-loaded.md) | What the start marker and `./install --check` show, hook states on Codex, and the smallest check that would tell them apart |
| [s4-trial/](s4-trial/README.md) | The trial's harness |
| **Slice S5, starting a session that already knows the project's rules** | |
| [rules-at-start.md](rules-at-start.md) | Which instruction-file text a Codex session is sent at start, after a compaction and on resume, and which written rules no hook or gate script is there to enforce |
| [s5-trial/](s5-trial/README.md) | The trial's harness |
| **Slice S6, tracing work from issue to branch to PR** | |
| [work-tracking.md](work-tracking.md) | Whether the SDLC server's tools reach Codex and run there, what lets them, which checkout they act on, and what the credential has to do |
| [s6-trial/](s6-trial/README.md) | The trial's harness |
| **Slice S7, ready only after review and checks on the exact head** | |
| [review-gate.md](review-gate.md) | Which ways of making a PR ready the precheck gate's hook, scripts and server stop on Codex, what a pass proves, whether a reminder fires, and what ties a pass to a session |
| [s7-trial/](s7-trial/README.md) | The trial's harness |
| **Slice S8, merge only with the user's authority** | |
| [merge-authority.md](merge-authority.md) | Which ways of merging the kit's command hooks and server stop or call out on Codex, whether the action detector counts a merge, where merge authority comes from, whether a hook can see a server merge, and whether two agents in a checkout could share a grant holder's name |
| [s8-trial/](s8-trial/README.md) | The trial's harness |
| **Pilot 2, waking an idle agent** | |
| [wake-up.md](wake-up.md) | Shared contract, Claude Code, review and disagreements |
| [wake-codex.md](wake-codex.md) | The Codex configuration, by the second assessor |

The assessments are dated records. They describe the code and configurations named in them,
on the dates they give, and are not updated as the kit changes.

## Files named here that are not in this repository

| Name | Where it is |
|---|---|
| `scripts/codex-crewchat-wake`, `docs/codex-crewchat-prototype.md` | The prototype wake bridge and its notes, **uncommitted in the second assessor's checkout**. The script assessed has SHA-256 `b54bd20382cd2b03bf55f23d6b0bcefd9d1518378a94afb606f88e3a10acfb4d`. So pilot 2's Codex evidence cannot be rerun from this repository. |
| `waiter.py`, `doorbell.py` | The installed `crewchat-clients` package, version 0.4.1, from the `mattermost-crew` repository |
| `~/.claude/declared-toolchains.md`, `~/.claude/logs/context-metrics.jsonl` | Files a user's own installation reads or writes |
| `run-tests.sh` | A made-up filename used in one probe |
| `bridge-probe.py` | The harness used to check the bridge: an attachment to a chat message, and a copy in the first assessor's session scratch directory. See the review in [wake-up.md](wake-up.md). |
