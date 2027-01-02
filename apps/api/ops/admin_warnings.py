"""Who among our admins is warned that an outside service is running out, and how (D-1169).

The same admins and the same WhatsApp carry an urgent alarm while our email is away (D-1376,
`workers/alerts.whatsapp_unsent_pages`).

Each admin sets their own: email, WhatsApp, and the number WhatsApp goes to, proved with a
six-digit code sent to it. No row means email only (`balance_models.AdminWarningChannel`).

**Our own WhatsApp is ready when Meta says so, and nobody switches it on.** A send needs our
number connected and that message's template approved. Both are read from Meta and kept in Redis
for a few minutes (`own_whatsapp`), so the first warning after the approval goes out by itself.
`whatsapp_enabled` is not asked: that switch is for messages to clients' owners.

A direct developer who uses the API for their own business needs neither App Review nor Advanced
Access (developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/
app-review, read 20 Dec 2026).

Numbers are never logged and never answered in full (hard rule 6).
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.console_links import ADMIN_CONSOLE_BASE, CONSOLE_BASE
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.ingest.service import normalize_phone
from apps.api.whatsapp import graph
from apps.workers.whatsapp import (
    Destination,
    SendResult,
    SendStatus,
    WhatsAppMessage,
    get_whatsapp_transport,
)

log = get_logger(__name__)

TemplateKey = Literal[
    "service_low",
    "service_fine",
    "admin_code",
    "client_paid",
    "payment_received",
    "campaign_round",
    "system_alarm",
    "check_passed",
    "check_failed",
    "client_kyc_failed",
]
TEMPLATE_KEYS: Final[tuple[TemplateKey, ...]] = (
    "service_low",
    "service_fine",
    "admin_code",
    "client_paid",
    "payment_received",
    "campaign_round",
    "system_alarm",
    "check_passed",
    "check_failed",
    "client_kyc_failed",
)


# --- our own WhatsApp -----------------------------------------------------------------


@lru_cache(maxsize=1)
def templates() -> dict[str, Any]:
    """The messages as they are submitted to Meta."""
    path = Path(__file__).with_name("admin_whatsapp_templates.json")
    loaded: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return {key: loaded[key] for key in TEMPLATE_KEYS}


def template_name(key: TemplateKey) -> str:
    cfg = get_settings()
    return {
        "service_low": cfg.whatsapp_template_service_low,
        "service_fine": cfg.whatsapp_template_service_fine,
        "admin_code": cfg.whatsapp_template_admin_code,
        "client_paid": cfg.whatsapp_template_client_paid,
        "payment_received": cfg.whatsapp_template_payment_received,
        "campaign_round": cfg.whatsapp_template_campaign_round,
        "system_alarm": cfg.whatsapp_template_system_alarm,
        "check_passed": cfg.whatsapp_template_check_passed,
        "check_failed": cfg.whatsapp_template_check_failed,
        "client_kyc_failed": cfg.whatsapp_template_client_kyc_failed,
    }[key]


WhatsAppState = Literal["not_set_up", "number_waiting", "not_sent", "waiting", "refused", "ready"]

#: Meta's words for a template that will not be sent until somebody changes it.
REFUSED_WORDS: Final = frozenset({"REJECTED", "DISABLED", "PAUSED"})

_KEPT_KEY: Final = "whyb:whatsapp:own-readiness"
#: How long Meta's answer is believed: briefly while we wait for an approval, longer once ready.
_WAITING_TTL_S: Final = 300
_READY_TTL_S: Final = 3600


@dataclass(frozen=True, slots=True)
class OwnWhatsApp:
    """What Meta last said about our number and the messages."""

    #: Console settings still empty, by name.
    missing: tuple[str, ...] = ()
    number_connected: bool = False
    #: Meta's status word per template; None when Meta holds no such template.
    statuses: tuple[tuple[str, str | None], ...] = ()
    #: Meta could not be asked, so nothing below is known.
    unread: bool = False
    checked_at: float | None = None

    def status(self, key: TemplateKey) -> str | None:
        return dict(self.statuses).get(key)

    def can_send(self, key: TemplateKey) -> bool:
        return not self.missing and self.number_connected and self.status(key) == "APPROVED"

    @property
    def state(self) -> WhatsAppState:
        # The code message proves a client's own phone (`agents/phone_proof`), no admin's: while
        # Meta withholds it, the warnings themselves go.
        words = [self.status(key) for key in TEMPLATE_KEYS if key != "admin_code"]
        if self.missing:
            return "not_set_up"
        if any(word in REFUSED_WORDS for word in words):
            return "refused"
        if not self.unread and None in words:
            return "not_sent"
        if all(word == "APPROVED" for word in words):
            return "ready" if self.number_connected else "number_waiting"
        return "waiting"


def _missing() -> tuple[str, ...]:
    cfg = get_settings()
    needed = {
        "whatsapp_cloud_access_token": cfg.whatsapp_cloud_access_token,
        "whatsapp_cloud_phone_number_id": cfg.whatsapp_cloud_phone_number_id,
        "whatsapp_cloud_account_id": cfg.whatsapp_cloud_account_id,
    }
    found = [name for name, value in needed.items() if not (value or "").strip()]
    if (cfg.whatsapp_provider or "").strip().lower() != "meta_cloud_api":
        found.insert(0, "whatsapp_provider")
    return tuple(found)


def _developer_sink() -> bool:
    """Local development prints WhatsApp messages instead of sending them, so nothing waits."""
    cfg = get_settings()
    return cfg.app_env == "local" and (cfg.whatsapp_provider or "console").lower() == "console"


async def _ask_meta() -> OwnWhatsApp:
    cfg = get_settings()
    token = (cfg.whatsapp_cloud_access_token or "").strip()
    number = (cfg.whatsapp_cloud_phone_number_id or "").strip()
    account = (cfg.whatsapp_cloud_account_id or "").strip()
    try:
        info = await graph.phone_info(phone_number_id=number, token=token)
        held = {
            key: await graph.find_template(
                waba_id=account,
                token=token,
                name=template_name(key),
                language=cfg.whatsapp_template_locale,
            )
            for key in TEMPLATE_KEYS
        }
    except graph.GraphError:
        return OwnWhatsApp(unread=True, checked_at=time.time())
    return OwnWhatsApp(
        number_connected=info.status == "CONNECTED",
        statuses=tuple((key, (t.status or "PENDING") if t else None) for key, t in held.items()),
        checked_at=time.time(),
    )


async def own_whatsapp(*, fresh: bool = False) -> OwnWhatsApp:
    """Whether our own WhatsApp can send each message. `fresh` asks Meta now."""
    if _developer_sink():
        return OwnWhatsApp(
            number_connected=True, statuses=tuple((key, "APPROVED") for key in TEMPLATE_KEYS)
        )
    missing = _missing()
    if missing:
        return OwnWhatsApp(missing=missing)
    if not fresh:
        kept = await _kept()
        if kept is not None:
            return kept
    found = await _ask_meta()
    if not found.unread:
        await _keep(found)
    return found


async def _kept() -> OwnWhatsApp | None:
    try:
        raw = await get_redis().get(_KEPT_KEY)
        if raw is None:
            return None
        held = json.loads(raw)
        return OwnWhatsApp(
            number_connected=bool(held["number_connected"]),
            statuses=tuple((str(k), v) for k, v in held["statuses"].items()),
            checked_at=float(held["checked_at"]),
        )
    except Exception as exc:
        # Redis out, or a value an older release kept: ask Meta instead.
        log.warning("own_whatsapp_not_kept", extra={"error": type(exc).__name__})
        return None


async def _keep(found: OwnWhatsApp) -> None:
    value = json.dumps(
        {
            "number_connected": found.number_connected,
            "statuses": dict(found.statuses),
            "checked_at": found.checked_at,
        }
    )
    ttl = _READY_TTL_S if found.state == "ready" else _WAITING_TTL_S
    try:
        await get_redis().set(_KEPT_KEY, value, ex=ttl)
    except Exception as exc:
        log.warning("own_whatsapp_not_kept", extra={"error": type(exc).__name__})


async def forget_own_whatsapp() -> None:
    """Meta refused a message we thought it would take: ask again before the next one."""
    try:
        await get_redis().delete(_KEPT_KEY)
    except Exception as exc:
        log.warning("own_whatsapp_not_kept", extra={"error": type(exc).__name__})


async def submit_templates(actor: Principal, *, ip: str | None) -> OwnWhatsApp:
    """Send Meta the messages it does not hold yet. A second press sends nothing twice."""
    now = await own_whatsapp(fresh=True)
    if now.missing:
        raise ProblemError.business_rule(
            "own_whatsapp_not_set_up",
            "Our WhatsApp account is not set up yet.",
            remediation="Fill in the WhatsApp settings first.",
        )
    if now.unread:
        raise _meta_unreachable()
    cfg = get_settings()
    token = (cfg.whatsapp_cloud_access_token or "").strip()
    account = (cfg.whatsapp_cloud_account_id or "").strip()
    sent: list[str] = []
    refused: list[tuple[TemplateKey, graph.GraphError]] = []
    try:
        for key in TEMPLATE_KEYS:
            if now.status(key) is not None:
                continue
            try:
                await _submit(key, account=account, token=token)
            except graph.GraphError as exc:
                if not _is_refusal(exc):
                    raise _meta_unreachable() from exc
                # One message Meta will not take holds back none of the others.
                refused.append((key, exc))
                continue
            sent.append(key)
    finally:
        # What did reach Meta is recorded even when a later one was refused.
        if sent:
            async with untenanted_session() as session:
                await write_audit(
                    session,
                    action="admin_warnings.templates_submitted",
                    actor=actor,
                    object_type="whatsapp_template",
                    object_id="own",
                    ip=ip,
                    summary={"templates": sent},
                )
    # Asked before the refusal is raised, so the page shows what did go.
    held = await own_whatsapp(fresh=True)
    if refused:
        raise _templates_refused(refused, others=bool(sent))
    return held


async def _submit(key: TemplateKey, *, account: str, token: str) -> None:
    cfg = get_settings()
    draft = templates()[key]
    name, language = template_name(key), cfg.whatsapp_template_locale
    if draft["category"] == "AUTHENTICATION":
        await graph.create_code_template(
            waba_id=account,
            token=token,
            name=name,
            language=language,
            minutes=int(draft["minutes"]),
        )
        return
    console = CONSOLE_BASE if draft.get("to") == "client" else ADMIN_CONSOLE_BASE
    await graph.create_template(
        waba_id=account,
        token=token,
        name=name,
        language=language,
        category=str(draft["category"]),
        parts=graph.MessageParts(
            body=draft["body"],
            examples=tuple(draft["examples"]),
            header=draft["header"],
            footer=draft["footer"],
            button={
                "kind": "link",
                "text": draft["button"]["text"],
                "value": f"{console}{draft['button']['path']}",
            },
        ),
    )


def _is_refusal(exc: graph.GraphError) -> bool:
    """Meta read the message and said no, as against not answering."""
    return 400 <= exc.meta_status < 500 and exc.meta_status != 429


#: What each message is, as the Balances page calls it.
_CALLED: Final[dict[TemplateKey, str]] = {
    "service_low": "A service is running out",
    "service_fine": "A service is fine again",
    "admin_code": "The code for a client's phone",
    "client_paid": "A client has paid",
    "payment_received": "Payment received",
    "campaign_round": "Everyone called once",
    "system_alarm": "An urgent alarm",
    "check_passed": "A client's check passed",
    "check_failed": "A client's check did not pass",
    "client_kyc_failed": "A client's KYC needs you",
}


def _templates_refused(
    refused: list[tuple[TemplateKey, graph.GraphError]], *, others: bool
) -> ProblemError:
    """Meta's own reason, for the operator who can act on it: these words are ours, so what Meta
    quotes back holds nobody's details."""
    said = " ".join(
        f"{_CALLED[key]}: {(exc.user_message or 'no reason given').rstrip('.')}"
        + (f" (Meta code {exc.meta_code})." if exc.meta_code is not None else ".")
        for key, exc in refused
    )
    return ProblemError.business_rule(
        "own_whatsapp_templates_refused",
        f"Meta did not take {len(refused)} of the messages."
        f"{' The others were sent.' if others else ''} {said}",
        remediation="Fix what Meta names, then send again: only what it does not hold is sent.",
    )


