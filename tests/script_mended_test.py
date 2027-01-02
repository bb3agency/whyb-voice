"""What the page says Pip changed by itself, and what its Undo brings back."""

from __future__ import annotations

from uuid import UUID

import pytest
from apps.api.agents import script_gate
from apps.api.agents.script_mended import changed
from apps.api.campaigns import workspace
from apps.api.db.session import tenant_session
from apps.api.inbound import lines
from tests.script_heal_2026_11_24_test import BRACKETED, PLAIN, _account, _campaign, _line, _script
from tests.script_history_test import _http

OWNERS = "Open the app store, search for Farm Diary and press Install."


async def _holder(kind: str, prefix: str) -> tuple[UUID, UUID, str]:
    tenant_id, agent_id = await _account(prefix)
    make = _line if kind == "line" else _campaign
    holder_id = await make(tenant_id, agent_id, _script(OWNERS))
    base = "inbound-lines" if kind == "line" else "campaigns"
    return tenant_id, holder_id, f"/v1/{base}/{holder_id}/script"


@pytest.mark.parametrize("kind", ["campaign", "line"])
async def test_the_note_names_the_line_and_its_undo_brings_it_back(
    kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: a repair goes unsaid, the note shows a line it did not change, or the undo
    brings back anything but the script before it."""

    async def passes(*_args: object) -> None:
        # The line put back holds a fault that is saved and not put live; only the undo is judged.
        return None

    monkeypatch.setattr(script_gate, "refuse_if_blocked", passes)
    tenant_id, holder_id, path = await _holder(kind, f"mend{kind}")
    save = lines.save_script if kind == "line" else workspace.save_script
    for script, author in ((BRACKETED, "pip_draft"), (PLAIN, "pip_repair")):
        async with tenant_session(tenant_id) as session:
            await save(session, holder_id, _script(script), author=author)

    listed = (await _http(tenant_id, "GET", f"{path}/versions")).json()

    mended = listed["mended"]
    assert [(line["was"], line["now"]) for line in mended["lines"]] == [(BRACKETED, PLAIN)]
    assert mended["lines"][0]["part"] == "stages" and mended["lines"][0]["step"]
    assert mended["lines"][0]["why"]
    draft = next(v for v in listed["versions"] if v["author"] == "pip_draft")
    assert mended["before_version_id"] == draft["id"]

    back = await _http(
        tenant_id,
        "POST",
        f"{path}/versions/{mended['before_version_id']}/restore",
        {"expected_version_id": listed["current_version_id"]},
    )
    assert back.status_code == 200, back.text
    after = (await _http(tenant_id, "GET", f"{path}/versions")).json()
    assert after["mended"] is None and after["versions"][0]["author"] == "restored"


async def test_two_repairs_running_read_as_one_change() -> None:
    """FAILS IF: the undo of a second repair brings back the first one's script."""
    tenant_id, holder_id, path = await _holder("campaign", "mendtwice")
    for script, author in (
        (BRACKETED, "pip_draft"),
        ("Open the page first.", "pip_repair"),
        (PLAIN, "pip_repair"),
    ):
        async with tenant_session(tenant_id) as session:
            await workspace.save_script(session, holder_id, _script(script), author=author)
    mended = (await _http(tenant_id, "GET", f"{path}/versions")).json()["mended"]
    assert [(line["was"], line["now"]) for line in mended["lines"]] == [(BRACKETED, PLAIN)]


async def test_a_persons_save_ends_the_note() -> None:
    tenant_id, holder_id, path = await _holder("campaign", "mendsaved")
    for script, author in ((BRACKETED, "pip_draft"), (PLAIN, "pip_repair"), (OWNERS, "owner")):
        async with tenant_session(tenant_id) as session:
            await workspace.save_script(session, holder_id, _script(script), author=author)
    assert (await _http(tenant_id, "GET", f"{path}/versions")).json()["mended"] is None


def test_a_step_that_moved_is_not_a_changed_line() -> None:
    """FAILS IF: a repair that only reorders steps says every line of them changed."""
    a = {"id": "a", "name": "Budget", "sounds_like": "What is your budget?"}
    b = {"id": "b", "name": "Visit", "sounds_like": "Which day can you come?"}
    shorter = {**b, "sounds_like": "Which day?"}
    assert changed({"stages": [a, b]}, {"stages": [b, a]}) == []
    assert changed({"stages": [a, b]}, {"stages": [shorter, a]}) == [
        (("stages", "b", "sounds_like"), "Which day can you come?", "Which day?")
    ]
    assert changed({"stages": [a]}, {"stages": []}) == [
        (("stages", "a", "name"), "Budget", ""),
        (("stages", "a", "sounds_like"), "What is your budget?", ""),
    ]
