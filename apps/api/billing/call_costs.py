"""What a minute of call costs us, from what every call was metered at (D-1325).

The founder's question is whether a minute costs more than it did: by week and month, by voice, and
by the part of a call the money went on. Every figure is a sum of `usage_events`, the ledger each
call's cost is written to at a recorded price, so nothing here is modelled.

WHY A TABLE. The question is about every client at once, and a tenant's rows can be read in that
tenant's session alone (hard rule 1). `workers/call_costs` adds each account up in its own session
and keeps the sums by IST day and voice in `platform_call_costs`, which a page reads in one query.
Every row can be made again from the ledger, so the worker replaces days rather than adding to them.

A CALL IS PLACED ONCE. Its `telephony_s` row says the day it ended, the voice it was sold at and the
minutes sold; whatever else was metered for it, a late report or the summary written an hour later,
follows it there. Placing each row by its own time would leave part of a call's cost in a day whose
minutes do not hold it.

WHAT IS LEFT OUT. A number's rent is paid whether or not anybody calls, so it is kept apart
(`fixed`) and never divided by minutes. Bills no ledger row holds (our server, a voice plan's
unused characters) are not here at all.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import astuple, dataclass, fields
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Any, Final, Literal, get_args
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.display import fixed_point
from apps.api.billing.engine_minutes import BYOK_LLM_VOICE_RATE_KEY, CLEAR_RATE_KEY
from apps.api.billing.plans import IST
from apps.api.billing.rates import (
    CLIENT_BILLED_SECONDS_SQL,
    MONEY_Q,
    ROUNDING,
    VOICE_TIERS,
    VoiceTier,
)
from apps.api.billing.service import _ROW_COST_SQL, UNPRICED_ROW_SQL

Part = Literal["voice", "service", "thinking", "hearing", "after"]
PARTS: Final[tuple[Part, ...]] = get_args(Part)
#: What a change came from: the price of a character or a token, how many of them a minute took, or
#: more of the calls being on the dearer voice.
Because = Literal["price", "use", "mix"]
#: A call is of the voice it was sold at.
CallKind = VoiceTier
CALL_KINDS: Final = VOICE_TIERS

_ZERO: Final = Decimal(0)
_PCT_Q: Final = Decimal("0.1")
#: Closer than this is the same cost: no reason is given for a move of a paisa or two.
SAME_PCT: Final = Decimal(3)

#: The calls of one tenant with the day and voice each belongs to, and every row metered for them.
#: `cartesia` is how the ledger spelled Studio before D-630.
_CALLS_SQL: Final = (
    "dialled AS (SELECT call_id AS dialled_id, occurred_at AS ended_at, "
    "(occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS day, "
    "CASE WHEN meta->>'voice_tier' IN ('studio', 'cartesia') THEN 'studio' ELSE 'clear' END "
    f"AS kind, {CLIENT_BILLED_SECONDS_SQL} / 60 AS minutes "
    "FROM usage_events WHERE tenant_id = :tid AND unit_type = 'telephony_s' "
    "AND call_id IS NOT NULL AND occurred_at >= :since AND occurred_at < :until), "
    "used AS (SELECT d.dialled_id, u.unit_type, u.qty, u.unit_cost_paid, u.occurred_at, u.meta, "
    "u.unit_type LIKE 'ai\\_assist\\_%' AS ai FROM dialled d "
    "JOIN usage_events u ON u.tenant_id = :tid AND u.call_id = d.dialled_id "
    # The summary and what else AI made of a call afterwards name it in `meta` alone.
    "UNION ALL SELECT d.dialled_id, u.unit_type, u.qty, u.unit_cost_paid, u.occurred_at, u.meta, "
    "true FROM usage_events u JOIN dialled d ON u.meta->>'call_id' = d.dialled_id::text "
    "WHERE u.tenant_id = :tid AND u.call_id IS NULL AND u.unit_type LIKE 'ai\\_assist\\_%' "
    "AND u.occurred_at >= :since), "
)
#: Whose part of a call a row is: the company that stood in and what a late report paid for are said
#: in `meta` (`workers/pipeline`).
_PART_SQL: Final = (
    "CASE WHEN ai THEN 'after' "
    "WHEN unit_type IN ('tts_kchars', 'tts_chars') THEN 'voice' "
    "WHEN unit_type LIKE 'llm\\_%' THEN 'thinking' "
    "WHEN unit_type IN ('stt_s', 'stt_min') THEN 'hearing' "
    "WHEN unit_type = 'other' THEN CASE "
    "WHEN meta->>'unit' = 'tts_kchars' THEN 'voice' "
    "WHEN meta->>'unit' LIKE 'llm\\_%' THEN 'thinking' "
    "ELSE CASE COALESCE(meta->>'backup_component', split_part(meta->>'paid_for', ':', 1)) "
    "WHEN 'voice' THEN 'voice' WHEN 'model' THEN 'thinking' WHEN 'hearing' THEN 'hearing' "
    "ELSE 'service' END END ELSE 'service' END"
)
#: Tokens in thousands, whichever row they were metered on.
_KTOK_SQL: Final = (
    "CASE COALESCE(CASE WHEN unit_type = 'other' THEN meta->>'unit' END, unit_type) "
    "WHEN 'llm_ktok_in' THEN qty WHEN 'llm_ktok_out' THEN qty "
    "WHEN 'llm_10ktok_cached_in' THEN qty * 10 "
    "WHEN 'ktok_in' THEN qty WHEN 'ktok_out' THEN qty WHEN '10ktok_cached_in' THEN qty * 10 "
    "ELSE 0 END"
)
#: The attested price of one rung's minute in force when a row was written.
_PRICE_SQL: Final = (
    "(SELECT p.inr_per_min FROM platform_engine_minute_prices p WHERE p.engine = meta->>'engine' "
    "AND p.effective_from <= occurred_at AND p.rate_key = "
)
#: A Clear minute's price holds its voice, so the voice is what it costs above the minute without.
_VOICE_HELD_SQL: Final = (
    f"CASE WHEN unit_type = 'platform_min' AND meta->>'engine_rate_key' = '{CLEAR_RATE_KEY}' "
    f"THEN LEAST(GREATEST((meta->>'billed_minutes')::numeric * ({_PRICE_SQL}'{CLEAR_RATE_KEY}' "
    f"ORDER BY p.effective_from DESC LIMIT 1) - {_PRICE_SQL}'{BYOK_LLM_VOICE_RATE_KEY}' "
    f"ORDER BY p.effective_from DESC LIMIT 1)), 0), {_ROW_COST_SQL}) END"
)
_SPLIT_SQL: Final = (
    f"split AS (SELECT dialled_id, {_PART_SQL} AS part, "
    f"CASE WHEN ai THEN qty * COALESCE(unit_cost_paid, 0) ELSE {_ROW_COST_SQL} END AS inr, "
    f"COALESCE({_VOICE_HELD_SQL}, 0) AS voice_held, {_KTOK_SQL} AS ktok, "
    "CASE WHEN unit_type = 'tts_kchars' THEN qty ELSE 0 END AS kchars, "
    "(meta->>'tts_characters')::numeric / 1000 AS said_kchars, "
    f"({UNPRICED_ROW_SQL}) AS no_price FROM used), "
    "costed AS (SELECT dialled_id, "
    "SUM(inr) FILTER (WHERE part = 'voice') AS voice, SUM(voice_held) AS held, "
    "SUM(inr) FILTER (WHERE part = 'service') AS service, "
    "SUM(inr) FILTER (WHERE part = 'thinking') AS thinking, "
    "SUM(inr) FILTER (WHERE part = 'hearing') AS hearing, "
    "SUM(inr) FILTER (WHERE part = 'after') AS after, "
    # Every row of a call carries the same count of what the agent said.
    "COALESCE(MAX(said_kchars), SUM(kchars)) AS kchars, SUM(ktok) AS ktok, "
    "bool_or(no_price) AS unpriced FROM split GROUP BY dialled_id) "
)
_DAYS_SQL: Final = (
    f"WITH {_CALLS_SQL}{_SPLIT_SQL}"
    "SELECT d.day, d.kind, count(*), SUM(d.minutes), "
    "SUM(COALESCE(c.voice, 0) + c.held), SUM(c.kchars), "
    "SUM(COALESCE(c.service, 0) - c.held), SUM(COALESCE(c.thinking, 0)), SUM(c.ktok), "
    "SUM(COALESCE(c.hearing, 0)), SUM(COALESCE(c.after, 0)), count(*) FILTER (WHERE c.unpriced) "
    "FROM dialled d JOIN costed c USING (dialled_id) GROUP BY d.day, d.kind"
)
_RENT_SQL: Final = (
    f"SELECT (occurred_at AT TIME ZONE 'Asia/Kolkata')::date, SUM({_ROW_COST_SQL}) "
    "FROM usage_events WHERE tenant_id = :tid AND unit_type = 'number_rental' "
    "AND occurred_at >= :since AND occurred_at < :until GROUP BY 1"
)
_WHOLE_SQL: Final = (
    "(COALESCE(c.voice, 0) + COALESCE(c.service, 0) + COALESCE(c.thinking, 0) "
    "+ COALESCE(c.hearing, 0) + COALESCE(c.after, 0))"
)
_DEAREST_SQL: Final = (
    f"WITH {_CALLS_SQL}{_SPLIT_SQL}"
    f"SELECT d.dialled_id, d.ended_at, d.kind, d.minutes, {_WHOLE_SQL} "
    "FROM dialled d JOIN costed c USING (dialled_id) "
    "WHERE d.minutes > 0 AND (CAST(:kind AS text) IS NULL OR d.kind = :kind) "
    f"ORDER BY {_WHOLE_SQL} / d.minutes DESC, d.ended_at DESC LIMIT :limit"
)


@dataclass(frozen=True, slots=True)
class Costs:
    """What some calls cost. Rupees, with the characters and tokens the money bought."""

    calls: int = 0
    minutes: Decimal = _ZERO
    voice_inr: Decimal = _ZERO
    voice_kchars: Decimal = _ZERO
    service_inr: Decimal = _ZERO
    thinking_inr: Decimal = _ZERO
    thinking_ktok: Decimal = _ZERO
    hearing_inr: Decimal = _ZERO
    after_inr: Decimal = _ZERO
    #: Calls with a part nobody had a price for, so counted for less than they cost.
    unpriced: int = 0

    def __add__(self, other: Costs) -> Costs:
        return Costs(*(a + b for a, b in zip(astuple(self), astuple(other), strict=True)))

    def inr(self, part: Part) -> Decimal:
        return {
            "voice": self.voice_inr,
            "service": self.service_inr,
            "thinking": self.thinking_inr,
            "hearing": self.hearing_inr,
            "after": self.after_inr,
        }[part]

    @property
    def total_inr(self) -> Decimal:
        return sum((self.inr(part) for part in PARTS), _ZERO)

    def per_min(self, part: Part | None = None) -> Decimal | None:
        """Rupees for each minute sold, of one part or of all; None where no minute was."""
        if self.minutes <= 0:
            return None
        whole = self.total_inr if part is None else self.inr(part)
        return whole / self.minutes

    def bought(self, part: Part) -> Decimal | None:
        """How much of what a part is charged by was used; None for a part charged by the minute."""
        return {"voice": self.voice_kchars, "thinking": self.thinking_ktok}.get(part)


_COLUMNS: Final = tuple(f.name for f in fields(Costs))


def _costs(row: Sequence[Any]) -> Costs:
    """A row whose columns are `Costs`' own, in its order."""
    calls, *amounts, unpriced = row
    minutes, voice, kchars, service, thinking, ktok, hearing, after = map(_whole, amounts)
    return Costs(
        calls=int(calls),
        minutes=minutes,
        voice_inr=voice,
        voice_kchars=kchars,
        service_inr=service,
        thinking_inr=thinking,
        thinking_ktok=ktok,
        hearing_inr=hearing,
        after_inr=after,
        unpriced=int(unpriced),
    )


