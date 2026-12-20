"""The caller's words in the knowledge-gap tables are reachable by erasure and by the clock.

**THE HOLE THESE TESTS PIN.** A DPDP erasure does not DELETE a call — it scrubs it in
place and keeps the row, because the call is billing evidence. So the
`ON DELETE CASCADE` on `knowledge_gap_occurrences.call_id` reads like protection and is
not: nothing is ever deleted, so it never fires. The gap detector copies the caller's
question and the agent's deflection out of `transcript_turns.text_redacted` at detection
time, and `knowledge_gaps` keeps a SECOND copy in its example columns with no `call_id`
on it at all. Neither table appeared in any erasure path, nor in
`retention.DERIVED_COPIES`. After an erasure the gap card on the client's dashboard was
the LAST surviving record of what that caller said.

**REDACTED IS NOT ERASED**, and the column names invite exactly that mistake. Redaction
removes identifiers from a sentence; it does not remove the sentence. That is why these
tests assert on the caller's WORDS and not on a phone number.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from apps.api.compliance import deletion
from apps.api.db.session import tenant_session
from apps.api.insights import service
from apps.api.insights.detection import RedactedTurn
from apps.api.insights.service_test import _call, _tenant
from apps.api.teach import questions
from apps.workers import retention
from apps.workers.retention import REDACTED_MARK
from sqlalchemy import text

pytestmark = pytest.mark.anyio

#: The sentence under test. Survives redaction intact — it names no identifier — which is
#: the whole point: this is the caller's own words, and it is what has to disappear.
CALLER_WORDS = "Do you do IVF, my wife and I have been trying for six years?"
AGENT_WORDS = "I don't know about that, I'll have someone WhatsApp you."


def _turns() -> list[RedactedTurn]:
    return [
        RedactedTurn(speaker="caller", text=CALLER_WORDS),
        RedactedTurn(speaker="agent", text=AGENT_WORDS),
    ]


async def _gap_text(tenant_id: uuid.UUID) -> str:
    """Every quote column of both tables, concatenated — one haystack to search."""
    async with tenant_session(tenant_id) as session:
        occ = (
            await session.execute(
                text("SELECT question_redacted, answer_redacted FROM knowledge_gap_occurrences")
            )
        ).all()
        agg = (
            await session.execute(
                text(
                    "SELECT example_question_redacted, example_answer_redacted FROM knowledge_gaps"
                )
            )
        ).all()
    return " ".join(str(cell) for row in [*occ, *agg] for cell in row)


async def _seed_gap(started_at: datetime) -> tuple[uuid.UUID, uuid.UUID, uuid.UUID]:
    tenant_id, agent_id = await _tenant()
    call_id = await _call(tenant_id, agent_id, started_at)
    await service.record_call_gaps(
        tenant_id=tenant_id, agent_id=agent_id, call_id=call_id, turns=_turns()
    )
    return tenant_id, agent_id, call_id


async def test_the_callers_words_are_on_file_before_any_erasure() -> None:
    """The premise. Without this the tests below could pass on an empty table."""
    tenant_id, _, _ = await _seed_gap(datetime.now(UTC))
    assert CALLER_WORDS in await _gap_text(tenant_id), "premise: the detector stored the quote"


async def test_erasure_removes_the_callers_words_from_both_gap_tables() -> None:
    """THE REGRESSION. Both copies go — the per-call occurrence and the aggregate example.

    Asserted on the SENTENCE, not on a row count: the defect was never a missing row, it
    was a surviving sentence, and a count assertion would have passed against the bug.
    """
    tenant_id, _, call_id = await _seed_gap(datetime.now(UTC))

    async with tenant_session(tenant_id) as session:
        scrubbed = await service.scrub_quotes_for_calls(
            session, call_ids=[call_id], mark=REDACTED_MARK
        )
    assert scrubbed == 1

    haystack = await _gap_text(tenant_id)
    assert CALLER_WORDS not in haystack, "the caller's question survived the erasure"
    assert AGENT_WORDS not in haystack, "the agent's answer to them survived the erasure"


async def test_the_counts_survive_because_they_are_not_the_callers_data() -> None:
    """Scrubbed, not deleted — and this is the clause that says why.

    Deleting the occurrence would move the CLIENT's analytics as a side effect of a
    stranger's erasure request: "12 callers asked about parking" silently becoming 11.
    The count is not the caller's data; the sentence is. So the row and its counts stay.
    """
    tenant_id, _, call_id = await _seed_gap(datetime.now(UTC))
    async with tenant_session(tenant_id) as session:
        await service.scrub_quotes_for_calls(session, call_ids=[call_id], mark=REDACTED_MARK)

    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(text("SELECT occurrence_count, call_count FROM knowledge_gaps"))
        ).first()
    assert row is not None, "the aggregate row was deleted — the client lost a real count"
    assert row[0] >= 1 and row[1] == 1


async def test_scrubbing_twice_reports_the_work_once() -> None:
    """Idempotent, for `call_extractions`' reason: a re-run of an erasure must not report
    a second, larger count for work the first one already did. The proof certificate
    carries this number."""
    tenant_id, _, call_id = await _seed_gap(datetime.now(UTC))
    async with tenant_session(tenant_id) as session:
        first = await service.scrub_quotes_for_calls(
            session, call_ids=[call_id], mark=REDACTED_MARK
        )
    async with tenant_session(tenant_id) as session:
        second = await service.scrub_quotes_for_calls(
            session, call_ids=[call_id], mark=REDACTED_MARK
        )
    assert (first, second) == (1, 0)


async def test_another_callers_quote_is_left_alone() -> None:
    """The scrub is keyed on the erased subject's calls and must not widen.

    A gap topic two callers hit is one aggregate row. Erasing one of them must remove
    THEIR sentence and leave the other's — otherwise one erasure request quietly empties
    a client's dashboard.
    """
    tenant_id, agent_id, erased_call = await _seed_gap(datetime.now(UTC))
    other_words = "Do you have evening appointments on Saturdays?"
    other_call = await _call(tenant_id, agent_id, datetime.now(UTC) + timedelta(minutes=5))
    await service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=other_call,
        turns=[
            RedactedTurn(speaker="caller", text=other_words),
            RedactedTurn(speaker="agent", text=AGENT_WORDS),
        ],
    )

    async with tenant_session(tenant_id) as session:
        await service.scrub_quotes_for_calls(session, call_ids=[erased_call], mark=REDACTED_MARK)

    haystack = await _gap_text(tenant_id)
    assert CALLER_WORDS not in haystack, "the erased caller's words survived"
    assert other_words in haystack, "an unrelated caller's words were erased too"


async def test_the_aggregate_example_is_re_derived_from_what_survives() -> None:
    """The aggregate has no `call_id`, so it cannot be scrubbed by key — it is RECOMPUTED.

    The case that needs it: TWO calls on the SAME topic, and the erased one is the newer,
    so it is the one supplying the aggregate's example. A scrub that only marked the
    occurrence would leave the erased sentence sitting in the example columns, where the
    dashboard renders it. The recompute must re-pick from what survives.

    Same caller question on both calls, so the detector groups them under one topic —
    that grouping is the whole point of the test, and an earlier version of it asserted
    on two DIFFERENT questions, which silently produced two aggregates and proved
    nothing. The AGENT's answers differ, which is what makes the surviving one nameable.
    """
    tenant_id, agent_id = await _tenant()
    question = "How much does the IVF package cost?"
    older_answer = "I am not sure, let me check with the doctor."
    newer_answer = "I don't have that price, I'll WhatsApp it to you."

    older_call = await _call(tenant_id, agent_id, datetime.now(UTC) - timedelta(hours=2))
    await service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=older_call,
        turns=[
            RedactedTurn(speaker="caller", text=question),
            RedactedTurn(speaker="agent", text=older_answer),
        ],
    )
    newer_call = await _call(tenant_id, agent_id, datetime.now(UTC))
    await service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=newer_call,
        turns=[
            RedactedTurn(speaker="caller", text=question),
            RedactedTurn(speaker="agent", text=newer_answer),
        ],
    )

    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(text("SELECT example_answer_redacted FROM knowledge_gaps"))
        ).all()
    assert len(rows) == 1, "premise: one topic, one aggregate"
    assert str(rows[0][0]) == newer_answer, "premise: the newest call supplies the example"

    async with tenant_session(tenant_id) as session:
        await service.scrub_quotes_for_calls(session, call_ids=[newer_call], mark=REDACTED_MARK)

    async with tenant_session(tenant_id) as session:
        example = str(
            (
                await session.execute(text("SELECT example_answer_redacted FROM knowledge_gaps"))
            ).scalar()
        )
    assert newer_answer not in example, "the aggregate kept the erased call's sentence"
    assert example == older_answer, (
        "the aggregate was not re-derived from the surviving occurrence — it should show "
        "the older call's answer, not the marker"
    )


async def test_a_subject_with_no_calls_scrubs_nothing_and_touches_no_row() -> None:
    """The empty-list guard, which every erasure of a lead-only subject takes.

    `execute_deletion_request` passes `list(calls)`, and a subject can be on file as a
    LEAD with no call ever placed — a campaign contact uploaded and never dialled is
    exactly that shape. Without the guard the scrub would issue `call_id = ANY('{}')`,
    which matches nothing but still runs two statements and a recompute loop per erasure.

    Asserted on the RETURN VALUE, which is what reaches the proof certificate: a
    certificate claiming rows were scrubbed for a subject who had no calls would be
    attesting to work nobody did.
    """
    tenant_id, _, _ = await _seed_gap(datetime.now(UTC))
    before = await _gap_text(tenant_id)

    async with tenant_session(tenant_id) as session:
        assert await service.scrub_quotes_for_calls(session, call_ids=[], mark=REDACTED_MARK) == 0

    assert await _gap_text(tenant_id) == before, "an empty subject scrubbed somebody else's words"


async def test_erasure_removes_the_callers_words_from_a_topic_named_after_them() -> None:
    """A question no topic names is keyed and labelled from the caller's own words; the
    erasure moves it to the general bucket, counts kept, so those words leave the card."""
    tenant_id, agent_id = await _tenant()
    call_id = await _call(tenant_id, agent_id, datetime.now(UTC))
    await service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=call_id,
        turns=[
            RedactedTurn(speaker="caller", text="Can my grandmother bring her parrot inside?"),
            RedactedTurn(speaker="agent", text="I don't know about that."),
        ],
    )

    async def topics() -> list[tuple[str, str, int]]:
        async with tenant_session(tenant_id) as session:
            rows = (
                await session.execute(
                    text("SELECT topic_key, topic_label, occurrence_count FROM knowledge_gaps")
                )
            ).all()
        return [(str(r[0]), str(r[1]), int(r[2])) for r in rows]

    before = await topics()
    assert len(before) == 1 and before[0][0].startswith("q_"), f"premise: a worded topic {before}"
    async with tenant_session(tenant_id) as session:
        await service.scrub_quotes_for_calls(session, call_ids=[call_id], mark=REDACTED_MARK)

    after = await topics()
    assert after == [("general", "General question", before[0][2])]


# --- the question a model made of it for the owner (D-1154) -------------------------------

#: `redact` leaves a name alone, so nothing but the prompt keeps one out of a rewording.
REWORDED = "Can Lakshmi have IVF with you after trying for six years?"


async def _topic_of(tenant_id: uuid.UUID, call_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        key = await session.scalar(
            text("SELECT topic_key FROM knowledge_gap_occurrences WHERE call_id = :c"),
            {"c": call_id},
        )
    return str(key)


async def _reword(tenant_id: uuid.UUID, agent_id: uuid.UUID, call_id: uuid.UUID) -> str:
    """As `workers/gap_topics` leaves it: the call's gap under a named topic, and its wording."""
    old = await _topic_of(tenant_id, call_id)
    key = "t_treatments"
    assert await service.rename_call_topics(
        tenant_id=tenant_id, agent_id=agent_id, call_id=call_id, named=[(old, (key, "Treatments"))]
    )
    assert questions.plain_question(REWORDED) == REWORDED, "premise: a name is let through"
    async with tenant_session(tenant_id) as session:
        await questions.store_wording(
            session, tenant_id=tenant_id, key=key, topic="Treatments", question=REWORDED
        )
        await session.execute(
            text(
                "UPDATE teach_questions SET inputs_hash = repeat('a', 64), draft_status = 'ready', "
                "draft = 'Lakshmi can.', draft_source_kind = 'fact'"
            )
        )
    return key