def _meta_unreachable() -> ProblemError:
    return ProblemError(
        kind="dependency",
        code="own_whatsapp_unread",
        title="Meta did not answer",
        detail="We could not read our WhatsApp account at Meta.",
        remediation="Try again in a minute.",
    )


#: Whether an urgent alarm can reach an admin by WhatsApp while our email is away, or what stops it.
AlarmBackup = Literal[
    "ready",
    "no_number",
    "not_set_up",
    "unread",
    "number_waiting",
    "not_sent",
    "waiting",
    "refused",
]


def alarm_backup(own: OwnWhatsApp, *, numbers: int) -> AlarmBackup:
    """`numbers`: how many admins have WhatsApp on. What Meta still has to do comes first."""
    if own.missing:
        return "not_set_up"
    if own.unread:
        return "unread"
    word = own.status("system_alarm")
    if word is None:
        return "not_sent"
    if word in REFUSED_WORDS:
        return "refused"
    if word != "APPROVED":
        return "waiting"
    if not own.number_connected:
        return "number_waiting"
    return "ready" if numbers else "no_number"


# --- one admin's own settings ---------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Channels:
    """How one admin is warned."""

    admin_id: UUID
    email: str | None
    email_on: bool = True
    whatsapp_on: bool = False
    #: Never leaves the server whole: `masked`.
    number: str | None = None
    verified_at: datetime | None = None

    @property
    def masked(self) -> str | None:
        return f"{self.number[:3]} ••••• ••{self.number[-3:]}" if self.number else None

    @property
    def whatsapp_to(self) -> str | None:
        """The number to message, or None when they gave none or switched it off."""
        return self.number if self.whatsapp_on and self.verified_at is not None else None


