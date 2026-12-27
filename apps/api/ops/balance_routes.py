"""What is left at every outside service we pay for (D-1168).

    GET  /v1/ops/balances                             all of them, worst first
    POST /v1/ops/balances/{key}/entries               a balance, a top-up, an allowance or a date
    PUT  /v1/ops/balances/{key}/levels                this service's own warning levels
    POST /v1/ops/balances/{key}/check                 read it, or ask it, again now
    POST /v1/ops/balances/warnings/{id}/acknowledge   stop the daily reminder of one warning

A read asks no vendor: it shows what the hourly watch recorded (`workers/balances`).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import global_db
from apps.api.core.errors import ProblemError
from apps.api.core.owner_text import ist_day
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Instant
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.ops.balance_models import (
    OutsideServiceEntry,
    OutsideServiceState,
    OutsideServiceWarning,
)
from apps.api.ops.balance_reading import entries_of, how, levels_for
from apps.api.ops.balance_registry import EntryKind, Kind, KnownBy, Service, services
from apps.api.ops.balance_watch import work_out
from apps.api.ops.service_ask import can_ask
from apps.api.ops.service_changes import State, Why, last_warning, locked_state
from apps.api.ops.service_hold import ask_now, calls_wait_for, note_serving
from apps.api.ops.webhook_status import BY_KEY, api_base
from apps.api.reliability.service_refusals import refusing

router = APIRouter(prefix="/v1/ops/balances", tags=["ops"])

GlobalSession = Annotated[AsyncSession, Depends(global_db, scope="function")]
Operator = Annotated[Principal, Depends(requires("ops:manage", realm="admin"))]
ServiceKey = Annotated[str, Path(min_length=1, max_length=40, pattern=r"^[a-z_]+$")]

_ORDER = {"out": 0, "very_low": 1, "low": 2, "not_known": 3, "fine": 4}
_MOST = Decimal("100000000")
#: How far from today a typed date may be. A year typed short is still a date, and the first
#: year of all is one this page could never read back; a domain is paid ten years ahead at most.
_DATE_BACK = timedelta(days=366)
_DATE_AHEAD = timedelta(days=11 * 366)


class _Out(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BalanceAllowanceOut(_Out):
    used: str
    limit: str
    unit: str
    resets_on: date | None


class BalanceLevelsOut(_Out):
    low_days: int
    very_low_days: int
    low_inr: str
    very_low_inr: str


class ServiceLevelsOut(BalanceLevelsOut):
    #: Set for this service, rather than the console's for all.
    own: bool


class BalanceTypedOut(_Out):
    kind: EntryKind
    amount_inr: str | None
    limit: str | None
    used: str | None
    on: date | None
    note: str
    by: str | None
    at: Instant


class BalanceWarningOut(_Out):
    id: UUID
    acknowledged_at: Instant | None
    acknowledged_by: str | None


class BalanceSetupOut(_Out):
    """What is still to be done once, so that this can be known."""

    steps: list[str]
    #: The credential it ends in, by its name under Credentials.
    credential: str | None
    setting: str | None
    #: The address to give the company.
    webhook_url: str | None


class OutsideServiceOut(_Out):
    key: str
    name: str
    kind: Kind
    in_use: bool
    needed_for_calls: bool
    stops: str
    state: State
    state_since: Instant | None
    #: Only when out.
    why: Why | None
    known_by: KnownBy
    known_how: str
    as_of: Instant | None
    #: Since when it could not be read; the figures are then those of `as_of`.
    read_failed_at: Instant | None
    left_inr: str | None
    left_text: str | None
    allowance: BalanceAllowanceOut | None
    date: date | None
    pace_inr_per_day: str | None
    days_left: str | None
    levels: ServiceLevelsOut
    pay_url: str | None
    pay_label: str | None
    can_type: list[EntryKind]
    #: What a date typed here is the date of.
    type_what: str | None
    setup: BalanceSetupOut | None
    typed: BalanceTypedOut | None
    warning: BalanceWarningOut | None


class CallsStoppedOut(_Out):
    since: Instant | None
    services: list[str]


class BalanceCountsOut(_Out):
    """Of the services in use."""

    fine: int
    low: int
    very_low: int
    out: int
    not_known: int


class BalancesOut(_Out):
    #: We place no calls now, because these services refuse us.
    calls_stopped: CallsStoppedOut | None
    counts: BalanceCountsOut
    levels: BalanceLevelsOut
    services: list[OutsideServiceOut]


class BalanceEntryIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: EntryKind
    amount_inr: Decimal | None = Field(default=None, gt=-_MOST, lt=_MOST, decimal_places=2)
    limit: Decimal | None = Field(default=None, gt=0, lt=Decimal("1000000000000"))
    used: Decimal | None = Field(default=None, ge=0, lt=Decimal("1000000000000"))
    on: date | None = None
    note: str = Field(default="", max_length=300)


class BalanceLevelsIn(BaseModel):
    """None goes back to the console's level for every service."""

    model_config = ConfigDict(extra="forbid")

    low_days: int | None = Field(default=None, ge=0, le=365)
    very_low_days: int | None = Field(default=None, ge=0, le=365)
    low_inr: Decimal | None = Field(default=None, ge=0, lt=_MOST, decimal_places=2)
    very_low_inr: Decimal | None = Field(default=None, ge=0, lt=_MOST, decimal_places=2)


