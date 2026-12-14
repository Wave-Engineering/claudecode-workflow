"""Tests for skills/mmr/SKILL.md — the CI gate must be default-DENY.

Why this file exists (cc-workflow#925):

`/mmr`'s CI gate was inert on GitHub for its entire life. Three facts composed:

  1. `gh pr checks --json` does not exist on gh 2.45.0, the fleet version.
  2. The adapter reads results only on exitCode == 0, so `checks.summary` kept
     its `'none'` initialiser — and the call still returned ok: true.
  3. `/mmr` blocked on `has_failures` and waited on `pending`. Nothing required
     a PASS.

`'none'` matched neither branch, so every GitHub merge fell through to the merge
step. The gate reported fine and did nothing.

The defect is the *shape*, not the value: a blocklist of known-bad states
silently permits every state nobody thought of. These tests pin the allowlist so
a future edit cannot quietly restore the blocklist form.

This matters more than it looks because several paths merge with **no human**:
kahuna sandboxes (`/precheck` auto-approves), `/wavemachine`, `/lazyriver`, and
an armed `godspeed` mandate. Removing the human raises this gate from a second
opinion to the only opinion.
"""

import re
import subprocess
import textwrap
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
MMR_PATH = _ROOT / "skills" / "mmr" / "SKILL.md"
SCPMMR_PATH = _ROOT / "skills" / "scpmmr" / "SKILL.md"
PRECHECK_PATH = _ROOT / "skills" / "precheck" / "SKILL.md"


@pytest.fixture
def mmr_text() -> str:
    """Read the /mmr SKILL.md file."""
    return MMR_PATH.read_text(encoding="utf-8")


@pytest.fixture
def scpmmr_text() -> str:
    """Read the /scpmmr SKILL.md file."""
    return SCPMMR_PATH.read_text(encoding="utf-8")


@pytest.fixture
def precheck_text() -> str:
    """Read the /precheck SKILL.md file."""
    return PRECHECK_PATH.read_text(encoding="utf-8")


class TestMmrCiGateIsDefaultDeny:
    def test_no_checks_yet_stop_names_head_and_mergeable_state(self, mmr_text: str) -> None:
        """#1357 (triage #42): a PR whose CI never started is not a bare STOP; the line says
        which head and what mergeability, so the cause is not rediscovered by hand."""
        bullet = next(line for line in mmr_text.splitlines() if line.lstrip().startswith("- `no_checks_yet` → **STOP.**"))
        assert "no run for head <head sha from pr_status>; mergeable=<mergeable_state>" in bullet
        assert "blocker=<blocker>" in bullet
        assert "mcp-server-sdlc#609" in mmr_text and "certified no runs" in mmr_text

    def test_gate_requires_an_explicit_pass(self, mmr_text: str) -> None:
        """The gate must name all_passed as the condition to PROCEED.

        Fails against the pre-#925 skill, which never mentioned all_passed at
        all — it only enumerated the states that stop.
        """
        assert re.search(
            r"Proceed \*\*only\*\* if `checks\.summary == \"all_passed\"`", mmr_text
        ), (
            "the CI gate must require an explicit passing signal; a blocklist "
            "of failure states merges on everything it did not anticipate. "
            "NOTE: a bare `'all_passed' in mmr_text` would pass against a skill "
            "reading `NEVER merge if summary == \"all_passed\"` — the literal "
            "must be pinned in its PROCEED context, not merely present"
        )

    def test_unrecognised_summary_stops(self, mmr_text: str) -> None:
        """An unknown future value must stop, and the skill must say so.

        The original defect was not that `none` was mishandled — it is that
        ANY unenumerated value read as permission. Pinning only `none` would
        fix the instance and leave the class.
        """
        assert re.search(
            r"any other value\s+STOPs|Any other value\b.*STOP", mmr_text, re.I
        ), "the skill must state that values outside the allowlist stop"

    def test_none_is_not_treated_as_a_pass(self, mmr_text: str) -> None:
        """`none` means the query told us nothing — never that checks passed."""
        assert re.search(r"`?none`?\s+is not evidence of passing", mmr_text, re.I), (
            "the skill must state explicitly that a `none` summary is an absence "
            "of information, not a passing result"
        )

    def test_none_distinguishes_its_two_causes(self, mmr_text: str) -> None:
        """No checks configured and a failed query need different responses.

        Collapsing them is the same defect one layer down — a result that
        cannot distinguish "checked and found nothing" from "did not look".
        """
        assert re.search(r"no checks configured", mmr_text, re.I), (
            "the skill must name 'no checks configured' as one cause of `none`"
        )
        assert re.search(r"the query failed", mmr_text, re.I), (
            "the skill must name 'the query failed' as the other cause of `none`"
        )

    def test_never_rule_is_an_allowlist_not_a_blocklist(self, mmr_text: str) -> None:
        """The summary rule at the foot of the skill inherits the same defect.

        Pinning step 3 alone would leave a contradicting blocklist rule in the
        same file, and a reader consulting the rules section would get the old,
        permissive behaviour.
        """
        assert re.search(r"ONLY merge if .*all_passed", mmr_text), (
            "the rules section must be phrased as an allowlist"
        )
        assert not re.search(
            r"NEVER merge if `checks\.summary == \"has_failures\"`\s*$",
            mmr_text,
            re.M,
        ), (
            "the bare blocklist rule must not survive — it permits every state "
            "it does not enumerate"
        )


