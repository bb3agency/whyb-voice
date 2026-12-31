"""While two engines are in use, everything acts on the engine that holds it (D-1097).

`engine_switch_test` moves agents. This is the time in between: one agent tried on the next
engine while the rest stay, agents not moved yet, numbers that stayed behind, and an engine that
is gone for good. The selected engine answers for none of them.
"""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import service as agents_service
from apps.api.campaigns import number_accounts, number_supply
from apps.api.campaigns.service import dispatch_blockers
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine import acting_engine_name, get_engine, number_holder_in_reach
from apps.api.inbound.publish import put_line_live
from apps.workers import healer, number_rental
from sqlalchemy import text
from tests.engine_switch_test import (  # noqa: F401  (pytest fixtures)
    Account,
    NamedEngine,
    _all_on,
    _number_on,
    _select,
    account,
    engines,
)


async def _number_id(account: Account, ref: str) -> UUID:  # noqa: F811
    async with tenant_session(account.tenant_id) as session:
        found = await session.scalar(
            text("SELECT id FROM phone_numbers WHERE engine_number_ref = :r"), {"r": ref}
        )
    return UUID(str(found))


async def _e164(account: Account, ref: str) -> str:  # noqa: F811
    async with tenant_session(account.tenant_id) as session:
        return str(
            await session.scalar(
                text("SELECT e164 FROM phone_numbers WHERE engine_number_ref = :r"), {"r": ref}
            )
        )


async def _forget_spare_numbers(account: Account) -> None:  # noqa: F811
    """The fixture's own outbound numbers, for a test that counts the client's numbers."""
    async with tenant_session(account.tenant_id) as session:
        await session.execute(text("UPDATE phone_numbers SET released_at = now()"))


async def _campaign_calls_from(account: Account, ref: str) -> None:  # noqa: F811
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET number_id = :n WHERE id = :c"),
            {"n": await _number_id(account, ref), "c": account.campaign_id},
        )


async def _blocked_by(account: Account) -> list[str]:  # noqa: F811
    async with tenant_session(account.tenant_id) as session:
        found = await dispatch_blockers(
            session, tenant_id=account.tenant_id, campaign_id=account.campaign_id
        )
    return [blocker.rule for blocker in found if blocker.rule.startswith("number")]


async def _presented(account: Account) -> str | None:  # noqa: F811
    async with tenant_session(account.tenant_id) as session:
        number_id = await session.scalar(
            text("SELECT number_id FROM campaigns WHERE id = :c"), {"c": account.campaign_id}
        )
        ref = (await account.refs())["campaign"]
        numbers = await agents_service.presented_caller_ids(
            session, agent_id=account.agent_id, number_id=number_id, campaign_ref=ref
        )
    return numbers[0] if numbers else None


# --- a campaign's number (1, 2) ---------------------------------------------------------


async def test_a_call_in_a_shared_account_always_names_one_of_the_clients_numbers(
    account: Account,  # noqa: F811
    engines: dict[str, NamedEngine],  # noqa: F811
) -> None:
    await _forget_spare_numbers(account)
    with pytest.raises(ProblemError) as none_held:
        await account.dial(through_campaign=False)
    assert none_held.value.code == agents_service.CLIENT_NUMBER_UNAVAILABLE_RULE

    first = await _number_on(account, "pipecat", line=False)
    await _number_on(account, "pipecat", line=False)
    async with tenant_session(account.tenant_id) as session:
        line = await agents_service.choose_caller_line(session, agent_id=account.agent_id)
    assert line is not None and line.e164 == await _e164(account, first)


# --- nothing moves an agent but a move (3) ----------------------------------------------


