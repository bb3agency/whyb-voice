"""What the audit of 20 Dec 2026 found in campaigns and in what follows a call."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.callbacks import service as callbacks
from apps.api.campaigns import controls, learning
from apps.api.core.redis import get_redis
from apps.api.crm.attention import attention_queue
from apps.api.crm.caller_lookup import booked_call_back
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.ingest import lead_policy
from apps.workers import client_actions, extraction_reread, pipeline
from apps.workers.after_call_callbacks import as_the_caller_said
from apps.workers.extraction import KEY_REFUSED
from sqlalchemy import text
from tests.callback_dispatch_test import _dialable_tenant
from tests.callback_lead_retry_test import _call, _first_retry, _lead, _phone
from tests.campaign_cut_short_test import CUT, Cut, _another_call, _daytime, _no_need, _waiting
from tests.campaign_improve_test import _account, _campaign, _tried
from tests.extraction_reread_test import _age, _failed_call, _payload, _stalled, _stub_storage
from tests.lead_goal_stage_2026_11_29_test import _caller, _file_call, _seed_tenant, _stage
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionOutput
from whyb_shared.turn_checks import asks_our_call, says_they_will_call

_daytime = _daytime
_stub_storage = _stub_storage

pytestmark = [pytest.mark.rls]


# -- a call back they agreed to, and one nobody asked for ------------------------------------------

#: Said by a person who waits for OUR call, or who means to ring somebody else.
NOT_A_PROMISE_TO_RING_US = [
    "Yes, I will take your call tomorrow at five",
    "Okay, I will pick the call",
    "I'll expect your call then",
    "I will attend the call at five",
    "I'll be free at five, I will answer your call",
    "I'll call my husband and ask him",
    "we will contact the bank first",
]
#: Said by a person who will ring us: 19 Dec 2026, a call back was booked for one who had.
THEY_WILL_RING_US = [
    "I'll call you when I need it",
    "I will definitely call you back",
    "we will ring you back tomorrow",
    "I'll give you a call",
    "No, I will call later.",
    "Okay, I'll call.",
    "Don't call me, I will call you",
    "No need to call me, I'll call you if I have a doubt",
]


@pytest.mark.parametrize("said", NOT_A_PROMISE_TO_RING_US)
def test_taking_our_call_is_not_ringing_us(said: str) -> None:
    """Also what refuses the agent's own booking tool during a call (`voice_worker/tools.py`)."""
    assert not says_they_will_call(said)


@pytest.mark.parametrize("said", THEY_WILL_RING_US)
def test_a_caller_who_will_ring_us_is_still_heard(said: str) -> None:
    assert says_they_will_call(said)


def test_a_caller_who_wants_our_call_is_still_heard() -> None:
    for said in ("call me tomorrow", "you have to call me at five", "no, you need to call me"):
        assert asks_our_call(said), said


def _turns(*lines: tuple[str, str]) -> list[TranscriptTurn]:
    return [
        TranscriptTurn(call_id="c", idx=i, speaker=who, text=said)  # type: ignore[arg-type]
        for i, (who, said) in enumerate(lines)
    ]


#: The words of "I will phone" in Telugu and Hindi, said here of somebody else.
TO_MY_HUSBAND = "సరే, మా ఆయనకి ఫోన్ చేస్తా"
TO_MY_BROTHER = "मैं अपने भाई को फोन करूंगा"
ASKED = ("caller", "I am driving, call me tomorrow at five")
OFFER = ("agent", "Shall we call you back at five tomorrow?")
SAID_AGAIN = ("agent", "Sure, we will call you back tomorrow at five.")