def _known(key: str) -> Service:
    service = services().get(key)
    if service is None:
        raise ProblemError(
            kind="not_found",
            code="balance_service_unknown",
            title="We keep no balance for that",
            detail="No outside service of this name is on our list.",
        )
    return service


def _money(value: Decimal | None) -> str | None:
    return None if value is None else f"{value:.2f}"


def _plain(value: Decimal | None) -> str | None:
    return None if value is None else format(value.normalize(), "f")


async def _name_of(session: AsyncSession, admin_id: UUID | None) -> str | None:
    if admin_id is None:
        return None
    return (
        await session.execute(
            text("SELECT coalesce(name, email) FROM admin_users WHERE id = :id"), {"id": admin_id}
        )
    ).scalar_one_or_none()


async def _typed(
    session: AsyncSession, entry: OutsideServiceEntry | None
) -> BalanceTypedOut | None:
    if entry is None:
        return None
    return BalanceTypedOut(
        kind=entry.kind,  # type: ignore[arg-type]
        amount_inr=_money(entry.amount_inr),
        limit=_plain(entry.allowed),
        used=_plain(entry.used),
        on=entry.on_date,
        note=entry.note,
        by=await _name_of(session, entry.recorded_by),
        at=entry.created_at,
    )


async def _warning(
    session: AsyncSession, last: OutsideServiceWarning | None, state: str
) -> BalanceWarningOut | None:
    """The one that is open: the last that was told, while it is still so."""
    if last is None or last.to_state != state or state in ("fine", "not_known"):
        return None
    return BalanceWarningOut(
        id=last.id,
        acknowledged_at=last.acknowledged_at,
        acknowledged_by=await _name_of(session, last.acknowledged_by),
    )


def _setup(service: Service, *, typed: bool, known_by: KnownBy) -> BalanceSetupOut | None:
    asked = service.setup
    if asked is None:
        return None
    if asked.credential is not None:
        left = not str(getattr(get_settings(), asked.credential) or "").strip()
    else:
        left = not typed and known_by == "nothing"
    if not left:
        return None
    hook = None if asked.hook is None else BY_KEY[asked.hook]
    base = api_base()
    return BalanceSetupOut(
        steps=list(asked.steps),
        credential=asked.credential,
        setting=None,
        webhook_url=None if hook is None or base is None else f"{base}{hook.path}",
    )


@dataclass(frozen=True, slots=True)
class _Recorded:
    """What our records hold of one service."""

    held: OutsideServiceState | None
    #: Oldest first.
    entries: Sequence[OutsideServiceEntry]
    last_warning: OutsideServiceWarning | None


async def _recorded(session: AsyncSession, key: str) -> _Recorded:
    return _Recorded(
        held=await session.get(OutsideServiceState, key, populate_existing=True),
        entries=await entries_of(session, key),
        last_warning=await last_warning(session, key),
    )


async def _all_recorded(session: AsyncSession) -> dict[str, _Recorded]:
    """`_recorded` of every service in three reads: every open console asks for this."""
    held = {row.service_key: row for row in await session.scalars(select(OutsideServiceState))}
    entries: dict[str, list[OutsideServiceEntry]] = {}
    for entry in await session.scalars(
        select(OutsideServiceEntry).order_by(OutsideServiceEntry.at, OutsideServiceEntry.id)
    ):
        entries.setdefault(entry.service_key, []).append(entry)
    warnings = {
        row.service_key: row
        for row in await session.scalars(
            select(OutsideServiceWarning)
            .distinct(OutsideServiceWarning.service_key)
            .order_by(
                OutsideServiceWarning.service_key,
                OutsideServiceWarning.created_at.desc(),
                OutsideServiceWarning.id.desc(),
            )
        )
    }
    return {
        key: _Recorded(held.get(key), entries.get(key, ()), warnings.get(key)) for key in services()
    }


