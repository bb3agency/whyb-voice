"""What is left at each outside service, by the truest way there is (D-1168).

READ from the service where it tells: Plivo (`ops/carrier_balance`), Bolna's wallet, our domain's
last day (the registry's public record), and the emails Resend counts.

ESTIMATED where it does not, from the last balance or top-up somebody typed, less what our own
ledgers say we spent since. Google says "you can only manage your Prepay credit balance in AI
Studio" (aistudio.google.com/docs/billing), Sarvam shows Credits Left on a page only
(docs.sarvam.ai/api/platform/billing), and Cartesia's usage read needs an admin key we do not hold
(docs.cartesia.ai/api-reference/usage/credits), all read 20 Dec 2026. An estimate never says that a
service has run out: only the service can.

TYPED for what has a date. And NOT KNOWN for everything else, which is never shown as fine.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal
from typing import Any, Final, Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

from apps.api.billing.display import display_count, exact_inr
from apps.api.billing.engine_minutes import client_voice_tier
from apps.api.billing.number_rental import add_months
from apps.api.billing.own_stack_costs import (
    SARVAM_HEARING_INR_PER_MIN,
    SARVAM_SPEECH_INR_PER_KCHAR,
)
from apps.api.billing.rates import PREMIUM_VOICE_TIER
from apps.api.billing.tts_speaking_rate import fleet_speaking_rate
from apps.api.core.fx import usd_inr_rate_now
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.core.transport import RESEND_API
from apps.api.db.session import admin_session, enter_tenant, untenanted_session
from apps.api.engine import cartesia_voices
from apps.api.ops.balance_models import OutsideServiceEntry, OutsideServiceState
from apps.api.ops.balance_registry import KnownBy, Service
from apps.api.ops.carrier_balance import kept_balance
from apps.api.ops.service_changes import Judged, State

log = get_logger(__name__)

#: The pace is the last week's, so a quiet Sunday does not promise a month.
PACE_DAYS: Final = 7
#: A reading kept by another watch counts this long.
_READ_LASTS: Final = timedelta(hours=1)
#: How much better than a level a figure must be before that level is left again.
_CLEARLY: Final = Decimal("1.1")
_TENTH: Final = Decimal("0.1")
_PAISA: Final = Decimal("0.01")
_HUNDRED: Final = Decimal(100)


@dataclass(frozen=True, slots=True)
class Levels:
    low_inr: Decimal
    very_low_inr: Decimal
    low_days: int
    very_low_days: int
    #: Set for this service, and not the console's for all.
    own: bool = False

    def stricter(self) -> Levels:
        return Levels(
            self.low_inr * _CLEARLY,
            self.very_low_inr * _CLEARLY,
            self.low_days and self.low_days + 1,
            self.very_low_days and self.very_low_days + 1,
            self.own,
        )


@dataclass(frozen=True, slots=True)
class Allowance:
    used: Decimal
    limit: Decimal
    resets_on: date | None


@dataclass(frozen=True, slots=True)
class Left:
    """What is known of one service now, before it is judged."""

    known_by: KnownBy = "nothing"
    left_inr: Decimal | None = None
    allowance: Allowance | None = None
    #: A date service's last day.
    until: date | None = None
    #: Rupees a day, or units of the allowance.
    pace: Decimal | None = None
    as_of: datetime | None = None
    #: The company bills afterwards, so nothing left stops nothing.
    billed_after: bool = False
    #: What to say of a service that says it serves us and has no figure, or that renews by itself.
    says: str | None = None
    #: It told us itself that it has stopped serving us.
    stopped: bool = False
    #: It was asked and gave no usable answer.
    failed: bool = False


NOT_KNOWN: Final = Left()


def levels_for(service: Service, held: OutsideServiceState | None) -> Levels:
    cfg = get_settings()
    low, very_low = Decimal(cfg.balance_low_inr), Decimal(cfg.balance_very_low_inr)
    if service.key == "plivo":
        low, very_low = Decimal(cfg.plivo_balance_warning), Decimal(cfg.plivo_balance_critical)
    elif service.key == "bolna":
        low = Decimal(cfg.bolna_low_wallet_usd) * usd_inr_rate_now().rate
        very_low = low / 4
    own = [] if held is None else [held.low_inr, held.very_low_inr]
    days = [] if held is None else [held.low_days, held.very_low_days]
    return Levels(
        low if not own or own[0] is None else own[0],
        very_low if not own or own[1] is None else own[1],
        cfg.balance_low_days if not days or days[0] is None else days[0],
        cfg.balance_very_low_days if not days or days[1] is None else days[1],
        own=any(level is not None for level in (*own, *days)),
    )


# --- judging --------------------------------------------------------------------------------


def _grade(left: Decimal | None, days: Decimal | None, levels: Levels) -> State:
    def under(amount: Decimal, most_days: int) -> bool:
        return (left is not None and bool(amount) and left < amount) or (
            days is not None and bool(most_days) and days < most_days
        )

    if under(levels.very_low_inr, levels.very_low_days):
        return "very_low"
    return "low" if under(levels.low_inr, levels.low_days) else "fine"


_RANK: Final[dict[str, int]] = {"fine": 0, "low": 1, "very_low": 2}


def _settled(before: str, grade: Callable[[Levels], State], levels: Levels) -> State:
    """A figure that hovers at a level must not be told of again and again: it leaves a level only
    once it is clearly past it."""
    now = grade(levels)
    if _RANK.get(before, 0) > _RANK[now]:
        strict = grade(levels.stricter())
        return strict if _RANK[strict] <= _RANK[before] else now
    return now


def _days(left: Decimal, pace: Decimal | None) -> Decimal | None:
    if pace is None or pace <= 0:
        return None
    return max(Decimal(0), left / pace).quantize(_TENTH, rounding=ROUND_DOWN)


def _money(left: Left, levels: Levels, before: str) -> Judged:
    assert left.left_inr is not None
    held = left.left_inr
    days = _days(held, left.pace)
    text_ = exact_inr(held.quantize(_PAISA, rounding=ROUND_HALF_UP))
    if left.known_by == "estimate":
        whole = max(Decimal(0), held).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        text_ = f"About {exact_inr(whole)}"
    state: State
    if left.known_by == "read" and held <= 0 and not left.billed_after:
        return Judged("out", "credit", held, text_, left.pace, Decimal(0), left.as_of)
    if held <= 0 and not left.billed_after:
        state = "very_low"
    else:
        state = _settled(before, lambda use: _grade(held, days, use), levels)
    return Judged(state, None, held, text_, left.pace, days, left.as_of)


def _counted(left: Left, levels: Levels, before: str, unit: str, today: date) -> Judged:
    allowance = left.allowance
    assert allowance is not None
    cfg = get_settings()
    rest = max(Decimal(0), allowance.limit - allowance.used)
    share = rest / allowance.limit * _HUNDRED if allowance.limit else Decimal(0)
    days = _days(rest, left.pace)
    until_reset = None if allowance.resets_on is None else (allowance.resets_on - today).days
    if days is not None and until_reset is not None and days >= until_reset:
        # It is filled again before it can run out at this pace.
        days = None
    about = "About " if left.known_by == "estimate" else ""
    limit = display_count(round(allowance.limit))
    text_ = f"{about}{display_count(round(rest))} of {limit} {unit} left"
    if left.known_by == "read" and rest <= 0:
        return Judged("out", "figure", None, text_, None, Decimal(0), left.as_of)

    def grade(use: Levels) -> State:
        wider = _CLEARLY if use is not levels else Decimal(1)
        by_share = Levels(
            cfg.balance_low_share_pct * wider,
            cfg.balance_very_low_share_pct * wider,
            use.low_days,
            use.very_low_days,
        )
        return _grade(share, days, by_share)

    return Judged(_settled(before, grade, levels), None, None, text_, None, days, left.as_of)


def _day(day: date) -> str:
    return f"{day.day} {day:%b %Y}"


def _dated(left: Left, levels: Levels, today: date) -> Judged:
    assert left.until is not None
    days = Decimal((left.until - today).days)
    said = left.says or f"Until {_day(left.until)}"
    if days < 0:
        return Judged("out", "date_passed", None, said, None, Decimal(0), left.as_of)
    return Judged(
        _grade(None, days, levels),
        None,
        left_text=said,
        days_left=days,
        as_of=left.as_of,
    )


def judge(service: Service, left: Left, levels: Levels, *, before: str, now: datetime) -> Judged:
    allowance = left.allowance
    known = {
        "known_by": left.known_by,
        "allowance": None
        if allowance is None
        else {
            "used": f"{allowance.used:.0f}",
            "limit": f"{allowance.limit:.0f}",
            "resets_on": allowance.resets_on and allowance.resets_on.isoformat(),
        },
        "date": left.until and left.until.isoformat(),
    }
    return replace(_judged(service, left, levels, before=before, now=now), known=known)


def _rupees_a_day(service: Service, left: Left) -> Decimal | None:
    return left.pace if service.kind == "money" else None


def _judged(service: Service, left: Left, levels: Levels, *, before: str, now: datetime) -> Judged:
    today = now.astimezone(IST).date()
    if left.stopped:
        return Judged("out", "credit", left_text=left.says, as_of=left.as_of)
    if left.left_inr is not None:
        return _money(left, levels, before)
    if left.allowance is not None:
        return _counted(left, levels, before, service.unit or "", today)
    if left.until is not None:
        return _dated(left, levels, today)
    if left.says is not None:
        return Judged("fine", left_text=left.says, as_of=left.as_of)
    return Judged("not_known", pace_inr_per_day=_rupees_a_day(service, left), as_of=left.as_of)


# --- what our own ledgers say ---------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Spent:
    """What one account's calls and assists took of each service since an instant."""

    gemini_inr: Decimal = Decimal(0)
    brave_inr: Decimal = Decimal(0)
    cartesia_chars: Decimal = Decimal(0)
    #: Heard by Sarvam: the minutes of every call, less what another company heard.
    minutes: Decimal = Decimal(0)
    clear_minutes: Decimal = Decimal(0)
    #: What Sarvam spoke beyond `clear_minutes`, below 0 where another company's voice did.
    sarvam_kchars: Decimal = Decimal(0)
    sarvam_inr: Decimal = Decimal(0)

    def __add__(self, other: Spent) -> Spent:
        return Spent(*(getattr(self, name) + getattr(other, name) for name in self.__slots__))


