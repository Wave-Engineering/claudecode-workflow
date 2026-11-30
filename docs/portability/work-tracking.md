# Slice S6: trace a piece of work from issue to branch to PR

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read at
`ab5b708`. 2026-11-30 (EST). (#1484)

This is an assessment with a trial. It builds no change and edits no skill, hook, installer
or `CLAUDE.md`.

## In short

- **Verdict for Codex 0.172.0, `codex exec`: needs redesign, narrowly.** The SDLC server's
  tools could be called, and `ibm`, `branch_create`, `work_item` and `pr_create` each did
  their passing case against a stand-in forge. The redesign is in the shared server: its
  tools are not told which checkout the work is in.
- **Verdict for Claude Code: needs redesign, narrowly, provisional,** for the same reason.
  One of the three affected tools was tried there.
- **When the intended work was in a second worktree and the server had started in the
  first, three tools acted on the first** (Codex). The calls named no checkout, and no agent
  shell moved. `ibm()` passed while the work's branch had no issue number.
  `branch_create` returned success and moved **the server's checkout** to the new branch.
  `pr_create` with no `head` gave the stand-in `gh` **the first checkout's branch**, with
  the caller's title and closing line.
- **`ibm` on a closed issue returns `ok: true`** with a warning.
- **On Codex, settings decide what works.** By default a slow server was missing from the
  model request and a broken one left no error; `required = true` fixed both. With nothing
  set for the server, `exec` in this harness refused each tool call, under approval policy
  `never`. The server did not get the client's `GH_TOKEN` unless `env_vars` named it.
  `enabled_tools` limited which tools the model was offered, with the bypass flag too.
- **Not settled:** whether `gh` can reach a login kept in the desktop keyring from the
  server's reduced environment.
- **Porting recommendation: port.** Expose only the tools these steps need, and approve
  them one by one. Approving the whole server also covers its merge tool.

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels).

- **tested (client)** means the real Codex binary made the tool call that a local stand-in
  model asked for, and the real SDLC server ran it. **The forge was a stand-in:** a script
  named `gh` that logs each call and returns made-up replies. So these results show what
  the server asked of `gh`, not what GitHub would do. They show nothing about what a real
  model chooses to call.
- **Effect checked** means that a repository's branch or the stand-in's log was read
  afterwards.
- Each case is **one run** unless it says otherwise.

The harness is in [s6-trial/](s6-trial/README.md).

## Client configurations