_CHANNELS: Final = (
    "SELECT u.id, u.email, COALESCE(c.email_on, true), COALESCE(c.whatsapp_on, false), "
    "c.whatsapp_e164, c.whatsapp_verified_at "
    "FROM admin_users u LEFT JOIN admin_warning_channels c ON c.admin_user_id = u.id "
    "WHERE u.deactivated_at IS NULL "
)


def _channels(row: Any) -> Channels:
    return Channels(
        admin_id=UUID(str(row[0])),
        email=row[1],
        email_on=bool(row[2]),
        whatsapp_on=bool(row[3]),
        number=row[4],
        verified_at=row[5],
    )


async def everybody(session: AsyncSession) -> list[Channels]:
    """Every live admin account and how it is warned."""
    rows = await session.execute(text(_CHANNELS + "ORDER BY u.created_at, u.id"))
    return [_channels(row) for row in rows.all()]


async def mine(session: AsyncSession, admin_id: UUID) -> Channels:
    row = (await session.execute(text(_CHANNELS + "AND u.id = :id"), {"id": admin_id})).first()
    if row is None:
        raise ProblemError.unauthorized("Your session is not valid. Sign in again.")
    return _channels(row)


@dataclass(frozen=True, slots=True)
class LastTold:
    """The last warning sent to an admin one way, and whether it got there. `sent` means the
    carrier took it and has not yet said more."""

    at: datetime
    state: Literal["sending", "sent", "arrived", "failed"]