#: One pass over an account's rows. `unit_cost_paid` is our cost for one unit of `qty`. A
#: `late_report` row (`workers/pipeline._meter_what_came_late`) names its unit and, as
#: "part:company:model", who was paid; "call" is the call's own model and voice.
_USAGE: Final = text(
    "SELECT CASE WHEN meta->>'paid_for' = 'call' THEN meta->>'unit' ELSE unit_type END "
    "AS unit_type, "
    "coalesce(meta->>'backup_model', meta->>'model', meta->>'llm_model', meta->>'own_model', "
    "split_part(meta->>'paid_for', ':', 3), '') AS model, "
    "coalesce(meta->>'engine_rate_key', '') AS rate_key, "
    "coalesce(meta->>'engine', '') AS engine, "
    "coalesce(meta->>'backup_component', split_part(meta->>'paid_for', ':', 1), '') AS part, "
    "coalesce(meta->>'backup_provider', split_part(meta->>'paid_for', ':', 2), '') = 'sarvam' "
    "AS by_sarvam, "
    "coalesce(sum(qty), 0) AS qty, coalesce(sum(qty * unit_cost_paid), 0) AS inr, "
    "coalesce(sum(qty * unit_cost_paid) FILTER (WHERE meta->>'kind' = 'web'), 0) AS web_inr "
    "FROM usage_events WHERE occurred_at >= :since AND occurred_at < :until "
    "AND (meta->>'kind' IN ('backup_provider', 'late_report') OR unit_type IN ("
    "'llm_ktok_in', 'llm_ktok_out', 'llm_10ktok_cached_in', "
    "'ai_assist_ktok_in', 'ai_assist_ktok_out', 'ai_assist_10ktok_cached_in', 'ai_stt_min', "
    "'tts_kchars', 'platform_min', 'public_lookup')) GROUP BY 1, 2, 3, 4, 5, 6"
)
_OURS: Final = text(
    "SELECT coalesce(meta->>'model', '') AS model, coalesce(sum(qty * unit_cost_paid), 0) AS inr "
    "FROM platform_ai_usage WHERE occurred_at >= :since AND occurred_at < :until GROUP BY 1"
)


