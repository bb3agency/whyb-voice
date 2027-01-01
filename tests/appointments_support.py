"""A pretend Google Calendar and the shortest way to a client that keeps bookings (D-1332)."""

from __future__ import annotations

import json
import time
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import unquote
from uuid import UUID

import httpx
import pytest
from apps.api.actions import credentials as creds
from apps.api.actions import execution
from apps.api.appointments import calendar_sync, calls, openings, service
from apps.api.appointments import settings as own
from apps.api.db.session import tenant_session
from apps.workers import booking_messages
from sqlalchemy import text
from tests.callback_dispatch_test import _dialable_tenant
from whyb_shared.calling_window import IST, ist_wall_clock

RAVI = "+919876543210"


def soon(days: int = 2, clock: str = "16:30") -> datetime:
    """An afternoon far enough ahead that its reminder is planned whatever hour the test runs."""
    hour, minute = clock.split(":")
    day = ist_wall_clock(datetime.now(UTC)).date() + timedelta(days=days)
    return datetime(day.year, day.month, day.day, int(hour), int(minute), tzinfo=IST)


class Calendar:
    """What Google keeps: events by id, each with an etag that changes with every write."""

    def __init__(self) -> None:
        self.events: dict[str, dict[str, Any]] = {}
        self.asked: list[tuple[str, str]] = []
        self.busy: list[dict[str, str]] = []
        self.fails: int | None = None
        self._writes = 0

    def _stamp(self, event: dict[str, Any]) -> dict[str, Any]:
        self._writes += 1
        event["etag"] = f'"{self._writes}"'
        event["updated"] = datetime.now(UTC).isoformat()
        return event

    def by_hand(self, event_id: str, **fields: Any) -> dict[str, Any]:
        """The client changing something in their own calendar."""
        held = self.events.get(event_id, {"id": event_id, "status": "confirmed"})
        self.events[event_id] = self._stamp({**held, **fields})
        return self.events[event_id]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = unquote(request.url.path)
        self.asked.append((request.method, path))
        if self.fails is not None:
            return httpx.Response(self.fails, json={})
        sent = json.loads(request.content) if request.content else {}
        if path.endswith("/freeBusy"):
            calendar = sent["items"][0]["id"]
            return httpx.Response(200, json={"calendars": {calendar: {"busy": self.busy}}})
        if path.endswith("/watch"):
            ends = int((time.time() + 7 * 86400) * 1000)
            return httpx.Response(200, json={"resourceId": "r1", "expiration": str(ends)})
        if path.endswith("/channels/stop"):
            return httpx.Response(204)
        event_id = path.rsplit("/", 1)[1]
        if event_id == "events":
            return self._insert(sent) if request.method == "POST" else self._list(request)
        event = self.events.get(event_id)
        if event is None:
            return httpx.Response(404, json={})
        if request.method == "GET":
            return httpx.Response(200, json=event)
        if request.method == "DELETE":
            if event["status"] == "cancelled":
                return httpx.Response(410, json={})
            self._stamp(event)["status"] = "cancelled"
            return httpx.Response(204)
        match = request.headers.get("If-Match")
        if match and match != event["etag"]:
            return httpx.Response(412, json={})
        for edge in ("start", "end"):
            if edge in sent:
                # A patch goes into what is there, and null takes a field out.
                merged = {**event[edge], **sent[edge]}
                sent[edge] = {key: value for key, value in merged.items() if value is not None}
                if {"date", "dateTime"} <= sent[edge].keys():
                    return httpx.Response(400, json={})
        self.events[event_id] = self._stamp({**event, **sent, "status": "confirmed"})
        return httpx.Response(200, json=self.events[event_id])

    def _insert(self, sent: dict[str, Any]) -> httpx.Response:
        if sent["id"] in self.events:
            return httpx.Response(409, json={})
        self.events[sent["id"]] = self._stamp({**sent, "status": "confirmed"})
        return httpx.Response(200, json=self.events[sent["id"]])

    def _list(self, request: httpx.Request) -> httpx.Response:
        ours = request.url.params.get("privateExtendedProperty") is not None
        first = datetime.fromisoformat(request.url.params["timeMin"])
        last = datetime.fromisoformat(request.url.params["timeMax"])
        items = []
        for event in self.events.values():
            starts = _starts(event["start"])
            marks = event.get("extendedProperties", {}).get("private", {})
            if event["status"] == "cancelled" or not first <= starts < last:
                continue
            if not ours or marks.get("whyb") == "1":
                items.append(event)
        return httpx.Response(200, json={"items": items})