async def _service_out(
    session: AsyncSession, service: Service, recorded: _Recorded | None = None
) -> OutsideServiceOut:
    if recorded is None:
        recorded = await _recorded(session, service.key)
    held, entries = recorded.held, recorded.entries
    in_use = service.set_up(get_settings(), typed=bool(entries))
    known: dict[str, Any] = (held.known if held is not None else None) or {}
    known_by: KnownBy = known.get("known_by", "nothing")
    counted = known.get("allowance")
    state: State = held.state if held is not None and in_use else "not_known"  # type: ignore[assignment]
    levels = levels_for(service, held)
    # The newest typed, whatever day it speaks of.
    last = max(entries, key=lambda entry: entry.created_at, default=None)
    return OutsideServiceOut(
        key=service.key,
        name=service.name,
        kind=service.kind,
        in_use=in_use,
        needed_for_calls=bool(service.needed_by),
        stops=service.stops,
        state=state,
        state_since=held.state_since if held is not None else None,
        why=held.why if held is not None and state == "out" else None,  # type: ignore[arg-type]
        known_by=known_by,
        known_how=how(service, known_by, typed=bool(entries)),
        as_of=held.as_of if held is not None else None,
        read_failed_at=known.get("read_failed_at"),
        left_inr=_money(held.left_inr) if held is not None else None,
        left_text=held.left_text if held is not None else None,
        allowance=None
        if counted is None
        else BalanceAllowanceOut.model_validate({**counted, "unit": service.unit or ""}),
        date=known.get("date"),
        pace_inr_per_day=_money(held.pace_inr_per_day) if held is not None else None,
        days_left=None if held is None or held.days_left is None else str(held.days_left),
        levels=ServiceLevelsOut(
            low_days=levels.low_days,
            very_low_days=levels.very_low_days,
            low_inr=f"{levels.low_inr:.2f}",
            very_low_inr=f"{levels.very_low_inr:.2f}",
            own=levels.own,
        ),
        pay_url=service.pay_url,
        pay_label=service.pay_label,
        can_type=list(service.can_type),
        type_what=service.type_what,
        setup=_setup(service, typed=bool(entries), known_by=known_by),
        typed=await _typed(session, last),
        warning=await _warning(session, recorded.last_warning, state),
    )


@router.get(
    "",
    response_model=BalancesOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="What is left at every outside service we pay for, worst first",
)
async def read_balances(session: GlobalSession, _: Operator) -> BalancesOut:
    cfg = get_settings()
    recorded = await _all_recorded(session)
    rows = [await _service_out(session, each, recorded[each.key]) for each in services().values()]
    rows.sort(key=lambda row: (not row.in_use, _ORDER[row.state]))
    used = [row.state for row in rows if row.in_use]
    waiting = sorted(await calls_wait_for())
    since = [row.state_since for row in rows if row.key in waiting and row.state_since]
    return BalancesOut(
        calls_stopped=CallsStoppedOut(since=min(since, default=None), services=waiting)
        if waiting
        else None,
        counts=BalanceCountsOut(**{state: sum(row == state for row in used) for state in _ORDER}),
        levels=BalanceLevelsOut(
            low_days=cfg.balance_low_days,
            very_low_days=cfg.balance_very_low_days,
            low_inr=f"{cfg.balance_low_inr:.2f}",
            very_low_inr=f"{cfg.balance_very_low_inr:.2f}",
        ),
        services=rows,
    )


def _invalid(code: Literal["balance_entry_invalid", "balance_levels_invalid"], detail: str) -> None:
    raise ProblemError(
        kind="validation", code=code, title="That cannot be saved as it is", detail=detail
    )


def _check_entry(service: Service, entry: BalanceEntryIn, now: datetime) -> None:
    today = now.astimezone(IST).date()
    if entry.on is not None and not today - _DATE_BACK <= entry.on <= today + _DATE_AHEAD:
        _invalid("balance_entry_invalid", f"Check the year: {ist_day(entry.on)} was typed.")
    if entry.kind not in service.can_type:
        _invalid(
            "balance_entry_invalid",
            f"{service.name} is read from the service itself, so nothing is typed for it."
            if not service.can_type
            else f"For {service.name} type: {', '.join(service.can_type).replace('_', '-')}.",
        )
    if entry.kind in ("balance", "top_up") and entry.amount_inr is None:
        _invalid("balance_entry_invalid", "Type the amount in rupees (amount_inr).")
    if entry.kind == "top_up":
        if entry.amount_inr is not None and entry.amount_inr <= 0:
            _invalid("balance_entry_invalid", "A top-up is more than nothing (amount_inr).")
        if entry.on is None or entry.on > today:
            _invalid("balance_entry_invalid", "Type the day it was paid, today or before (on).")
    if entry.kind == "allowance" and entry.limit is None:
        _invalid("balance_entry_invalid", "Type how many the plan allows a month (limit).")
    if entry.kind == "date" and entry.on is None:
        _invalid("balance_entry_invalid", "Type the date (on).")