def _is_clear(row: Any) -> bool:
    tier = client_voice_tier(row.engine, row.rate_key)
    return tier is not None and tier != PREMIUM_VOICE_TIER


def _spent_of(rows: Sequence[Any]) -> Spent:
    total = Spent()
    for row in rows:
        inr, qty = Decimal(row.inr), Decimal(row.qty)
        if row.unit_type == "tts_kchars":
            total += Spent(cartesia_chars=qty * 1000)
        elif row.part == "hearing":
            total += Spent(minutes=Decimal(0) if row.by_sarvam else -qty)
        elif row.part == "voice":
            # A Clear minute already holds Sarvam's voice, and a Studio one never does.
            if _is_clear(row) != row.by_sarvam:
                total += Spent(sarvam_kchars=qty if row.by_sarvam else -qty)
        elif row.unit_type == "platform_min":
            clear = _is_clear(row)
            total += Spent(minutes=qty, clear_minutes=qty if clear else Decimal(0))
        elif row.unit_type == "public_lookup":
            total += Spent(brave_inr=Decimal(row.web_inr))
        elif row.unit_type == "ai_stt_min" or row.model.startswith("sarvam"):
            total += Spent(sarvam_inr=inr)
        elif row.model.startswith("gemini"):
            total += Spent(gemini_inr=inr)
    return total