class TestAutonomousPathsDependOnThisGate:
    def test_precheck_lists_the_ci_gate_as_non_bypassable(
        self, precheck_text: str
    ) -> None:
        """Sandbox auto-approval must not compose with a skippable CI gate."""
        block = re.search(
            r"\*\*Non-bypassable items:\*\*.*?(?=\n\n)", precheck_text, re.S
        )
        assert block, "the non-bypassable items list is missing"
        assert re.search(r"CI gate", block.group(0), re.I), (
            "the CI gate must appear in the non-bypassable list; it is the last "
            "control on any path where the human approval is removed"
        )

    def test_the_other_autonomous_paths_are_named(self, precheck_text: str) -> None:
        """The kahuna sandbox is NOT the only path that merges without a human.

        Naming only the sandbox understates the exposure — an agent reading
        that would conclude non-sandbox work is human-gated, which is false
        under /wavemachine's auto mode and an armed godspeed mandate.

        `/lazyriver` was named here in an earlier draft and it was WRONG: it is
        a probe→journal→judge→steer goal-seek loop with no merge path at all.
        The first version of this test asserted its presence, which would have
        made the suite go red the moment someone corrected the prose. **A test
        that fails when you fix a factual error is worse than no test** — it
        converts the documentation bug into a reason not to fix it.
        """
        block = re.search(
            r"the kahuna sandbox is not the only path.*?(?=\n\n)",
            precheck_text,
            re.S | re.I,
        )
        assert block, "the autonomous-paths paragraph is missing"
        para = block.group(0)

        for mode in ("wavemachine", "godspeed", "autochain"):
            assert mode in para, (
                f"/{mode} merges without a human and must be named IN the "
                f"paragraph documenting the CI gate as last control — a bare "
                f"whole-file substring check passes on any incidental mention"
            )

    def test_lazyriver_is_not_claimed_to_merge(self, precheck_text: str) -> None:
        """Pin the correction so the wrong claim cannot come back.

        Asserting absence is normally a weak test, but here the failure mode is
        specific and recurring: `/lazyriver` reads like a wave-family skill, so
        it is a natural thing to list alongside /wavemachine by association
        rather than by checking. If it is reintroduced it must be as an
        explicit exclusion, which is what the negative lookahead allows.
        """
        for m in re.finditer(r"lazyriver", precheck_text):
            window = precheck_text[max(0, m.start() - 200) : m.end() + 200]
            assert re.search(r"not\b|no merge path|deliberately", window, re.I), (
                "/lazyriver has no merge path; it may only appear here as an "
                "explicit exclusion, never in the list of paths that merge "
                "without a human"
            )