DayCosts = dict[tuple[date, str], Costs]


def _whole(value: object) -> Decimal:
    return Decimal(str(value or 0))


async def tenant_day_costs(
    session: AsyncSession, *, tenant_id: UUID, since: datetime, until: datetime
) -> DayCosts:
    """One account's days, read in its own session."""
    window = {"tid": tenant_id, "since": since, "until": until}
    days: DayCosts = {}
    for row in (await session.execute(text(_DAYS_SQL), window)).all():
        days[row[0], str(row[1])] = _costs(row[2:])
    for day, rent in (await session.execute(text(_RENT_SQL), window)).all():
        days[day, "fixed"] = Costs(service_inr=_whole(rent))
    return days


def add_days(into: DayCosts, more: Mapping[tuple[date, str], Costs]) -> None:
    for key, costs in more.items():
        into[key] = into.get(key, Costs()) + costs


async def replace_days(session: AsyncSession, days: DayCosts, *, since: date) -> None:
    """Put `days` in place of everything held from `since` on, in the caller's transaction."""
    await session.execute(
        text("DELETE FROM platform_call_costs WHERE day >= :since"), {"since": since}
    )
    for (day, kind), costs in sorted(days.items()):
        await session.execute(
            text(
                "INSERT INTO platform_call_costs (day, kind, calls, minutes, voice_inr, "
                "voice_kchars, service_inr, thinking_inr, thinking_ktok, hearing_inr, after_inr, "
                "unpriced, computed_at) VALUES (:day, :kind, :calls, :minutes, :voice_inr, "
                ":voice_kchars, :service_inr, :thinking_inr, :thinking_ktok, :hearing_inr, "
                ":after_inr, :unpriced, now())"
            ),
            {"day": day, "kind": kind, **dict(zip(_COLUMNS, astuple(costs), strict=True))},
        )