async def spent(since: datetime, until: datetime) -> Spent:
    """Over every account, deleted ones too: what they used was paid for."""
    span = {"since": since, "until": until}
    async with admin_session() as session:
        tenants: list[UUID] = list(
            (await session.execute(text("SELECT id FROM organizations ORDER BY id"))).scalars()
        )
    total = Spent()
    async with untenanted_session() as session:
        for tenant_id in tenants:
            await enter_tenant(session, tenant_id)
            total += _spent_of((await session.execute(_USAGE, span)).all())
    async with untenanted_session() as session:
        for row in (await session.execute(_OURS, span)).all():
            if row.model.startswith("gemini"):
                total += Spent(gemini_inr=Decimal(row.inr))
    return total


def _taken(service: Service, used: Spent, chars_per_minute: Decimal) -> Decimal:
    """What `used` took out of one service: rupees with its tax, or units of its allowance."""
    if service.key == "gemini":
        taken = used.gemini_inr
    elif service.key == "brave":
        taken = used.brave_inr
    elif service.key == "cartesia":
        # "~1 credit per character" (docs.cartesia.ai/pricing, read 20 Dec 2026).
        return used.cartesia_chars
    else:
        # Sarvam's published prices: the minute we attest holds the phone line too.
        spoken = used.clear_minutes * chars_per_minute / 1000 + used.sarvam_kchars
        taken = (
            max(Decimal(0), used.minutes) * SARVAM_HEARING_INR_PER_MIN
            + max(Decimal(0), spoken) * max(SARVAM_SPEECH_INR_PER_KCHAR.values())
            + used.sarvam_inr
        )
    return taken * (1 + service.tax_pct / _HUNDRED)


# --- what was typed -------------------------------------------------------------------------


async def entries_of(session: AsyncSession, key: str) -> list[OutsideServiceEntry]:
    """Oldest first."""
    return list(
        (
            await session.execute(
                select(OutsideServiceEntry)
                .where(OutsideServiceEntry.service_key == key)
                .order_by(OutsideServiceEntry.at, OutsideServiceEntry.id)
            )
        ).scalars()
    )


@dataclass(frozen=True, slots=True)
class Start:
    """Where an estimate begins: what was there, and when."""

    amount: Decimal
    at: datetime


def start_of(entries: Sequence[OutsideServiceEntry]) -> Start | None:
    """The last balance typed and every top-up after it; with no balance, the first top-up, whose
    own credit is then all we can know of."""
    balances = [entry for entry in entries if entry.kind == "balance"]
    top_ups = [entry for entry in entries if entry.kind == "top_up"]
    if balances:
        start = balances[-1]
        # Typed on one day, the balance on their page already holds that day's top-up.
        later = [entry for entry in top_ups if entry.at > start.at]
    elif top_ups:
        start, later = top_ups[0], top_ups[1:]
    else:
        return None
    return Start(
        sum((entry.amount_inr or Decimal(0) for entry in (start, *later)), Decimal(0)), start.at
    )


def _period(entry: OutsideServiceEntry, today: date) -> tuple[datetime, Decimal, date | None]:
    """Since when an allowance is counted, what was used by then, and when it is filled again."""
    resets, since, used = entry.on_date, entry.at, entry.used or Decimal(0)
    months = 0
    while entry.on_date is not None and resets is not None and resets <= today:
        months += 1
        since = datetime(resets.year, resets.month, resets.day, tzinfo=IST)
        # Counted from the day typed: from month to month, the 31st would stay at the 28th
        # after February.
        used, resets = Decimal(0), add_months(entry.on_date, months)
    return since, used, resets


