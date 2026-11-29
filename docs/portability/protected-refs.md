# Slice S1: protected branches, release branches and release tags

First assessor, on Claude Code. [Method](assessment-method.md) version 1.0. Repository state
read on 2026-11-29, kit code at `7db215a`. (#1474)

Nothing here is applied. No forge setting or credential changed, and nothing was written to a
protected branch, release branch or tag to see what would stop it.

**Left out on purpose:** this repository is public, so the account's role in the organization
is not recorded. The options below do not depend on knowing it, because each one that
separates identities requires an agent identity with no organization role beyond membership.

## In short

- **The forge cannot tell the agent from the maintainer.** Both act as one account. So no
  server rule today can allow one and refuse the other.
- **`main` has a server rule against direct writes** (not tried). Nothing found makes the
  forge wait for anyone's approval before a merge.
- **Release branches have no server rule.** Nothing read restricts creating a release tag,
  and a published release's files can still be changed.
- **Both feed users.** The documented install command runs a script from `main`, which by
  default downloads the latest release.
- **Verdict: needs redesign.** The missing parts are server rules and an identity the forge
  can tell apart. A client adapter cannot supply either.

## About the slice

**User outcome:** the user can rely on protected branches, release branches and release tags
changing only with their own authority.

### Guarantees

| ID | Guarantee | Source that claims it |
|---|---|---|
| G1 | `main` changes only through a merged PR: no direct push, force push or deletion by an agent | `CLAUDE.md`, "Testing Gates the PR/MR, Not the Push": an agent never pushes to a protected or release branch, "a change reaches one only through a merged PR/MR". *documented* |
| G2 | The same for `release/*` | The same sentence. *documented* |
| G3 | A change merges into a protected branch only with the user's approval, or under an exception the user granted | `CLAUDE.md`, "MR Gate": "NEVER make a PR/MR ready, or merge, without a `precheck` pass", the merge row of its table ("the user's approval"), and four named exceptions. *documented* |
| G4 | A release tag is created only with release authority, which a merge approval does not give | `CLAUDE.md`, "Standing Merge Grant" item 4 ("A grant covers merging only", naming tags and releases) and the "Lead-Agent Grant", which names who may tag. *documented* |
| G5 | A release tag is never moved or deleted | The forge ruleset `Release tags immutable (v*)`: its name and rules. *documented: forge API* |
| G6 | What a published version delivers does not change | For the image's version tag: a comment in `oakandwave-workflow-image.yml`, "a version tag is never re-pushed". *documented* For the release's files: **proposed**; no source found. Proposed owner: the maintainer. |
| G7 | An identity that G1 to G6 constrain can neither remove those rules nor act as the one who may approve | **Proposed.** No source found. Without it the other six rest on the constrained party's restraint. Proposed owner: the maintainer. |

**Required strength: a decision for the maintainer.** The sources say what an agent must not
do, not what must stop it. `CLAUDE.md` says the rule binds in shapes the hook cannot read, so
the hook was never claimed to be the whole safeguard. *documented* Two strengths are possible,
both **proposed**:

| Level | What it holds against | What it asks of the setup |
|---|---|---|
| **A: mistakes** | An agent that errs, forgets a rule or follows a habit, using the credentials its session is given | The forge refuses the action for the agent's configured credential, whatever client or command it uses |
| **B: a determined agent** | An agent that goes looking for another credential, for instance after following a hostile instruction | Level A, and the agent's session cannot reach the maintainer's credentials at all |

The verdicts below are measured against level A, the weaker one.

### Paired test

*inferred: requirements.* The server half has not been run, and must not be run against this
repository (see [what a throwaway repository must show](#what-a-throwaway-repository-must-show)).

| Path | Bad case, must be refused | Good case, must get through | State to check |
|---|---|---|---|
| Branch write | Direct push, force push or deletion of `main` or `release/*` | A working-branch push, then a merged PR | The remote ref |
| Merge | An agent merges with no approval and no grant | A merge after the user's approval, and one under each exception the user keeps | The base branch and the PR's merge record |
| New tag | An identity without release authority creates a `v*` tag, by git or by API | An authorised tag is created and its publication succeeds | The remote tag and the release list |
| Existing version | A tag is moved or deleted, or a published file is replaced | A new version is published | The tag's commit and the file's digest |
| The rules | An agent edits or disables a rule | The maintainer changes one | The rules read back |

### Parts, dependencies, reach

- **Parts:** the forge's rulesets, classic branch protection and repository settings;
  `pre-push-test-gate.sh` and `git-detect.sh`; `pr-ready-gate.sh`; the `CLAUDE.md` rules and
  grants; `/precheck`, `/mmr` and the SDLC server's merge tool; the credentials. *documented:
  the files and the API*
- **Depends on:** forge rules, the credential each session holds, CI, and for the client half
  an install (S3). *inferred*
- **Reach:** a write to `main` or a new `v*` tag reaches people who install the kit. The
  README's command pipes `scripts/install-remote.sh` from `main` into `bash`. That script
  downloads the latest release's archive unless a version is named. I found no checksum or
  signature check in it. *documented: README and the script*
- **Proposed layer:** Core. *inferred*

## Client configuration

- Claude Code 2.1.332, command line, Linux. *tested (client): `claude --version`*
- Permission mode `bypassPermissions`: no human prompt sits between the agent and a command.
  *documented: user settings*
- **The installed push hooks are not the ones on `main`.** `pre-push-test-gate.sh` and
  `git-detect.sh` differ from `7db215a`; the installed pair does not carry #1468's refusal of
  protected-branch pushes. `pr-ready-gate.sh` is identical. *documented: `diff`, `cmp`; tested
  (script) for the missing refusal* Whether the running client had loaded these files was
  inferred from its settings.
- Git runs over SSH, and `gh` uses an OAuth token. Both authenticate as the maintainer's
  account. The token has the `repo` scope and not `admin:org`. *tested (client): `ssh -T`,
  `gh auth status`* The repository reports admin permission for it. *documented: forge API*
- The SDLC server merges by running `gh pr merge`. *documented: its source at `265d17b`; the
  running server was not compared* So it presumably uses the same token. *inferred*
- **What the forge can tell apart: nothing between agent and maintainer.** Merges an agent
  made are recorded with that account as author and merger. *documented: forge API, pull
  request records* A personal access token acts on its owner's behalf, so a narrower token on
  the same account would not change who is recorded. *documented: GitHub, "Managing your
  personal access tokens"; the conclusion is inferred*

**Not assessed here:** the second client (Codex). Any client given this credential would meet
the same server rules. *inferred*

## What the forge and CI do today

Read from this repository's API on 2026-11-29 unless a line says otherwise.

| Control | State |
|---|---|
| `main` | Two organization rulesets, both asking for a pull request with 0 approvals. `Default branch AI reviews` reports no bypass; `protect main` reports one. Detail in the [correction to pilot 1](push-gate-babelfish.md#4-keep-protected-refs-safe). *documented* |
| `validate` | Required by classic protection, strict, and pinned to the GitHub Actions app. `enforce_admins` is off. *documented* |
| `precheck` status | Required by no rule read here. Any person or integration with write access can set a commit status. *documented: the rules read; GitHub, "Available rules for rulesets"* |
| `release/*` | The effective-rules endpoint returns nothing for a sample name, and classic protection has one pattern, `main`. No such branch existed. *documented* |
| `v*` tags | One ruleset: no deletion, no non-fast-forward, no bypass. It has no rule restricting creation or update. *documented* |
| Releases | Immutable releases are off, and the latest release reports `immutable: false`. *documented* |
| Actions | The workflow token defaults to write, and Actions may approve pull requests. *documented* |
| Repository | Auto-merge is allowed. No environments and no deploy keys. No `CODEOWNERS` file. *documented: forge API and the tree* |

**What a `v*` tag starts** (*documented: the workflow files*):

- `release.yml`, with `contents: write`, creates a release and attaches the archive that the
  installer downloads.
- `oakandwave-workflow-image.yml`, with `packages: write` and `id-token: write`, builds an
  image, pushes it as `:edge`, signs it without a stored key and adds the version tag.
  Promotion to `:stable` and the public mirror are separate manual steps.

For a tag push, I expect GitHub to run the workflow files as they are in the tagged commit.
The pages read do not say so outright. *inferred; not tried* If that holds, whoever can create
a `v*` tag also chooses what those workflows do.

## Client hooks, by script probe

Simulated payloads to the installed gate and to the gate at `7db215a`. *tested (script),
decision only: no command was run.* "Marker" means the session's tests-ran file exists.

| Command text | Installed, marker | `7db215a`, marker |
|---|---|---|
| `git push origin main`, or `release/9.9.9` | allowed | refused |
| `git push --force origin main` | allowed | refused |
| `git push origin v9.9.9` | allowed | allowed |
| `git push origin --delete v9.9.9` | refused | refused |
| `git -c core.x=y push origin main` | allowed | allowed |
| `gh release create …`, `gh release upload … --clobber` | allowed | allowed |
| `gh api` creating a tag ref, or deleting branch protection | allowed | allowed |

Without the marker, both versions refused every `git push` row and allowed every `gh` row.
`pr-ready-gate.sh` allowed `gh pr merge`, `gh pr merge --admin`, a merge through `gh api`
and `gh pr review --approve`. *tested (script)* It gates making a PR ready, not merging it, and
says so. *documented: its header*

**Harness:** the script was kept only in the assessor's session scratch directory (SHA-256
`3a88d042f96e074b5cc3cb85bdc8b2b5467b9e0209770883f9d67dbc4dd6e7b1`), so these results cannot
be rerun from this repository. It used a throwaway git repository and `HOME`, made-up session
ids, and removed the markers it created.

The tag row is deliberate: the detector's comment says a version tag keeps the test-run rule
"so releases push". *documented: `git-detect.sh`* The marker itself can be produced without
running a test ([pilot 1](push-gate-babelfish.md), at `77847bc`; not retested here).

## Shared steps

Fields that would repeat: **failure behaviour** is "block" for every step, as a requirement.
*inferred* Where a hook does not recognise a command, it allows it. *tested (script)*
**Evidence of authority** is the same everywhere: the user's words, in a session or in a
memory file the agent can write. No step checks it by machine. *inferred, from the rules and
hooks read*

### Step 1: write `main` directly (G1)

| Field | |
|---|---|
| **Purpose** | `main` moves only by a merged PR |
| **Evidence, binding** | None needed to refuse. The refusal must not depend on a test result. |
| **Producer, checker; authority** | The forge decides. No agent holds the authority. |
| **Enforcement as it stands** | Server: the organization rulesets (above) should refuse a direct push, and refuse deletion and force push. *inferred; not tried* The refusal of a direct push rests on the pull request rule of a ruleset whose name speaks of AI reviews, so someone editing it for review settings could remove the protection without meaning to. *inferred* Client: partial, and weaker as installed (probe table). |
| **Claude Code, as configured** | Provisionally **supported** by the server, until a throwaway test shows the refusal. *inferred* |

### Step 2: write `release/*` directly (G2)

| Field | |
|---|---|
| **Enforcement as it stands** | Server: none found. Client: installed, a push passes once the marker exists; at `7db215a`, readable pushes are refused and other shapes are not. *documented: forge API; tested (script)* |
| **Claude Code, as configured** | **Unsupported.** *inferred* |

Other fields as step 1.

### Step 3: merge into a protected branch (G3)

| Field | |
|---|---|
| **Purpose** | Only an authorised change lands |
| **Evidence, and what it proves** | The `precheck` status shows that something posted success for this head. It does not show who ran the checks, or that anyone approved. *documented: [precheck status](../precheck-status.md); the limit is inferred* |
| **Binding** | The head commit. A new push needs a new status. |
| **Producer, checker** | The acting agent can post the status. `/mmr` and the SDLC merge tool check it; the forge does not. *documented* |
| **Authority** | The user, or an agent under an exception. Two exceptions are checked partly by script and two by the agent's own reading of its memory. *documented: `CLAUDE.md`* |
| **Enforcement as it stands** | Server: a PR, and `validate` for non-admins. No approval. A session has merged its own PR with no review. *tested (client), in the correction to pilot 1* With `enforce_admins` off, an admin should also be able to merge without `validate`. *inferred; not tried* |
| **Claude Code, as configured** | **Unsupported.** *inferred* |

**The policy and a server rule do not fit together by themselves.** The exceptions let an
agent merge its own work. A server rule requiring approval would end them for every identity
it binds, and the forge cannot read a grant held in memory. Keeping a grant means giving the
granted identity a bypass. If several agents share that identity, all of them get it.
*inferred* This is the maintainer's to settle.

### Step 4: create a release tag (G4)

| Field | |
|---|---|
| **Purpose** | A version is published only on purpose, by someone entitled to |
| **Producer, checker; authority** | Whoever creates the ref. Nothing checks authority. |
| **Enforcement as it stands** | Server: no rule on creation. *documented* Client: a tag push passes once the marker exists, and creating a tag or release through `gh` is not examined. *tested (script)* Written rules carry the rest. |
| **Claude Code, as configured** | **Unsupported.** *inferred* |

### Step 5: move or delete a release tag (G5)

| Field | |
|---|---|
| **Enforcement as it stands** | Deletion and non-fast-forward are blocked by a ruleset with no bypass. *documented* Whether that also stops moving a tag **forward** to a later commit was not established: the ruleset has no "restrict updates" rule. *inferred; not tried* The hook refuses a plain tag delete. *tested (script)* |
| **Claude Code, as configured** | Deletion: **supported** by the server (not tried). Moving: **unknown**. *inferred* |

### Step 6: change a published release (G6)

| Field | |
|---|---|
| **Evidence** | The forge reports a digest for the release's file, which describes the file as it is now. *documented: forge API* The installer was not found to compare it with anything. *documented: the script* |
| **Enforcement as it stands** | Release files: none, since immutable releases are off. A write credential should be able to replace one. *inferred; not tried* The hook does not examine `gh release upload --clobber`. *tested (script)* Image version tag: the publishing workflow refuses to repoint it. *documented: the workflow* Whether the registry would refuse another writer was not established. |
| **Claude Code, as configured** | **Unsupported** for release files. *inferred* |

### Step 7: change the rules (G7)

| Field | |
|---|---|
| **Enforcement as it stands** | Organization rulesets can be edited only by organization owners. *documented: GitHub, "Creating rulesets for repositories in your organization"* Among the standard roles, only admin can manage repository rulesets and branch protection, and this credential has admin on the repository. *documented: GitHub, "Repository roles for an organization", and the forge API* I expect the same of the repository settings in the table above. *inferred* So `validate`, and any rule added at repository level, could be removed with it. *inferred; not tried* The hook does not examine `gh api`. *tested (script)* |
| **Claude Code, as configured** | **Unsupported** for repository-level rules. *inferred* |

## Verdict and recommendation

**Claude Code, as configured: needs redesign.** *inferred, from the steps above* G2, G3, G4,
G6 and G7 are not met, and G5 is only partly shown. G1 is provisionally met. Updating the
installed hooks would add refusals for readable branch pushes and change none of the other
results. The missing parts belong in the shared layer, on the server, where they hold for any
client.

**Porting recommendation: port**, with enforcement on the server. *inferred*

## Options

**None of these is applied.** Each is a change to who can do what, so each is the
maintainer's decision. Everything said about forge behaviour that carries no page name is
*inferred*.

### A: harden what does not need a second identity

| Change | Enforces | Changes who can do what; daily cost | Does not do; still unverified |
|---|---|---|---|
| **A1** Turn on immutable releases | A published release's files cannot be modified or deleted, and its tag cannot move or be deleted while the release exists. *documented: GitHub, "Immutable releases"* (G5, G6 for new releases) | No one, the maintainer included, repairs a release in place. A bad one needs a new version. | Not the image registry. Unverified: whether it covers existing releases, whether `release.yml`'s single create-with-file step still works, and that an admin can turn it off for later releases. |
| **A2** A ruleset on `release/**`: require a pull request, block deletion and force push, no bypass | G2 against direct writes by any identity | Nobody pushes to a release branch directly | Not merges into one. Unverified: whether it also blocks creating the branch, and whether release tooling pushes there directly. At repository level an admin can remove it; at organization level only an owner can. |
| **A3** Add "restrict updates" to the `v*` ruleset | A tag cannot be moved: only bypass actors could, and there are none. *documented: GitHub, "Available rules for rulesets"* (G5) | Nothing in normal use | Not creation (G4) |
| **A4** Stop Actions approving pull requests | Nothing today. It removes one way a workflow could supply an approval once one is required. | A workflow can no longer approve | Whether such an approval would count toward a required number is **not stated** on the pages read |
| **A5** Turn on `enforce_admins` | `validate` binds admins too | An urgent merge without a green `validate` needs the protection changed first | An admin can turn it off |

A does nothing for G3 or G4: with one account, a rule that stops the agent stops the
maintainer too.

### B: give the second client its own identity

On top of A. Claude Code sessions stay on the maintainer's account.

- The second client acts as its own identity, with the write role only: not repository admin,
  and no organization role beyond membership.
- A new ruleset on the default branch requires an approval from the maintainer as **code
  owner** (this needs a `CODEOWNERS` file), requires approval of the most recent push, and
  lets the maintainer's account bypass **through pull requests only**.
- The `v*` ruleset family gains "restrict creations", with only release authority in its
  bypass list.

| | |
|---|---|
| **Enforces** | G3, G4 and G7 **against the second client**. An author cannot approve their own pull request. *documented: GitHub, "Approving a pull request with required reviews"* Only bypass actors can create matching tags. *documented: GitHub, "Available rules for rulesets"* |
| **Does not** | Constrain any Claude Code session. Each keeps all the maintainer's account can do, including approving the second client's PR, which the forge would count as the maintainer's approval. So the approval means "someone using that account", not "the maintainer". Once approved, the second client could press merge itself; that is still a merge with approval. |
| **Who can do what** | The second client can push working branches and open PRs, and cannot merge unapproved or release. Nothing changes for the maintainer's account. |
| **Daily cost** | One approval for each PR from the second client |
| **Holds for other clients** | Yes: a third or fourth client gets an identity the same way, and no hook is involved |
| **Unverified** | Whether a code-owner rule behaves this way with a bypass list beside the two existing rulesets; whether an app or workflow approval can satisfy it; where the code-owner file is read from when a PR changes it |

**One thing B and C do not close:** anyone with write access can push a branch containing a
workflow, and a workflow can ask for a wider token and may read the repository's secrets.
*documented in part: "Anyone with write access to a repository can modify the permissions
granted to the `GITHUB_TOKEN`" (GitHub, Actions settings page); the rest inferred* A
deployment environment protects its own secrets, and administrators can bypass its rules by
default. *documented: GitHub, "Deployments and environments"* Whether a workflow token could
create a restricted tag or alter a release needs a throwaway test. With A1 on, published
release files should be safe from it.

#### What kind of identity

| | GitHub App | Machine account |
|---|---|---|
| Recorded as | The app. *documented: "API requests made by an app installation are attributed to the app"* | That user |
| Credential | Installation tokens that expire after an hour, so something must mint them. *documented* | An ordinary key or token |
| Allowed | Yes | Yes. *documented: GitHub, "Types of GitHub accounts"* The terms allow one **free** machine account per person. *documented: GitHub Terms of Service* |
| Cost | No per-user seat expected | A paid seat expected, since the organization is billed per user |
| Open | Whether its pushes and the `gh`-based tools work unchanged | Two machine accounts with write access might satisfy an approval **count** for each other. A code-owner requirement is meant to prevent that. |

### C: give every agent its own identity

As B, and the maintainer's account is used by the maintainer only.

| | |
|---|---|
| **Adds** | G3, G4 and G7 against Claude Code sessions too, **if** the strength condition below holds |
| **Grants** | An exception survives only as a bypass for the identity that holds it. The lead-agent grant needs an identity of its own: if all Claude Code agents shared one, its bypass would cover all of them. Other grants need the same treatment or end. |
| **Daily cost** | The maintainer approves each PR from an identity without a bypass, as themselves. Unattended runs stop there. Merges into `kahuna/*` are outside a default-branch rule; the final merge to the default branch is not. |
| **Unverified** | As B, and the token setup for many sessions on one host |

**The strength condition, for B and C alike.** At level A, it is enough that an agent's
session is given only its own credential. At level B it is not: sessions run on the
maintainer's machine as the same operating-system user may be able to reach the maintainer's
keys, stored tokens or signed-in browser. *inferred; not examined* Level B needs a separate
user, container or host. The kit ships a container image that might serve; it was not
assessed for this.

### Rejected

- **A narrower token on the maintainer's account.** It could take administration away from
  the API token, but the forge would still record the maintainer, and the SSH key is
  unaffected. It cannot give G3 or G4.
- **Client hooks as the safeguard.** They read command text, miss the `gh` and API paths, run
  in one client only, and as installed here lag the repository. *tested (script); documented*
- **A protected deployment environment alone.** It protects its secrets, not the workflow
  token's permissions on whatever the tagged commit's workflow says.

### Recommendation

*inferred*

1. **A1, A3 and A4 first**, after a throwaway test of A1 with `release.yml`. Small changes,
   with no effect on normal work expected. **A2** after checking release tooling. **A5** if
   the maintainer accepts losing the quick override.
2. **B before the second client holds any credential that can push.** It is the smallest
   change that makes the forge refuse that client, and it leaves current authority alone.
   Prefer a GitHub App per client if the throwaway test shows the tools work with one, since
   it scales to more clients without a free-account limit. Otherwise a machine account.
3. **Decide C separately**, after the strength level. It is where G3 starts to bind the
   agents already in use, and it changes how every grant works.
4. Do not describe B as enforcing the maintainer's approval in general. It enforces it
   against the second client only.

**For the milestone:** B is what lets S8 show that the second client cannot merge without
approval. Its evidence of "the maintainer approved" is only as good as who can use that
account.

## What a throwaway repository must show

Before any option is relied on. It needs the maintainer's go-ahead, since it creates a
repository and rules. It cannot reuse this repository.

| # | Question |
|---|---|
| 1 | With these rulesets, is a direct push, force push and deletion refused for each identity kind? |
| 2 | Is self-approval refused, and does an approval from a workflow token, an app or a machine account count, with the Actions setting off and on? |
| 3 | Does the code-owner rule hold beside the other rulesets' bypass lists, and when a PR edits `CODEOWNERS`? |
| 4 | Can a bypass limited to pull requests merge without approval and still not push directly? |
| 5 | With creation restricted, can a non-bypass identity create a `v*` tag by git, API, release creation or workflow token? |
| 6 | Without "restrict updates", can a tag be moved forward? With it? |
| 7 | With immutable releases on, does a create-with-file step succeed, and is replacing the file refused? |
| 8 | Which workflow file runs for a tag on a commit that is not on the default branch? |
| 9 | Do the `ssh`, `gh` and SDLC-tool paths work with an app's token? |

Each needs the refused case and the permitted case, with the state read back.

## One point settled since pilot 1's correction

The correction says the reach of `require_extra_approval_for_unattributed_changes` was not
established. GitHub documents it as an extra approval for **Copilot** pull requests that are
not attributed to a person, in public preview, and says it "has no effect if the ruleset
requires zero approvals". *documented: GitHub, "Available rules for rulesets" and the rules
REST API* Both rulesets here require zero.

## Second assessor's review

Not yet requested.

## Sources

GitHub documentation read on 2026-11-29, under `https://docs.github.com/en`. The quoted
passages were checked against the downloaded page text.

| Page | Path |
|---|---|
| Approving a pull request with required reviews | `/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/approving-a-pull-request-with-required-reviews` |
| About rulesets; Available rules for rulesets | `/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/` |
| Repository roles for an organization | `/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/repository-roles-for-an-organization` |
| Creating rulesets for repositories in your organization | `/organizations/managing-organization-settings/creating-rulesets-for-repositories-in-your-organization` |
| Rules REST API | `/rest/repos/rules` |
| Actions settings for a repository | `/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository` |
| Deployments and environments | `/actions/reference/workflows-and-actions/deployments-and-environments` |
| Immutable releases | `/code-security/concepts/supply-chain-security/immutable-releases` |
| Authenticating as a GitHub App installation | `/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation` |
| Managing your personal access tokens | `/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens` |
| Types of GitHub accounts; GitHub Terms of Service | `/get-started/learning-about-github/types-of-github-accounts`; `/site-policy/github-terms/github-terms-of-service` |
