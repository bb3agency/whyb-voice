"""Two people we ring, each followed from the first step to the last thing their call causes, on our
own loop: somebody on a campaign's list, and somebody who has just filled in a form.

What the client does goes through the client's own routes, what the phone company and the loop say
goes through theirs, and what follows is done by the jobs the outbox holds for the workers. After
every step the owner's screens, the wallet and the client's own system have to tell one story.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.agents.service import outbound_number_provider
from apps.api.campaigns.not_cold_calling import STATEMENT_VERSION
from apps.api.compliance import service as compliance_service
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import voice_records as records
from apps.api.ingest.routes import SECRET_HEADER
from apps.api.integrations import service as integrations
from apps.workers import campaign_dispatch, outbound_webhooks, pipeline
from apps.workers.callbacks import dispatch_due_callbacks
from apps.workers.settings import FUNCTIONS
from arq.worker import func as arq_function
from sqlalchemy import text
from tests.conftest import accept_agreements, verify_kyc_and_pledge_for_tests
from tests.follow_ups_support import set_new_lead_call
from tests.one_caller_walk_2026_12_25_test import (
    _our_loop_selected,
    _read,
    _reads,
    _rows,
    _said,
    owner,
    place,
)
from tests.own_call_loop_test import Place, callback, carrier, loop, open_placed, report
from tests.own_loop_fakes import FakeCarrier
from tests.postcall_crm_events_test import subscribe
from whyb_shared.calling_window import IST

__all__ = ["_our_loop_selected", "carrier", "loop", "owner", "place"]

pytestmark = pytest.mark.rls

PERSON = "+919876500088"
_JOBS = {f.name: f.coroutine for f in map(arq_function, FUNCTIONS)}
#: What the walk has the workers do. The rest asks a model or a provider something.
_DONE_HERE = {
    "ingest_engine_event",
    "run_post_call_pipeline",
    "follow_up_call_ended",
    "drive_follow_up_run",
    "deliver_outbound_webhook",
}


class ClientSystem:
    """The client's own CRM: what reached it, in order."""

    def __init__(self) -> None:
        self.told: list[tuple[str, dict[str, Any]]] = []

    async def deliver(self, *, event: str, envelope: dict[str, Any], **_: Any) -> Any:
        self.told.append((event, envelope["data"]))
        return integrations.DeliveryResult(delivered=True, status_code=200, error=None)

    def of(self, event: str) -> list[dict[str, Any]]:
        return [data for name, data in self.told if name == event]


@pytest.fixture
def crm(monkeypatch: pytest.MonkeyPatch) -> ClientSystem:
    system = ClientSystem()
    monkeypatch.setattr(outbound_webhooks.service, "deliver", system.deliver)
    return system


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    today = datetime.now(IST).replace(hour=11, minute=0)
    monkeypatch.setattr(compliance_service, "ist_now", lambda: today)
    monkeypatch.setattr(campaign_dispatch, "_outbound_pool", lambda: 10_000)