async def held_days(session: AsyncSession, *, since: date) -> tuple[DayCosts, datetime | None]:
    """The days held from `since` on, and when they were last added up."""
    rows = (
        await session.execute(
            text(
                "SELECT day, kind, calls, minutes, voice_inr, voice_kchars, service_inr, "
                "thinking_inr, thinking_ktok, hearing_inr, after_inr, unpriced "
                "FROM platform_call_costs WHERE day >= :since"
            ),
            {"since": since},
        )
    ).all()
    made = await session.scalar(text("SELECT max(computed_at) FROM platform_call_costs"))
    return {(row[0], str(row[1])): _costs(row[2:]) for row in rows}, made


def between(days: DayCosts, first: date, last: date) -> dict[str, Costs]:
    """The sums of `first` to `last`, both counted, by kind, with `all` over the two voices."""
    sums = {kind: Costs() for kind in (*CALL_KINDS, "fixed")}
    for (day, kind), costs in days.items():
        if first <= day <= last:
            sums[kind] += costs
    sums["all"] = sums["clear"] + sums["studio"]
    return sums


# --- one stretch of days beside another ----------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Change:
    """One figure of a minute now and before. None where one of the two has no minutes."""

    now: Decimal | None
    before: Decimal | None
    pct: Decimal | None
    because: Because | None

    @property
    def same(self) -> bool:
        """So close that it is said as no change. Not said of a figure with nothing beside it."""
        return self.pct is not None and _same(self.pct)