def _filled_on(entry: OutsideServiceEntry, since: datetime, resets: date | None) -> date:
    """The day the plan was last filled, for a company asked for whole days: the one `_period`
    counts from, or the month before the next where that day is only when we typed it."""
    if since != entry.at:
        return since.astimezone(IST).date()
    return add_months(resets, -1) if resets is not None else since.astimezone(UTC).date()


async def _estimated(
    service: Service, entries: Sequence[OutsideServiceEntry], now: datetime
) -> Left:
    async with untenanted_session() as session:
        chars = (await fleet_speaking_rate(session)).basis().chars_per_call_minute
    week = _taken(service, await spent(now - timedelta(days=PACE_DAYS), now), chars)
    pace = week / PACE_DAYS
    typed = [entry for entry in entries if entry.kind == "allowance"]
    if service.kind == "allowance":
        if not typed or not typed[-1].allowed:
            return Left(pace=pace)
        since, used, resets = _period(typed[-1], now.astimezone(IST).date())
        counted = await _cartesia_counts(_filled_on(typed[-1], since, resets), now)
        if counted is None:
            used += _taken(service, await spent(since, now), chars)
        else:
            used = counted
        return Left(
            "estimate" if counted is None else "read",
            allowance=Allowance(used, typed[-1].allowed, resets),
            pace=pace,
            as_of=now,
        )
    start = start_of(entries)
    if start is None:
        return Left(pace=pace)
    left = start.amount - _taken(service, await spent(start.at, now), chars)
    return Left("estimate", left_inr=left, pace=pace, as_of=now)


# --- what they tell us ----------------------------------------------------------------------


async def _plivo(now: datetime) -> Left:
    held = await kept_balance()
    if held is None or held.read_at is None:
        return NOT_KNOWN
    read_at, rupees = datetime.fromtimestamp(held.read_at, tz=UTC), held.rupees()
    if rupees is None or now - read_at > _READ_LASTS:
        return Left(as_of=read_at)
    return Left(
        "read", left_inr=rupees, as_of=read_at, billed_after=held.billing_mode == "postpaid"
    )


async def _bolna(now: datetime) -> Left:
    from apps.api.engine.own_stack import read_bolna_account

    read = await read_bolna_account({})
    if read is None or read[0] is None:
        return NOT_KNOWN
    return Left("read", left_inr=read[0] * usd_inr_rate_now().rate, as_of=now)


async def _cartesia_counts(start: date, now: datetime) -> Decimal | None:
    """The credits Cartesia itself counted since `start`, when the plan was last filled, in whole
    UTC days (GET /usage/credits, docs.cartesia.ai/api-reference/usage/credits, read 20 Dec
    2026). None without an admin key, or where it does not answer: our own count then stands
    in."""
    key = (get_settings().cartesia_admin_api_key or "").strip()
    if not key:
        return None
    try:
        answered = await _get(
            f"{cartesia_voices.BASE_URL}/usage/credits"
            f"?start_ts={start.isoformat()}T00:00:00Z&end_ts={now:%Y-%m-%dT%H:%M:%SZ}",
            {
                "Authorization": f"Bearer {key}",
                "Cartesia-Version": cartesia_voices.API_VERSION,
            },
        )
        answered.raise_for_status()
        buckets = answered.json()["data"]
        return sum((Decimal(int(bucket["credits"])) for bucket in buckets), Decimal(0))
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        log.warning("balance_not_read", extra={"service": "cartesia", "error": type(exc).__name__})
        return None


_HOSTINGER: Final = "https://developers.hostinger.com/api/billing/v1/subscriptions"
#: Subscriptions that hold nothing of ours any more, or not yet.
_OVER: Final = frozenset({"cancelled", "transferred", "future"})
#: A charge this long past its day has not gone through.
_CHARGE_LATE: Final = timedelta(days=1)


def _instant(said: Any) -> datetime | None:
    try:
        found = datetime.fromisoformat(str(said))
    except ValueError:
        return None
    return found if found.tzinfo is not None else found.replace(tzinfo=UTC)