class TestMmrRegradesTheAc:
    def test_ac_gate_runs_just_before_pr_merge(self, mmr_text: str) -> None:
        """#1365: the precheck status pins the head, not the bodies, so /mmr re-runs
        the AC gate just before pr_merge and STOPs on any non-zero exit."""
        flat = " ".join(mmr_text.split())
        assert '"$ACGATE" pr <repo_root> <N> <issue>; echo "exit=$?"' in flat
        assert "**Any non-zero exit → STOP**" in flat
        assert flat.index("6.5. **Re-grade the AC (#1365).**") < flat.index("7. `pr_merge(number)`")
        step = flat.split("6.5. **Re-grade the AC (#1365).**")[1].split("7. `pr_merge(number)`")[0]
        assert "ibm()" not in step
        assert "never from the local checkout" in step

    def test_waiver_line_stops_for_bj(self, mmr_text: str) -> None:
        """#1365: an exit-0 gate with a waiver line merges only on BJ's own call."""
        flat = " ".join(mmr_text.split())
        assert "**`exit=0` with any `[waived]` or `[override]` line → STOP and route to BJ** (`#precheck` + `vox`), never to a lead," in flat
        assert "BJ himself typed this merge call in this session" in flat
        assert "the checklist or STOP he answered showed those same waiver lines" in flat
        assert "print every `[waived]` and `[override]` line from the gate's output verbatim on the STOP" in flat
        assert "Any exception path (kahuna, autochain, a standing merge grant, a lead-agent grant, a factory grant check) with a waiver line is a STOP for BJ." in flat

    @pytest.mark.parametrize(
        ("head", "expected"),
        [
            ("feature/1365-precheck-ac-gate", "issue=1365"),
            ("fix/42-x", "issue=42"),
            ("chore/7-y", "issue=7"),
            ("doc/9-z", "issue=9"),
            ("kahuna/56-W-1", "issue=56"),
            ("campaign/499-phase-epic-taxonomy", "issue=499"),
        ],
    )
    def test_issue_from_head_branch(self, mmr_text: str, head: str, expected: str) -> None:
        """#1365: the documented extraction, run for real on each head shape."""
        result = _run_issue_block(mmr_text, head)
        assert result.returncode == 0 and result.stdout.strip() == expected

    @pytest.mark.parametrize("head", ["main", "docs/9-z", "feature/no-number", "feature/12x-y", "kahuna/W-1"])
    def test_issue_from_head_branch_no_match_stops(self, mmr_text: str, head: str) -> None:
        result = _run_issue_block(mmr_text, head)
        assert result.returncode != 0 and result.stdout.startswith("STOP:")


def _run_issue_block(mmr_text: str, head: str) -> subprocess.CompletedProcess[str]:
    rest = mmr_text[mmr_text.index("6.5. **Re-grade the AC (#1365).**"):]
    m = re.search(r"```bash\n(.*?)```", rest, re.DOTALL)
    assert m, "no bash block in step 6.5"
    script = textwrap.dedent(m.group(1)).replace("<head-branch>", head)
    assert "BASH_REMATCH" in script
    return subprocess.run(["bash", "-c", script], capture_output=True, text=True, check=False)