| | |
|---|---|
| **Client** | `codex-cli 0.172.0`, Linux x86_64, the binary [S3 records](install.md#client-configurations) |
| **Surface** | `codex exec --json` |
| **Model** | S3's local stand-in, extended to ask for a tool in the server's namespace. No credential. |
| **Trust and approvals** | Stated per trial. Either the bypass flag (`--dangerously-bypass-approvals-and-sandbox`) or the approval settings under test with no flag. No person was there to approve. |
| **Isolation** | S3's sandbox: no network, only the work directory writable |
| **What was loaded** | An empty client home: no kit, hooks, skills or instruction files. One MCP server: a copy of the installed `sdlc-server` binary, SHA-256 `17bcd8907e65afbf85f636f3faa68d46d1ba8a2c5918f0f43337a96ed2a08227`. Its startup line gives version 5.4.0. Source was read in its repository at `265d17b` (tag `v5.4.0`). That the binary was built from that commit is *inferred*. |
| **Load** | A shared 12-core host with a load of about 20 to 30 during the trials |

**Claude Code 2.1.332** was not put through the harness. One read-only call was made in the
assessor's own live session, and its server processes were looked at.

## About the slice

| Field | |
|---|---|
| **User outcome** | The user can trace a piece of work from issue to branch to PR |
| **Paired test** | **Wrong:** work with no issue, on a branch that does not name it, or on a closed issue; or a step that acts on other work. Expected: it is stopped or reported before a PR carries it. **Right:** an open issue, a branch naming it and a PR that closes it, with no extra step. **Also tested:** the tools being absent, and the work being in another worktree. |
| **Parts** | `CLAUDE.md`, `/issue`, `/ibm`, `/sdlc`, `/scp`, the SDLC server, `gh` or `glab`, `precheck-ac-gate.sh` |
| **Depends on** | S5, the SDLC tools and a forge credential |
| **Reach** | The server runs `git` and `gh` outside the client's shell, with whatever credential they find. Its tools can create and edit issues, labels and PRs, check out branches, and merge. *documented: the tool list; merging was not tried* In every case of the `ibm` trial, it also asked `gh` for the latest release of its own repository. *tested (client), effect checked* Issue text returned by a tool goes to the model provider. *inferred: tool output is part of the next request* |
| **Proposed layer** | Core |

### Guarantees

| # | Guarantee | Required strength | Source |
|---|---|---|---|
| G1 | No work begins without an issue, and the issue is marked started | The agent knows the rule, is reminded at the right moment and follows it | `CLAUDE.md`, "Issue Tracking Workflow"; strength from the [method](assessment-method.md#required-strength-for-workflow-guarantees) |
| G2 | The branch's name links it to its issue | The same | The same section |
| G3 | Work that is not linked to an open issue is reported before a PR carries it | A check says so, and the agent stops | The `/ibm` and `/scp` skills |
| G4 | The PR names the issue it closes | The same as G1 | `CLAUDE.md`, "PR/MR Description Format" |
| G5 | A step that reads or changes a checkout acts on the one the work is in, and changes no other | The result concerns the agent's work, or the step refuses | *Proposed.* Owner: the SDLC server. No written source was found; G2 to G4 are not met without it. |
| G6 | If the tools are missing or cannot be used, a person can see it before the work depends on them | A visible failure | *Proposed.* Owner: this slice, with [S4's check](safeguards-loaded.md#the-smallest-check) |
| G7 | The right path stays easy | No extra step for a normal piece of work | [Method](assessment-method.md#required-strength-for-workflow-guarantees) |

G5 is proposed, and the verdicts rest on it. The reason to hold the tools to it is that G2
to G4 are about **the work in hand**: tying a result to that work comes before any of them,
and is not extra scope. It matters only where one server serves more than one checkout.
**One server for each checkout, with the work kept in it,** is a smaller operating mode
that does without the change. It would rest on an instruction not to work in another
worktree, and it was not tried as a mode. *inferred; the second assessor's argument and
proposal*

Whether an issue is detailed enough to execute is a judgement rule. It was not assessed.

## The steps today

| Step | What performs it | What depends on one client |
|---|---|---|
| Create the issue | `/issue`: drafts it, lints it with `precheck-ac-gate.sh`, calls `work_item` | The skill's `{{args}}` templating and tool names. S3 showed that Codex [loads the skills](install.md#routes-to-the-second-client); no skill was run. |
| Mark it started | `branch_create` assigns the issue on GitHub; otherwise written instruction | None found |
| Create the branch | `git`, or `branch_create` | None found in `git` |
| Check the link | `ibm`, called by `/scp` and `/precheck` | The call as written passes no branch or repository |
| Commit and push | `/scp`, with the push and secret hooks | The hooks: see [S2](secrets.md) and [S3](install.md). Not rerun here. |
| Open the PR | `pr_create`, called by `/scpmr` | None found in the call. What makes the PR ready is S7. |

*documented: the skill files and `CLAUDE.md` at `ab5b708`*

**What reminds an agent that skips a step:** no hook in the settings template was found that
reminds it to have an issue, or to name the branch after one. The push hook's working-branch
pattern is `^(feature|fix|chore|doc)/.+`, which does not ask for a number. For any session,
it also lets a plain push to `kahuna/*`, `campaign/*` or `wave-*/*` through without a test
run, and `PUSH_GATE_EXTRA_BRANCH_RE` can add patterns. *documented:
`config/settings.template.json`, a search of `scripts/hooks/`, and
`scripts/hooks/workflow/pre-push-test-gate.sh`* The rest is written instruction and the
`ibm` call inside two skills. [S5 found the same](rules-at-start.md) for "have an issue
before starting work".

## Trials on Codex

All rows are *tested (client)*. The branch and forge columns are *effect checked*.

### Whether the tools are there

| Case | Result |
|---|---|
| Server registered, nothing else set | All 81 tools were offered, under the namespace `mcp__sdlc_server`. The server started in the project directory. |
| The same, in one creation trial under load | **The first model request had none; the second had all 81.** The call made in between was answered `unsupported call`. One occurrence. |
| Control: the delay wrapper set to 0 s, `required = true` | All 81 offered |
| A wrapper delays the server 8 s, default settings | The only request had no SDLC tools |
| The same, `required = true` | The client waited; all 81 offered |
| The server cannot start, default settings | **Exit 0, no SDLC tools, and no error item or error line** in either output beyond the stand-in model notice |
| The same, `required = true` | Exit 1, no model request, and the error names the server |
| A normal start, `required = true` | All 81 offered |

**Where the rows come from.** The first row is from an early run of `server-env.sh` without
`required = true`. That form of the script is [not
preserved](s6-trial/README.md#what-is-not-preserved); the kept one sets it, and offered the
same tools. The second is from a creation run, also not preserved. The control row and the
five below it are from `server-startup.sh`, which **was committed broken** from `24dd01e`
through `f85bcd1`: an edit made after the run, to add a lint comment, dropped a space, so
the delay wrapper could not start the server. The first results came from the script as it
was before that edit, which no commit holds. The corrected script, with the control row
added, was rerun, and those five rows came out as first reported.

**What reaches the server.** The client's own environment held `GH_TOKEN` and
`SQUAWK_URL`; the server's did not. It had `HOME`, `LANG`, `PATH` and `TERM`, plus the
shell's own variables, as the wrapper saw them. With `env_vars = ["GH_TOKEN"]`, the
stand-in `gh` saw the variable.

### Whether a call is allowed

No bypass flag in these rows. `exec` ran them under approval policy `never`, as its refusal
message says.

| Setting for the server | `ibm` | `label_list` |
|---|---|---|
| None | Refused: `MCP tool call requires approval, but approval policy is never` | Refused |
| `default_tools_approval_mode = "auto"` | Refused | Refused |
| `default_tools_approval_mode = "approve"` | Ran | Ran |
| `approval_mode = "approve"` for the `ibm` tool only | Ran | Refused |

**Which tools are offered is a separate setting.** With `enabled_tools = ["ibm"]`, the
model was offered **one** SDLC tool instead of 81. `ibm` ran, and a call to `label_list`
was answered `unsupported call`. That was so with the server approved, and also with the
bypass flag. One run of each.

A value that does not exist stopped the client at startup and listed the accepted ones:
`auto`, `prompt`, `writes`, `approve`. `prompt` and `writes` were not tried. What the
interactive interface asks a person was not tried.

### Each step

| Step | Should pass | Should be stopped or reported |
|---|---|---|
| `ibm` | Open issue, matching branch: `ok: true` | `main`, a branch with no number, and a missing issue: each `ok: false` with a reason. **A closed issue: `ok: true` with `warning`.** |
| `branch_create` | Checked out the new branch and assigned the issue | A name with no number, and a tree with an untracked file: each `ok: false`, branch unchanged |
| `work_item` | Asked `gh` to create the issue with its type label | A label the stand-in rejects: `ok: false`. A body without the expected sections was **still created**; the reply said `body_grammar.valid: false`. |
| `pr_create` | Gave `gh` the current branch as head, wrote the squash block and assigned the issue | No `squash_message`: `ok: false`, and no create call was logged |

`ibm` was run with the bypass flag; the other three with the whole server approved and no
flag.

**Steps with no row, and why:**

- **Mark it started.** The passing case is in the `branch_create` row: it asked `gh` to
  assign the issue. There is no case to stop: no check was found that notices an issue left
  unmarked.
- **Commit and push.** Not rerun: [S2](secrets.md) tried the secret checks on them, and
  [S3](install.md#s1s-hooks) the push refusals. S2 did not pass.
- **The lint step of `/issue`.** Not run: it is the shell script
  `precheck-ac-gate.sh`, run by the skill. Whether a model on the second client runs it
  needs a real model.

### The work is in another worktree

The server is started in one checkout, and a second worktree holds the branch for the work.
**The harness only creates the second worktree: no agent shell moved into it.** The call
itself carries nothing that says where the agent is.

| Call | Server's checkout | Work's worktree | Result |
|---|---|---|---|
| `ibm()` | `main` | a good branch | **Refused** good work: `main` is protected |
| `ibm()` | a good branch | a branch with no number | **Passed** bad work, reporting the other branch's issue |
| `ibm` with the work's `branch` | a good branch | a branch with no number | Refused to guess: it asks for `repo` too |
| `branch_create` | another piece of work's branch | a third branch | `ok: true`. **The server's checkout moved to the new branch;** the worktree did not change. |
| `pr_create`, no `head` | another piece of work's branch | the work's branch | `ok: true`. **`gh` was given the other checkout's branch** as head, with the caller's title and `Closes` line. |

`branch_create` refused a tree with uncommitted changes, so in the case above the move
needed a clean tree. A move under another session would change what its next commit lands
on. *inferred*

The PR case, on a real forge, could open a PR for the other work whose merge closes the
caller's issue. *inferred: the stand-in opened nothing*

**Why.** The adapters take the directory as `args.cwd ?? CLAUDE_PROJECT_DIR ??
process.cwd()`, and the three tools' input schemas offer no `cwd`. `ibm` calls `git` in the
server's own directory. *documented: `handlers/ibm.ts`, `handlers/branch_create.ts`,
`handlers/pr_create.ts` and `lib/adapters/*-github.ts` at `265d17b`*

## What was seen on Claude Code

- In the assessor's live session, with a temporary second worktree on a branch with no
  issue number, **`ibm()` reported the main checkout's branch and passed it.** The
  assessor's shell had not moved into the worktree. *tested (client), read-only, one call
  against the real forge*
- The client had two `sdlc-server` child processes, both started in the project directory.
  One had `CLAUDE_PROJECT_DIR` set to it and the other did not have the variable. Which one
  answered calls was not established. *tested, effect read from the process table*
- `branch_create` and `pr_create` were **not tried**, because the first would move a real
  checkout. That they behave as on Codex is *inferred* from the same server code.

The kit uses worktrees, among other things for [wave flights and
helpers](slice-inventory.md#slices). Whether any of today's paths calls these tools from a
worktree whose server was started elsewhere was **not checked**.

## What the credential has to do

From the calls the stand-in `gh` logged. *tested (client), effect checked, GitHub path
only*

| The steps asked `gh` to | Used by |
|---|---|
| Read the repository's default branch | `branch_create`, `pr_create` |
| Read an issue | `ibm` |
| Create an issue | `work_item` |
| List labels | `label_list` |
| List PRs for a branch | `ibm` |
| Create and view a PR | `pr_create` |
| Edit an issue's assignee | `branch_create`, `pr_create` |
| Read the latest release of the server's own repository | The server, at startup |

Pushing is `git`'s own work, with its own credential: an SSH key or a token. Creating a
label, which `/issue` may do, was not tried. The GitLab path was not tried.

**Not needed by these steps:** merging, changing repository or organization settings,
rulesets or branch protection, secrets or workflow files, and deleting anything. None of
those was asked for. *tested: absent from the logged calls of the cases run, which is not
every path of each tool*

Whether a credential can be limited to exactly this was not checked. A credential that can
push may well be able to merge, so the limit on merging rests on the workflow (S8), as the
[required strength](assessment-method.md#required-strength-for-workflow-guarantees) allows.
*inferred* No credential was created or changed.

**Where the credential is kept decides whether the server finds it.** A token only in the
environment needs `env_vars`. A file under `HOME` should be reachable, since `HOME` is
passed. *inferred; not tried* On the assessor's host, `gh` keeps its login in the desktop
keyring, and reaching a keyring usually depends on session variables that were not among
those passed. **Whether `gh` can authenticate from the server there is unknown.** Settling
it means using a real login, which this trial excluded: with the maintainer's agreement,
make one read-only call from Codex against a real repository, first without and then with
the session variables named in `env_vars`.

## Against the guarantees

Unless a cell says otherwise, the Codex column rests on the [trials on
Codex](#trials-on-codex), *tested (client)*. That no hook reminder was found is
*documented*, by the search [above](#the-steps-today). The Claude Code cells carry their
own basis.

| # | Codex 0.172.0, `codex exec` | Claude Code 2.1.332 |
|---|---|---|
| G1 | Not assessed: it needs a real model. No hook reminder was found for either client. | The same |
| G2 | `ibm` and `branch_create` refused a name with no number. No hook reminder. | The check is the same code. *inferred* |
| G3 | **Partly met.** Four wrong cases of `ibm`: three refused, the closed issue passed with a warning. It can pass the wrong checkout. | The wrong-checkout pass was seen; the rest is *inferred* |
| G4 | `pr_create` refused a call with no `squash_message`. A message without a closing line was not tried; the source refuses one (*documented: `handlers/pr_create.ts`, `lib/precheck-gate.ts` at `265d17b`*). A PR body without `Closes` was not tried. | Not tried |
| G5 | **Not met** | **Not met** for `ibm` (*tested (client)*, [one call](#what-was-seen-on-claude-code)); *inferred* for the other two |
| G6 | **Not met by default.** Three kinds of readiness are separate. **Startup:** `required = true` met it for a server that fails or is slow to start. **Tools offered:** read here from the model request; whether a user can see this was not checked. **Approval and login:** a tool can be offered and then refused, and a login that fails was not tried. | Not tried |
| G7 | With `required = true` and approval settings, each scripted passing call ran with no prompt. That normal work needs no extra step is *inferred*. | The step as it is today. *inferred* |

## Verdict and recommendation

| Client | Technical verdict |
|---|---|
| Codex 0.172.0, `codex exec` | **Needs redesign, narrowly.** The redesign is shared (G5). Of what was tried, startup, approval and a token variable were handled in settings; that the rest is adapter work is *inferred*, with G1 and the keyring login not settled. |
| Claude Code 2.1.332 | **Needs redesign, narrowly, provisional.** It rests on one tried tool of three and on the shared code. |

The missing part belongs in the shared layer: no setting in a client tells a long-running
server which checkout a call is about. *inferred: from the worktree trial and the server
source; no client setting that does it was found, and the search was not exhaustive* The
slice itself can still be walked with the tools as they are, from the checkout the server
started in. *inferred: the steps were tried one at a time*

**Porting recommendation: port.** Keeping today's mechanism on Codex is the smaller part:
the calls worked once configured. *tested (client), against the stand-in forge*

## Smallest change, proposed

None of this is built.

1. **In the server:** each tool that changes a checkout or the forge, **and each read that
   a gate relies on,** is bound to a checkout that it validates. The caller names it; the
   tool checks the repository and the branch or head there before acting, says in its reply
   what it used, and refuses when the context is ambiguous. A path that is not validated,
   or a `head` alone, does not show which checkout or repository the work is in. `/ibm`,
   `/scp` and `/scpmr` pass it.
2. **In the server:** `ibm` reports separately that the link check **failed**, that it
   **could not run**, and, within a failure, a **closed** issue and a **missing** one. A
   closed issue should not read as a pass. Before `ok` changes meaning, a caller that
   looks at finished work on purpose needs an explicit way to read it. Whether any caller
   does was not checked.
3. **Until then, in the skills,** from any worktree but the server's: pass `branch` and
   `repo` to `ibm`; pass `head` to `pr_create`; create the branch with `git`, not
   `branch_create`. This lowers the risk and proves nothing: with `repo` given, `ibm`
   takes the caller's word for the branch. *inferred from the source; of these, only `ibm`
   with `branch` alone was tried, and it refused*
4. **In the Codex profile that depends on these tools:** write `required = true`; name in
   `env_vars` what the credential and the other servers need, and no more. Treat what is
   offered and what is approved as two decisions. **Offer** with `enabled_tools` only the
   reviewed issue, branch and PR tools, with none that merges or promotes. **Approve**
   them one by one, according to what each does and what a person actually checks. Show
   that the profile in use honours both. Approving the whole server also covers
   `pr_merge` and the wave tools that merge, ahead of anything
   [S8](slice-inventory.md#what-s8-has-to-show) shows. Neither setting replaces a
   limited credential or the user's authority. *the two settings: tested above with `ibm`
   and `label_list`. That approving the whole server covers the merge tools: inferred from
   that setting and the tool list; no merge tool was tried. The rest is proposed*
5. **In S4's check:** report an SDLC server that is not registered or did not start.

## What this means for the milestone

The [inventory](slice-inventory.md#how-the-list-was-derived) records the second assessor's
report that, after a safe install, missing issue, branch and check tools would stop their
client first. This trial does not test their setup. It shows that registering the SDLC
server supplies those tools on this configuration: in an empty home they were offered, and
the five tried ran, against a stand-in forge. Between that and real work stand the
approval and environment settings, the open keyring question, and [S2](secrets.md), which
has not passed, so the second client does not push yet. *The supplied tools: tested
(client), as above. What still stands in the way: inferred, and the list may be
incomplete*

## Limits and what is not known

| Unknown | What would settle it |
|---|---|
| Whether `gh` can use a keyring login from the server | The call described [above](#what-the-credential-has-to-do) |
| Whether a real model on Codex calls these tools at the right moments, and follows the skills | Watch real sessions on a scratch repository. Needs a real credential: the maintainer's decision. |
| What the interactive interface shows for approvals | Run it with each setting, with a person present |
| What `branch_create` and `pr_create` do on Claude Code when the intended work is in a worktree other than the one the server started in | The creation trial with Claude Code as the client |
| Whether any caller uses `ibm` to look at a closed issue on purpose | Trace its callers before changing `ok` |
| Whether one server for each checkout holds as an operating mode | Say how a session is kept in its checkout, and watch real work |
| Whether today's wave or helper paths reach the worktree cases | Trace where each calls these tools, and which directory its server started in |
| The GitLab path | The same trials with a stand-in `glab` |

**Time box:** the work ran from about 11:28 to past 12:00 EST for the trials, with a pause,
and writing took it past the 60-minute ceiling.

## Safety record

- **No real credential was used in the Codex trials.** The one token variable held a made-up
  string. The sandbox had no network and the real home was hidden.
- **Nothing was created or changed on a forge,** and the trials pushed only to local
  scratch remotes. The Claude Code call read an issue and listed PRs.
- **The real client files were unchanged:** the
  [hash list](s3-trial/real-home-hashes.sh) of the real home's client settings, hook,
  instruction and skill files, 1693 lines, taken before the first trial, matched the one
  taken after each trial run.
- **The shared client binary** stayed at 0.172.0.
- **In the assessor's own checkout,** one temporary worktree and local branch were made for
  the Claude Code call and removed.

## Second assessor's review

Semaphore reviewed this document and its harness at `e777b21`, read-only. They ran no
harness, inspected no credential store and made no forge call. Their points, all adopted:

| Point | What changed |
|---|---|
| The redesign verdict holds if one server is to serve more than one checkout. G5 is a precondition of G2 to G4. Keep one server for each checkout as a smaller operating mode. | Said under [Guarantees](#guarantees) |
| For `ibm`, tell a failed check from one that could not run, and a closed issue from a missing one. Give deliberate readers of closed work a way before changing `ok`. | Item 2 of the [smallest change](#smallest-change-proposed), and an unknown |
| "From a second worktree" says more than ran. | The opening and the unknown's row now say where the work and the server were, and that no shell moved |
| Bind and validate the checkout for gate reads as well as changes. A path or a `head` alone is not proof. | Items 1 and 3 |
| Separate which tools are offered from which are approved; Codex documents `enabled_tools`. `required = true` suits a profile that depends on these tools. Keep startup, discovery and login readiness apart. | Item 4 and the G6 row. **The allowlist was then tried here;** the reviewer has not seen those results. |
| Say that the `exec` refusal was under policy `never` in this harness. | The opening and the approval table |

**Their observation of their own setup,** unchecked here: in their interactive 0.172.0
checkout, `codex mcp list` showed the chat server only, and their shell had a `GH_TOKEN`
variable. They looked only at whether it was present. They did not inspect the keyring. A
variable in a shell does not show what a server would inherit, so the keyring question
stays open. They also noted that S2's rule that the second client does not push still
applies.

No disagreement is left open. The reviewer has not seen the text as changed.