async def _wordings(tenant_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text("SELECT concat_ws('|', question_key, question, topic, draft) FROM teach_questions")
        )
        listed = await questions.list_questions(session, tenant_id=tenant_id)
        return " ".join([*(str(r) for r in rows.scalars()), *(q.question for q in listed.items)])


async def _erase(tenant_id: uuid.UUID, phone: str) -> None:
    async with tenant_session(tenant_id) as session:
        filed = await deletion.request_erasure(session, tenant_id=tenant_id, phone_e164=phone)
    await retention.execute_deletion_request(
        {}, {"tenant_id": str(tenant_id), "request_id": str(filed.id)}
    )


async def _phone_of(tenant_id: uuid.UUID, call_id: uuid.UUID) -> str:
    phone = f"+9198{uuid.uuid4().int % 10**8:08d}"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET from_e164 = :p WHERE id = :c"), {"p": phone, "c": call_id}
        )
    return phone


async def test_an_erasure_takes_the_rewording_and_keeps_the_owners_answer() -> None:
    tenant_id, agent_id, call_id = await _seed_gap(datetime.now(UTC))
    key = await _reword(tenant_id, agent_id, call_id)
    async with tenant_session(tenant_id) as session:
        await questions.answer_question(
            session,
            tenant_id=tenant_id,
            key=key,
            answer="IVF is done on weekdays at our main clinic.",
            saved_by=None,
            client_user_id=None,
            auto_approve=False,
        )
    assert REWORDED in await _wordings(tenant_id)

    await _erase(tenant_id, await _phone_of(tenant_id, call_id))

    assert "Lakshmi" not in await _wordings(tenant_id)
    async with tenant_session(tenant_id) as session:
        facts = list((await session.execute(text("SELECT text FROM kb_facts"))).scalars())
        settled = await session.scalar(text("SELECT settled FROM teach_questions"))
    assert facts == ["IVF is done on weekdays at our main clinic."]
    assert settled == "answered", "the owner is not asked again"