def _pct(now: Decimal | None, before: Decimal | None) -> Decimal | None:
    if now is None or before is None or before == 0:
        return None
    return ((now - before) / before * 100).quantize(_PCT_Q, rounding=ROUNDING)


def _same(pct: Decimal | None) -> bool:
    return pct is None or abs(pct) < SAME_PCT


def part_change(now: Costs, before: Costs, part: Part) -> Change:
    """One part of a minute, and whether its price moved or a minute took more of it."""
    a, b = now.per_min(part), before.per_min(part)
    pct = _pct(a, b)
    because: Because | None = None
    used, had = now.bought(part), before.bought(part)
    if not _same(pct) and a is not None and b is not None and used and had:
        rate_now, rate_before = now.inr(part) / used, before.inr(part) / had
        more = (used / now.minutes - had / before.minutes) * rate_before
        dearer = (rate_now - rate_before) * used / now.minutes
        # Of the two that make up the move, the one that pushed further the way it went.
        because = "price" if (dearer - more) * (a - b) > 0 else "use"
    return Change(a, b, pct, because)


def _by_mix(now: Mapping[str, Costs], before: Mapping[str, Costs]) -> bool:
    """Is most of the move that more, or fewer, minutes were on Studio? Each voice is taken at what
    it cost before, so only the share of the two is left to differ."""
    a, b = now["all"].per_min(), before["all"].per_min()
    if a is None or b is None or a == b:
        return False
    was = _ZERO
    for kind in CALL_KINDS:
        cost = before[kind].per_min()
        if now[kind].minutes and cost is None:
            return False
        was += now[kind].minutes / now["all"].minutes * (cost or _ZERO)
    return (was - b) / (a - b) > Decimal("0.5")


@dataclass(frozen=True, slots=True)
class MinuteChange:
    """A whole minute beside another, with every part, and the part that moved it most."""

    total: Change
    parts: dict[Part, Change]
    moved: Part | None


def minute_change(now: Mapping[str, Costs], before: Mapping[str, Costs], kind: str) -> MinuteChange:
    here, there = now[kind], before[kind]
    parts = {part: part_change(here, there, part) for part in PARTS}
    a, b = here.per_min(), there.per_min()
    pct = _pct(a, b)
    if _same(pct) or a is None or b is None:
        return MinuteChange(Change(a, b, pct, None), parts, None)
    way = 1 if a > b else -1
    moved = max(PARTS, key=lambda p: ((parts[p].now or _ZERO) - (parts[p].before or _ZERO)) * way)
    if kind == "all" and _by_mix(now, before):
        return MinuteChange(Change(a, b, pct, "mix"), parts, None)
    return MinuteChange(Change(a, b, pct, parts[moved].because), parts, moved)


# --- the weeks and months a screen shows ---------------------------------------------------------

