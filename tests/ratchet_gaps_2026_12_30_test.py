"""Branches the full ratchet of 30 Dec 2026 left unexecuted on the hard-rule surfaces: the calls
about a booking, a played message, the monthly commitment, the operators' own speech meter."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import carrier_routes
import pytest
from apps.api.agents import service as agents_service
from apps.api.agents import trial_calls
from apps.api.appointments import calls as appointment_calls
from apps.api.appointments import rules
from apps.api.billing import commitment_routes, commitments, platform_ai
from apps.api.billing.ai_quota import new_assist_ref
from apps.api.billing.call_costs import Costs, _by_mix
from apps.api.campaigns import played_message
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.played import PlayedMessage
from apps.workers.appointments import appointment_tick
from fastapi import BackgroundTasks
from pydantic import ValidationError
from redis.exceptions import ConnectionError as RedisAway
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from starlette.requests import Request
from tests.appointments_support import book, clinic, due_now, held, history, soon
from tests.call_handling_test import _operator
from tests.callback_dispatch_test import _daytime, _dialable_tenant
from tests.campaign_engine_agents_test import _campaign
from tests.commitments_test import (
    _client,
    _offer,
    _path,
    _prepaid,
    _standard_card,
)
from tests.paid_test_call_fixtures import SCRIPT, own_number, paid_account
from tests.trial_call_placement_test import Line, line
from tests.trial_test_calls_test import open_hours

__all__ = ["_daytime", "_standard_card", "line", "open_hours"]

pytestmark = [pytest.mark.rls]


# --- the calls about a booking --------------------------------------------------------------


async def test_a_reminder_with_no_agent_to_make_it_is_not_booked_and_says_why(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    real = appointment_calls.own.resolve

    async def nobody(*args: Any, **kwargs: Any) -> Any:
        return replace(await real(*args, **kwargs), agent_id=None)

    monkeypatch.setattr(appointment_calls.own, "resolve", nobody)
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert (after.no_call_reason, after.next_call_at) == ("no_agent", None)


async def test_a_reminder_that_rang_no_phone_is_tried_again_and_not_told_as_a_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(rules, "within_window", lambda _at: True)
    tenant_id, _, _ = await clinic(tries=1, retry_minutes=20)
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE scheduled_callbacks SET status = 'missed', settled_at = now()")
        )
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert after.call_attempt == 1 and after.next_call_at is not None
    assert after.calls_made == 0
    assert await history(tenant_id, row.id) == ["booked"]


# --- a message played instead of an agent ----------------------------------------------------


async def test_a_test_call_of_a_campaign_with_no_message_to_play_rings_nobody(
    line: Line,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id, principal = await paid_account(line, monkeypatch)
    await own_number(tenant_id)
    campaign_id = await _campaign(tenant_id, agent_id, script=SCRIPT)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET plays_message = true, message_id = NULL WHERE id = :c"),
            {"c": campaign_id},
        )
    async with tenant_session(tenant_id) as session:
        placed = await trial_calls.place_trial_call(
            session,
            principal=principal,
            agent_id=agent_id,
            number="98765 43210",
            idempotency_key=str(uuid.uuid4()),
            campaign_id=campaign_id,
        )
    assert (placed.status, placed.blocked_rule) == ("blocked", played_message.MESSAGE_MISSING)
    assert line.shared_dials == []
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM calls")) == 0


async def test_an_engine_that_plays_no_messages_is_not_asked_to_dial_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _dialable_tenant()
    monkeypatch.setattr(agents_service, "get_engine", object)
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await agents_service.dispatch_call(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                lead_id=None,
                phone_e164="+919812345678",
                plays=PlayedMessage(
                    uuid.uuid4(), "campaign-messages/a", Decimal(24), 30, Decimal(1)
                ),
            )
    assert refused.value.code == "message_cannot_play"
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM calls")) == 0


async def test_a_message_whose_address_cannot_be_read_ends_the_call_and_never_an_agent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class Away:
        async def get(self, _key: str) -> None:
            raise RedisAway("away")

    async def admitted(*_a: Any) -> None:
        return None

    monkeypatch.setattr(carrier_routes, "_admit", admitted)
    monkeypatch.setattr(carrier_routes, "_known_ref", lambda ref: ref)
    monkeypatch.setattr(carrier_routes, "get_redis", Away)
    said = await carrier_routes.plivo_play(
        Request({"type": "http", "headers": []}), BackgroundTasks(), ref="r-1"
    )
    assert bytes(said.body).endswith(b"<Response></Response>")


# --- the monthly commitment ------------------------------------------------------------------


def test_a_reason_of_spaces_is_no_reason_to_end_a_commitment() -> None:
    with pytest.raises(ValidationError, match="say why this commitment is ending"):
        commitment_routes.EndCommitmentIn(reason="     ")


async def test_a_commitment_of_a_client_nobody_has_is_not_found() -> None:
    operator = await _operator()
    async with _client() as http:
        answer = await http.get(_path(uuid.uuid4()), headers=operator)
    assert answer.status_code == 404


async def test_an_operator_in_a_clients_account_cannot_answer_its_offer() -> None:
    class Viewing:
        client_user_id = None

    with pytest.raises(ProblemError) as refused:
        commitment_routes._person(Viewing())  # type: ignore[arg-type]
    assert refused.value.kind == "permission"


def test_a_session_with_no_operator_behind_it_makes_no_offer() -> None:
    class Nobody:
        user_id = None

    with pytest.raises(ProblemError) as refused:
        commitment_routes._operator_id(Nobody())  # type: ignore[arg-type]
    assert refused.value.code == "commitment_actor_unknown"


@pytest.fixture
async def offered() -> AsyncIterator[tuple[UUID, UUID]]:
    tenant_id, _owner = await _prepaid()
    made = await _offer(await _operator(), tenant_id)
    assert made.status_code == 200, made.text
    yield tenant_id, UUID(made.json()["current"]["id"])


async def test_the_second_answer_to_one_offer_is_told_that_it_moved_on(
    offered: tuple[UUID, UUID],
) -> None:
    """Two people answer in the same moment, each having read the offer as open."""
    tenant_id, commitment_id = offered
    at = datetime.now(UTC)
    first = {"tenant_id": tenant_id, "commitment_id": commitment_id, "at": at}
    async with tenant_session(tenant_id) as session:
        await commitments._write(session, event="declined", **first)
        with pytest.raises(ProblemError) as late:
            await commitments._write(session, event="withdrawn", **first)
    assert late.value.code == "commitment_moved_on"


async def test_a_step_the_database_refuses_for_another_reason_is_not_hidden(
    offered: tuple[UUID, UUID],
) -> None:
    tenant_id, commitment_id = offered
    async with tenant_session(tenant_id) as session:
        with pytest.raises(IntegrityError):
            await commitments._write(
                session,
                tenant_id=tenant_id,
                commitment_id=commitment_id,
                event="accepted",
                at=datetime.now(UTC),
            )


# --- the ledgers ------------------------------------------------------------------------------


def test_with_no_minutes_beside_them_no_mix_is_blamed() -> None:
    none = {"clear": Costs(), "studio": Costs(), "all": Costs()}
    assert _by_mix(none, none) is False


async def test_an_operators_speech_is_metered_once_and_only_under_a_key_of_ours() -> None:
    operator = UUID(str(await _an_operator_id()))
    said = {"admin_user_id": operator, "model": "m", "feature": "pip", "basis": "measured"}
    async with untenanted_session() as session:
        with pytest.raises(ValueError, match="new_assist_ref"):
            await platform_ai.record_platform_stt_usage(
                session, ref="made-up", audio_seconds=30, **said
            )
        ref = new_assist_ref()
        with pytest.raises(ValueError, match="negative"):
            await platform_ai.record_platform_stt_usage(session, ref=ref, audio_seconds=-1, **said)
        first = await platform_ai.record_platform_stt_usage(
            session, ref=ref, audio_seconds=30, **said
        )
        again = await platform_ai.record_platform_stt_usage(
            session, ref=ref, audio_seconds=30, **said
        )
    assert first.recorded and first.cost_inr > 0
    assert (again.recorded, again.cost_inr) == (False, 0)


async def _an_operator_id() -> UUID:
    await _operator()
    async with untenanted_session() as session:
        found = await session.scalar(
            text("SELECT id FROM admin_users ORDER BY created_at DESC LIMIT 1")
        )
    assert found is not None
    return UUID(str(found))