async def test_the_healer_repairs_each_engine_agent_on_its_own_engine(
    account: Account,  # noqa: F811
    engines: dict[str, NamedEngine],  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await account.move("pipecat")
    acted: set[tuple[str, str]] = set()

    async def settings(**_kw: Any) -> None:
        acted.add(("settings", acting_engine_name()))

    async def actions(*, engine: str, **_kw: Any) -> str:
        acted.add(("actions", engine))
        return "kept"

    monkeypatch.setattr(healer, "check_agent_settings", settings)
    monkeypatch.setattr(healer, "check_agent_actions", actions)
    await healer.repair_agent_plumbing(account.tenant_id, account.agent_id)
    assert acted == {(what, "pipecat") for what in ("settings", "actions")}


# --- an engine that stopped answering (4) -----------------------------------------------


async def _silenced(account: Account) -> str | None:  # noqa: F811
    async with tenant_session(account.tenant_id) as session:
        return await session.scalar(
            text("SELECT inbound_silence_reason FROM agents WHERE id = :a"),
            {"a": account.agent_id},
        )


async def _credit(account: Account, *, exhausted: bool) -> None:  # noqa: F811
    async with tenant_session(account.tenant_id) as session:
        await agents_service.reconcile_inbound_answering(
            session, get_engine(), tenant_id=account.tenant_id, exhausted=exhausted
        )


# --- numbers on an engine not in use (5, 6, 7) ------------------------------------------


async def _retired_number(account: Account) -> UUID:  # noqa: F811
    """A number of a retired engine (provider `thinnest`, a handle naming no engine) that a
    client pays for."""
    number_id = uuid7()
    digits = f"9180{uuid.uuid4().int % 10**8:08d}"
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO phone_numbers (id, tenant_id, e164, series, dlt_status, provider, "
                "direction, engine_number_ref, engine_owned, client_inr_per_month, created_at, "
                "updated_at) VALUES (:id, :t, :e, 'standard', 'pending', 'thinnest', 'both', :r, "
                "true, 499, now() - interval '40 days', now())"
            ),
            {"id": number_id, "t": account.tenant_id, "e": f"+{digits}", "r": digits},
        )
    return number_id


async def test_a_number_whose_engine_we_cannot_reach_is_released_and_not_charged(
    account: Account,  # noqa: F811
    engines: dict[str, NamedEngine],  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    number_id = await _retired_number(account)
    assert not number_holder_in_reach("thinnest")

    async def mine() -> list[UUID]:
        return [account.tenant_id]

    charged: list[UUID] = []

    async def collect(_session: Any, *, number_id: UUID, **_kw: Any) -> str:
        charged.append(number_id)
        return "charged"

    monkeypatch.setattr(number_rental, "_directory", mine)
    monkeypatch.setattr(number_rental, "collect_number_rental", collect)
    assert "holder_out_of_reach" in await number_rental.renew_number_rentals({})
    assert charged == []

    def refuse(*_a: Any, **_kw: Any) -> Any:
        raise AssertionError("a live engine was asked to release the retired platform's number")

    for engine in engines.values():
        monkeypatch.setattr(engine, "release_number", refuse)
        monkeypatch.setattr(engine, "unbind_inbound_number", refuse)
    async with tenant_session(account.tenant_id) as session:
        await number_supply.release_number(session, get_engine(), number_id=number_id)
        assert await session.scalar(
            text("SELECT released_at IS NOT NULL FROM phone_numbers WHERE id = :n"),
            {"n": number_id},
        )


async def test_a_number_on_the_engine_being_tried_is_answered_by_what_is_tried(
    account: Account,  # noqa: F811
    engines: dict[str, NamedEngine],  # noqa: F811
) -> None:
    await account.move("pipecat")
    line_ref = (await account.refs())["line"]
    theirs = await _number_on(account, "pipecat", line=True)
    await put_line_live(tenant_id=account.tenant_id, line_id=account.line_id)
    assert engines["pipecat"].inbound_agent_for(theirs) == line_ref

    # Given from the admin console while the trial is on.
    given = await _number_on(account, "pipecat", line=False)
    assert await number_accounts.put_on_first_line(
        tenant_id=account.tenant_id,
        number_id=await _number_id(account, given),
        engine="pipecat",
        direction="both",
    )
    assert engines["pipecat"].inbound_agent_for(given) == line_ref


# --- a dial whose answer was lost (8) ---------------------------------------------------
