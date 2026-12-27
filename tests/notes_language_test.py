"""What we write about a call is in the language its account reads (D-1221).

Pinned here: the setting (English for everybody, the owner's to change, one account's own); the
reading's second copy of each detail, whose first copy the checks still compare with the call;
the notes pass over calls already saved, what it will not touch, and what it costs; and every
place that shows, filters by or sends a detail. No provider is ever called.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.billing.models import ASSIST_FEATURE_CALL_LANGUAGE
from apps.api.campaigns.contact_details import lead_details
from apps.api.core.redis import get_redis
from apps.api.crm import note_language
from apps.api.crm import service as crm
from apps.api.crm.corrections import correct
from apps.api.crm.lens import LeadRowFilters
from apps.api.crm.schemas import CapturedFieldFilterIn, CapturedFieldOut
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import call_language, call_notes, call_translation, chat, pipeline
from apps.workers.chat import TokenUsage
from apps.workers.fleet_walk import WalkBudget
from sqlalchemy import text
from tests.lead_dial_routes_test import (
    _client,
    _dialable_tenant,
    _finished_call,
    _lead,
    _staff_of,
)
from whyb_shared.engine import ExecutionSnapshot
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import (
    ExtractionField,
    ExtractionOutput,
    ExtractionSchemaSpec,
    build_extraction_prompt,
    clean_in_english,
)
from whyb_shared.lead_fields import with_core

NEED = "పచ్చి మిర్చి 20 కిలోలు కావాలి"
NEED_EN = "Wants 20 kg of green chilli"
NAME = "రమేష్"
NAME_EN = "Ramesh"
HEADLINE = "Asked for 20 kg of green chilli; wants delivery."
HEADLINE_TE = "20 కిలోల పచ్చి మిర్చి అడిగారు; డెలివరీ కావాలి."

SPEC = ExtractionSchemaSpec(
    fields=with_core(
        [
            ExtractionField(key="extra_details", label="Extra details", type="text"),
            ExtractionField(
                key="crop", label="Crop", type="enum", enum_values=["Chilli", "Turmeric"]
            ),
        ]
    )
)


@pytest.fixture(autouse=True)
def metered(monkeypatch: pytest.MonkeyPatch) -> list[tuple[UUID, str]]:
    """What each pass was charged to, in place of the ledger, which needs an attested price."""
    charged: list[tuple[UUID, str]] = []

    async def meter(
        _session: Any, _tenant: UUID, call_id: UUID, _usage: Any, *, feature: str, source: str
    ) -> None:
        del source
        charged.append((call_id, feature))

    monkeypatch.setattr(call_translation, "meter_language_pass", meter)
    return charged


# --- the setting ------------------------------------------------------------------------------


async def test_every_account_is_on_english_until_its_owner_changes_it() -> None:
    tenant_id, agent_id, slug, headers = await _dialable_tenant()
    async with _client() as client:
        first = await client.get("/v1/organization/notes-language", headers=headers)
        assert first.status_code == 200, first.text
        assert first.json()["language"] == "en-IN"
        assert first.json()["choices"][0] == {"tag": "en-IN", "name": "English"}
        assert {"tag": "te-IN", "name": "Telugu"} in first.json()["choices"]

        changed = await client.put(
            "/v1/organization/notes-language", headers=headers, json={"language": "te-IN"}
        )
        assert changed.status_code == 200, changed.text
        assert changed.json()["language"] == "te-IN"

        refused = await client.put(
            "/v1/organization/notes-language", headers=headers, json={"language": "sa-IN"}
        )
        assert refused.status_code == 422
        assert refused.json()["type"].endswith("/notes_language_not_offered")

        staff = await _staff_of(tenant_id, slug)
        assert (
            await client.get("/v1/organization/notes-language", headers=staff)
        ).status_code == 200
        assert (
            await client.put(
                "/v1/organization/notes-language", headers=staff, json={"language": "en-IN"}
            )
        ).status_code == 403
    del agent_id
    async with untenanted_session() as session:
        audited = await session.scalar(
            text(
                "SELECT count(*) FROM audit_log WHERE action = 'organization.notes_language_set' "
                "AND object_id = :o"
            ),
            {"o": str(tenant_id)},
        )
    assert audited == 1


async def test_one_accounts_choice_is_not_another_accounts() -> None:
    mine, _agent, _slug, _headers = await _dialable_tenant()
    theirs, _agent2, _slug2, _headers2 = await _dialable_tenant()
    async with tenant_session(mine) as session:
        assert await note_language.write_language(session, mine, language="hi-IN")
        changed = await session.execute(
            text("UPDATE organizations SET notes_language = 'ta-IN' WHERE id = :o"), {"o": theirs}
        )
        assert changed.rowcount == 0  # type: ignore[attr-defined]
    assert await _org_language(theirs) == "en-IN"


# --- the reading's second copy ----------------------------------------------------------------


def test_the_reading_is_asked_for_english_beside_the_callers_words() -> None:
    plain = build_extraction_prompt(SPEC, "caller: hello")
    asked = build_extraction_prompt(SPEC, "caller: hello", in_english=True)
    assert '"in_english"' not in plain
    ask = asked[asked.index('- "in_english"') : asked.index("WHO SPOKE")]
    assert "extra_details" in ask and "crop" in ask
    assert "other_number" not in ask, "a phone number is no words to translate"
    # The value itself is still the caller's own words, which every check compares.
    assert "Do not translate; extract." in asked


def test_a_second_copy_that_is_no_words_is_dropped() -> None:
    raw = {
        "need": "n/a",
        "name": " Ramesh ",
        "extra_details": 7,
        "other_number": "x",
        "made_up": "y",
    }
    assert clean_in_english(SPEC, raw) == {"name": "Ramesh"}
    assert clean_in_english(SPEC, None) == {}


@pytest.mark.parametrize(
    ("said", "english", "stands"),
    [
        (NEED, NEED_EN, True),
        (NEED, "Wants green chilli", False),
        (NEED, "Wants 25 kg of green chilli", False),
        (NEED, NEED, False),
        (NEED, "Pachi mirchi 20 kilolu kavali ani adigaru andi", False),
        ("Ramesh", "Ramesh", True),
        ("Badangpet lo house kavali ani", "Badangpet lo house kavali ani", False),
    ],
)
def test_only_a_faithful_english_copy_stands(said: str, english: str, stands: bool) -> None:
    assert call_notes.may_stand(said, english, tag="en-IN") is stands


class _Reader:
    """A model whose answer is given, asked as the post-call reading asks Sarvam."""

    model_name = "fake-reader"
    reads_moments = reads_languages = reads_outcomes = reads_unlisted = True
    reads_goal = reads_setting = reads_in_english = True

    def __init__(self, answer: dict[str, Any]) -> None:
        self.answer = answer
        self.asked: list[bool] = []
        self.last_usage: TokenUsage | None = None

    async def run(self, spec: Any, transcript: str, **context: Any) -> dict[str, Any]:
        del spec, transcript
        self.asked.append(bool(context.get("in_english")))
        return self.answer


ANSWER: dict[str, Any] = {
    "name": NAME,
    "need": NEED,
    "extra_details": "ఉదయం డెలివరీ ఇవ్వాలి",
    "crop": None,
    "unlisted": {"crop": "బెండకాయ"},
    "in_english": {
        "name": NAME_EN,
        "need": NEED_EN,
        "extra_details": "Wants delivery in the morning",
        "crop": "Okra",
    },
    "evidence": {"name": [2], "need": [2], "extra_details": [2]},
    "summary": "The caller wants 20 kg of green chilli.",
    "headline": HEADLINE,
    "next_step": "Call them back.",
    "outcome_tag": "needs_you",
    "sentiment": "neutral",
}
TURNS = [
    ("agent", "నమస్కారం, ఏం కావాలి?"),
    ("caller", f"నా పేరు {NAME}, {NEED}, ఉదయం డెలివరీ ఇవ్వాలి, బెండకాయ కూడా"),
]


async def _read(
    monkeypatch: pytest.MonkeyPatch,
    answer: dict[str, Any],
    *,
    language: str = "en-IN",
    turns: Sequence[tuple[str, str]] = TURNS,
) -> tuple[UUID, UUID, UUID, _Reader, ExtractionOutput]:
    """One call read by the pipeline's own stage, and its lead filed."""
    tenant_id, agent_id, _slug, _headers = await _dialable_tenant()
    await _with_schema(tenant_id, agent_id)
    if language != "en-IN":
        async with tenant_session(tenant_id) as session:
            await note_language.write_language(session, tenant_id, language=language)
    lead_id, phone = await _lead(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE leads SET data = '{}'"))
    call_id = await _finished_call(tenant_id, agent_id, lead_id, phone)
    snapshot = ExecutionSnapshot(
        engine_call_id=f"notes_{call_id}",
        raw_status="completed",
        terminal=True,
        billable_ready=True,
        transcript=[
            TranscriptTurn(call_id=str(call_id), idx=i, speaker=who, text=words)  # type: ignore[arg-type]
            for i, (who, words) in enumerate(turns)
        ],
        started_at=datetime.now(UTC),
        status="completed",
        direction="inbound",
        from_e164=phone,
        to_e164="+914012345678",
        duration_s=60,
    )
    await _turns(tenant_id, call_id, turns)
    reader = _Reader(answer)
    monkeypatch.setattr(pipeline.extraction_module, "get_extractor", lambda: reader)
    # Asserted with the booking and the metering, which have tests of their own, left out.
    monkeypatch.setattr(pipeline, "book_asked_callback", _nothing)
    monkeypatch.setattr(pipeline, "_meter_extraction", _nothing)
    extraction = await pipeline._extract_stage(
        tenant_id,
        call_id,
        snapshot,
        spec=SPEC,
        agent_id=agent_id,
        transcript_text=pipeline.extractor_transcript(snapshot.transcript),
        opt_out_signal=None,
        business_outcomes=[],
        direction="inbound",
    )
    assert extraction is not None
    await pipeline._upsert_lead(
        tenant_id,
        agent_id,
        call_id,
        snapshot,
        direction="inbound",
        data=extraction.data,
        data_said=extraction.said,
        schema_version=1,
    )
    return tenant_id, call_id, lead_id, reader, extraction


async def test_a_telugu_call_is_saved_with_english_details(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, call_id, lead_id, reader, extraction = await _read(monkeypatch, ANSWER)
    assert reader.asked == [True]
    assert extraction.data["need"] == NEED_EN and extraction.data["name"] == NAME_EN
    assert extraction.unlisted == {"crop": "Okra"}

    row = await _reading(tenant_id, call_id)
    assert row.data["need"] == NEED_EN and row.data_said["need"] == NEED
    assert row.unlisted == {"crop": "Okra"} and row.data_said["crop"] == "బెండకాయ"
    assert row.notes_language == "en-IN"
    # The markers were found by the caller's own words before those were put in English.
    assert any(m["source"] == "derived" for m in row.moments)

    lead = await _lead_row(tenant_id, lead_id)
    assert lead.data["need"] == NEED_EN and lead.data_said["need"] == NEED

    async with tenant_session(tenant_id) as session:
        detail = await crm.get_call(session, call_id)
    shown = {f.key: f.value or f.unlisted for f in detail.captured}
    assert shown["need"] == NEED_EN and shown["name"] == NAME_EN


async def test_a_second_run_over_the_same_reading_changes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a reused reading is compared with the call in English, which loses its
    markers, or is stored without the caller's words."""
    tenant_id, call_id, _lead_id, _reader, _extraction = await _read(monkeypatch, ANSWER)
    before = await _reading(tenant_id, call_id)
    again = await pipeline._settled_extraction(tenant_id, call_id, schema_version=SPEC.version)
    assert again is not None
    assert again.data["need"] == NEED and again.in_english["need"] == NEED_EN
    settled = call_notes.in_english(
        again,
        SPEC,
        words=again.in_english,
        ours=frozenset(),
        fresh=False,
        account="en-IN",
        spoken_already=False,
    )
    await pipeline._persist_extraction(
        tenant_id, call_id, settled, schema_version=SPEC.version, moments=before.moments
    )
    after = await _reading(tenant_id, call_id)
    assert (after.data, after.unlisted, after.data_said, after.notes_language) == (
        before.data,
        before.unlisted,
        before.data_said,
        before.notes_language,
    )


async def test_a_detail_left_in_telugu_is_owed_to_the_notes_pass(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    answer = {**ANSWER, "in_english": {"name": NAME_EN, "need": "Wants 200 kg of green chilli"}}
    tenant_id, call_id, _lead_id, _reader, extraction = await _read(monkeypatch, answer)
    assert extraction.data["need"] == NEED, "a changed amount is not shown"
    assert (await _reading(tenant_id, call_id)).notes_language is None
    assert pipeline._notes_owed("en-IN", extraction, prose=("", "", "")) is not None


def test_a_call_in_the_accounts_own_language_is_not_asked_twice() -> None:
    english = ["Hello", "I need 20 kg of green chilli"]
    assert call_notes.speaks(english, call_tag="en-IN", notes_tag="en-IN")
    # An Indian language written in Latin letters: the agent's own language says so.
    assert not call_notes.speaks(["pachi mirchi kavali"], call_tag="te-IN", notes_tag="en-IN")
    assert not call_notes.speaks([*english, NEED], call_tag="en-IN", notes_tag="en-IN")
    assert call_notes.speaks([NEED], call_tag="te-IN", notes_tag="te-IN")
    assert not call_notes.speaks([NEED], call_tag="te-IN", notes_tag="hi-IN")


# --- calls already saved ----------------------------------------------------------------------


async def test_a_saved_telugu_call_becomes_english_with_one_request(
    monkeypatch: pytest.MonkeyPatch, metered: list[tuple[UUID, str]]
) -> None:
    tenant_id, call_id, lead_id = await _saved_call()
    asks = _model(monkeypatch, {"detail.need": NEED_EN, "detail.name": NAME_EN})
    before = await _lead_row(tenant_id, lead_id)

    assert await call_notes.settle_notes(tenant_id, call_id, source="translate_call") == "written"
    assert len(asks) == 1, "one old call is one request"

    row = await _reading(tenant_id, call_id)
    assert row.data == {"need": NEED_EN, "name": NAME_EN, "crop": "Chilli"}
    assert row.data_said == {"need": NEED, "name": NAME}
    assert row.notes_language == "en-IN" and row.notes_local is None
    lead = await _lead_row(tenant_id, lead_id)
    assert lead.data["need"] == NEED_EN and lead.name == NAME_EN
    # The Leads order, retention and waiting Follow-ups all read this clock.
    assert lead.updated_at == before.updated_at
    assert metered == [(call_id, ASSIST_FEATURE_CALL_LANGUAGE)], "always at our cost"

    assert await call_notes.settle_notes(tenant_id, call_id, source="translate_call") == "current"
    assert len(asks) == 1, "a call already in the account's language costs nothing"


async def test_a_value_somebody_else_put_on_the_lead_is_kept(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id, lead_id = await _saved_call()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE leads SET name = 'Ramesh Traders', "
                "data = data || CAST(:form AS jsonb) WHERE id = :l"
            ),
            {"l": lead_id, "form": json.dumps({"need": "పసుపు 5 కిలోలు"})},
        )
    _model(monkeypatch, {"detail.need": NEED_EN, "detail.name": NAME_EN})
    await call_notes.settle_notes(tenant_id, call_id, source="translate_call")
    lead = await _lead_row(tenant_id, lead_id)
    assert lead.name == "Ramesh Traders"
    assert lead.data["need"] == "పసుపు 5 కిలోలు" and "need" not in (lead.data_said or {})


async def test_a_detail_a_person_put_back_as_the_call_had_it_is_theirs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """It reads the same as the call's, and is not the call's to put into English."""
    tenant_id, call_id, lead_id = await _saved_call()
    field = CapturedFieldOut(key="need", label="Need", type="text", core=True, current=True)
    for typed, seen in (("something else", NEED), (NEED, "something else")):
        async with tenant_session(tenant_id) as session:
            assert await correct(
                session, lead_id, field, typed=typed, expected=seen, actor=str(uuid4())
            )
    _model(monkeypatch, {"detail.need": NEED_EN, "detail.name": NAME_EN})
    await call_notes.settle_notes(tenant_id, call_id, source="translate_call")
    lead = await _lead_row(tenant_id, lead_id)
    assert lead.data["need"] == NEED


async def test_an_unfaithful_or_missing_answer_leaves_the_callers_words(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id, _lead_id = await _saved_call()
    _model(monkeypatch, {"detail.need": "Wants 200 kg", "detail.name": NAME_EN})
    assert await call_notes.settle_notes(tenant_id, call_id, source="translate_call") == "partly"
    row = await _reading(tenant_id, call_id)
    assert row.data["need"] == NEED and row.data["name"] == NAME_EN
    assert row.notes_language is None, "still owed, so the backfill asks once more"


async def test_a_masked_number_never_leaves(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, call_id, _lead_id = await _saved_call(need="9876543210 కి కాల్ చేయండి")
    asks = _model(monkeypatch, {"detail.name": NAME_EN})
    await call_notes.settle_notes(tenant_id, call_id, source="translate_call")
    assert "98765" not in asks[0] and "detail.need" not in asks[0]
    assert (await _reading(tenant_id, call_id)).data["need"] == "9876543210 కి కాల్ చేయండి"


async def test_an_erased_call_is_never_written_to(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, call_id, _lead_id = await _saved_call()

    async def erased_meanwhile(leg: Any, prompt: str) -> chat.ChatOutcome:
        del leg, prompt
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE calls SET erased_subject_ref = 'x' WHERE id = :c"), {"c": call_id}
            )
        return _outcome({"detail.need": NEED_EN, "detail.name": NAME_EN})

    _key(monkeypatch)
    monkeypatch.setattr(call_language, "ask", erased_meanwhile)
    assert await call_notes.settle_notes(tenant_id, call_id, source="translate_call") == "missing"
    assert (await _reading(tenant_id, call_id)).data["need"] == NEED


async def test_the_backfill_finds_the_call_once_and_again_when_the_owner_changes_language(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id, _lead_id = await _saved_call()
    old, _stale, _l = await _saved_call()
    async with tenant_session(old) as session:
        await session.execute(
            text("UPDATE calls SET started_at = now() - interval '31 days'"),
        )
    assert not await call_translation._untried_candidates(old, WalkBudget(), notes=True)
    assert await _due(tenant_id) == [call_id]

    asks = _model(monkeypatch, {"detail.need": NEED_EN, "detail.name": NAME_EN})
    job = {
        "tenant_id": str(tenant_id),
        "call_id": str(call_id),
        "payer": "platform",
        "notes_only": True,
    }
    assert await call_translation.translate_call_job({"job_try": 1}, job) == "written"
    assert await _due(tenant_id) == []
    async with tenant_session(tenant_id) as session:
        assert (
            await session.scalar(
                text("SELECT translation_state FROM calls WHERE id = :c"), {"c": call_id}
            )
            == "ready"
        ), "its transcript was never in question"

        await note_language.write_language(session, tenant_id, language="te-IN")
    assert await _due(tenant_id) == [call_id]
    # The caller spoke Telugu, so their own words are what an account reading Telugu is shown.
    asks = _model(
        monkeypatch,
        {"headline": HEADLINE_TE, "summary": "పచ్చి మిర్చి 20 కిలోలు.", "next_step": "కాల్ చేయండి."},
    )
    assert await call_translation.translate_call_job({"job_try": 1}, job) == "written"
    assert "detail." not in asks[0]
    row = await _reading(tenant_id, call_id)
    assert row.data["need"] == NEED and row.data_said is None
    assert row.notes_language == "te-IN"


async def test_a_change_of_language_that_came_half_way_is_put_right_after_a_change_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The details are in no one language after it, and the account they are shown to may be on
    the language the call was in before."""
    tenant_id, call_id, lead_id = await _saved_call()
    english = {"detail.need": NEED_EN, "detail.name": NAME_EN}
    _model(monkeypatch, english)
    assert await call_notes.settle_notes(tenant_id, call_id, source="translate_call") == "written"

    async with tenant_session(tenant_id) as session:
        await note_language.write_language(session, tenant_id, language="hi-IN")
    _model(monkeypatch, {"detail.need": "हरी मिर्च 20 किलो चाहिए"})
    assert await call_notes.settle_notes(tenant_id, call_id, source="translate_call") == "partly"
    async with tenant_session(tenant_id) as session:
        await note_language.write_language(session, tenant_id, language="en-IN")

    assert await _due(tenant_id) == [call_id]
    _model(monkeypatch, english)
    assert await call_notes.settle_notes(tenant_id, call_id, source="translate_call") == "written"
    row = await _reading(tenant_id, call_id)
    assert row.data["need"] == NEED_EN and row.notes_language == "en-IN"
    assert (await _lead_row(tenant_id, lead_id)).name == NAME_EN


async def test_a_call_is_tried_twice_in_one_language_and_no_more(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id, _lead_id = await _saved_call()
    asks = _model(monkeypatch, {})
    job = {
        "tenant_id": str(tenant_id),
        "call_id": str(call_id),
        "payer": "platform",
        "notes_only": True,
    }
    assert await call_translation.translate_call_job({"job_try": 1}, job) == "failed"
    assert await _due(tenant_id) == [call_id]
    assert await call_translation.translate_call_job({"job_try": 1}, job) == "failed"
    assert await _due(tenant_id) == []
    assert await call_translation.translate_call_job({"job_try": 1}, job) == "skipped"
    assert len(asks) == 2


# --- an account that reads another language ---------------------------------------------------


async def test_an_account_on_telugu_reads_its_prose_in_telugu(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id, lead_id = await _saved_call()
    async with tenant_session(tenant_id) as session:
        await note_language.write_language(session, tenant_id, language="te-IN")
    summary = "కాలర్ 20 కిలోల పచ్చి మిర్చి అడిగారు."
    step = "వారికి మళ్లీ కాల్ చేయండి."
    _model(monkeypatch, {"headline": HEADLINE_TE, "summary": summary, "next_step": step})
    assert await call_notes.settle_notes(tenant_id, call_id, source="call_reading") == "written"

    async with tenant_session(tenant_id) as session:
        detail = await crm.get_call(session, call_id)
        assert (detail.summary, detail.headline, detail.next_step) == (summary, HEADLINE_TE, step)
        assert detail.notes_language == "te-IN"
        assert (await crm.list_calls(session))[0].headline == HEADLINE_TE
        lead = await crm.get_lead(session, lead_id)
        assert lead.next_step == step
        # Every check and the agent's own prompt read the English.
        english = await session.scalar(
            text("SELECT headline FROM calls WHERE id = :c"), {"c": call_id}
        )
        assert english == HEADLINE

        # The English moved on, so its old translation is no longer shown.
        await session.execute(
            text("UPDATE calls SET next_step = 'Send the price list.' WHERE id = :c"),
            {"c": call_id},
        )
        detail = await crm.get_call(session, call_id)
        assert detail.next_step == "Send the price list." and detail.headline == HEADLINE_TE

        await note_language.write_language(session, tenant_id, language="en-IN")
        detail = await crm.get_call(session, call_id)
        assert detail.headline == HEADLINE and detail.notes_language == "en-IN"


async def test_a_telugu_summary_the_call_has_is_used_without_a_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id, _lead_id = await _saved_call()
    async with tenant_session(tenant_id) as session:
        await note_language.write_language(session, tenant_id, language="te-IN")
        await session.execute(
            text(
                "UPDATE calls SET summary_local = 'కాలర్ మిర్చి అడిగారు.', "
                "summary_language = 'te-IN' WHERE id = :c"
            ),
            {"c": call_id},
        )
    asks = _model(monkeypatch, {"headline": HEADLINE_TE, "next_step": "కాల్ చేయండి."})
    await call_notes.settle_notes(tenant_id, call_id, source="call_reading")
    assert '"summary"' not in asks[0]
    async with tenant_session(tenant_id) as session:
        assert (await crm.get_call(session, call_id)).summary == "కాలర్ మిర్చి అడిగారు."


# --- what reads a detail ----------------------------------------------------------------------


async def test_a_filter_typed_in_telugu_still_finds_the_person(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id, lead_id = await _saved_call()
    _model(monkeypatch, {"detail.need": NEED_EN, "detail.name": NAME_EN})
    await call_notes.settle_notes(tenant_id, call_id, source="translate_call")
    async with tenant_session(tenant_id) as session:
        for words in ("పచ్చి", "green chilli"):
            page = await crm.list_leads_page(
                session,
                more=LeadRowFilters(
                    captured=(CapturedFieldFilterIn(key="need", op="contains", value=words),)
                ),
            )
            assert [lead.id for lead in page.items] == [lead_id], words


async def test_what_the_agent_says_to_the_person_stays_in_their_words(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id, lead_id = await _saved_call()
    _model(monkeypatch, {"detail.need": NEED_EN, "detail.name": NAME_EN})
    await call_notes.settle_notes(tenant_id, call_id, source="translate_call")
    async with tenant_session(tenant_id) as session:
        details = await lead_details(session, lead_id=lead_id)
    assert NEED in details.values() and NEED_EN not in details.values()


async def test_a_quote_outside_the_transcript_is_shown_in_english() -> None:
    tenant_id, call_id, _lead_id = await _saved_call()
    async with tenant_session(tenant_id) as session:
        agent_id = await session.scalar(
            text("SELECT agent_id FROM calls WHERE id = :c"), {"c": call_id}
        )
        await session.execute(
            text(
                "UPDATE transcript_turns SET text_en = 'Do you deliver?' "
                "WHERE call_id = :c AND speaker = 'caller'"
            ),
            {"c": call_id},
        )
        quoted = await session.scalar(
            text(
                "SELECT text_redacted FROM transcript_turns "
                "WHERE call_id = :c AND speaker = 'caller'"
            ),
            {"c": call_id},
        )
        await session.execute(
            text(
                "INSERT INTO knowledge_gap_occurrences (id, tenant_id, agent_id, call_id, "
                "topic_key, topic_label, question_redacted, answer_redacted, signal, hit_count, "
                "created_at, updated_at) VALUES (:i, :t, :a, :c, 'delivery', 'Delivery', :q, "
                "'', 'unanswered_question', 1, now(), now())"
            ),
            {"i": uuid7(), "t": tenant_id, "a": agent_id, "c": call_id, "q": quoted},
        )
        shown = await note_language.quotes_shown(session, [quoted, "never said"])
        assert shown == {quoted: "Do you deliver?"}
        await note_language.write_language(session, tenant_id, language="te-IN")
        assert await note_language.quotes_shown(session, [quoted]) == {}


# --- helpers ----------------------------------------------------------------------------------


async def _nothing(*_args: Any, **_kwargs: Any) -> None:
    return None


def _outcome(words: Mapping[str, str]) -> chat.ChatOutcome:
    return chat.ChatOutcome(
        content=json.dumps({"notes": [{"k": k, "text": v} for k, v in words.items()]}),
        finish_reason="stop",
        usage=TokenUsage(prompt_tokens=400, output_tokens=60),
    )


def _key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(call_notes, "get_settings", lambda: SimpleNamespace(sarvam_api_key="k"))


def _model(monkeypatch: pytest.MonkeyPatch, words: Mapping[str, str]) -> list[str]:
    """A model that answers with `words`; returns the prompts it was sent."""
    asks: list[str] = []

    async def ask(leg: Any, prompt: str) -> chat.ChatOutcome:
        del leg
        asks.append(prompt)
        return _outcome(words)

    _key(monkeypatch)
    monkeypatch.setattr(call_language, "ask", ask)
    return asks


async def _turns(tenant_id: UUID, call_id: UUID, turns: Sequence[tuple[str, str]]) -> None:
    async with tenant_session(tenant_id) as session:
        for idx, (speaker, words) in enumerate(turns):
            await session.execute(
                text(
                    "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                    "text_redacted, created_at, updated_at) VALUES (:id, :tid, :cid, :idx, :who, "
                    ":words, :words, now() - interval '1 minute', now())"
                ),
                {
                    "id": uuid7(),
                    "tid": tenant_id,
                    "cid": call_id,
                    "idx": idx,
                    "who": speaker,
                    "words": words,
                },
            )


async def _with_schema(tenant_id: UUID, agent_id: UUID) -> None:
    """The agent asks for this file's fields, as `SPEC` lists them."""
    fields = [f.model_dump(mode="json") for f in SPEC.fields if f.key in ("extra_details", "crop")]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO extraction_schemas (id, tenant_id, agent_id, version, fields, "
                "created_at, updated_at) VALUES (:i, :t, :a, "
                "(SELECT COALESCE(max(version), 0) + 1 FROM extraction_schemas "
                "WHERE agent_id = :a), CAST(:f AS jsonb), now(), now())"
            ),
            {"i": uuid7(), "t": tenant_id, "a": agent_id, "f": json.dumps(fields)},
        )


async def _saved_call(*, need: str = NEED) -> tuple[UUID, UUID, UUID]:
    """A call read before D-1221: its details in the caller's words, its prose in English."""
    tenant_id, agent_id, _slug, _headers = await _dialable_tenant()
    await _with_schema(tenant_id, agent_id)
    lead_id, phone = await _lead(tenant_id, agent_id)
    call_id = await _finished_call(tenant_id, agent_id, lead_id, phone)
    await _turns(tenant_id, call_id, TURNS)
    data = json.dumps({"need": need, "name": NAME, "crop": "Chilli"})
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET summary = 'The caller asked for 20 kg of green chilli.', "
                "headline = :h, next_step = 'Call them back.', summary_state = 'ready', "
                "translation_state = 'ready', started_at = :at WHERE id = :c"
            ),
            {"h": HEADLINE, "c": call_id, "at": datetime.now(UTC) - timedelta(hours=2)},
        )
        await session.execute(
            text("DELETE FROM call_extractions WHERE call_id = :c"), {"c": call_id}
        )
        await session.execute(
            text(
                "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data, "
                "valid, created_at, updated_at) VALUES (:i, :t, :c, 1, CAST(:d AS jsonb), true, "
                "now(), now())"
            ),
            {"i": uuid4(), "t": tenant_id, "c": call_id, "d": data},
        )
        await session.execute(
            text(
                "UPDATE leads SET data = CAST(:d AS jsonb), name = :n, last_call_id = :c "
                "WHERE id = :l"
            ),
            {"d": data, "n": NAME, "l": lead_id, "c": call_id},
        )
    return tenant_id, call_id, lead_id


async def _org_language(tenant_id: UUID) -> str:
    async with tenant_session(tenant_id) as session:
        return await note_language.read_language(session, tenant_id)


async def _reading(tenant_id: UUID, call_id: UUID) -> Any:
    async with tenant_session(tenant_id) as session:
        return (
            await session.execute(
                text(
                    "SELECT x.data, x.unlisted, x.data_said, x.moments, c.notes_language, "
                    "c.notes_local FROM call_extractions x JOIN calls c ON c.id = x.call_id "
                    "WHERE x.call_id = :c"
                ),
                {"c": call_id},
            )
        ).one()


async def _lead_row(tenant_id: UUID, lead_id: UUID) -> Any:
    async with tenant_session(tenant_id) as session:
        return (
            await session.execute(
                text("SELECT name, data, data_said, updated_at FROM leads WHERE id = :l"),
                {"l": lead_id},
            )
        ).one()


async def _due(tenant_id: UUID) -> list[UUID]:
    await get_redis().ping()
    found = await call_translation._untried_candidates(tenant_id, WalkBudget(), notes=True)
    return [call_id for _at, call_id in found]