class TestDefaultDenyDoesNotBecomeATotalBlock:
    """Default-deny must escalate to a working source, not refuse outright.

    `pr_status` returns summary 'none' for EVERY GitHub PR on gh 2.45.0, so a
    bare "stop on anything but all_passed" converts a silent-permit into a
    fleet-wide merge block. Measured on the same PR, seconds apart:

        pr_status(32)   -> {total:0, passed:0, summary:"none"}
        pr_wait_ci(32)  -> {total:2, passed:2, failed:0, pending:0}

    They do not share a code path. Only pr_status is blind.
    """

    def test_none_escalates_to_pr_wait_ci(self, mmr_text: str) -> None:
        assert re.search(r"do NOT stop outright", mmr_text), (
            "on `none` the skill must escalate to a working source rather than "
            "refusing — pr_status is blind on every GitHub PR"
        )
        # NOT `re.search(r"pr_wait_ci.*authoritative", mmr_text, re.S)` — with
        # re.S the greedy `.*` spans the whole file, so it matches the mention
        # of pr_wait_ci in the Tools Used list at the top against the word
        # "authoritative" anywhere below, including a sentence saying it is NOT
        # authoritative. Anchor to one line instead.
        assert re.search(
            r"call `pr_wait_ci\(number\)` and treat \*\*its\*\* result as authoritative",
            mmr_text,
        ), "pr_wait_ci must be named as the authoritative fallback, in one clause"

    def test_states_why_a_bare_deny_is_useless(self, mmr_text: str) -> None:
        """The reasoning must survive, or someone 'simplifies' it back."""
        assert re.search(r"total merge block", mmr_text), (
            "the skill must record that a bare default-deny blocks every merge, "
            "so a future edit does not reintroduce it as a simplification"
        )

    def test_two_blind_sources_is_a_stop(self, mmr_text: str) -> None:
        assert re.search(r"unable to confirm a pass is a stop", mmr_text), (
            "if pr_wait_ci also cannot establish a result, that must STOP"
        )

    def test_escalation_is_itself_an_allowlist(self, mmr_text: str) -> None:
        """The INNER gate must be an allowlist too — this is the one that bit.

        The first version of #925 converted the outer gate (`checks.summary`)
        from a blocklist to an allowlist and then wrote the escalation as a
        blocklist: it enumerated the `pr_wait_ci` statuses that STOP and let
        everything else through. `no_checks_required` was already live (mcp-server-sdlc#416)
        and unlisted, so the escalation would have merged on it.

        Every assertion in this file passed against that hole. That is the
        proof that prose-substring tests pin wording rather than behaviour —
        so this one pins the COMPLETENESS of the enumeration, which is the
        actual failure mode, rather than the presence of a slogan.
        """
        assert re.search(
            r"[Ee]very other (?:status|value) STOPs, including ones not listed here", mmr_text
        ), "the pr_wait_ci escalation must be phrased as an allowlist"
        # The no-checks family, whatever it is currently called. `no_checks_required`
        # (mcp-server-sdlc#416) was retired in v4.0.0 and split into two values
        # (#508) because it meant two different facts and only one was safe.
        # Both successors must be named — this assertion is about the
        # COMPLETENESS of the enumeration, so it tracks the vocabulary rather
        # than pinning one historical spelling.
        # `pending` (mcp-server-sdlc#587) is a non-terminal status. Step 2's loop
        # resumes it, but one that reaches this list must be an explicit STOP.
        for status in ("no_checks_configured", "no_checks_yet", "pending"):
            assert re.search(rf"`?{status}`?\s*→\s*\*\*STOP", mmr_text), (
                f"`{status}` must be named as an explicit STOP — a no-checks "
                f"verdict is definite and successful-sounding, which makes this "
                f"family the one most likely to be mis-read as permission"
            )
        # And the retired name must NOT come back as a live entry. If a future
        # server reintroduces it, it lands here as an explicit STOP first.
        assert not re.search(r"`?no_checks_required`?\s*→\s*\*\*STOP\.\*\*", mmr_text), (
            "`no_checks_required` is retired (mcp-server-sdlc v4.0.0) — it must "
            "not be listed as a live status. Keep it only as history."
        )
        assert re.search(r"`\{ok: false\}` or any error envelope\s*→\s*\*\*STOP", mmr_text), (
            "an {ok:false} envelope must STOP explicitly; 'report and suggest' "
            "is not a stop, and it is the softest link in a default-deny gate"
        )

    def test_no_human_branch_halts_rather_than_improvising(self, mmr_text: str) -> None:
        """'A human decides' has no addressee on the autonomous paths.

        /precheck lists this gate as non-bypassable precisely because it is the
        last control once the human is gone — so the branch that defers TO a
        human must say what happens when there isn't one. An underspecified
        branch is where an autonomous agent improvises, and improvising toward
        'proceed' is the failure the whole gate exists to prevent.
        """
        assert re.search(r"If there is no human — HALT", mmr_text), (
            "the skill must define the no-human case explicitly rather than "
            "leaving 'a human decides' as the terminal instruction"
        )
        assert re.search(r"wave-hold", mmr_text), (
            "the halt must emit a structured blocker the wave gate can "
            "escalate, not merely stop"
        )
        halt = re.search(r"If there is no human — HALT.*?(?=\n\n)", mmr_text, re.S)
        assert halt and "autochain" in halt.group(0), (
            "an approved /autochain run merges without a human (#1224); the "
            "no-human list must name it, or an autochain agent reading the "
            "list concludes a human is present and improvises"
        )

    def test_escalation_survives_the_upstream_fix(self, mmr_text: str) -> None:
        """The escalation must not be deleted when `pr_status` becomes truthful.

        `mcp-server-sdlc#491` (PR #495) makes GitHub's `pr_status` report real
        results, which makes the escalation branch *look* like dead code. It is
        not: mcp-server-sdlc#494 records the identical silent-permissive shape on GitLab —
        `no_pipeline_data` returned with `ok: true` — and it is still open.

        This is the instance-vs-class distinction the whole file is about, one
        layer up: fixing the reporter we measured does not fix reporters we
        have not measured. The escalation is written against ANY unrecognised
        summary so it covers variants nobody has named yet, and narrowing it to
        the value we happened to observe would restore the blocklist shape.
        """
        assert re.search(r"[Dd]o not delete the escalation", mmr_text), (
            "the skill must warn against removing the escalation once the "
            "upstream reporter is fixed — it reads as dead code and is not"
        )
        assert "mcp-server-sdlc#494" in mmr_text, (
            "the skill must cite the still-open GitLab variant; without a live "
            "counter-example the warning is an assertion a future editor can "
            "reasonably dismiss"
        )


