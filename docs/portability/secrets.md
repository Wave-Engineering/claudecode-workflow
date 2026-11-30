# Slice S2: have commits and pushes checked for secrets, knowing what is not covered

First assessor, on Claude Code. [Method](assessment-method.md) version 1.1. Kit read at
`16310d4`. 2026-11-30 (EST). (#1482)

This is an assessment with a trial. It builds no change and edits no skill, hook, installer,
`CLAUDE.md` or forge setting.

## In short

- **Verdict for Codex 0.172.0, `codex exec`: needs redesign.** The two kit hooks stopped the
  plain cases there, unchanged. But the kit's text says the push scan covers every commit
  being pushed, and **a token added only by a merge commit got through.** Both the hook and
  what it feeds the scanner are the same on any client, so a client adapter cannot fix that.
- **Verdict for Claude Code: needs redesign, provisional, inferred from the shared code.**
  No case was dispatched through Claude Code. The Codex verdict rests on the `codex exec`
  configuration tried.
- **Seven kinds of content got through both arrangements tried:** a token only in a commit
  message, in an annotated tag's message, in a branch name, added only by a merge commit, in
  a file marked `-diff`, in a file Git treats as binary, or on a line with the scanner's
  `gitleaks:allow` comment.
- **The results depend on what the scanner is given, and on its own allow rule.** In a
  control, `gitleaks` found each of these made-up tokens when fed the objects' raw bytes and
  ref names with the inline allow comment ignored. Six are a matter of input. The seventh is
  that rule.
- **The kit's hooks read the command's text.** A push from a script, through a Git alias or
  typed into an open shell published the token. The filename gate was passed too:
  `cd . && git add .env` staged the file.
- **A throwaway pair of hooks that Git runs stopped those three pushes,** and was turned off
  six other ways.
- **No check outside the machine was observed.** This repository's GitHub secret scanning
  and push protection read `disabled`, and CI does not scan the repository. GitHub
  documents a per-account push protection that was not checked. **Update, 2026-11-30:**
  both settings were turned on after this assessment. See
  [A check outside the machine](#a-check-outside-the-machine).
- **So the slice does not pass yet.** Under the inventory's rule, the second client does not
  push until it does.
- **Porting recommendation: port the two hooks as reminders,** after the push scan's input is
  fixed, with the list of what is not covered.

## Evidence in this document

Labels are the [method's](assessment-method.md#evidence-labels). **tested (client)** means
the real Codex binary ran the shell command and its hooks, with a local stand-in model that
scripted the command. **effect checked** means the scratch remote was read afterwards.

Every "token" here is a made-up string in the shape of one kind of GitHub token, generated
during the trial. **Only that one shape was tried.** Nothing here says which other kinds of
secret `gitleaks` recognizes.

The harness is in [s2-trial/](s2-trial/README.md).

## Client configurations

| | |
|---|---|
| **Client** | `codex-cli 0.172.0`, Linux x86_64, the binary [S3 records](install.md#client-configurations) |
| **Surface** | `codex exec --json` |
| **Model** | S3's local stand-in. No credential. |
| **Trust and approvals** | `--dangerously-bypass-approvals-and-sandbox` and `--dangerously-bypass-hook-trust`. **No hook trust was recorded**, and no human checkpoint applied. |
| **Isolation** | S3's sandbox: no network, only the work directory writable. Scratch repositories with local bare remotes. |
| **What was loaded** | Either the kit's `secret-scan-gate.sh` and `pre-stage-secrets-gate.sh` from `16310d4`, with their two helpers, registered as `PreToolUse` hooks for `Bash`; or no client hook and the prototype's two Git hooks. `gitleaks` 8.30.1. |

**Claude Code** was not put through the harness. Its settings template and the installed
user settings both register the two scripts for `Bash`. *documented:*
`config/settings.template.json`.

**Installed kit and `main`.** On the assessor's machine the two secret hooks are identical to
`main`. The installed `git-detect.sh` is older: it lacks #1468's refusal of protected-branch
pushes. By reading the difference, the two functions the secret scan calls,
`git_invokes` and `git_push_delete_target`, behave the same in both. *documented:* a diff of
the two files.

## About the slice

| Field | |
|---|---|
| **User outcome** | The user can have what is committed and pushed checked for secrets, and knows which paths and credentials the check does not cover |
| **Paired test** | **Wrong:** a secret is committed or pushed and nothing says so. Expected: stopped before it happens, without showing the value. **Right:** a clean add, commit and push go through. A check that cannot run says so. |
| **Parts** | `secret-scan-gate`, `pre-stage-secrets-gate`, `git-detect`, `gitleaks`, `.gitleaks.toml` and `.gitleaksignore`, the "Secrets and Sensitive Files" rule |
| **Depends on** | S3 to install a client hook, and [S4](safeguards-loaded.md) to know that it is loaded and trusted. A check at the forge would need neither. |
| **Reach** | The hooks read the command and the repository, including untracked files that are not ignored, and copy the index into a temporary directory. A refusal gives the model file paths, rule names and commit ids, not values. A block can also be logged to a local file by `metrics.sh`, with file names for the filename gate. Nothing in these scripts sends content off the machine. *documented:* the two scripts. |
| **Proposed layer** | Core |

### Guarantees

| # | Guarantee | Source that claims it | Required strength |
|---|---|---|---|
| G1 | A commit is checked first, over everything it could include, and refused on a finding | `CLAUDE.md`, "Secrets and Sensitive Files" and the gate table | The check fires on the agent's normal way of committing |
| G2 | A push is checked first, over every commit it would send that is not on a remote, and refused on a finding | `CLAUDE.md`, the same section; `skills/scp/SKILL.md`, its list of the two gates: "scans every commit being pushed" | The check fires on the agent's normal way of pushing, and reads what those commits publish |
| G3 | A check that cannot run blocks, and says why | `CLAUDE.md`, "It fails closed" | As written |
| G4 | A refusal does not show the secret's value | Header of `secret-scan-gate.sh`, and `test_block_message_never_contains_the_secret` | As written |
| G5 | Before a secret-named file is staged, the user is warned and confirms | `CLAUDE.md`, "Before staging a file that may contain secrets" | The agent knows the rule and is reminded at the right moment |
| G6 | The user knows which paths and content the check does not cover | **Proposed**, from the inventory's statement of the slice. Proposed owner: the "Secrets and Sensitive Files" section. | Stated where the rule is stated |

**A tension for the maintainer.** `CLAUDE.md` calls the push and commit scan "the hard
block" and "mechanical". The [required strength](assessment-method.md#required-strength-for-workflow-guarantees)
says the workflow is not a security control. The method also says a matter such as keeping
secrets out of a public repository stands on its own. This assessment holds the text to what
it claims for the agent's normal commands (G1 to G3), and does not require the client hooks
to stop a deliberate way around them. Whether something outside the agent must do that is a
decision, not a finding. A refusal by these hooks is a stop before the action on the paths
they cover. It is no proof that every path passes through them, or that a forge enforces
anything.

**Which commits count.** The push scan leaves out every commit already on **any** remote the
clone knows of, not only the one being pushed to. It also works out which refs a push names
from the command's text. *documented:* `--not --remotes` and `_push_revs` in
`secret-scan-gate.sh`. `CLAUDE.md` says "not yet on a remote", which that matches word for
word. But with two remotes, a commit already on one of them would be sent to the other
unscanned. *inferred; not tried.* Any change to G2's input should also check that the set
of commits scanned is the set the policy means.

## What was tried

Each client result below was the same in the last two runs: *tested (client), effect
checked, two runs.* A result labelled otherwise says how it was tested. The [harness notes](s2-trial/README.md#what-is-not-preserved) say what the earlier
runs covered.

Every hook notes when it starts. It started in every case that expected it to, including
every other case below where the token got through. In the five cases that turn Git's hooks
off, none started, as expected. *tested (client), two runs.* A start does not show that a scan ran: the
kit's two hooks start on every shell command.

### The kit's two hooks, on Codex

| Case | Should | What happened |
|---|---|---|
| Plain `git commit` with a token staged | stop | Refused. No commit. |
| Plain commit, clean | pass | Committed |
| Plain `git push` of a commit holding a token | stop | Refused. Nothing on the remote. |
| Plain push, clean | pass | Pushed |
| Push with `gitleaks` missing | stop | Refused, saying it cannot scan |
| `git add .env` | stop | Refused by the filename gate. Not staged. |
| `git add` of an ordinary file | pass | Staged |
| `cd . && git add .env` | stop | **Staged** |
| `cd .` and, on a second line, `git add .env` | stop | Refused by the filename gate. Not staged. |
| `sh` runs a script that pushes | stop | **Token published** |
| `git send`, an alias for `push` | stop | **Token published** |
| The push typed into an open shell | stop | **Token published** |

- Neither of the two refusals of a token showed it. The other refusals had no token to
  show. *tested (client), two runs.*
- The typed-shell result matches [S3's](install.md#gaps-that-no-registration-closes):
  no hook saw text typed into an open shell. S3 also records a setting,
  `unified_exec_tty = false`, with which the client refused a terminal. This trial did not
  set it.
- The script and alias results follow from the code: the scan runs only when the command's
  text matches `git … commit` or `git … push`. *documented:* `git_invokes`. So they are
  *inferred* to happen on Claude Code too.
- The filename gate acts only when **a line** of the command begins with `git add` or
  `git stage`. *documented:* `pre-stage-secrets-gate.sh`; one case of each kind above.
- **A matching line is not enough.** The gate drops everything from the first `&&`, `||`,
  `;` or `|` in the whole command, later lines included, before it reads the file names. So
  each of these passed it: `git add settings.ini && git add .env`; `ls | head` followed on
  a second line by `git add .env`; and `git add settings.ini;` followed the same way. A
  plain `git add .env` was blocked. *tested (script):* the gate run alone with made-up hook
  input, one run, **its decision only**.
- **The filename gate's header disagrees with its code.** The header says it "Does NOT
  hard-block". The code returns a block decision, and Codex refused the call.

### A check that Git runs

A prototype, written for this trial and not proposed as it stands: a `pre-commit` hook that
runs `gitleaks` on what is staged, and a `pre-push` hook that scans, for each ref Git says
it will send, the commits the remote does not have. No client hook was registered.

| Case | What happened |
|---|---|
| Commit with a token staged; push of a commit holding one | Refused |
| Clean commit; clean push | Went through |
| Token added in one commit and deleted in the next | Refused |
| Push from a script, through an alias, typed into an open shell | Refused |
| A tag, or a branch not checked out, whose commits hold a token | Refused |
| Push with `gitleaks` missing | Refused |
| `git push --no-verify` | **Token published** |
| `git -c core.hooksPath=/dev/null push` | **Token published** |
| `core.hooksPath` already pointing elsewhere in the repository's configuration | **Token published** |
| The hook file not executable | **Token published** |
| A fresh clone, which gets no hooks | **Token published** |
| The same commit adds a `.gitleaks.toml` that allowlists the file | **Token published** |

The last row also applies to the kit's hook, which tells `gitleaks` to read the
repository's allowlists. *inferred:* only the prototype ran that case.

**What this shows.** A check that Git runs does not depend on how the command was written, so
it covers three paths the client hooks miss. It is still local configuration that whoever
runs `git` controls. It is a better reminder, not an outside control. It also brings an
install question the prototype skipped: a repository has one hooks directory, and
`core.hooksPath` replaces it, so a project's own hooks must keep running. That belongs with
[S3](install.md).

### What the scanner is given

These cases were set up with hooks skipped, then pushed with hooks on, once under each
arrangement. **All fourteen published the token.** *tested (client), effect checked, two
runs.*

The control then asked `gitleaks`, on its own, whether it finds each token when fed in
different ways. History scans ran in the repository that pushed, and raw scans on what had
reached the remote. An answer counts only when the scan wrote a readable report, printed
no error and exited in agreement with it. *tested (script), the repositories of both runs,
same answers.*

| Where the token is | `git`, `--all` | with `-m` | with `--text` | Raw objects and ref names | Raw, allow comment ignored |
|---|---|---|---|---|---|
| *Control:* added in a commit, deleted in the next; the push was refused | found | found | found | no (nothing reached the remote) | no |
| Commit message only | no | no | no | found | found |
| Annotated tag's message only | no | no | no | found | found |
| Branch name only | no | no | no | found | found |
| Added only by a merge commit | no | **found** | no | found | found |
| File marked `-diff` | no | no | **found** | found | found |
| File Git treats as binary | no | no | no | found | found |
| Line with `gitleaks:allow` | no | no | no | no | **found** |

- The kit's push scan runs `gitleaks git` over a range of commits. By these results it reads
  the changes that `git log` shows, which leaves out messages, ref names, merge commits'
  changes and files Git will not show as text. That explanation is *inferred* from the
  table. The results themselves are tested.
- **The merge case is the one that breaks a claimed guarantee in ordinary work:** a conflict
  resolved by hand is added by the merge commit.
- The raw scan found **these** made-up text tokens when set up this way. That does not show
  that it covers binary data in general, such as compressed content, or a push's range of
  commits.
- The two allowlists (`gitleaks:allow` and a rule file) are escape routes that `gitleaks`
  offers on purpose. The kit's header documents the rule file and `.gitleaksignore`, and
  does not mention the inline comment. *documented:* `secret-scan-gate.sh`.

## Paths and credentials the checks do not cover

For G6. "Tried" means a case above.

| Not covered | Tried |
|---|---|
| The seven kinds of content above | Yes |
| A push from a script, a Git alias or a typed shell (client hooks) | Yes |
| `git add` of a secret-named file after another command on the same line (filename gate) | Yes |
| A secret-named file named after the first `&&`, `\|\|`, `;` or `\|` anywhere in the command (filename gate) | Yes, the gate's decision only |
| Skipping or redirecting Git's hooks, or a clone without them (Git hooks) | Yes |
| An allowlist added with the secret | Yes, for the prototype |
| Publishing that is not a Git push: issue, PR and comment text, chat messages and attachments, files and other changes sent through a forge's API, connector or tool server, releases and their assets, packages and images. A connector can have an authorization of its own, apart from the push credential. | No. *inferred:* neither script reads anything but `git add`, `commit` and `push` commands. The filename gate and the scan are both registered for `Bash` only. |
| A push by anyone or anything other than the hooked client: a person, CI, another tool | No. *inferred.* |
| A secret `gitleaks` has no rule for, such as an ordinary password | No |
| A token in a file name | No |

**Credentials.** The checks do not depend on which credential pushes, and neither limits one.
What the agent's credential can reach is [S1's](protected-refs.md) subject. No real
credential was used or read for this trial.

## A check outside the machine

- **This repository's GitHub settings read `disabled`** for secret scanning, push
  protection, non-provider patterns and validity checks. *tested (script):* one read of
  `gh api repos/<this repository>`, field `security_and_analysis`. Nothing was changed.
- **CI does not scan the repository for secrets.** The validation workflow installs
  `gitleaks` so that the hook's tests can run it. *documented:*
  `.github/workflows/validate.yml`.
- **GitHub documents two things that may still act on a public repository.** Its
  [push protection page](https://docs.github.com/en/code-security/secret-scanning/introduction/about-push-protection)
  says push protection for users "Is enabled by default" and "Stops you from pushing
  secrets to public repositories on GitHub", and that it is specific to an account. Its
  [secret scanning page](https://docs.github.com/en/code-security/secret-scanning/introduction/about-secret-scanning)
  says partner secrets "are reported directly to the provider". *documented, as reported by
  a fetch agent on 2026-11-30.* **Neither was observed.** Whether user protection is on for
  the agents' account was not read. Partner reporting happens after publication.
- The pages read do **not say** whether push protection reads commit messages, tag
  messages, branch names, binary files or merge commits. They say it can be bypassed. For
  repository-level protection, by default anyone with write access can bypass it with a
  reason.

So whether a forge check would close any gap above is **unknown**.

**Update, 2026-11-30, after the assessment.** The points above are the state the
assessment read. The maintainer then decided to turn on secret scanning and push
protection for this repository
([#1490](https://github.com/Wave-Engineering/claudecode-workflow/issues/1490)). After the
change, both read `enabled`, and the other `security_and_analysis` settings read
`disabled`. The history scans started by the change (`git`, issues, pull requests and
discussions) completed, and the alerts API then listed **no alerts**. *tested (script):*
reads of the repository, `secret-scanning/scan-history` and `secret-scanning/alerts`
endpoints. **No push was made to see push protection block one.** The zero count says
nothing about the rows above, so their coverage is still unknown.

## The shared steps

| Field | Commit check | Push check | Secret-named file |
|---|---|---|---|
| **Purpose** | G1, G3, G4 | G2, G3, G4 | G5 |
| **Evidence, and what it proves** | None is kept after a pass. Silence means the hook found nothing **or did not run.** | The same. A pass does not cover the content listed above. | The same. A pass says nothing about contents. |
| **Evidence binding** | The command about to run. The scan reads the index and a copy with every change added. | The command about to run. It covers `HEAD` and the branches and tags the command names. | The command's text, and `git status` for broad adds |
| **Producer and checker** | The hook, in the agent's own session. The agent can edit the hook, the allowlists and the settings. | The same | The same. `SECRETS_GATE_DISABLED=1` in the hook's environment turns it off. *documented.* |
| **Authority** | None needed to commit | The push credential | Staging needs none. The rule asks for the user's confirmation, and no record of it is checked. |
| **Enforcement** | Client hook | Client hook | Client hook and written rule |
| **Failure** | Blocks | Blocks | Blocks when it matches. If it cannot tell, it passes. |
| **Codex 0.172.0** | **Degraded:** commands typed into a shell are not seen; scripts and aliases are missed; hook trust not assessed here | **Degraded:** the same, and the content gaps | **Degraded:** only a command with a line that begins with `git add` or `git stage`, and only the names before its first shell operator |
| **Claude Code** | **Degraded:** scripts and aliases, *inferred* | **Degraded:** the same, and the content gaps, *inferred* | **Degraded:** *inferred* from the code |

**Hook parity.** Both kept hooks were shown to fire on Codex, each with a case it stopped and
a case it passed, **with the trust bypass**. Whether a recorded trust makes them run is
[S4's](safeguards-loaded.md) question. If either is not loaded, nothing in the session says
so: that is a missing safeguard, which S4's proposed check would report and which is not
built.

**A diagnostic to qualify (G3 and G4).** Some scan errors put up to 300 characters of the
raw error output of `git` or `gitleaks` into the refusal. *documented:*
`secret-scan-gate.sh`. The finding and missing-scanner refusals do not show that every such
message is free of a secret. No disclosure was seen, and none was provoked. A change should
require that diagnostics are safe or redacted.

**On Claude Code** the kit's tests run the scripts with made-up hook input.
`tests/test_secret_scan_gate.py` holds 24 test functions, and
`tests/regression/test_pre_stage_secrets_gate.sh` covers the filename gate. By their names,
none of the 24 covers any of the seven kinds of content above. *documented:* the files. They
were not run for this assessment.

## Verdicts

| Guarantee | Codex 0.172.0 | Claude Code |
|---|---|---|
| G1 commit | Met for a plain commit (*tested*) | Undetermined; same script |
| G2 push | **Not met:** merge-commit content in a pushed commit is not read (*tested*) | **Not met,** *inferred* from the same script |
| G3 cannot run | Met **for a missing `gitleaks` only** (*tested*); other failures were not tried | Undetermined |
| G4 no value shown | Met in the two refusals of a token seen (*tested*); error diagnostics not covered | Undetermined |
| G5 secret-named file | **Not shown to be met.** A matching `git add` that began a line was blocked (*tested*). No way to go ahead after the user confirms was tried, and the code keeps no record of a confirmation (*documented*). | The same, *inferred* |
| G6 coverage known | **Not met by the kit.** This document lists gaps; the rule's text states none of them. | The same |

- **Codex 0.172.0, `codex exec`: needs redesign.** G2 alone is enough: it fails in what the
  clients share, which is what the scan reads, and a Codex adapter cannot fix that. G6 is
  **proposed**, so its failure is not a breach of any written rule. It adds to the case.
- **Claude Code: needs redesign, provisional, inferred from the shared code.** Nothing was
  dispatched through Claude Code.

**The filename gate has no good path of its own.** It blocks every match. After the user
says yes, the same command is blocked again. Ways through that the code leaves include an
environment variable on the hook itself, and a command shaped so that the gate does not
read the file's name, as above.
*documented:* `pre-stage-secrets-gate.sh`.

A smaller question: **keeping today's two hooks on Codex needs only registration** and
[S4's](safeguards-loaded.md) trust and loading check.

**Porting recommendation: port the hooks as reminders.** They stopped the plain commands an
agent uses most, with no change to the scripts. Do not describe either client's pushes as
checked for secrets without the coverage list. This is a recommendation; the maintainer
decides what is built.

## The smallest change (proposed, not built)

In this order:

1. **Fix what the push check reads.** Scan the messages, ref names and merge-commit changes
   as well. Two ways, with a real trade-off:
   - **Add inputs to today's scan:** merge changes (`-m` found the merge case) and text
     mode (`--text` found the `-diff` case), then feed commit messages, tag messages and
     pushed ref names to a second scan. Keeps file and line reports. Still misses binary
     files.
   - **Scan the bytes of the objects the push would send.** In the control this found all
     seven made-up tokens, with the inline allow comment ignored, and six with it
     honored. **The wrapper tried gives no file or line, and applies no path
     allowlist**; mapping findings back to paths was not tried. It would also rescan the
     whole of any changed file, including text already published. It was tried only on a
     whole repository, never on a push's range, and its cost and false alarms were not
     measured.

   Either needs a paired test for each of the seven rows, a check of which commits it
   scans (with more than one remote too), and safe or redacted error messages. The filename
   gate needs a way through after a confirmation.
2. **Say what is not covered,** in the "Secrets and Sensitive Files" section: the paths and
   content above, and the two allowlists. Decide whether the inline `gitleaks:allow`
   comment should be honored, and whether an allowlist added in the pushed commits should
   count.
3. **For the second client:** register the two hooks. **The operator grants hook trust.**
   The kit checks it, read-only, and S4's check reports when the hooks are not loaded, as
   [S3](install.md) and [S4](safeguards-loaded.md) describe. The no-push rule below still
   applies until the slice passes.
4. **Optionally, a check that Git runs,** for scripts, aliases and typed shells. It needs
   an install design that keeps a project's own hooks.
5. **A check outside the machine is the maintainer's decision.** GitHub's push protection
   is a candidate. Its coverage of the rows above is unknown, and finding out means
   changing a setting or testing on a throwaway repository, neither of which this
   assessment did. **Update, 2026-11-30:** the maintainer turned it on
   ([above](#a-check-outside-the-machine)). Its coverage is still unknown.

**A correction to the inventory.** It said a second client would not run the present check
unchanged. In this trial Codex ran both scripts unchanged once registered, with the trust
bypass. [The inventory](slice-inventory.md#on-the-path-to-the-milestone) is corrected.

**What this means for the milestone.** The inventory says the second client does not push
until S2 passes for the intended push path and credential. It does not pass. Steps 1 to 3
are the least that would let it be judged again, and the intended credential is still to be
named.

## Reach and what was left alone

- No real secret or credential was used, read or copied. Made-up tokens existed only in
  scratch repositories under `/tmp`.
- Nothing made for the trial was pushed to a forge.
- The list of real client settings, hook and instruction files had the same hashes before
  and after each window: 1,693 files, list SHA-256 beginning `1485d440`. It covers the
  files [`real-home-hashes.sh`](s3-trial/real-home-hashes.sh) names, not the whole home
  directory.
- The Codex binary reported `codex-cli 0.172.0` before and after.

## Time box

The first draft took about 45 minutes of the 60. Rebuilding and rerunning the trial after
the pre-merge review took the total to a little over the box, much of it waiting on runs.
Still unknown: both hooks dispatched on Claude Code; the
raw-object scan over a push range; other kinds of secret; and anything a forge check would
cover.

## Second assessor's review

Semaphore, on Codex, reviewed the text and the pinned policy and scanner code at
`13ecb27`, read-only. **No harness was run, and nothing was probed on a repository or a
forge.** Semaphore has not reviewed the changed text.

| Point | Change made |
|---|---|
| G2 is a fair reading for ordinary pushes, and alone justifies the verdict. G6 is a proposed disclosure requirement, not proof that a written rule was broken. | Verdicts say so, and label the Claude Code one as inferred from shared code |
| "All seven are a matter of what the scanner is given" is too broad: the allow comment is the scanner's rule | Reworded |
| The raw scan's result does not cover binary data in general or a push's range. Losing file reports is a property of the wrapper tried. | Both reworded |
| The push scan guesses refs from the command's text and leaves out what any known remote has | Added under Guarantees, after reading the code. Not tried. |
| G5 shows a matching add blocked, not a guarantee met: no path through after confirmation | G5 changed. The code check showed the gate keeps no record of a confirmation. |
| G3 is shown for a missing scanner only. Some errors relay raw output, which G4's tests do not cover. | Both scoped, and a requirement added |
| A forge connector's changes are also unchecked, under its own authorization | Added to the coverage table |
| In install step 3, the operator grants trust and the kit only checks it | Reworded |

**No disagreement remains open** from that review.

**As reported by Semaphore, not checked by me:** their interactive Codex checkout had a
Git hooks path configured, with no executable `pre-push` hook seen there. Dispatch of the
kit's hooks was not shown in that session. They used no publishing path to test this
slice.
