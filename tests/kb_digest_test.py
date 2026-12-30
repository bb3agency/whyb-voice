"""What a source says in short, checked against it (D-1349)."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.kb.digest import POINTS_MAX, Digest, Point, stored_digest
from apps.workers import kb_digest as worker
from apps.workers.campaign_script_ask import sourced_in
from apps.workers.script_assist import UnusableAnswerError
from apps.workers.training_sections import refused_as, written

SOURCE = (
    "Price list 2026. A first visit costs ₹150 and takes 15 minutes. We never charge for a "
    "follow-up in the same week. Lab tests are done at the same counter."
)


def _raw(*points: tuple[str, str, str], **more: Any) -> dict[str, Any]:
    return {
        "about": "A price list for visits.",
        "written_for": "callers",
        "private": False,
        "points": [{"topic": t, "text": s, "quote": q} for t, s, q in points],
        **more,
    }


VISIT = ("price", "A first visit costs ₹150.", "A first visit costs ₹150")


def test_a_point_rests_on_the_sources_own_words_and_figures() -> None:
    wrong_price = ("price", "A first visit costs ₹180.", "A first visit costs ₹180")
    other_figure = ("price", "A first visit costs ₹150 for 30 minutes.", "costs ₹150 and takes")
    with pytest.raises(UnusableAnswerError) as sent_back:
        worker.digest_from(_raw(VISIT, wrong_price, other_figure), SOURCE, last=False)
    assert "₹180" in sent_back.value.problems and "30 minutes" in sent_back.value.problems
    kept = worker.digest_from(_raw(VISIT, wrong_price, other_figure), SOURCE, last=True)
    assert kept is not None and [p.text for p in kept.points] == ["A first visit costs ₹150."]


def test_a_private_or_investors_source_is_asked_about() -> None:
    for more in ({"private": True}, {"written_for": "investors"}, {"written_for": "staff"}):
        found = worker.digest_from(_raw(VISIT, **more), SOURCE, last=True)
        assert found is not None and found.ask_first
    plain = worker.digest_from(_raw(VISIT), SOURCE, last=True)
    assert plain is not None and not plain.ask_first
    assert stored_digest(plain.stored()) == plain


def test_a_long_source_keeps_its_end_and_stays_private() -> None:
    first = Digest("One.", "callers", False, tuple(Point("offer", f"a{n}") for n in range(20)))
    last = Digest("Two.", "investors", True, (Point("price", "the end"),))
    whole = worker.merged([first, last])
    assert whole.about == "One." and whole.private and whole.written_for == "investors"
    assert len(whole.points) == POINTS_MAX and Point("price", "the end") in whole.points
    parts = worker.in_parts("\n\n".join(["x" * 9_000] * 10))
    assert len(parts) == 3 and all(len(p) <= worker.PART_CHARS for p in parts)


def test_a_letter_off_is_a_copy_and_a_figure_or_a_not_off_is_another_fact() -> None:
    assert sourced_in("Lab testes are done at the same counter", SOURCE)
    assert not sourced_in("A first visit costs ₹160 and takes 15 minutes", SOURCE)
    assert not sourced_in("We ever charge for a follow-up in the same week", SOURCE)


def test_a_training_item_with_a_wrong_quote_is_named_and_an_empty_part_asked_for() -> None:
    """FAILS IF: what the owner said about their business is dropped without a word."""
    corpus = "Asha Tech makes booking software for clinics. Clinics pay monthly."
    raw = {
        "business": [{"text": "Asha Tech makes software.", "quote": "Asha Tech makes booking"}],
        "offer": [{"text": "It sells booking software.", "quote": "They sell a booking tool"}],
    }
    found = written(raw, corpus)
    said = refused_as(found)
    assert said is not None
    assert "They sell a booking tool" in said and "customers is empty" in said
    raw["offer"][0]["quote"] = "booking software for clinics"
    raw["customers"] = [{"text": "Clinics buy it.", "quote": "Clinics pay monthly"}]
    assert refused_as(written(raw, corpus)) is None


async def test_nothing_is_paid_for_twice_and_no_allowance_is_said(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.db.session import tenant_session
    from apps.api.kb import service as kb_service
    from sqlalchemy import text
    from tests.first_run_test import _tenant

    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        source_id, _, _ = await kb_service.insert_source_version(
            session,
            tenant_id=tenant_id,
            name="Price list",
            kind="file",
            uri=None,
            submitted_by=None,
            auto_approve=False,
        )
        await session.execute(
            text(
                "INSERT INTO kb_uploads (id, tenant_id, source_id, source_kind, original_key, "
                "ingest_status, created_at, updated_at) "
                "VALUES (:id, :t, :s, 'txt', 'kb/x.txt', 'processed', now(), now())"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "s": source_id},
        )
        await kb_service.store_extracted_text(
            session, tenant_id=tenant_id, source_id=source_id, body=SOURCE
        )
        await session.execute(
            text("UPDATE kb_sources SET status = 'approved', approved_at = now() WHERE id = :s"),
            {"s": source_id},
        )
        await kb_service.publish_source(session, tenant_id=tenant_id, source_id=source_id)
    asked: list[str] = []

    class _Spent:
        value = Digest("A price list.", "investors", True, (Point("price", "₹150 a visit."),))
        earlier = ()
        model = "gemini-2.5-flash-lite"

    async def ask(request: str, *_args: Any, **_kwargs: Any) -> Any:
        asked.append(request)
        return _Spent()

    async def meter(*_args: Any, **kwargs: Any) -> None:
        assert kwargs["feature"] == "knowledge_digest"

    class _Quota:
        platform_paused = False
        at_ceiling = True

    async def quota(*_args: Any, **_kwargs: Any) -> Any:
        return _Quota

    monkeypatch.setattr(worker, "ask_json", ask)
    monkeypatch.setattr(worker.crm_assist, "meter_assist", meter)
    monkeypatch.setattr(worker.crm_assist, "meter_earlier", meter)
    monkeypatch.setattr(worker, "read_ai_quota", quota)
    job = {"tenant_id": str(tenant_id)}
    assert await worker.write_kb_digests({}, job) == "no_allowance"
    assert asked == [] and await worker.write_kb_digests({}, job) == "nothing_owed"

    _Quota.at_ceiling = False
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE kb_uploads SET digest_state = NULL"))
    assert await worker.write_kb_digests({}, job) == "ready"
    assert "₹150" in asked[0] and worker.INSTRUCTION not in asked[0]
    assert await worker.write_kb_digests({}, job) == "nothing_owed"
    async with tenant_session(tenant_id) as session:
        row = (await session.execute(text("SELECT digest, calls_use FROM kb_uploads"))).one()
    assert row.digest["about"] == "A price list." and row.calls_use == "asked"

    # Its owner's answer: "no" keeps the file and takes it off calls and out of every script;
    # "yes" puts it back whole.
    from apps.api.kb.digest import use_on_calls
    from apps.workers.company_training_draft import knowledge_words

    async def known() -> str:
        async with tenant_session(tenant_id) as session:
            return "\n".join(words for _, words in await knowledge_words(session))

    async def answer(use: bool) -> Any:
        async with tenant_session(tenant_id) as session:
            upload_id = (await session.execute(text("SELECT id FROM kb_uploads"))).scalar_one()
            await use_on_calls(session, tenant_id=tenant_id, upload_ids=[upload_id], use=use)
            return (await session.execute(text("SELECT status, is_active FROM kb_sources"))).one()

    asked_still = await known()
    assert "A price list." in asked_still and SOURCE.strip()[:40] not in asked_still
    assert tuple(await answer(False)) == ("approved", False)
    assert await known() == ""
    assert tuple(await answer(True)) == ("approved", True)
    assert SOURCE.strip()[:40] in await known()