def _step(mmr_text: str, n: str) -> str:
    """The body of procedure step `n`, up to the next numbered step."""
    m = re.search(rf"^{re.escape(n)}\. .*?(?=^\d+(?:\.\d+)?\. )", mmr_text, re.S | re.M)
    assert m, f"step {n} not found"
    return m.group(0)


class TestCiWaitLoop:
    """Step 2 binds the wait to the head and resumes on `pending` (cc-workflow#1409).

    mcp-server-sdlc#587: the MCP client aborts a tool call idle for 1800 s, and
    an aborted call returns nothing, so the server now bounds each call and hands
    back `final_state: "pending"` with `resume: true`. mcp-server-sdlc#588: a
    lagging MR record could grade a pipeline of an earlier head, so the server
    takes `expected_sha`. Both are only as good as the caller that uses them.
    """

    def test_passes_the_step_1_5_head_as_expected_sha(self, mmr_text: str) -> None:
        step2 = _step(mmr_text, "2")
        assert re.search(
            r"pr_wait_ci\(number, [^)]*expected_sha: <head_sha from step 1\.5's pr-head>\)", step2
        ), "step 2 must bind the wait to the head step 1.5 verified the precheck pass on"
        assert "mcp-server-sdlc#588" in step2

    def test_pending_with_resume_calls_again(self, mmr_text: str) -> None:
        step2 = _step(mmr_text, "2")
        assert re.search(
            r'`final_state == "pending"` with `resume == true`, call again with the same arguments',
            step2,
        ), "pending+resume must re-invoke, not stop or proceed"
        assert re.search(r"`pending` is not a pass", step2)

    def test_deadline_expiring_stops_and_is_never_a_pass(self, mmr_text: str) -> None:
        step2 = _step(mmr_text, "2")
        assert re.search(r"Overall deadline: 60 minutes from the start", step2), (
            "the loop needs a caller-side overall deadline; per-call bounds alone "
            "would let a stuck pipeline loop forever"
        )
        deadline = re.search(r"Overall deadline.*?$", step2, re.M).group(0)
        assert "**STOP**" in deadline and "never a pass" in deadline

    def test_failed_stops_at_once_and_is_never_resumed(self, mmr_text: str) -> None:
        step2 = _step(mmr_text, "2")
        assert re.search(r"`failed` → STOP at once; it is never resumed", step2)

    def test_old_server_fallback_is_narrow(self, mmr_text: str) -> None:
        """Only the strict-schema rejection of `expected_sha` may drop the key.

        Every release through mcp-server-sdlc v5.3.0 has a `.strict()` input
        schema, so an old server rejects the key rather than ignoring it. A
        broad "on error, retry without it" would also swallow real failures.
        """
        step2 = _step(mmr_text, "2")
        assert "Unrecognized key(s) in object: 'expected_sha'" in step2
        assert re.search(r"\*\*On exactly that error\*\*, retry once without `expected_sha`", step2)
        assert "server predates expected_sha" in step2, "the degraded path must say so on the line"
        assert re.search(r"Any other MCP error or `ok: false` → STOP", step2)

    def test_old_server_rejection_is_matched_as_an_mcp_error(self, mmr_text: str) -> None:
        """The strict schema rejects the key before the handler runs.

        The dispatcher throws invalid params (-32602), so the caller sees an MCP
        error with no JSON body, not `ok: false`. A fallback keyed on `ok: false`
        alone would never fire, and every CI wait on an old server would STOP.
        """
        step2 = _step(mmr_text, "2")
        older = re.search(r"\*\*Older server\.\*\*.*?$", step2, re.M).group(0)
        assert "MCP error" in older and "-32602" in older
        assert re.search(r"Either way its text contains `Unrecognized key", older)

    def test_resumed_calls_cap_max_wait_sec_at_the_time_left(self, mmr_text: str) -> None:
        """A deadline checked only between calls overruns by up to one call.

        With 1500 s calls, a 60-minute deadline would end near 75 minutes. Only a
        resumed call carries `max_wait_sec`, because only a server that knows the
        key returns `pending`; the first call must stay as old servers accept it.
        """
        step2 = _step(mmr_text, "2")
        assert re.search(
            r"On each resumed call, also pass `max_wait_sec: min\(1500, <seconds left before the deadline>\)`",
            step2,
        )
        assert "Only a resumed call carries `max_wait_sec`" in step2
        first = re.search(r"Record the start.*?$", step2, re.M).group(0)
        assert "max_wait_sec" not in first, "the first call must not carry max_wait_sec"

    def test_escalation_grades_final_state_not_status(self, mmr_text: str) -> None:
        """`passed` arrives in `final_state`; only the no-checks verdicts use `status`.

        Read literally, `status == "passed"` never matches a polled result, so
        every merge that waited for CI would STOP.
        """
        step3 = _step(mmr_text, "3")
        assert re.search(r'Proceed \*\*only\*\* on `final_state == "passed"`', step3)
        assert 'status == "passed"' not in mmr_text

    def test_escalation_runs_the_same_loop(self, mmr_text: str) -> None:
        step3 = _step(mmr_text, "3")
        assert re.search(r"through step 2's CI wait loop", step3), (
            "step 3's escalation calls pr_wait_ci too; without the loop it would "
            "drop expected_sha and STOP on the first pending"
        )