async def _audit(
    request: Request,
    session: AsyncSession,
    operator: Principal,
    action: str,
    key: str,
    summary: Any,
) -> None:
    await write_audit(
        session,
        action=action,
        actor=operator,
        object_type="outside_service",
        object_id=key,
        ip=client_request_ip(request),
        summary=summary,
    )


async def _fresh(service: Service) -> OutsideServiceOut:
    """Worked out again. Called with no session open: every account's rows are read for it."""
    await work_out(service)
    async with untenanted_session() as session:
        return await _service_out(session, service)


@router.post(
    "/{key}/entries",
    response_model=OutsideServiceOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Type a balance, a top-up, an allowance or a date for one service",
    description="A correction is another entry. A typed balance starts the estimate again from it.",
)
async def type_entry(
    key: ServiceKey, body: BalanceEntryIn, request: Request, operator: Operator
) -> OutsideServiceOut:
    service, now = _known(key), datetime.now(UTC)
    _check_entry(service, body, now)
    at = now
    if body.kind == "top_up" and body.on is not None and body.on < now.astimezone(IST).date():
        # One of an earlier day is taken from that day's beginning, and what was spent since is
        # taken off it. One of today landed before anybody came here to type it.
        at = datetime.combine(body.on, time.min, IST)
    async with untenanted_session() as session:
        session.add(
            OutsideServiceEntry(
                service_key=key,
                kind=body.kind,
                amount_inr=body.amount_inr,
                allowed=body.limit,
                used=body.used,
                on_date=body.on,
                at=at,
                note=body.note.strip(),
                recorded_by=operator.user_id,
            )
        )
        await session.flush()
        typed = body.model_dump(mode="json", exclude={"note"})
        await _audit(request, session, operator, "platform.balance_typed", key, typed)
    if not can_ask(key):
        # Nothing can be asked of it, so the person who paid is believed.
        await note_serving(key)
    elif key in await refusing():
        # They may have just paid: calls need not wait for the minute's question.
        await ask_now(key)
    return await _fresh(service)


@router.put(
    "/{key}/levels",
    response_model=OutsideServiceOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Set one service's own warning levels, or go back to the console's",
)
async def set_levels(
    key: ServiceKey, body: BalanceLevelsIn, request: Request, operator: Operator
) -> OutsideServiceOut:
    service = _known(key)
    if key == "plivo" and (body.low_inr is not None or body.very_low_inr is not None):
        _invalid(
            "balance_levels_invalid",
            "Plivo's rupee levels are set with the phone carrier's settings, which its alarms use.",
        )
    async with untenanted_session() as session:
        held = await locked_state(session, key)
        held.low_inr, held.very_low_inr = body.low_inr, body.very_low_inr
        held.low_days, held.very_low_days = body.low_days, body.very_low_days
        await session.flush()
        levels = levels_for(service, held)
        if (levels.low_inr and levels.very_low_inr > levels.low_inr) or (
            levels.low_days and levels.very_low_days > levels.low_days
        ):
            _invalid("balance_levels_invalid", "Very low must be below low.")
        chosen = body.model_dump(mode="json")
        await _audit(request, session, operator, "platform.balance_levels_set", key, chosen)
    return await _fresh(service)


@router.post(
    "/{key}/check",
    response_model=OutsideServiceOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Look at one service again now; calls start again if it answers",
)
async def check_now(key: ServiceKey, request: Request, operator: Operator) -> OutsideServiceOut:
    service = _known(key)
    # What it answers may stop every client's calls, or start them again.
    async with untenanted_session() as session:
        await _audit(request, session, operator, "platform.balance_checked", key, {})
    if can_ask(key) and service.set_up(get_settings(), typed=False):
        await ask_now(key)
    elif key == "plivo":
        from apps.workers.carrier_balance import watch_carrier_balance

        await watch_carrier_balance({})
    return await _fresh(service)


@router.post(
    "/warnings/{warning_id}/acknowledge",
    response_model=OutsideServiceOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Say that a warning was seen, so it is not told again until the state changes",
)
async def acknowledge(
    warning_id: UUID, request: Request, session: GlobalSession, operator: Operator
) -> OutsideServiceOut:
    warning = (
        await session.execute(
            select(OutsideServiceWarning)
            .where(OutsideServiceWarning.id == warning_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if warning is None:
        raise ProblemError(
            kind="not_found",
            code="balance_warning_unknown",
            title="That warning does not exist",
            detail="No warning of this id was sent.",
        )
    if warning.acknowledged_at is None:
        warning.acknowledged_at = datetime.now(UTC)
        warning.acknowledged_by = operator.user_id
        await session.flush()
        await _audit(
            request,
            session,
            operator,
            "platform.balance_warning_seen",
            warning.service_key,
            {"warning_id": str(warning_id), "state": warning.to_state},
        )
    return await _service_out(session, _known(warning.service_key))


__all__ = ["router"]
