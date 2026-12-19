"""oaw-factory#70: engine prompts name a wave's issues by the qualified ref.

A bare ``#N`` handed to an sdlc-server tool resolves against the session's cwd
repo. When that repo holds an issue with the same number, the tool returns the
wrong issue with ``ok: true`` (cultivar-aai#7 was read as bj-increments#7, and
P3W1 halted ``thrash``). These source-text checks keep every prompt that fetches
or closes a wave issue on ``<targetRepo>#<n>``, and keep the flight worker's
wrong-project guard.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

_NW = Path(__file__).resolve().parent.parent / "skills" / "nextwave"


@pytest.fixture(scope="module")
def per_wave() -> str:
    return (_NW / "per-wave-workflow.js").read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def campaign_loop() -> str:
    return (_NW / "campaign-loop.js").read_text(encoding="utf-8")


def _fn(src: str, name: str) -> str:
    start = src.index(f"function {name}(")
    end = src.index("\n}\n", start)
    return src[start:end]


def test_flight_worker_fetches_by_qualified_ref(per_wave):
    body = _fn(per_wave, "workerPrompt")
    assert "sdlc-server tools for ${TARGET_REPO}#${n}: spec_get" in body
    assert "never a bare #${n}" in body


def test_flight_worker_has_no_bare_fetch_ref(per_wave):
    assert not re.search(r"sdlc-server tools for #\$\{n\}", per_wave)


def test_flight_worker_blocks_on_wrong_project(per_wave):
    body = _fn(per_wave, "workerPrompt")
    assert "is not in ${TARGET_REPO}" in body
    assert 'return status="blocked"' in body


def test_blocked_flight_is_a_named_halt(per_wave):
    assert "flight-blocked:" in per_wave
    assert "w.status === 'blocked'" in per_wave


def test_planner_fetches_by_qualified_ref(per_wave):
    body = _fn(per_wave, "primePlanPrompt")
    assert "QUALIFIED ref ${TARGET_REPO}#<n>" in body


def test_campaign_release_closes_by_qualified_ref(campaign_loop):
    assert "${targetRepo}#<n>" in campaign_loop
    assert "never a bare #<n>" in campaign_loop


def test_bundles_carry_the_fix():
    bundle = (_NW / "per-wave-workflow.bundled.js").read_text(encoding="utf-8")
    assert "sdlc-server tools for ${TARGET_REPO}#${n}: spec_get" in bundle
    assert "QUALIFIED ref ${TARGET_REPO}#<n>" in bundle
    campaign = (_NW / "campaign-workflow.bundled.js").read_text(encoding="utf-8")
    assert "${targetRepo}#<n> (or -R ${targetRepo})" in campaign
