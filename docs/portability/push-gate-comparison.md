# Push test gate: comparison of the two descriptions

Pilot 1 of the [assessment method](assessment-method.md) v0.1. (#1466) The two descriptions:
[first assessor, on Claude Code](push-gate-babelfish.md) and
[second assessor, on Codex](push-gate-semaphore.md).

An item is **settled** when both assessors have agreed to it in writing. Otherwise it is
**open**.

## How independent they were

| | First assessor | Second assessor |
|---|---|---|
| SHA-256 as frozen | `c8b644e5bbc0212ab947e6fef662d223ebfb3d7c299ed6059ec508ed59181b70` | `dcb3e9fb128dbd1046415e313a605f6ca4bbc7c4c81e4da63d1b3b31fcee07cd` |
| Frozen (EST, 2026-11-29) | 14:01 | 13:59 (file's last change) |

Both hashes were exchanged before either file was shared, and both matched. The first
assessor's check of the second file: *tested (client): `sha256sum`*. The second assessor's
check of the first file is reported by them.

The second draft was frozen first, so I infer it could not have drawn on the other. *inferred,
from the times above* The first assessor received its hash while still writing and reports
not opening the file. Only that assessor's word supports this, because both checkouts are
readable on one machine. Neither
used much of the 60 minutes, so the pilot did not test the time box.

The files as frozen are in commit `e947511`. Each author then revised their own: the second
assessor's revision (SHA-256
`a91d50884f035030897a13f072a10099296e23b0001d8f17229446d537402213`) is committed unedited in
`db20109`, with their list of changes in its message. After the final review of the whole
set, they added one label (SHA-256
`5b3af5c1e1ae99d9b7f5fd9c8a1729c679e2beae0716fea8aafb9fe42257a143`), also committed
unedited. The first assessor's revision says at its head what changed.

## Where they agree without having conferred

Each is a conclusion both reached. *inferred, except the settings in the last item*

- The session marker does not show that the code being pushed was tested.
- That mechanism cannot support the stronger guarantee. A guarantee needs evidence bound to
  the pushed code, checked where the acting agent cannot skip it.
- Working-branch publishing without a test is worth keeping.
- Port.
- Evidence binding and enforcement strength decided the outcome.
- Neither configuration had an approval prompt from the client before a push: one ran with
  `bypassPermissions`, the other with approval policy `never`. *documented: the first's user
  settings; as the second reports its configuration* This says nothing about checkpoints
  outside the client. The second assessor's had a written one only, and they did not examine
  the forge.

## What only one of them saw

Each entry carries the label its author's description gives it.

| First assessor only | Second assessor only |
|---|---|
| A command that only mentions a test satisfies the gate. *tested (client and script)* | Codex is unsupported today as configured: no gate adapter is installed. *inferred, from the configuration inspected* |
| After a marker, updates of `main` and tag pushes are allowed (*tested (script)*), against the kit's own text (*documented*) | Codex documents hooks for failed shell commands. *documented: the Codex hooks page* |
| Forge settings that report a bypass for the session's credential. *documented: forge API; what the forge would accept is inferred* (Incomplete: see the [correction](push-gate-babelfish.md#4-keep-protected-refs-safe), 2026-11-29.) | A confirmed failure and an unknown completion must remain distinguishable, and neither supplies a passing result. *a requirement, not evidence* |
| Pushes through an alias or script are not seen. *tested (script)* | A plan for a paired test in the second client. *a proposal, not run* |
| The metrics log's reach (*documented: the scripts*), and installed hooks that differ from the pinned ones (*documented: `diff`, `cmp`*) | |

## Run after the exchange

The second assessor pointed out that neither draft had checked a remote ref: dry runs and
synthetic payloads show only the gate's decision. The first assessor then ran real pushes
from a live session to a **throwaway bare repository on the same machine**, reading the ref
after each. Configuration as in the first description. *tested (client, remote ref
checked), 1 run each*

| Case | Command result | Remote ref afterwards |
|---|---|---|
| No evidence, push to `explore/e2e` | Blocked | No refs |
| A test that fails | No marker written | |
| Code A: test passes, then push | Allowed | `08db16b` (A) |
| Code B: committed, **its test fails**, then push | **Allowed** | **`83fc945` (B)** |

So an earlier pass still counts after a later, observed failure: nothing removes the
marker. This also settles one unknown in the first description: a failed test wrote no
marker.

**The assessment disturbed what it was assessing.** At 14:01:44 EST the first assessor
filed these findings with a command whose text mentioned `pytest`. The recorder counted it
as a passing test and wrote the marker. No test ran, and no push ran before the marker was
found and removed. *tested (client): the marker's time and the metrics log's record of the
command*

The boundary case (a push to a protected ref after a marker) has still been run only
against the script, with no remote ref checked. These live runs used the first assessor's
working session, not a disposable one (see change 8 below).

## Disagreements

### Raised by the second assessor

| # | Point | State |
|---|---|---|
| 1 | Where the slice ends. The first listed protected publication and the merge check as steps of the gate; the second put them at its boundary. | **Settled:** record both as contracts this slice depends on, not as steps of the local gate. The kit's text still credits the gate with protecting refs, and that is wrong wherever the edge is drawn. |
| 2 | The verdict: "needs redesign" against "needs an adapter (provisional)". | **Settled:** they judged different things. There are two guarantees, and neither can stand in for the other: **a protected write has its own authority**, and **published code is the exact code that was tested.** For the intended guarantee the verdict is **redesign**. Keeping the present reminder under another client would need an adapter, still unproven there. Neither an adapter nor fixing the credential supplies both guarantees. |
| 3 | The good case lumps together different permissions. | **Settled:** three cases. A working branch passes with no test. Another permitted destination passes with valid evidence. A protected destination needs its own authority whatever the tests say. |
| 4 | No remote ref was measured. | **Settled:** correct when raised. Now measured for one non-protected destination (above). |
| 5 | "Every shell command" overstates the hooks' reach. | **Settled:** they see the Bash tool calls their matcher covers. Other ways of running a command or pushing are outside them, which makes coverage part of the guarantee. |
| 6 | The forge's effect is stated as fact in places. | **Settled:** the rules and the credential's reported bypass are *documented*. What the forge would actually accept is *inferred*. This corrects the first description's step 5 table and failure line. (Incomplete: see the [correction](push-gate-babelfish.md#4-keep-protected-refs-safe), 2026-11-29.) |
| 7 | The merge check was overrated. It proves what that workflow evaluated, and the candidate can change the tests and the workflow. | **Settled:** the check qualifies only if changes to the validation are controlled independently of the acting agent: who may approve the validation policy, and who may attest to its result. Candidates may legitimately change tests, so that control matters more than keeping them fixed. "The place to rely on" is withdrawn as stated. |
| 8 | A live denial with a real ref check has not been shown in the second client. | **Settled:** it is the adapter experiment, to run after the design is chosen. |

### Raised by the first assessor

| # | Point in the second description | State |
|---|---|---|
| 9 | The outcome says a missing or unknown result blocks. A command that only mentions a test creates a result, so this is a requirement and not today's behaviour. | **Settled:** revised |
| 10 | The classify step reads "classify the actual Git operation and every destination" and is labelled *documented*. The source matches command text and misses indirect pushes. The requirement and the present behaviour should be stated and labelled separately. | **Settled:** revised |
| 11 | It reports that protected deletions are refused, but not that protected pushes are allowed once a marker exists, and it relies on forge controls it did not inspect. | **Settled:** revised |
| 12 | Some evidence and conclusions in **both** descriptions carry no label (for example, parts of each Reach entry). The method requires them. | **Settled:** both revised |

All twelve are settled. What is not known is listed below.

## Still unknown

| Unknown | How to settle it |
|---|---|
| Whether the forge accepts a direct push to `main` from the credential used | A throwaway repository with the same rules. Never this one. |
| Whether the second client's hooks deny a push and report a failed test as needed | The second assessor's disposable-session plan |
| Whether to keep a local reminder at all | A product decision for the maintainer. As it stands it can be satisfied by accident, so it is a weak reminder too. |

## For the maintainer: the policy disagrees with itself

Applying change 1 below turned up a conflict in CLAUDE.md that an assessor should not
settle by picking one side. *documented: CLAUDE.md at `77847bc`*

- The testing-gate rule says "NEVER push untested code to a protected or release branch",
  which reads as if tested code may be pushed there.
- The gate table in the next section says the push gate allows "no push to protected or
  release refs" at all.

**Decided 2026-11-29 (#1468):** the maintainer keeps it forbidden, tested or not. The
change for #1468 corrects the first sentence and makes the push hook refuse, with or
without the pass marker, every push it can read that would update a protected or release
branch. It reads only a plain `git push` or `git -C <path> push`, and the marker's other
defects are unchanged. The findings above describe the code and text at `77847bc`.

**Corrected 2026-11-29 (#1472):** where this document mentions a bypass for the session's
credential, in the evidence table and in disagreement 6, it rests on a reading that missed a
second ruleset on `main`. That one asks for a pull request and reports no bypass. See the
[correction in the first assessor's step 4](push-gate-babelfish.md#4-keep-protected-refs-safe).

## Agreed changes to the method

All eight are agreed by both assessors. They are in method v0.2, which pilot 2 is assessed
against. The method's section on changes after the pilots will cover both pilots.

1. Before assessing, write down each guarantee and its required strength, and measure the
   verdict against them. Where code and prose disagree, attribute the claimed guarantee to
   its source and judge whether the mechanism meets it. Where the policy disagrees with
   itself, take that to the maintainer instead of silently choosing the strongest sentence.
2. Say how a result was tested: script fixture or live client, and whether the side effect
   was checked.
3. Measure "supported" against required strength.
4. Name a slice for its outcome, list its guarantees first, and keep the contracts it
   depends on apart from its own steps.
5. Record what was actually loaded and run, not only the revision meant to be assessed.
6. Cover each permitted path in the good case.
7. Let a step point to an earlier step's fields instead of repeating them.
8. Isolate a probe's state, check it before and after, and record unexpected changes. Use a
   disposable session, and reset only state the probe owns.
