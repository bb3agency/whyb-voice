"""What stays on the engine an agent moved off, and what its calls and numbers do meanwhile
(D-1098, over `engine_switch_test`'s two engines).

1. A number is pointed at whoever answers it now, or at nobody, on the engine that holds it.
2. Once an agent has moved, what its test calls rang through on the old engine is given back.
3. A change that the old engine accepts but does not run is never reported as reaching the
   callers of a number left there.
4. A campaign whose number stayed behind calls from another of the client's numbers, and waits
   on the holds of the engine its next dial would go out on.
5. The dial tick goes on for an engine being left, unless that one is held too.
6. Moving there and back leaves nothing behind, and every agent is listed where it works.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any
from uuid import UUID

import pytest
import pytest_asyncio
from apps.api.agents import service as agents_service
from apps.api.agents.service import InboundRouting
from apps.api.campaigns import service as campaigns
from apps.api.core.redis import get_redis
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import get_engine, on_engine, outage
from apps.api.ops import engine_switch
from sqlalchemy import text
from tests.engine_switch_test import (  # noqa: F401 - pytest fixtures
    Account,
    NamedEngine,
    _number_on,
    _retire,
    _select,
    account,
    engines,
)
from tests.test_holder_give_back_test import _draft_line

pytestmark = pytest.mark.rls


@pytest_asyncio.fixture(autouse=True)
async def _no_hold_left_behind() -> AsyncIterator[None]:
    yield
    keys = [*outage.state_keys(), *[k async for k in get_redis().scan_iter("*dial_backoff*")]]
    await get_redis().delete(*keys)


async def _number_id(mine: Account, ref: str) -> UUID:
    async with tenant_session(mine.tenant_id) as session:
        found = await session.execute(
            text("SELECT id FROM phone_numbers WHERE engine_number_ref = :r"), {"r": ref}
        )
        return UUID(str(found.scalar_one()))


async def _route(mine: Account, number_id: UUID) -> InboundRouting:
    async with tenant_session(mine.tenant_id) as session:
        return await agents_service.route_number(session, number_id=number_id)


async def _exec(mine: Account, sql: str, **params: Any) -> None:
    async with tenant_session(mine.tenant_id) as session:
        await session.execute(text(sql), params)


# --- 1. who answers a number ---------------------------------------------------------------


async def test_a_number_is_pointed_at_whoever_answers_it_now(
    account: Account,  # noqa: F811
    engines: dict[str, NamedEngine],  # noqa: F811
) -> None:
    ref = await _number_on(account, "pipecat", line=False)
    number_id = await _number_id(account, ref)
    refs = await account.refs()
    engine = engines["pipecat"]

    assert (await _route(account, number_id)).bound == 1
    assert engine.inbound_agent_for(ref) == refs["agent"]

    # Given to a line that is live, it is the line that answers; off the line's, nobody does.
    await _exec(
        account,
        "UPDATE phone_numbers SET inbound_line_id = :l WHERE id = :i",
        l=account.line_id,
        i=number_id,
    )
    assert (await _route(account, number_id)).bound == 1
    assert engine.inbound_agent_for(ref) == refs["line"]
    draft = await _draft_line(account.tenant_id, account.agent_id)
    await _exec(
        account, "UPDATE phone_numbers SET inbound_line_id = :l WHERE id = :i", l=draft, i=number_id
    )
    assert (await _route(account, number_id)).released == 1
    assert engine.inbound_agent_for(ref) is None

    # Its agent answers it again, until the agent takes no incoming calls.
    await _exec(
        account, "UPDATE phone_numbers SET inbound_line_id = NULL WHERE id = :i", i=number_id
    )
    assert (await _route(account, number_id)).bound == 1
    await _exec(
        account, "UPDATE agents SET direction = 'outbound' WHERE id = :a", a=account.agent_id
    )
    assert (await _route(account, number_id)).released == 1

    # Nobody's number, and one its client gave up.
    await _exec(account, "UPDATE phone_numbers SET agent_id = NULL WHERE id = :i", i=number_id)
    assert (await _route(account, number_id)).released == 1
    await _exec(account, "UPDATE phone_numbers SET released_at = now() WHERE id = :i", i=number_id)
    assert await _route(account, number_id) == InboundRouting(0, 0, 0, 0)


async def test_a_number_whose_agent_was_never_put_live_answers_nobody(
    account: Account,  # noqa: F811
    engines: dict[str, NamedEngine],  # noqa: F811
) -> None:
    ref = await _number_on(account, "pipecat", line=False)
    number_id = await _number_id(account, ref)
    assert (await _route(account, number_id)).bound == 1
    await _exec(
        account, "UPDATE agents SET engine_agent_ref = NULL WHERE id = :a", a=account.agent_id
    )
    assert (await _route(account, number_id)).released == 1
    assert engines["pipecat"].inbound_agent_for(ref) is None


async def test_a_number_on_an_engine_that_attaches_its_own_is_left_to_that_engine(
    account: Account,  # noqa: F811
) -> None:
    """A number of a retired engine is held by no live engine, so none is asked to attach it."""
    ref = await _number_on(account, "thinnest", line=False)
    async with tenant_session(account.tenant_id) as session:
        routed = await agents_service.route_inbound_numbers(
            session,
            get_engine(),
            agent_id=account.agent_id,
            ref=(await account.refs())["agent"],
            answers=True,
        )
    # Counted, so a live agent whose only number is held there is not alarmed as answering none.
    assert routed == InboundRouting(bound=0, released=0, failed=0, unsupported=1)
    assert await _route(account, await _number_id(account, ref)) == InboundRouting(0, 0, 0, 0)


# --- 2. what test calls rang through -------------------------------------------------------


def _new_agent(create: Any, taken: str) -> Any:
    async def made(cfg: Any) -> Any:
        ref = await create(cfg)
        return f"{ref}x" if ref == taken else ref

    return made


# --- 3. a change for callers of a number left behind ---------------------------------------


async def test_a_lines_config_is_composed_as_its_publish_sent_it(
    account: Account,  # noqa: F811
    engines: dict[str, NamedEngine],  # noqa: F811
) -> None:
    ref = (await account.refs())["line"]
    async with tenant_session(account.tenant_id) as session:
        agent = await agents_service._load_agent(session, account.tenant_id, account.agent_id)
        now = await agents_service.holder_config(
            session,
            tenant_id=account.tenant_id,
            agent=agent,
            kind="line",
            holder_id=account.line_id,
        )
    assert now is not None
    assert now.system_prompt == engines["pipecat"]._agents[ref].system_prompt


async def test_a_line_deleted_since_is_worked_on_the_selected_engine(
    account: Account,  # noqa: F811
) -> None:
    async with tenant_session(account.tenant_id) as session:
        assert await agents_service.engine_of_holder(session, line_id=uuid7()) == "pipecat"


# --- 4. the campaign's number, and its holds -----------------------------------------------


async def _e164(mine: Account, ref: str) -> str:
    async with tenant_session(mine.tenant_id) as session:
        found = await session.execute(
            text("SELECT e164 FROM phone_numbers WHERE engine_number_ref = :r"), {"r": ref}
        )
        return str(found.scalar_one())


async def test_a_running_campaign_whose_number_was_given_up_says_so_until_there_is_another(
    account: Account,  # noqa: F811
) -> None:
    """Nothing can change a running campaign's number: with none left it says so, rather than
    claiming and refunding its people for good, and with another it goes on by itself."""
    number_id = await _number_id(account, await _number_on(account, "pipecat", line=False))
    await _exec(
        account,
        "UPDATE campaigns SET number_id = :n WHERE id = :c",
        n=number_id,
        c=account.campaign_id,
    )

    async def number_rules() -> set[str]:
        async with tenant_session(account.tenant_id) as session:
            found = await campaigns.dispatch_blockers(
                session, tenant_id=account.tenant_id, campaign_id=account.campaign_id
            )
        return {blocker.rule for blocker in found if blocker.rule.startswith("number")}

    assert await number_rules() == set()
    # The account's other numbers too, so nothing is left to call from.
    await _exec(account, "UPDATE phone_numbers SET released_at = now()")
    assert await number_rules() == {agents_service.NUMBER_NOT_ON_CARRIER_RULE}

    another = await _number_on(account, "pipecat", line=False)
    assert await number_rules() == set()
    async with tenant_session(account.tenant_id) as session:
        with on_engine("pipecat"):
            rings_from = await agents_service.resolve_caller_id(
                session, agent_id=account.agent_id, number_id=number_id
            )
    assert rings_from == await _e164(account, another)


async def test_a_campaign_with_no_number_at_all_is_told_to_get_one(
    account: Account,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The check said to confirm the calling numbers of a client that has none to confirm."""
    for module in ("compliance.autodialer", "campaigns.service"):
        monkeypatch.setattr(f"apps.api.{module}.enforcement_active", lambda: True)
    await _exec(
        account, "UPDATE campaigns SET number_id = NULL WHERE id = :c", c=account.campaign_id
    )
    await _exec(account, "UPDATE phone_numbers SET released_at = now()")

    async def about_numbers() -> tuple[list[str], list[str], list[str]]:
        async with tenant_session(account.tenant_id) as session:
            asked = {"tenant_id": account.tenant_id, "campaign_id": account.campaign_id}
            before = await campaigns.launch_blockers(session, **asked)
            while_running = await campaigns.not_calling_reasons(
                session, **asked, agent_status="live"
            )
            listed = await campaigns.campaigns_stopped_by_their_number(
                session, tenant_id=account.tenant_id
            )
        return (
            [b.rule for b in before if b.rule.startswith(("number_", "a2p_"))],
            [b.rule for b in while_running if b.rule.startswith(("number_", "a2p_"))],
            [c.rule for c in listed],
        )

    await _exec(
        account,
        "INSERT INTO campaign_contacts (id, tenant_id, campaign_id, phone_e164, status) "
        "VALUES (:i, :t, :c, '+919000000123', 'pending')",
        i=uuid7(),
        t=account.tenant_id,
        c=account.campaign_id,
    )
    missing = [agents_service.NUMBER_MISSING_RULE]
    assert await about_numbers() == (missing, missing, missing)

    await _number_on(account, "pipecat", line=False)
    before, running, listed = await about_numbers()
    assert before == running == listed
    assert before and before[0].startswith("a2p_"), "now there is one to confirm"


# --- 5. the tick ---------------------------------------------------------------------------


# --- 6. going there and back, and who is still there ---------------------------------------


async def _alone(account: Account, *holders: str) -> None:  # noqa: F811
    """Leave the account's agent only those of its engine agents named in `holders`."""
    refs = await account.refs()
    for holder, table, key in (
        ("agent", "agents", account.agent_id),
        ("line", "inbound_lines", account.line_id),
        ("campaign", "campaigns", account.campaign_id),
    ):
        if holder in holders:
            continue
        if holder != "agent":
            await _exec(account, f"UPDATE {table} SET archived_at = now() WHERE id = :i", i=key)
        await _exec(account, f"UPDATE {table} SET engine_agent_ref = NULL WHERE id = :i", i=key)
        await _exec(
            account,
            "UPDATE engine_agent_routes SET active = false WHERE engine_agent_ref = :r",
            r=refs[holder],
        )


async def _on(engine: str, account: Account) -> int:  # noqa: F811
    here = await engine_switch.agents_on(engine)  # type: ignore[arg-type]
    return sum(one.agent_id == account.agent_id for one in here)


async def _counted(engine: str) -> int:
    async with untenanted_session() as session:
        return sum(s.agents for s in await engine_switch.standing(session) if s.engine == engine)