async def test_a_rewording_goes_though_another_caller_asked_the_same() -> None:
    """Nothing says whose words it was made of, so the other caller's quote stands in for it."""
    tenant_id, agent_id, call_id = await _seed_gap(datetime.now(UTC))
    other_call = await _call(tenant_id, agent_id, datetime.now(UTC))
    await service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=other_call,
        turns=[
            RedactedTurn(speaker="caller", text="Which treatments do you offer there?"),
            RedactedTurn(speaker="agent", text="I don't know about that."),
        ],
    )
    await _reword(tenant_id, agent_id, other_call)
    await _reword(tenant_id, agent_id, call_id)

    await _erase(tenant_id, await _phone_of(tenant_id, call_id))

    left = await _wordings(tenant_id)
    assert "Lakshmi" not in left
    assert "Which treatments do you offer there?" in left


async def test_an_erasure_takes_a_question_kept_under_the_callers_own_words() -> None:
    tenant_id, agent_id = await _tenant()
    call_id = await _call(tenant_id, agent_id, datetime.now(UTC))
    await service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=call_id,
        turns=[
            RedactedTurn(speaker="caller", text="Can my grandmother bring her parrot inside?"),
            RedactedTurn(speaker="agent", text="I don't know about that."),
        ],
    )
    async with tenant_session(tenant_id) as session:
        await questions.list_questions(session, tenant_id=tenant_id, queue_drafts=True)
    assert "q_grandmother" in await _wordings(tenant_id)
    await _erase(tenant_id, await _phone_of(tenant_id, call_id))
    assert "grandmother" not in await _wordings(tenant_id)