async def _hostinger(now: datetime) -> Left:
    """Of everything bought at Hostinger, what ends or fails first (developers.hostinger.com,
    GET /api/billing/v1/subscriptions, read 20 Dec 2026). One that renews by itself is fine until
    its charge is late."""
    token = (get_settings().hostinger_api_token or "").strip()
    if not token:
        return NOT_KNOWN
    answered = await _get(_HOSTINGER, {"Authorization": f"Bearer {token}"})
    answered.raise_for_status()
    ending: list[tuple[date, str]] = []
    renewing: list[tuple[date, str]] = []
    for row in answered.json():
        if not isinstance(row, dict) or row.get("status") in _OVER:
            continue
        name = str(row.get("name") or "A plan")[:60]
        charged, ends = _instant(row.get("next_billing_at")), _instant(row.get("expires_at"))
        if row.get("is_auto_renewed") and charged is not None:
            day = charged.astimezone(IST).date()
            if now - charged > _CHARGE_LATE:
                ending.append((day, f"{name} was to renew on {_day(day)} and has not"))
            else:
                renewing.append((day, f"{name} renews by itself on {_day(day)}"))
        elif (last := ends or charged) is not None:
            day = last.astimezone(IST).date()
            ending.append((day, f"{name} ends on {_day(day)}"))
    if ending:
        until, says = min(ending)
        return Left("read", until=until, says=says, as_of=now)
    if renewing:
        return Left("read", says=min(renewing)[1], as_of=now)
    return NOT_KNOWN


async def _pipecat_cloud(now: datetime) -> Left:
    """Whether it serves us. What was spent there no request tells, and its webhook does
    (`service_told`)."""
    from apps.api.engine.pipecat_cloud import PipecatCloud, deployment

    cfg = get_settings()
    status = await PipecatCloud(cfg).get_service(deployment(cfg).agent)
    return Left("read", says="Running", as_of=now) if status.available else Left(as_of=now)


async def _whatsapp(now: datetime) -> Left:
    """Meta's own word on whether our number may send, and when our token stops
    (developers.facebook.com/docs/whatsapp/cloud-api/health-status, read 20 Dec 2026)."""
    from apps.api.whatsapp import graph

    cfg = get_settings()
    token, number = cfg.whatsapp_cloud_access_token, cfg.whatsapp_cloud_phone_number_id
    if not token or not number:
        return NOT_KNOWN
    health = await graph.may_send(phone_number_id=number, token=token)
    if health == "BLOCKED":
        return Left("read", stopped=True, says="Meta does not let it send", as_of=now)
    ends = None
    if cfg.meta_app_id and cfg.meta_app_secret:
        ends = (
            await graph.token_info(
                app_id=cfg.meta_app_id, app_secret=cfg.meta_app_secret, token=token
            )
        ).expires_at
    if ends is not None:
        day = ends.astimezone(IST).date()
        return Left("read", until=day, says=f"Its token stops on {_day(day)}", as_of=now)
    if health not in ("AVAILABLE", "LIMITED"):
        return Left(as_of=now)
    return Left("read", says="Able to send", as_of=now)


#: The registry of .com and .net answers for free, without a key.
_REGISTRIES: Final = {
    "com": "https://rdap.verisign.com/com/v1/domain/",
    "net": "https://rdap.verisign.com/net/v1/domain/",
}


async def _get(url: str, headers: dict[str, str] | None = None) -> httpx.Response:
    async with httpx.AsyncClient(timeout=8.0) as client:
        return await client.get(url, headers=headers or {})


async def _domain(now: datetime) -> Left:
    host = urlsplit(get_settings().webhook_base_url).hostname or ""
    name = ".".join(host.split(".")[-2:])
    registry = _REGISTRIES.get(name.rpartition(".")[2])
    if registry is None or "." not in name:
        return NOT_KNOWN
    answered = await _get(registry + name)
    answered.raise_for_status()
    for event in answered.json().get("events") or ():
        if event.get("eventAction") == "expiration":
            ends = datetime.fromisoformat(str(event["eventDate"]))
            return Left("read", until=ends.astimezone(IST).date(), as_of=now)
    return NOT_KNOWN


#: The free plan, which alone has a daily count (resend.com/docs/api-reference/rate-limit and
#: knowledge-base/account-quotas-and-limits, read 20 Dec 2026).
_RESEND_FREE_A_DAY: Final = Decimal(100)
_RESEND_FREE_A_MONTH: Final = Decimal(3000)


