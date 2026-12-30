"""Whether a list is still to be confirmed as no cold calling, on the campaign list.

The answer must come out of the list query, with `launch_blockers` sabotaged so a hidden call to it
cannot pass.

Moved here from `intake_test.py` when the admin intake step was retired (D-695).

Concurrency: every case creates its own run-unique tenant.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.campaigns import service as campaigns_service
from apps.api.db.session import tenant_session
from apps.api.engine import reset_engine_cache
from sqlalchemy import text
from tests.conftest import (
    accept_agreements,
    create_campaign_as_recorded,
    create_org_with_receptionist,
)


async def _tenant() -> tuple[uuid.UUID, uuid.UUID]:
    reset_engine_cache()
    created = await create_org_with_receptionist(
        name="Sunrise Dental",
        slug=f"prov-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    await accept_agreements(uuid.UUID(str(created["id"])))
    return uuid.UUID(str(created["id"])), uuid.UUID(str(created["agent_id"]))


async def _draft(
    session: Any, *, tenant_id: uuid.UUID, agent_id: uuid.UUID, name: str, source: str | None
) -> uuid.UUID:
    return await create_campaign_as_recorded(
        session,
        tenant_id=tenant_id,
        agent_id=agent_id,
        name=name,
        classification="service",
        number_id=None,
        dlt_template_id=None,
        concurrency=1,
        consent_source=source,
        consent_collected_at=(
            datetime.now(UTC) - timedelta(days=10) if source is not None else None
        ),
    )


async def test_the_list_says_which_campaigns_are_unconfirmed_without_running_the_gate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """`launch_blockers` is sabotaged for the duration: if the answer needs the gate, this
    test fails rather than quietly costing one round trip per campaign.
    """
    tenant_id, agent_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        unanswered = await _draft(
            session, tenant_id=tenant_id, agent_id=agent_id, name="Unanswered", source=None
        )
        answered = await _draft(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            name="Answered",
            source="web_form_optin",
        )
        purchased = await _draft(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            name="Purchased",
            source="purchased_list",
        )

        def _no_gate(*args: object, **kwargs: object) -> None:
            raise AssertionError("the list must answer from its own query, not the gate")

        monkeypatch.setattr(campaigns_service, "launch_blockers", _no_gate)
        rows = {r["name"]: r for r in await campaigns_service.list_campaigns(session)}

    assert rows["Unanswered"]["unconfirmed"] is True
    assert rows["Answered"]["unconfirmed"] is False
    assert rows["Purchased"]["unconfirmed"] is True
    assert {unanswered, answered, purchased} == {r["id"] for r in rows.values()}


async def test_the_campaigns_screen_counts_every_blocker_its_draft_page_lists() -> None:
    """L3-07: a draft the launch page refuses for five reasons must not look fine in the
    list. The count comes from the same gate, less the tick, which the start window asks for; a
    campaign past launch has none."""
    tenant_id, agent_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        draft = await _draft(
            session, tenant_id=tenant_id, agent_id=agent_id, name="Draft", source=None
        )
        running = await _draft(
            session, tenant_id=tenant_id, agent_id=agent_id, name="Out", source=None
        )
        await session.execute(
            text("UPDATE campaigns SET status = 'running', launched_at = now() WHERE id = :cid"),
            {"cid": running},
        )
        rows = await campaigns_service.with_launch_blockers(
            session, await campaigns_service.list_campaigns(session)
        )
        gate = await campaigns_service.launch_blockers(
            session, tenant_id=tenant_id, campaign_id=draft
        )
    by_id = {row["id"]: row for row in rows}
    ticks = [b for b in gate if b.rule in campaigns_service.UNCONFIRMED_RULES]
    assert len(ticks) == 1 and len(gate) > 1, "the draft is held by the tick and by more"
    assert by_id[draft]["launch_blockers"] == len(gate) - 1
    assert by_id[running]["launch_blockers"] is None