def _starts(edge: dict[str, str]) -> datetime:
    if "date" in edge:
        return datetime.fromisoformat(edge["date"]).replace(tzinfo=IST)
    return datetime.fromisoformat(edge["dateTime"])


@pytest.fixture
def google(monkeypatch: pytest.MonkeyPatch) -> Calendar:
    calendar, real = Calendar(), httpx.AsyncClient

    def client(**_: Any) -> httpx.AsyncClient:
        return real(transport=httpx.MockTransport(calendar))

    for module in (execution, calendar_sync, openings):
        monkeypatch.setattr(module, "egress_client", client)
    return calendar


def times(starts_at: datetime, minutes: int = 30) -> dict[str, Any]:
    ends = starts_at + timedelta(minutes=minutes)
    return {
        "start": {"dateTime": starts_at.isoformat()},
        "end": {"dateTime": ends.isoformat()},
    }


def all_day(day: datetime) -> dict[str, Any]:
    """The desk drags the event to the line of whole days above the hours."""
    return {
        "start": {"date": day.date().isoformat()},
        "end": {"date": (day.date() + timedelta(days=1)).isoformat()},
    }


async def clinic_calendar(tenant_id: UUID) -> UUID:
    """Connect a Google Calendar and keep bookings in it."""
    async with tenant_session(tenant_id) as session:
        made = await creds.create_credential(
            session,
            tenant_id=tenant_id,
            kind="google_calendar",
            label="desk@example.in",
            secret="refresh",
        )
        execution._ACCESS[(str(made.id), made.version)] = ("at", time.monotonic() + 3000, {})
        await own.save(
            session,
            tenant_id=tenant_id,
            changes={"credential_id": made.id, "calendar_id": "primary"},
        )
    return made.id


async def clinic(*, calendar: bool = False, **settings: Any) -> tuple[UUID, UUID, UUID | None]:
    """An account that keeps bookings, its calling agent, and its calendar connection."""
    tenant_id, agent_id = await _dialable_tenant()
    async with tenant_session(tenant_id) as session:
        await own.save(session, tenant_id=tenant_id, changes={"shown": True, **settings})
    return tenant_id, agent_id, await clinic_calendar(tenant_id) if calendar else None


async def book(
    tenant_id: UUID, starts_at: datetime, *, phone: str = RAVI, name: str = "Ravi"
) -> service.Row:
    async with tenant_session(tenant_id) as session:
        row, _ = await service.create(
            session,
            service.New(
                name=name,
                phone_e164=phone,
                starts_at=starts_at,
                ends_at=starts_at + timedelta(minutes=30),
                source="typed",
            ),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    return row


async def held(tenant_id: UUID, appointment_id: UUID) -> service.Row:
    async with tenant_session(tenant_id) as session:
        return await service.get(session, appointment_id)


async def history(tenant_id: UUID, appointment_id: UUID) -> list[str]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text("SELECT kind FROM appointment_steps WHERE appointment_id = :id ORDER BY at, id"),
            {"id": appointment_id},
        )
        return [str(kind) for kind in rows.scalars()]


async def due_now(tenant_id: UUID, appointment_id: UUID) -> None:
    """Its next call's minute has come."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE appointments SET next_call_at = now() WHERE id = :id"),
            {"id": appointment_id},
        )


def far_from_midnight(monkeypatch: pytest.MonkeyPatch) -> None:
    """Now is noon to what decides which day a booking and a mark belong to, whatever the hour the
    test runs at: some minutes ago is then the same day."""
    now = datetime.now(UTC)
    half = timedelta(hours=12)
    to_noon = ist_wall_clock(now).replace(hour=12) - ist_wall_clock(now)
    monkeypatch.setattr(service, "day_bounds", lambda _day: (now - half, now + half))
    for module in (calls, booking_messages):
        monkeypatch.setattr(module, "ist_wall_clock", lambda at: ist_wall_clock(at) + to_noon)