async def _resend(now: datetime, entries: Sequence[OutsideServiceEntry]) -> Left:
    """The counts come as headers on every answer, whatever was asked. What a paid plan allows is
    not among them, so that is typed."""
    key = (get_settings().resend_api_key or "").strip()
    answered = await _get(f"{RESEND_API}/domains", {"Authorization": f"Bearer {key}"})
    day = _number(answered.headers.get("x-resend-daily-quota"))
    month = _number(answered.headers.get("x-resend-monthly-quota"))
    typed = [entry for entry in entries if entry.kind == "allowance" and entry.allowed]
    today = now.astimezone(IST).date()
    first = add_months(today.replace(day=1), 1)
    limit = typed[-1].allowed if typed else (_RESEND_FREE_A_MONTH if day is not None else None)
    found: list[Allowance] = []
    if day is not None:
        # Their day is UTC's.
        found.append(Allowance(day, _RESEND_FREE_A_DAY, now.date() + timedelta(days=1)))
    if month is not None and limit:
        resets = _period(typed[-1], today)[2] if typed else first
        found.append(Allowance(month, limit, resets or first))
    if not found:
        return NOT_KNOWN
    nearest = min(found, key=lambda a: (a.limit - a.used) / a.limit)
    return Left("read", allowance=nearest, as_of=now)


def _number(said: str | None) -> Decimal | None:
    return Decimal(said) if said and said.strip().isdecimal() else None


_READ: Final[dict[str, Callable[[datetime], Awaitable[Left]]]] = {
    "plivo": _plivo,
    "bolna": _bolna,
    "domain": _domain,
    "server": _hostinger,
    "pipecat_cloud": _pipecat_cloud,
    "whatsapp": _whatsapp,
}


async def what_is_left(
    service: Service, entries: Sequence[OutsideServiceEntry], *, now: datetime
) -> Left:
    """Never raises: what cannot be read is not known."""
    try:
        if service.known_by == "estimate":
            return await _estimated(service, entries, now)
        found = NOT_KNOWN
        if service.key == "resend":
            found = await _resend(now, entries)
        elif (read := _READ.get(service.key)) is not None:
            found = await read(now)
    except Exception as exc:
        log.warning("balance_not_read", extra={"service": service.key, "error": type(exc).__name__})
        found = Left(failed=True)
    typed = _as_typed(entries, now)
    if found.known_by == "nothing":
        return replace(typed, failed=found.failed)
    if typed.until is not None and found.until is None and not found.stopped:
        # It serves us now and somebody typed when that ends: the day says more.
        return typed
    return found


def _as_typed(entries: Sequence[OutsideServiceEntry], now: datetime) -> Left:
    """What somebody typed, as it was typed: nothing of ours says what was spent since. A balance
    older than the pace's week is no longer a fact."""
    if not entries:
        return NOT_KNOWN
    last = entries[-1]
    if last.kind == "date" and last.on_date is not None:
        return Left("typed", until=last.on_date, as_of=last.created_at)
    start = start_of(entries)
    if start is None or now - max(e.at for e in entries) > timedelta(days=PACE_DAYS):
        return Left(as_of=last.created_at)
    return Left("typed", left_inr=start.amount, as_of=last.created_at)


HOW: Final[dict[KnownBy | Literal["typed_old"], str]] = {
    "read": "Read from the service itself.",
    "told": "The service sent us word of it.",
    "estimate": "Our estimate: what you last typed, less what our own records say we used since.",
    "typed": "What you typed. It does not change by itself.",
    "nothing": "Nobody has told us. Type what its page shows.",
    "typed_old": "What was typed is more than a week old. Type what its page shows now.",
}


def how(service: Service, left_known_by: KnownBy, *, typed: bool) -> str:
    if left_known_by == "estimate" and service.tax_pct:
        return f"{HOW['estimate']} Their {service.tax_pct}% tax is counted."
    if left_known_by == "nothing":
        if service.known_by == "read" and not service.can_type:
            return "It could not be read. It is tried again by itself."
        if typed and service.kind == "money" and service.known_by is None:
            return HOW["typed_old"]
        if service.type_what is not None:
            what = service.type_what[0].lower() + service.type_what[1:]
            return f"Nobody has told us. Type {what}"
    return HOW[left_known_by]


__all__ = [
    "Allowance",
    "Left",
    "Levels",
    "Spent",
    "entries_of",
    "how",
    "judge",
    "levels_for",
    "spent",
    "start_of",
    "what_is_left",
]