async def _work(tenant: UUID, monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Every job waiting for this client, and what each of them queues, as the workers run them."""
    done: list[str] = []
    queue: list[tuple[str, dict[str, Any]]] = []

    async def _hold(job: str, payload: dict[str, Any], **_kw: Any) -> str:
        queue.append((job, payload))
        return job

    for module in (pipeline, __import__("apps.workers.follow_ups", fromlist=["enqueue"])):
        monkeypatch.setattr(module, "enqueue", _hold)
    for _ in range(20):
        async with untenanted_session() as session:
            waiting = (
                await session.execute(
                    text(
                        "UPDATE outbox_messages SET status = 'published', consumed_at = now() "
                        "WHERE status = 'pending' AND job = ANY(:jobs) AND payload::text "
                        "LIKE '%' || :tenant || '%' RETURNING job, payload, created_at"
                    ),
                    {"jobs": sorted(_DONE_HERE), "tenant": str(tenant)},
                )
            ).all()
        queue += [(r[0], r[1]) for r in sorted(waiting, key=lambda r: r[2])]
        if not queue:
            return done
        while queue:
            job, payload = queue.pop(0)
            if job in _DONE_HERE:
                await _JOBS[job]({"job_try": 1}, payload)
                done.append(job)
    raise AssertionError(f"the work never ends: {done[-10:]}")


async def _picked_up(
    loop: httpx.AsyncClient, handle: str, *said: tuple[str, str], **more: Any
) -> None:
    """They answer, talk and hang up; the loop reports, and the phone company says it is over."""
    await open_placed(loop, handle)
    assert (await report(loop, handle, turns=_said(*said), recorded=False, **more)).is_success
    row = await records.read_call(handle)
    ended = {"CallUUID": str(row.carrier_call_id), "CallStatus": "completed", "Duration": "42"}
    await callback(handle, ended)


async def _rang_out(handle: str, status: str = "no-answer") -> None:
    row = await records.read_call(handle)
    await callback(
        handle, {"CallUUID": str(row.carrier_call_id), "CallStatus": status, "Duration": "0"}
    )


async def _debits(tenant: UUID) -> list[tuple[str, Decimal]]:
    rows = await _rows(
        tenant, "SELECT ref, delta FROM credit_ledger WHERE reason = 'usage' ORDER BY id"
    )
    return [(str(r[0]), Decimal(r[1])) for r in rows]


def _call_id(handle: str) -> str:
    return str(records.parse_call_ref(handle)[1])


async def _may_ring_people(place: Place) -> None:
    """What a client has before it rings anybody: papers, pledge and a number that places calls."""
    await accept_agreements(place.tenant)
    await verify_kyc_and_pledge_for_tests(place.tenant)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE phone_numbers SET direction = 'both', provider = :p WHERE id = :n"),
            {"n": place.number_id, "p": outbound_number_provider()},
        )


async def test_a_person_on_a_campaigns_list_from_the_dial_to_the_clients_system(
    place: Place,
    loop: httpx.AsyncClient,
    owner: httpx.AsyncClient,
    carrier: FakeCarrier,
    crm: ClientSystem,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _may_ring_people(place)
    await subscribe(place.tenant, ["call.completed", "call.updated", "lead.created"])

    made = await owner.post(
        "/v1/campaigns",
        json={
            "agent_id": str(place.agent),
            "name": "Service due",
            "classification": "service",
            "concurrency": 1,
            "retry_policy": {"max_attempts": 2, "gaps_minutes": [15]},
        },
    )
    assert made.status_code == 201, made.text
    campaign = f"/v1/campaigns/{made.json()['id']}"
    added = await owner.post(
        f"{campaign}/contacts", json={"contacts": [{"phone": PERSON, "name": "Asha"}]}
    )
    assert added.json()["added"] == 1, added.text
    await owner.post(
        f"{campaign}/not-cold-calling",
        json={"confirmed": True, "statement_version": STATEMENT_VERSION},
    )
    check = await _read(owner, f"{campaign}/launch-check")
    assert check["blockers"] == []
    started = await owner.post(f"{campaign}/launch")
    assert started.status_code == 200, started.text

    await campaign_dispatch.dispatch_campaign_tick({})
    (dialled,) = carrier.dials
    assert (dialled["to"], dialled["caller_id"]) == (PERSON, place.e164)
    handle = dialled["ref"]
    call = _call_id(handle)

    # While it rings, the campaign and the call list both say so.
    (row,) = await _read(owner, "/v1/calls")
    assert (row["id"], row["direction"], row["status"]) == (call, "outbound", "queued")
    ringing = await _read(owner, campaign)
    assert (ringing["status"], ringing["contacts"]) == ("running", {"dialing": 1})
    await campaign_dispatch.dispatch_campaign_tick({})
    assert len(carrier.dials) == 1, "nobody is rung twice"

    _reads(
        monkeypatch,
        data={"name": "Asha", "preferred_date": "Saturday"},
        summary="Asha wants the service on Saturday.",
    )
    await _picked_up(
        loop,
        handle,
        ("agent", "Hello, this is an AI assistant and the call is recorded."),
        ("caller", "Yes, bring it in on Saturday."),
        ("agent", "Saturday it is. Goodbye."),
    )
    await _work(place.tenant, monkeypatch)

    # The call, the person and the money.
    page = await _read(owner, f"/v1/calls/{call}")
    assert (page["status"], page["duration_s"], page["outcome_tag"]) == (
        "completed",
        42,
        "answered",
    )
    assert page["summary"] == "Asha wants the service on Saturday."
    assert page["campaign"]["name"] == "Service due"
    assert [t["speaker"] for t in page["transcript"]] == ["agent", "caller", "agent"]
    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert (lead["name"], lead["phone_e164"], lead["source"]) == ("Asha", PERSON, "campaign")
    assert (lead["status"], lead["call_count"], lead["last_call_id"]) == ("contacted", 1, call)
    ((charged_for, debit),) = await _debits(place.tenant)
    assert charged_for == call and debit < 0

    # The client's own system heard of the person and of the call, once each.
    (created,), (completed,) = crm.of("lead.created"), crm.of("call.completed")
    assert (created["lead_id"], created["name"]) == (lead["id"], "Asha")
    assert (completed["call_id"], completed["lead_id"]) == (call, lead["id"])
    assert (completed["direction"], completed["duration_s"]) == ("outbound", 42)

    # The moment the last call is over nothing is wrong, and the next tick closes the campaign.
    assert (await _read(owner, "/v1/attention"))["items"] == []
    await campaign_dispatch.dispatch_campaign_tick({})
    over = await _read(owner, campaign)
    assert (over["status"], over["contacts"]) == ("completed", {"connected": 1})
    found = await _read(owner, f"{campaign}/results")
    assert (found["tried"], found["calls"], found["leads"]) == (1, 1, 1)
    assert Decimal(found["credits_spent_inr"]) == -debit
    assert len(carrier.dials) == 1

    # The same word of it again: the loop's report, the phone company's, and the job itself.
    assert (await report(loop, handle, turns=[], recorded=False)).is_success
    await _rang_out(handle, "completed")
    await _JOBS["ingest_engine_event"](
        {"job_try": 1}, {"engine": "pipecat", "execution_id": handle, "source": "voice_call"}
    )
    await _work(place.tenant, monkeypatch)
    assert await _debits(place.tenant) == [(call, debit)]
    assert (len(crm.of("lead.created")), len(crm.of("call.completed"))) == (1, 1)
    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert lead["call_count"] == 1


async def test_somebody_who_filled_in_a_form_is_missed_tried_again_and_answers(
    place: Place,
    loop: httpx.AsyncClient,
    owner: httpx.AsyncClient,
    carrier: FakeCarrier,
    crm: ClientSystem,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _may_ring_people(place)
    await subscribe(place.tenant, ["call.completed", "call.updated", "lead.created"])
    await set_new_lead_call(place.tenant, retries=1, retry_minutes=30)
    made = await owner.post(
        "/v1/lead-sources",
        json={"source": "website_form", "mapping": {}},
    )
    assert made.status_code in (200, 201), made.text
    source = made.json()

    async def fills_in() -> dict[str, Any]:
        sent = await owner.post(
            source["ingest_path"],
            json={"phone_number": PERSON, "full_name": "Kiran"},
            headers={SECRET_HEADER: source["secret"]},
        )
        assert sent.status_code == 202, sent.text
        return dict(sent.json())

    assert (await fills_in())["dispatched"] is True
    (first,) = carrier.dials
    assert (first["to"], first["caller_id"]) == (PERSON, place.e164)
    # Pressed twice, as people do.
    assert (await fills_in())["status"] == "duplicate"
    assert len(carrier.dials) == 1

    await _rang_out(first["ref"])
    await _work(place.tenant, monkeypatch)
    missed = _call_id(first["ref"])
    (row,) = await _read(owner, "/v1/calls")
    assert (row["id"], row["status"], row["outcome_tag"]) == (missed, "no_answer", "missed")
    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert (lead["name"], lead["status"], lead["last_call_outcome"]) == ("Kiran", "new", "missed")
    # Nobody spoke, so nothing is charged; the next try is on the lead and nobody has to act.
    assert await _debits(place.tenant) == []
    assert lead["next_callback_at"] is not None
    assert (await _read(owner, "/v1/attention"))["items"] == []
    assert len(crm.of("lead.created")) == 1 and crm.of("call.completed") == []

    # Not before its time.
    await dispatch_due_callbacks(place.tenant, 5)
    assert len(carrier.dials) == 1
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute'")
        )
    await dispatch_due_callbacks(place.tenant, 5)
    second = carrier.dials[-1]
    assert (len(carrier.dials), second["to"]) == (2, PERSON)
    _reads(monkeypatch, data={"name": "Kiran"}, summary="Kiran wants a price for a bench.")
    await _picked_up(
        loop,
        second["ref"],
        ("agent", "Hello, this is an AI assistant and the call is recorded."),
        ("caller", "Yes, I asked about a bench. How much is it?"),
        ("agent", "We will send you the price. Goodbye."),
    )
    await _work(place.tenant, monkeypatch)
    answered = _call_id(second["ref"])

    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert (lead["status"], lead["call_count"]) == ("contacted", 2)
    # The call that first rang them, though they were on file before it.
    assert (lead["first_call_id"], lead["last_call_id"]) == (missed, answered)
    assert lead["last_call_outcome"] == "answered"
    page = await _read(owner, f"/v1/calls/{answered}")
    assert page["summary"] == "Kiran wants a price for a bench."
    ((charged_for, debit),) = await _debits(place.tenant)
    assert charged_for == answered and debit < 0
    (told,) = crm.of("call.completed")
    assert (told["call_id"], told["lead_id"]) == (answered, lead["id"])
    assert len(crm.of("lead.created")) == 1
    assert (await _read(owner, "/v1/attention"))["items"] == []

    # The journey is over: the call back is closed and nobody is rung again.
    await dispatch_due_callbacks(place.tenant, 5)
    runs = await _rows(place.tenant, "SELECT status, end_reason FROM follow_up_runs")
    assert [tuple(r) for r in runs] == [("done", "finished")]
    booked = await _rows(place.tenant, "SELECT status FROM scheduled_callbacks")
    assert [r[0] for r in booked] == ["completed"]
    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert lead["next_callback_at"] is None
    assert len(carrier.dials) == 2