@pytest.mark.parametrize(
    "lines",
    [
        (OFFER, ("caller", "Yes, I will take your call at five."), ("agent", "Thank you.")),
        (ASKED, SAID_AGAIN, ("caller", "Okay. I'll call my husband and ask him by then.")),
        (ASKED, SAID_AGAIN, ("caller", TO_MY_HUSBAND)),
        (ASKED, SAID_AGAIN, ("caller", TO_MY_BROTHER)),
        (OFFER, ("caller", "okay"), SAID_AGAIN, ("caller", TO_MY_HUSBAND)),
        (("caller", "I'll call you later"), OFFER, ("caller", "okay"), ("caller", TO_MY_HUSBAND)),
    ],
)
def test_a_call_back_they_agreed_to_is_kept(lines: tuple[tuple[str, str], ...]) -> None:
    asked = ExtractionOutput(callback_requested=True, requested_callback_time="17:00")
    assert as_the_caller_said(asked, _turns(*lines)) is asked


@pytest.mark.parametrize(
    "lines",
    [
        (("agent", "Shall we go on?"), ("caller", "I'll call you when I need to")),
        (OFFER, ("caller", "No, I will call you myself")),
        (OFFER, ("caller", "వద్దు, నేనే ఫోన్ చేస్తా")),
        (ASKED, SAID_AGAIN, ("caller", "Actually no, I'll call you when I reach home")),
    ],
)
def test_a_call_back_nobody_asked_for_is_dropped(lines: tuple[tuple[str, str], ...]) -> None:
    read = ExtractionOutput(callback_requested=True, requested_callback_time="17:00")
    left = as_the_caller_said(read, _turns(*lines))
    assert (left.callback_requested, left.requested_callback_time) == (False, None)
    assert left.next_step_by == "caller"


# -- what a caller is told is booked ---------------------------------------------------------------


async def _booked(
    tenant_id: UUID, agent_id: UUID, phone: str, key: str, *, hours: int, call: UUID | None = None
) -> None:
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        assert await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=agent_id,
            source_call_id=call,
            source_execution_id=key,
            lead_id=None,
            phone_e164=phone,
            requested_at=now + timedelta(hours=hours),
            booked_at=now,
            note=None,
            language=None,
        )


async def _told(tenant_id: UUID, phone: str) -> str:
    async with tenant_session(tenant_id) as session:
        return await booked_call_back(session, phone_e164=phone)


async def test_our_own_next_try_is_not_a_call_back_they_were_promised() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    phone = _phone()
    await _booked(tenant_id, agent_id, phone, lead_policy.retry_key(1, uuid.uuid4().hex), hours=1)
    await _booked(tenant_id, agent_id, phone, f"follow-up:{uuid7()}:call:1", hours=2)
    assert await _told(tenant_id, phone) == ""

    await _booked(tenant_id, agent_id, phone, f"client-schedule:{uuid7()}", hours=30)
    theirs = await _told(tenant_id, phone)
    assert theirs, "a time the business set is known to them"
    lead_id = await _lead(tenant_id, agent_id, phone)
    await _call(tenant_id, agent_id, lead_id, phone, "completed")
    async with tenant_session(tenant_id) as session:
        call = await session.scalar(text("SELECT id FROM calls WHERE lead_id = :l"), {"l": lead_id})
    await _booked(tenant_id, agent_id, phone, f"exec_{uuid7()}", hours=3, call=call)
    promised = await _told(tenant_id, phone)
    assert promised and promised != theirs, "the soonest they know of"


@pytest.mark.parametrize(
    ("set_to", "verdict"),
    [
        ("direction = 'inbound', outcome_tag = 'answered'", "answered"),
        ("direction = 'inbound', outcome_tag = 'hung_up_early'", "dial"),
        (f"direction = 'inbound', ending = CAST('{CUT}' AS jsonb)", "dial"),
        ("outcome_tag = 'hung_up_early'", "answered"),
    ],
)
async def test_a_try_stands_when_their_own_call_came_to_nothing(set_to: str, verdict: str) -> None:
    tenant_id, agent_id = await _dialable_tenant()
    phone = _phone()
    lead_id = await _lead(tenant_id, agent_id, phone)
    await _first_retry(tenant_id, agent_id, lead_id, phone)
    await _call(tenant_id, agent_id, lead_id, phone, "completed")
    async with tenant_session(tenant_id) as session:
        await session.execute(text(f"UPDATE calls SET {set_to} WHERE lead_id = :l"), {"l": lead_id})
        assert verdict == await lead_policy.retry_still_wanted(
            session,
            lead_id=lead_id,
            phone_e164=phone,
            booked_at=datetime.now(UTC) - timedelta(minutes=10),
        )