Unit = Literal["week", "month"]
PERIODS_SHOWN: Final = 12
#: A week is judged beside the four before it together, because one quiet week is a poor measure of
#: the next; a month beside the month before it.
WEEKS_BEFORE: Final = 4


@dataclass(frozen=True, slots=True)
class Span:
    first: date
    last: date


def _month_start(day: date, back: int) -> date:
    months = day.year * 12 + day.month - 1 - back
    return date(months // 12, months % 12 + 1, 1)


def spans(unit: Unit, *, today: date) -> list[tuple[Span, Span]]:
    """The last `PERIODS_SHOWN` weeks (from Monday) or months, oldest first, each with the days it
    is judged beside. The last one is still running."""
    found: list[tuple[Span, Span]] = []
    for back in range(PERIODS_SHOWN - 1, -1, -1):
        if unit == "week":
            first = today - timedelta(days=today.weekday() + 7 * back)
            before = Span(first - timedelta(days=7 * WEEKS_BEFORE), first - timedelta(days=1))
            last = first + timedelta(days=6)
        else:
            first = _month_start(today, back)
            before = Span(_month_start(first, 1), first - timedelta(days=1))
            last = _month_start(first, -1) - timedelta(days=1)
        found.append((Span(first, last), before))
    return found


# --- is a minute dearer than usual now ------------------------------------------------------------

RECENT_DAYS: Final = 7
USUAL_DAYS: Final = 28


@dataclass(frozen=True, slots=True)
class Rise:
    """A minute, or one part of it, that costs more than usual on a voice."""

    kind: CallKind
    part: Part | None
    change: Change
    first: date
    last: date

    @property
    def pct(self) -> Decimal:
        return self.change.pct or _ZERO


def recent_and_usual(today: date) -> tuple[Span, Span]:
    """The last seven whole days, and the four weeks before them."""
    last = today - timedelta(days=1)
    first = last - timedelta(days=RECENT_DAYS - 1)
    return Span(first, last), Span(first - timedelta(days=USUAL_DAYS), first - timedelta(days=1))


def rises(days: DayCosts, *, today: date, over_pct: Decimal, min_minutes: Decimal) -> list[Rise]:
    """What costs more than usual, the biggest addition to a minute first.

    Each voice by itself, so more calls on the dearer one is no alarm. A voice with too few minutes
    on either side is not judged: one odd call would decide it. A part counts when it alone added
    more than `over_pct` of the whole minute, because a small part can double and cost nothing.
    """
    recent, usual = recent_and_usual(today)
    now, before = between(days, recent.first, recent.last), between(days, usual.first, usual.last)
    found: list[tuple[Decimal, Rise]] = []
    for kind in CALL_KINDS:
        if min(now[kind].minutes, before[kind].minutes) < max(min_minutes, Decimal("0.5")):
            continue
        change = minute_change(now, before, kind)
        a, b = change.total.now or _ZERO, change.total.before or _ZERO
        if change.total.pct is not None and change.total.pct > over_pct:
            found.append((a - b, Rise(kind, None, change.total, recent.first, recent.last)))
        for part, moved in change.parts.items():
            added = (moved.now or _ZERO) - (moved.before or _ZERO)
            if moved.pct is not None and moved.pct > over_pct and added * 100 > over_pct * b:
                found.append((added, Rise(kind, part, moved, recent.first, recent.last)))
    return [rise for _, rise in sorted(found, key=lambda held: held[0], reverse=True)]


# --- the calls behind a figure -------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class DearCall:
    call_id: UUID
    ended_at: datetime
    kind: str
    minutes: Decimal
    inr: Decimal

    @property
    def per_min(self) -> Decimal:
        return self.inr / self.minutes


async def dearest_calls(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    since: datetime,
    until: datetime,
    kind: CallKind | None,
    limit: int,
) -> list[DearCall]:
    """One account's calls that cost most for each minute, read in its own session."""
    rows = await session.execute(
        text(_DEAREST_SQL),
        {"tid": tenant_id, "since": since, "until": until, "kind": kind, "limit": limit},
    )
    return [DearCall(row[0], row[1], str(row[2]), _whole(row[3]), _whole(row[4])) for row in rows]


def day_start(day: date) -> datetime:
    return datetime.combine(day, time(), tzinfo=IST).astimezone(UTC)


def ist_today(now: datetime) -> date:
    return now.astimezone(IST).date()


def money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(MONEY_Q, rounding=ROUNDING))


def said_minutes(minutes: Decimal) -> str:
    return fixed_point(minutes.quantize(MONEY_Q, rounding=ROUNDING).normalize())