async def last_told(session: AsyncSession, admin_id: UUID) -> dict[str, LastTold]:
    rows = await session.execute(
        text(
            "SELECT DISTINCT ON (channel) channel, updated_at, CASE WHEN status = 'pending' "
            "THEN 'sending' WHEN status = 'sent' AND arrived_at IS NOT NULL THEN 'arrived' "
            "ELSE status END FROM outside_service_deliveries WHERE admin_user_id = :id "
            "AND status <> 'skipped' ORDER BY channel, created_at DESC"
        ),
        {"id": admin_id},
    )
    return {str(r[0]): LastTold(at=r[1], state=r[2]) for r in rows.all()}


async def _audit(
    session: AsyncSession, actor: Principal, *, ip: str | None, change: str, **facts: bool
) -> None:
    await write_audit(
        session,
        action="admin_warnings.changed",
        actor=actor,
        object_type="admin_user",
        object_id=str(actor.user_id),
        ip=ip,
        summary={"change": change, **facts},
    )


async def set_switches(
    session: AsyncSession,
    actor: Principal,
    admin_id: UUID,
    *,
    email_on: bool,
    whatsapp_on: bool,
    ip: str | None,
) -> Channels:
    if whatsapp_on and (await mine(session, admin_id)).verified_at is None:
        raise ProblemError.business_rule(
            "admin_whatsapp_no_number",
            "Add your WhatsApp number first.",
            remediation="Type it on the Balances page and press Save.",
        )
    # Two statements: an upsert would check "WhatsApp on needs a proved number" against the new
    # row, which holds no number, and refuse before it ever reached the one that does.
    await session.execute(
        text(
            "INSERT INTO admin_warning_channels (admin_user_id) VALUES (:id) ON CONFLICT DO NOTHING"
        ),
        {"id": admin_id},
    )
    await session.execute(
        text(
            "UPDATE admin_warning_channels SET email_on = :email, whatsapp_on = :whatsapp, "
            "updated_at = now() WHERE admin_user_id = :id"
        ),
        {"id": admin_id, "email": email_on, "whatsapp": whatsapp_on},
    )
    await _audit(session, actor, ip=ip, change="switches", email=email_on, whatsapp=whatsapp_on)
    return await mine(session, admin_id)