# -- calls we cut short ----------------------------------------------------------------------------


async def _copied(made: Cut) -> set[str]:
    async with tenant_session(made.tenant) as session:
        copy, _ = await controls.duplicate_campaign(
            session,
            tenant_id=made.tenant,
            source_id=made.campaign,
            name=None,
            with_unreached=True,
        )
        rows = await session.execute(
            text("SELECT phone_e164 FROM campaign_contacts WHERE campaign_id = :c"), {"c": copy}
        )
        return set(rows.scalars())


async def test_no_need_holds_when_the_unreached_are_called_again() -> None:
    made = await _waiting()
    assert await _copied(made) == {made.phone}
    await _no_need(made)
    assert await _copied(made) == set()


async def _promised_call(made: Cut, **more: Any) -> UUID:
    """The campaign's call back to its person, placed and over."""
    call = await _another_call(made, campaign_id=made.campaign, **more)
    await made.run(
        "INSERT INTO scheduled_callbacks (id, tenant_id, agent_id, source_call_id, "
        "source_execution_id, phone_e164, requested_at, booked_at, status, last_call_id, "
        "settled_at) VALUES (:i, :t, :a, :src, :e, :p, now(), now(), 'completed', :c, now())",
        i=uuid7(),
        t=made.tenant,
        a=made.agent,
        src=made.call,
        e=f"exec_{uuid.uuid4().hex[:12]}",
        p=made.phone,
        c=call,
    )
    return call


async def _reached(tries: int) -> Cut:
    made = await _waiting(attempts=tries)
    await made.ended(made.call, outcome_tag="answered", ending=None)
    assert await made.person() == ("connected", tries, made.call)
    return made


async def test_a_call_back_we_cut_short_is_listed_and_can_be_placed_again() -> None:
    made = await _reached(2)
    back = await _promised_call(made, outcome_tag="hung_up_early")
    await made.run("UPDATE calls SET ending = CAST(:e AS jsonb) WHERE id = :c", e=CUT, c=back)
    await made.ended(back)
    assert await made.person() == ("cut_short", 2, back), "a call back was no try of the campaign's"
    assert [p.call_id for p in await made.waiting()] == [back]
    async with tenant_session(made.tenant) as session:
        assert (await attention_queue(session))["counts"]["call_cut_short"] == 1

    # A later reading finds it had come to its outcome, and the next that it had not.
    await made.ended(back, outcome_tag="answered")
    assert await made.person() == ("connected", 2, back)
    await made.ended(back, outcome_tag="needs_you")
    assert await made.person() == ("cut_short", 2, back)

    await made.run(
        "UPDATE calls SET lead_id = p.lead_id FROM calls p WHERE p.id = :was AND calls.id = :now",
        was=made.call,
        now=back,
    )
    made.call = back
    assert (await made.press())["status"] == "queued"


async def test_an_older_call_back_filed_late_takes_nobody_back() -> None:
    made = await _reached(1)
    back = await _promised_call(made)
    await made.run(
        "UPDATE calls SET ending = CAST(:e AS jsonb), created_at = p.created_at "
        "- interval '1 hour' FROM calls p WHERE p.id = :was AND calls.id = :c",
        e=CUT,
        was=made.call,
        c=back,
    )
    await made.ended(back)
    assert await made.person() == ("connected", 1, made.call)


