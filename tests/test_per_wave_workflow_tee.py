"""S1.6 / #856 — Workflow-runtime FlightDeck tee.

Asserts the per-wave Workflow emits phase/step (+ a token-metric STUB) at each
spine agent() node, WITHOUT violating TC-2 (no fs/Date/Math.random in the
Workflow SCRIPT body — the emit rides the agent() prompt), and that the token
metric is a clearly-marked #853 stub (R-19). Also confirms the committed bundle
is in sync + valid JS.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

_NW = Path(__file__).resolve().parent.parent / "skills" / "nextwave"
_SRC = _NW / "per-wave-workflow.js"
_BUNDLE = _NW / "per-wave-workflow.bundled.js"
_WF_CHECK = _NW.parent.parent / "scripts" / "ci" / "wf-syntax-check.mjs"

_HAS_NODE = shutil.which("node") is not None


@pytest.fixture(scope="module")
def src() -> str:
    return _SRC.read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def bundle() -> str:
    return _BUNDLE.read_text(encoding="utf-8")


# ---------------------------------------------------------------------------
# Pure helpers exist and delegate
# ---------------------------------------------------------------------------

class TestHelpers:
    def test_flightdeck_tee_defined(self, src):
        assert "function flightdeckTee(opts)" in src

    def test_tee_agent_defined_and_delegates(self, src):
        assert "function teeAgent(prompt, opts)" in src
        # PURE delegation to the runtime agent(), appending the tee to the prompt.
        assert "return agent(prompt + '\\n' + flightdeckTee(opts), opts)" in src


# ---------------------------------------------------------------------------
# Phase/step + token stub per node
# ---------------------------------------------------------------------------

class TestEmitInstructions:
    def test_emits_step_scoped_by_phase_and_label(self, src):
        # #1026: activity-id is the CAMPAIGN (AID = planId || WAVE_ID), not the wave;
        # `--wave` still tags the current wave for scope.
        assert "wave-status emit step --activity-id '${AID}' --wave '${WAVE_ID}' --phase '${ph}' --label '${label}'" in src


class TestCampaignScoping:
    """#1026: per-wave telemetry keys on the campaign, and a promotion increments
    the wave numerator."""

    def test_aid_is_campaign_scoped(self, src):
        # The tee keys on the campaign (planId), falling back to WAVE_ID only for a
        # bare/test run — this is what stops a separate card spawning per wave.
        assert "const AID = PLAN_ID || WAVE_ID" in src
        # No emit still keys activity-id on WAVE_ID directly.
        assert "--activity-id '${WAVE_ID}'" not in src

    def test_promotion_emits_the_numerator_step(self, src):
        # The terminal node appends a disposition-labeled tee; a `promoted` label is
        # what the flightdeck fold counts (completed++), i.e. the wave numerator.
        assert "flightdeckTee({ phase: 'Promote', label: disposition })" in src

    def test_token_metric_is_a_seamed_null_stub(self, src):
        # A metric named tokens, with NO --value ⇒ null (honest stub), marked #853.
        assert "wave-status emit metric" in src
        assert "--metric tokens" in src
        assert "SEAM #853" in src
        # The token metric line must NOT carry a fabricated --value.
        metric_line = next(
            ln for ln in src.splitlines()
            if "wave-status emit metric" in ln and "--metric tokens" in ln
        )
        assert "--value" not in metric_line

    def test_tee_is_fire_and_forget(self, src):
        assert "fire-and-forget" in src
        assert "|| true" in src  # emit failures are swallowed in the prompt


class TestGateMetrics:
    """#1026 AC5 — confidence + drift emitted from the RESOLVED trust gate at the wave
    terminal. Both are honest derivations from the gate's real signal results (never
    fabricated, R-19), and a gate with no signals emits neither (honest absence)."""

    def test_helper_defined(self, src):
        assert "function flightdeckGateMetrics(gate)" in src

    def test_confidence_is_the_passed_signal_fraction(self, src):
        # confidence = (passed / total).toFixed(2) — a REAL fraction of the trust
        # signals, not a fabricated constant.
        assert "signals.filter((s) => s.passed).length / signals.length).toFixed(2)" in src
        assert "--metric confidence --value '${confidence}'" in src

    def test_drift_is_the_commutativity_intent_drift_signal(self, src):
        assert "signals.find((s) => s.signal === 'commutativity')" in src
        # drift detected ⇔ the commutativity signal did NOT pass.
        assert "commutativity.passed ? 'false' : 'true'" in src
        assert "--metric drift --value '${drift}'" in src

    def test_honest_absence_when_gate_has_no_signals(self, src):
        # SKIPPED / non-gate exit ⇒ no signals ⇒ NEITHER metric emitted (not a zero).
        assert "const signals = (gate && gate.signals) || []" in src
        assert "if (lines.length === 0) return ''" in src

    def test_terminal_wires_the_gate_metrics(self, src):
        # appended to the terminal prompt alongside the promoted/held tee.
        assert "flightdeckGateMetrics(gate)" in src
        assert "flightdeckTee({ phase: 'Promote', label: disposition })" in src

    def test_gate_metrics_are_fire_and_forget(self, src):
        metric_lines = [
            ln for ln in src.splitlines()
            if "--metric confidence" in ln or "--metric drift" in ln
        ]
        assert metric_lines
        for ln in metric_lines:
            assert "|| true" in ln


class TestWaveBegin:
    """cc-workflow#1138 step 2 / #1170 — idempotently own the FlightDeck
    activity_start head for AID, fired exactly once per wave (from rehydrate(),
    the one node that runs once per Workflow process), never from the generic
    per-node flightdeckTee/teeAgent helpers which fire on every spine node."""

    def test_helper_defined(self, src):
        assert "function flightdeckWaveBegin()" in src

    def test_keys_on_the_same_campaign_scoped_aid(self, src):
        # Same AID/WAVE_ID as flightdeckTee — the campaign, not the wave alone.
        assert "wave-status wave-begin '${AID}' '${WAVE_ID}'" in src

    def test_is_fire_and_forget(self, src):
        wb_line = next(
            ln for ln in src.splitlines() if "wave-status wave-begin" in ln
        )
        assert "|| true" in wb_line

    def test_only_rehydrate_calls_it(self, src):
        # Exactly one call site — appended to rehydrate()'s prompt, not folded
        # into flightdeckTee/teeAgent (which would re-fire it on every node).
        assert src.count("flightdeckWaveBegin()") == 2  # definition + 1 call site
        assert "rehydratePrompt({ waveId: WAVE_ID, allIssues: ALL_ISSUES, targetRepo: TARGET_REPO, targetRepoDir: TARGET_REPO_DIR, stateRepoDir: STATE_REPO_DIR }) + '\\n' + flightdeckWaveBegin()" in src


# ---------------------------------------------------------------------------
# Spine nodes teed; trust-critical nodes intentionally NOT teed
# ---------------------------------------------------------------------------

class TestNodeCoverage:
    def test_five_spine_nodes_teed(self, src):
        assert src.count("await teeAgent(") == 5

    @pytest.mark.parametrize("anchor", [
        "const seed = await teeAgent(",                         # rehydrate
        "const plan = await teeAgent(primePlanPrompt(",         # plan
        ": await teeAgent(primeReconcilePrompt(proceeding,",    # reconcile (#1356: skipped with no green flight)
        "const prOpen = await teeAgent(",                       # gate open-pr
        "const promo = await teeAgent(",                        # promote
    ])
    def test_spine_node_uses_tee(self, src, anchor):
        assert anchor in src

    def test_parallel_workers_and_trust_signals_not_teed(self, src):
        # The code-writing workers + the 4 trust signals stay untouched here
        # (their per-node token tee co-delivers with #853).
        assert "teeAgent(workerPrompt(" not in src
        assert "teeAgent(commutativitySignalPrompt(" not in src
        assert "teeAgent(ciSignalPrompt(" not in src
        assert "teeAgent(reviewSignalPrompt(" not in src
        assert "teeAgent(trivySignalPrompt(" not in src


# ---------------------------------------------------------------------------
# TC-2 — no fs/Date/Math.random introduced into the Workflow SCRIPT body
# ---------------------------------------------------------------------------

def _code_only(js: str) -> str:
    """Strip /* */ block comments and full-line // comments so the TC-2 check
    tests executable code, not prose (our own seam comment names the primitives)."""
    import re

    js = re.sub(r"/\*.*?\*/", "", js, flags=re.DOTALL)
    return "\n".join(
        ln for ln in js.splitlines() if not ln.lstrip().startswith("//")
    )


class TestTC2NoForbiddenPrimitives:
    @pytest.mark.parametrize("banned", ["new Date", "Date.now", "Math.random", "readFileSync", "writeFileSync", "require(", "fs."])
    def test_script_body_free_of_banned_primitive(self, src, banned):
        code = _code_only(src)
        assert banned not in code, f"TC-2 violation: workflow script uses {banned!r}"


# ---------------------------------------------------------------------------
# Committed bundle is in sync + valid
# ---------------------------------------------------------------------------

@pytest.mark.skipif(not _HAS_NODE, reason="node not available")
class TestBundle:
    def test_bundle_in_sync(self):
        r = subprocess.run(["node", str(_NW / "bundle.mjs"), "--check"], capture_output=True, text=True)
        assert r.returncode == 0, f"bundle stale — run node bundle.mjs\n{r.stdout}\n{r.stderr}"

    def test_bundle_valid_js(self):
        # A Workflow script is a function body, not ESM: `node --check` rejects it on Node 24 (#1350).
        r = subprocess.run(["node", str(_WF_CHECK), str(_BUNDLE)], capture_output=True, text=True)
        assert r.returncode == 0, r.stderr

    def test_bundle_carries_five_tees(self, bundle):
        assert bundle.count("await teeAgent(") == 5
        assert "FlightDeck telemetry" in bundle
        assert "SEAM #853" in bundle

    def test_bundle_carries_wave_begin(self, bundle):
        assert "function flightdeckWaveBegin()" in bundle
        assert "wave-status wave-begin '${AID}' '${WAVE_ID}'" in bundle