async def save_number(actor: Principal, admin_id: UUID, raw: str, *, ip: str | None) -> Channels:
    """Keep this admin's own number and tell it from now on, with no code (founder, 29 Dec 2026:
    "Just enter/update the number and done"). The admin's word stands where a code would, so
    `whatsapp_verified_at` is the moment they gave it."""
    number = normalize_phone(raw)
    if number is None:
        raise ProblemError(
            kind="validation",
            code="admin_whatsapp_number",
            title="Check the number",
            detail="Enter a 10-digit mobile number, or the full number starting with +.",
            fields=[{"field": "number", "rule": "format", "message": "Not a mobile number."}],
        )
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_warning_channels (admin_user_id, whatsapp_e164, whatsapp_on, "
                "whatsapp_verified_at) VALUES (:id, :number, true, now()) "
                "ON CONFLICT (admin_user_id) DO UPDATE SET whatsapp_e164 = EXCLUDED.whatsapp_e164, "
                "whatsapp_on = true, whatsapp_verified_at = now(), updated_at = now()"
            ),
            {"id": admin_id, "number": number},
        )
        await _audit(session, actor, ip=ip, change="number_saved")
        return await mine(session, admin_id)


async def send_whatsapp(
    destination: Destination, key: TemplateKey, variables: tuple[str, ...]
) -> SendResult:
    """One of our own messages to one person. An admin's confirmed number, or the agreement a
    client's owner gave, is the opt-in Meta asks us to be able to show; without one nothing goes."""
    if destination.opt_in_at is None:
        return SendResult(SendStatus.REJECTED, reason="recipient_not_opted_in")
    if not (await own_whatsapp()).can_send(key):
        return SendResult(SendStatus.REJECTED, reason="waiting_for_meta")
    result = await get_whatsapp_transport().send(
        WhatsAppMessage(
            to_e164=destination.to_e164,
            template=template_name(key),
            locale=get_settings().whatsapp_template_locale,
            variables=variables,
            code_button=key == "admin_code",
        )
    )
    if result.status is SendStatus.REJECTED:
        # Meta knows something our kept answer does not: ask it again before the next one.
        log.warning("admin_whatsapp_refused", extra={"template": key, "reason": result.reason})
        await forget_own_whatsapp()
    return result


async def remove_number(
    session: AsyncSession, actor: Principal, admin_id: UUID, *, ip: str | None
) -> Channels:
    await session.execute(
        text(
            "UPDATE admin_warning_channels SET whatsapp_on = false, whatsapp_e164 = NULL, "
            "whatsapp_verified_at = NULL, updated_at = now() WHERE admin_user_id = :id"
        ),
        {"id": admin_id},
    )
    await _audit(session, actor, ip=ip, change="number_removed")
    return await mine(session, admin_id)


__all__ = [
    "REFUSED_WORDS",
    "TEMPLATE_KEYS",
    "AlarmBackup",
    "Channels",
    "LastTold",
    "OwnWhatsApp",
    "TemplateKey",
    "alarm_backup",
    "everybody",
    "forget_own_whatsapp",
    "last_told",
    "mine",
    "own_whatsapp",
    "remove_number",
    "save_number",
    "send_whatsapp",
    "set_switches",
    "submit_templates",
    "template_name",
    "templates",
]