async def test_a_call_we_cut_off_takes_no_lead_back_from_its_goal() -> None:
    tenant_id, agent_id = await _seed_tenant(f"aud2_{uuid.uuid4().hex[:10]}")
    caller, now = _caller(), datetime.now(UTC)
    _, lead_id = await _file_call(
        tenant_id, agent_id, caller=caller, started_at=now - timedelta(days=2), goal="yes"
    )
    assert lead_id is not None and (await _stage(tenant_id, lead_id))[0] == "hot"

    real = pipeline._upsert_lead

    async def cut_first(tenant: UUID, agent: UUID, call: UUID, *args: Any, **kw: Any) -> Any:
        async with tenant_session(tenant) as session:
            await session.execute(
                text("UPDATE calls SET ending = CAST(:e AS jsonb) WHERE id = :c"),
                {"e": CUT, "c": call},
            )
        return await real(tenant, agent, call, *args, **kw)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(pipeline, "_upsert_lead", cut_first)
        await _file_call(
            tenant_id, agent_id, caller=caller, started_at=now, goal="no", outcome="needs_you"
        )
    assert (await _stage(tenant_id, lead_id))[0] == "hot"


# -- the hours people answer in --------------------------------------------------------------------


async def test_a_dial_that_rang_nobody_says_nothing_of_the_hour() -> None:
    account = await _account()
    campaign = await _campaign(account)
    await _tried(account, campaign, hour=10, people=60, reached=30, first=0)
    await _tried(account, campaign, hour=19, people=60, reached=0, first=1000)
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET status = 'failed', not_placed_reason = 'lines_full' "
                "WHERE campaign_id = :c AND EXTRACT(HOUR FROM started_at AT TIME ZONE "
                "'Asia/Kolkata') = 19"
            ),
            {"c": campaign},
        )
        rates = await learning.answer_rate_by_hour(session, campaign)
        size = await learning.list_size(session, campaign)
    assert [(r.hour, r.people, r.reached) for r in rates] == [(10, 60, 30)]
    assert learning.best_block(rates, None).best is None
    assert size.answer_rate == 0.5


# -- what waits for a call's reading ---------------------------------------------------------------


async def test_a_finished_action_is_remembered_past_the_last_reading_of_its_call() -> None:
    call_id, tool_id = uuid7(), uuid7()
    assert await client_actions._mark_after_call_done(call_id, tool_id)
    left = await get_redis().ttl(client_actions._after_call_done_key(call_id, tool_id))
    last = max(extraction_reread.KEY_REFUSED_WINDOW, extraction_reread.REREAD_WINDOW)
    assert left > last.total_seconds(), "a thank-you would go out a second time"


async def test_a_call_whose_key_never_worked_is_named_and_let_go(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, call_id = await _failed_call("key-never-worked", monkeypatch)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE call_extractions SET errors = jsonb_build_object('_model', "
                "CAST(:why AS text)) WHERE call_id = :c"
            ),
            {"why": KEY_REFUSED, "c": call_id},
        )

    async def ours() -> list[UUID]:
        return [tenant_id]

    alarms: list[dict[str, Any]] = []
    released: list[UUID] = []

    async def let_go(_session: Any, *, tenant_id: UUID, call_id: UUID) -> None:
        released.append(call_id)

    async def queued(*_a: Any, **_k: Any) -> str:
        return "queued"

    monkeypatch.setattr(extraction_reread, "callable_tenants", ours)
    monkeypatch.setattr(extraction_reread, "enqueue", queued)
    monkeypatch.setattr(extraction_reread, "queue_what_waited", let_go)
    monkeypatch.setattr(extraction_reread, "alert", lambda _s, _c, **kw: alarms.append(kw))

    await _age(tenant_id, call_id, minutes=71 * 60)
    await extraction_reread.sweep_failed_extractions({})
    assert (alarms, released) == ([], []), "it is still tried"

    await _age(tenant_id, call_id, minutes=73 * 60)
    assert (
        await extraction_reread.reread_call_extraction({}, _payload(tenant_id, call_id))
        == "not_due"
    )
    await extraction_reread.sweep_failed_extractions({})
    assert released == [call_id]
    assert str(call_id) in alarms[0]["detail"] and alarms[0]["call_id"] == str(call_id)
    assert await _stalled(tenant_id) == 0

    await _age(tenant_id, call_id, minutes=5 * 24 * 60)
    async with tenant_session(tenant_id) as session:
        assert await extraction_reread.exhausted_rereads(session, now=datetime.now(UTC)) == []