class TestPostMergeCiWaitUsesExpectedSha:
    """Step 8's `ci_wait_run` call must be race-hardened (cc-workflow#1124).

    `ci_wait_run` picks whatever run is newest *in the list at the moment it
    is called* when no `expected_sha` is given — if the new run for the
    commit that just merged hasn't been dispatched yet (there is always some
    propagation delay), it can silently grade a PREVIOUS merge's
    already-completed run instead, returning `ok:true` for a commit nobody
    asked about. `mcp-server-sdlc#523` reproduced this live: `waited_sec:0`
    with the wrong `sha` was the only tell.
    """

    def test_expected_sha_is_required(self, mmr_text: str) -> None:
        assert re.search(
            r"[Aa]lways pass `expected_sha`", mmr_text
        ), "step 8 must require expected_sha on every ci_wait_run call"
        assert "mcp-server-sdlc#523" in mmr_text, (
            "the skill must cite the live reproduction; without a concrete "
            "counter-example the rule reads as caution a future editor can "
            "reasonably relax"
        )

    def test_ref_is_not_a_hardcoded_main_literal(self, mmr_text: str) -> None:
        """Pairing expected_sha with a hardcoded ref: "main" is worse than the
        bug it fixes on the KAHUNA sandbox path: the merge lands on
        `kahuna/<N>-<slug>`, so `--branch main --commit <sha>` matches
        nothing and a clean merge reports ok:false — with no human present
        on that auto-approved path to notice the mismatch and move on.
        """
        assert not re.search(r'ci_wait_run\(ref:\s*"main"', mmr_text), (
            "ci_wait_run's ref must not be a hardcoded \"main\" literal — it "
            "must track the same target branch_guard validated in step 1, "
            "which is `main` OR a `kahuna/*` sandbox target"
        )
        assert re.search(r"never a hardcoded `\"main\"`", mmr_text), (
            "the skill must state explicitly why a literal main is unsafe here"
        )

    def test_missing_merge_commit_sha_has_a_stated_fallback(
        self, mmr_text: str
    ) -> None:
        """merge_commit_sha is optional on the pr_merge response (absent when
        the merge did not complete synchronously) — 'always pass expected_sha'
        must not silently degrade to 'call ci_wait_run without it' when the
        field happens to be missing, which is exactly the #523 shape again.
        """
        assert re.search(
            r"[Ii]f `merge_commit_sha` is absent", mmr_text
        ), "the skill must state what to do when merge_commit_sha is missing"
        assert re.search(r"do not call `?ci_wait_run`? without a sha", mmr_text, re.I), (
            "the skill must explicitly forbid calling ci_wait_run without a "
            "sha as the fallback, not just describe the absent case"
        )

    # --- /scpmmr carries its own copy of the step-8 call, so it needs its own
    # --- pin. Asserting only against /mmr leaves the second call site free to
    # --- regress to `ci_wait_run(ref: "main")` with CI green — the same
    # --- declared-but-not-wired shape as #1076 (bootstrap never invoked) and
    # --- #1056 (trivy parsing zero manifests). Two call sites, two pins.

    def test_scpmmr_step_2_also_requires_expected_sha(
        self, scpmmr_text: str
    ) -> None:
        assert re.search(r"[Aa]lways pass `expected_sha`", scpmmr_text), (
            "/scpmmr step 2 spells out its own ci_wait_run call rather than "
            "deferring to /mmr, so it must carry the expected_sha requirement "
            "itself"
        )
        assert "mcp-server-sdlc#523" in scpmmr_text, (
            "the live reproduction must be cited here too — a rule with no "
            "counter-example attached is one a future editor relaxes"
        )

    def test_scpmmr_ref_is_not_a_hardcoded_main_literal(
        self, scpmmr_text: str
    ) -> None:
        """Same KAHUNA-sandbox hazard as /mmr step 8, and worse here: /scpmmr
        IS the auto-approved path, so a spurious ok:false lands where no human
        is watching to dismiss it.
        """
        assert not re.search(r'ci_wait_run\(ref:\s*"main"', scpmmr_text), (
            "ci_wait_run's ref must not be a hardcoded \"main\" literal — on "
            "the sandbox path the merge target is `kahuna/<N>-<slug>`"
        )
        assert re.search(r'not a literal `"main"`', scpmmr_text), (
            "the skill must state explicitly why a literal main is unsafe here"
        )