async def _sweep(tenant_id: uuid.UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO retention_policies (id, tenant_id, data_category, ttl_days, action) "
                "VALUES (:id, :t, 'transcript', 30, 'anonymize') "
                "ON CONFLICT (tenant_id, data_category) DO UPDATE SET ttl_days = 30"
            ),
            {"id": uuid.uuid4(), "t": tenant_id},
        )
    await retention.sweep_tenant(tenant_id)


async def test_the_transcript_clock_takes_the_rewording_and_the_worded_topic() -> None:
    old = datetime.now(UTC) - timedelta(days=40)
    tenant_id, agent_id, call_id = await _seed_gap(old)
    await _reword(tenant_id, agent_id, call_id)
    parrot = await _call(tenant_id, agent_id, old)
    await service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=parrot,
        turns=[
            RedactedTurn(speaker="caller", text="Can my grandmother bring her parrot inside?"),
            RedactedTurn(speaker="agent", text="I don't know about that."),
        ],
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET ended_at = :at, created_at = :at"), {"at": old}
        )
    await _sweep(tenant_id)
    assert "Lakshmi" not in await _wordings(tenant_id)
    assert (await _topic_of(tenant_id, parrot)) == "general"


async def test_the_transcript_clock_leaves_what_is_not_due() -> None:
    """A call still inside the period, and a question found in a script no caller has asked."""
    tenant_id, agent_id, call_id = await _seed_gap(datetime.now(UTC))
    await _reword(tenant_id, agent_id, call_id)
    likely = questions.Likely(key="t_fees", topic="Fees", question="Is there a fee to join?")
    async with tenant_session(tenant_id) as session:
        await questions.store_likely(
            session, tenant_id=tenant_id, holder_id=uuid.uuid4(), found=[likely]
        )
    await _sweep(tenant_id)
    left = await _wordings(tenant_id)
    assert REWORDED in left and likely.question in left


async def test_a_question_filed_while_its_caller_is_erased_is_gone_after_the_next_sweep() -> None:
    """A filing stops at an erased call (`gap_erasure_race_2026_12_20_test`). Words that one left
    there before it did go with the nightly sweep, whatever their age."""
    tenant_id, agent_id, call_id = await _seed_gap(datetime.now(UTC))
    await _erase(tenant_id, await _phone_of(tenant_id, call_id))
    await service.record_call_gaps(
        tenant_id=tenant_id, agent_id=agent_id, call_id=call_id, turns=_turns()
    )
    assert CALLER_WORDS not in await _gap_text(tenant_id)
    async with tenant_session(tenant_id) as session:
        for left in (
            "UPDATE knowledge_gap_occurrences SET question_redacted = :words",
            "UPDATE knowledge_gaps SET example_question_redacted = :words",
        ):
            await session.execute(text(left), {"words": CALLER_WORDS})
    assert CALLER_WORDS in await _gap_text(tenant_id), "premise: left there after the erasure"
    await _sweep(tenant_id)
    assert CALLER_WORDS not in await _gap_text(tenant_id)
