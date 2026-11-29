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

Both hashes were exchanged before either file was shared, and both matched. *tested:
`sha256sum` by each assessor, as each reported*

The second draft was frozen first, so it could not have drawn on the other. The first
assessor received its hash while still writing and did not open the file. Only that
assessor's word supports this, because both checkouts are readable on one machine. Neither
used much of the 60 minutes, so the pilot did not test the time box.

The files as frozen are in the commit that adds this comparison. Later commits may change
them, and say how.

## Where they agree without having conferred

- The session marker does not show that the code being pushed was tested.
- That mechanism cannot support the stronger guarantee. A guarantee needs evidence bound to
  the pushed code, checked where the acting agent cannot skip it.
- Working-branch publishing without a test is worth keeping.
- Port.
- Evidence binding and enforcement strength decided the outcome.
- Neither assessed configuration had a human checkpoint that anything enforces before a
  push: one ran with `bypassPermissions`, the other with approval policy `never`.

## What only one of them saw

| First assessor only | Second assessor only |
|---|---|
| A command that only mentions a test satisfies the gate | Codex is unsupported today as configured: no gate adapter is installed |
| After a marker, updates of `main` and tag pushes are allowed, against the kit's own text | Codex documents hooks for failed shell commands |
| Forge settings that let the session's credential bypass | An unknown result must be kept apart from a confirmed failure |
| Pushes through an alias or script are not seen | A worked plan for a paired test in the second client |
| The metrics log's reach, and installed hooks that differ from the pinned ones | |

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
against the script, with no remote ref checked.

## Disagreements

### Raised by the second assessor

| # | Point | State |
|---|---|---|
| 1 | Where the slice ends. The first listed protected publication and the merge check as steps of the gate; the second put them at its boundary. | **Settled:** record both as contracts this slice depends on, not as steps of the local gate. The kit's text still credits the gate with protecting refs, and that is wrong wherever the edge is drawn. |
| 2 | The verdict: "needs redesign" against "needs an adapter (provisional)". | **Settled:** they judged different guarantees. For the intended guarantee, that published code was tested: **redesign**. Keeping the present reminder under another client would need an adapter, still unproven there. Neither an adapter nor fixing the credential supplies both guarantees. |
| 3 | The good case lumps together different permissions. | **Settled:** three cases. A working branch passes with no test. Another permitted destination passes with valid evidence. A protected destination needs its own authority whatever the tests say. |
| 4 | No remote ref was measured. | **Settled:** correct when raised. Now measured for one non-protected destination (above). |
| 5 | "Every shell command" overstates the hooks' reach. | **Settled:** they see the Bash tool calls their matcher covers. Other ways of running a command or pushing are outside them, which makes coverage part of the guarantee. |
| 6 | The forge's effect is stated as fact in places. | **Settled:** the rules and the credential's reported bypass are *documented*. What the forge would actually accept is *inferred*. This corrects the first description's step 5 table and failure line. |
| 7 | The merge check was overrated. It proves what that workflow evaluated, and the candidate can change the tests and the workflow. | **Settled:** by the first assessor's own required strength, the check qualifies only if something the acting agent cannot skip controls changes to the tests and workflow. "The place to rely on" is withdrawn as stated. |
| 8 | A live denial with a real ref check has not been shown in the second client. | **Settled:** it is the adapter experiment, to run after the design is chosen. |

### Raised by the first assessor

| # | Point in the second description | State |
|---|---|---|
| 9 | The outcome says a missing or unknown result blocks. A command that only mentions a test creates a result, so this is a requirement and not today's behaviour. | **Open** |
| 10 | The classify step reads "classify the actual Git operation and every destination" and is labelled *documented*. The source matches command text and misses indirect pushes. The requirement and the present behaviour should be stated and labelled separately. | **Open** |
| 11 | It reports that protected deletions are refused, but not that protected pushes are allowed once a marker exists, and it relies on forge controls it did not inspect. | **Open** |
| 12 | Some evidence and conclusions in **both** descriptions carry no label (for example, parts of each Reach entry). The method requires them. | **Open:** each author adds labels in a later commit. |

## Still unknown

| Unknown | How to settle it |
|---|---|
| Whether the forge accepts a direct push to `main` from the credential used | A throwaway repository with the same rules. Never this one. |
| Whether the second client's hooks deny a push and report a failed test as needed | The second assessor's disposable-session plan |
| Whether to keep a local reminder at all | A product decision for the maintainer. As it stands it can be satisfied by accident, so it is a weak reminder too. |

## Candidate changes to the method

Those agreed go into the template before pilot 2, which is assessed against the revised
version. The method's section on changes after the pilots covers both pilots. Items marked
*both* were agreed in the exchange.

1. Before assessing, write down the guarantee and its required strength, and measure the
   verdict against that. Where the kit's text claims more than the mechanism does, judge the
   claim. *proposed by the first assessor*
2. Say how a result was tested: script fixture or live client, and whether the side effect
   was checked. *both*
3. Measure "supported" against required strength. *both*
4. Name a slice for its outcome, list its guarantees first, and keep the contracts it
   depends on apart from its own steps. *both*
5. Record what was actually loaded and run, not only the revision meant to be assessed.
   *both*
6. Cover each permitted path in the good case. *both*
7. Let a step point to an earlier step's fields instead of repeating them. *both*
8. When probing a gate, check and reset its state before and after each probe: the
   assessor's own commands can change it. *proposed by the first assessor*
