"""A client's way to its phone number, from its papers to its first line (D-1117).

A number is rented in the client's own name on the account calls run on. `read_journey` says where
one client stands and whose turn it is; the client's screen, the operator's list and the messages
all read it, so none of them can say something else.

Nothing about the journey is stored that another row already says: whether the business is
verified, whether its documents were accepted and whether a number answers are each read from the
row that decides it. `new_number_tasks` keeps only what was asked of the client and when.

WHAT LEAVES US, AND WHEN. Documents go to the one account the client's number is rented from
(`campaigns/new_number_papers.send_papers`): by themselves once a client of our own loop has paid
and is verified (`campaigns/papers_by_itself`, D-1134), and otherwise on an operator's press.

WHO GETS THE NUMBER. Where numbers are sold on the client's own screen, an approved client
chooses and buys its own, so `number` is its turn; anywhere else it is the operator's.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.carrier import ENGINE_NUMBER_PROVIDER, engine_holding
from whyb_shared.config import EngineName

from apps.api.agents.models import number_on_hold_sql
from apps.api.campaigns import engine_numbers
from apps.api.campaigns.number_accounts import clients_buy_on, number_accounts
from apps.api.campaigns.number_pricing import attested_price_inr
from apps.api.compliance.autodialer import a2p_declaration_blocker, outbound_in_use
from apps.api.compliance.kyc import KycRecord, read_kyc
from apps.api.compliance.kyc_documents import (
    CERTIFICATE_SLOTS,
    KycDocumentRow,
    current_documents,
)
from apps.api.compliance.trial_access import trial_blocker
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.holding import clients_holding
from apps.api.db.session import enter_tenant, untenanted_session
from apps.api.engine.number_papers import (
    CERTIFICATES,
    PAPERS_ACCOUNT,
    CertificateKind,
    PapersAccount,
    PapersStatus,
)
from apps.api.reliability.service import enqueue_outbox

Step = Literal[
    "business",
    "review",
    "certificate",
    "send",
    "approval",
    "fix",
    "number",
    "confirm",
    "line",
    "done",
]
Turn = Literal["client", "operator", "carrier", "nobody"]
#: How an application was filed: on an operator's press, with nobody pressing, or by a person at
#: the account who recorded it here.
FiledBy = Literal["request", "itself", "hand"]
WHOSE_TURN: Final[dict[Step, Turn]] = {
    "business": "client",
    "review": "operator",
    "certificate": "client",
    "send": "operator",
    "approval": "carrier",
    "fix": "operator",
    "number": "operator",
    "confirm": "client",
    "line": "client",
    "done": "nobody",
}


@dataclass(frozen=True, slots=True)
class Task:
    engine: EngineName | None
    certificate_wanted: CertificateKind | None
    certificate_asked_at: datetime | None
    ask_note: str | None
    told_step: str | None
    told_at: datetime | None


@dataclass(frozen=True, slots=True)
class Application:
    account: PapersAccount
    status: PapersStatus
    ref: str | None
    filed_by: FiledBy
    attempt: int
    note: str | None
    sent_at: datetime
    checked_at: datetime | None
    #: The client's own sub-account the application was filed for (D-1126); None: the account.
    account_ref: str | None = None

    @property
    def by_hand(self) -> bool:
        return self.filed_by == "hand"


@dataclass(frozen=True, slots=True)
class HeldNumber:
    id: UUID
    e164: str
    #: The platform whose account holds it; None: the client's own connection.
    engine: str | None
    answers: bool
    direction: str
    #: A live line or a live answering agent is on it, whichever platform that runs on now.
    in_use: bool
    #: Rented under our papers and left there (`PhoneNumber.in_our_name`).
    in_our_name: bool = False


@dataclass(frozen=True, slots=True)
class Journey:
    tenant_id: UUID
    client: str
    slug: str
    step: Step
    #: The platform the number is got on; None while no account is set up.
    engine: EngineName | None
    account: PapersAccount | None
    kyc: KycRecord
    #: None until an operator wrote to the client, or the client asked for a number.
    task: Task | None
    application: Application | None
    new_numbers: tuple[HeldNumber, ...]
    #: It is approved and may buy its own number on its own screen now.
    buys_for_itself: bool = False

    @property
    def turn(self) -> Turn:
        return "client" if self.buys_for_itself else WHOSE_TURN[self.step]

    @property
    def certificate_came(self) -> bool:
        """The certificate asked for is on file, and the documents were not sent since."""
        if self.step not in ("send", "fix") or self.task is None:
            return False
        asked = self.task.certificate_asked_at
        return asked is not None and (self.application is None or self.application.sent_at < asked)

    @property
    def in_own_name(self) -> bool:
        """The number is, or will be, rented under this business's own accepted application."""
        accepted = self.application is not None and self.application.status == "accepted"
        return accepted and not any(n.in_our_name for n in self.new_numbers)


_TASK_SQL: Final = (
    "SELECT engine, certificate_wanted, certificate_asked_at, ask_note, told_step, told_at "
    "FROM new_number_tasks WHERE tenant_id = :tid"
)
_APPLICATION_SQL: Final = (
    "SELECT account, status, vendor_ref, filed_by, attempt, note, sent_at, checked_at, "
    "carrier_account_ref FROM number_applications WHERE tenant_id = :tid AND account = :account"
)
#: A client rents one or two.
MAX_NUMBERS: Final = 100
#: What answers each number, as `campaigns/routes.list_numbers` reads it.
_NUMBERS_SQL: Final = (
    "SELECT n.id, n.e164, n.provider, n.engine_number_ref, n.direction, "
    "COALESCE(CASE WHEN l.published_at IS NOT NULL THEN l.engine_agent_ref END, "
    "a.engine_agent_ref), a.status, "
    "CASE WHEN l.published_at IS NOT NULL AND l.engine_agent_ref IS NOT NULL THEN 'inbound' "
    "ELSE a.direction END, a.deleted_at IS NOT NULL, "
    f"{number_on_hold_sql('n')}, (l.published_at IS NOT NULL AND "
    "l.engine_agent_ref IS NOT NULL) OR (a.engine_agent_ref IS NOT NULL AND a.status = 'live' "
    "AND a.direction <> 'outbound' AND a.deleted_at IS NULL), "
    "n.in_our_name "
    "FROM phone_numbers n LEFT JOIN agents a ON a.id = n.agent_id "
    "LEFT JOIN inbound_lines l ON l.id = n.inbound_line_id AND l.archived_at IS NULL "
    "WHERE n.released_at IS NULL ORDER BY n.created_at, n.id LIMIT :most"
)


async def read_task(session: AsyncSession, *, tenant_id: UUID) -> Task | None:
    row = (await session.execute(text(_TASK_SQL), {"tid": tenant_id})).first()
    return None if row is None else Task(*row)


async def read_application(
    session: AsyncSession, *, tenant_id: UUID, account: PapersAccount
) -> Application | None:
    row = (
        await session.execute(text(_APPLICATION_SQL), {"tid": tenant_id, "account": account})
    ).first()
    if row is None:
        return None
    return Application(
        account=row[0],
        status=row[1],
        ref=row[2],
        filed_by=row[3],
        attempt=int(row[4]),
        note=row[5],
        sent_at=row[6],
        checked_at=row[7],
        account_ref=row[8],
    )


def next_engine(*wanted: EngineName | None) -> EngineName | None:
    """The platform a client's new number is got on: the first of `wanted` that has an account
    here, else the one in use, else the first set up. None while there is no account."""
    reachable = [account.engine for account in number_accounts()]
    return next((e for e in wanted if e in reachable), reachable[0] if reachable else None)


async def held_numbers(session: AsyncSession) -> list[HeldNumber]:
    """The numbers this client has, and which of them answer now."""
    rows = (await session.execute(text(_NUMBERS_SQL), {"most": MAX_NUMBERS})).all()
    selected = ENGINE_NUMBER_PROVIDER.get(get_settings().engine)
    return [
        HeldNumber(
            id=row[0],
            e164=str(row[1]),
            engine=engine_holding(row[2]),
            direction=str(row[4]),
            answers=row[2] is not None
            and row[2] == selected
            and engine_numbers.answers_calls(
                engine_number_ref=row[3],
                agent_ref=row[5],
                agent_status=row[6],
                agent_direction=row[7],
                agent_deleted=bool(row[8]),
                held=bool(row[9]),
            ),
            in_use=bool(row[10]) and not row[9] and row[4] != "outbound",
            in_our_name=bool(row[11]),
        )
        for row in rows
    ]


async def certificates(session: AsyncSession, *, tenant_id: UUID) -> list[KycDocumentRow]:
    """The business's certificates on file, the newest first."""
    held = await current_documents(session, tenant_id=tenant_id)
    rows = [held[slot] for slot in CERTIFICATE_SLOTS if slot in held and held[slot].held]
    return sorted(rows, key=lambda row: row.created_at, reverse=True)


async def certificate_owed(session: AsyncSession, *, tenant_id: UUID, task: Task | None) -> bool:
    """One was asked for and has not come since."""
    if task is None or task.certificate_wanted is None or task.certificate_asked_at is None:
        return False
    kinds = CERTIFICATES[task.certificate_wanted]
    return not any(
        row.kind in kinds and row.created_at > task.certificate_asked_at
        for row in await certificates(session, tenant_id=tenant_id)
    )


async def _buys_for_itself(
    session: AsyncSession, *, tenant_id: UUID, engine: EngineName | None
) -> bool:
    """Would the client's own screen sell this approved client a number now
    (`engine_number_purchase.purchase_readiness`, whose other gates `number` has passed)?"""
    return (
        engine is not None
        and clients_buy_on() == engine
        and await trial_blocker(session, tenant_id=tenant_id, locked="numbers") is None
        and await attested_price_inr(session) is not None
    )


def _before_a_number(kyc: KycRecord, owed: bool, application: Application | None) -> Step:
    if not kyc.is_verified:
        return "review" if kyc.status in ("submitted", "in_review") else "business"
    status: PapersStatus = "none" if application is None else application.status
    if status == "accepted":
        return "number"
    if status in ("submitted", "sending", "unknown"):
        return "approval"
    if owed:
        return "certificate"
    return "send" if status == "none" else "fix"


async def _with_a_number(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    new: Sequence[HeldNumber],
) -> Step:
    calling = [n.e164 for n in new if n.direction != "inbound"]
    if (
        calling
        and await outbound_in_use(session)
        and await a2p_declaration_blocker(session, tenant_id=tenant_id, caller_ids=calling)
        is not None
    ):
        return "confirm"
    answering = [n for n in new if n.direction != "outbound"]
    if answering and not any(n.answers for n in answering):
        return "line"
    return "done"


async def read_journey(
    session: AsyncSession, *, tenant_id: UUID, prefer: EngineName | None = None
) -> Journey:
    """Where this client stands, in its own tenant session. `prefer` is the platform to plan for
    while none was chosen for it."""
    client, slug = (
        await session.execute(
            text("SELECT name, slug FROM organizations WHERE id = :tid"), {"tid": tenant_id}
        )
    ).one()
    task = await read_task(session, tenant_id=tenant_id)
    engine = next_engine(task.engine if task else None, prefer)
    account = PAPERS_ACCOUNT if engine is not None else None
    application = (
        await read_application(session, tenant_id=tenant_id, account=account)
        if account is not None
        else None
    )
    kyc = await read_kyc(session, tenant_id=tenant_id)
    new = tuple(n for n in await held_numbers(session) if engine is not None and n.engine == engine)
    if new:
        step = await _with_a_number(session, tenant_id=tenant_id, new=new)
    else:
        owed = await certificate_owed(session, tenant_id=tenant_id, task=task)
        step = _before_a_number(kyc, owed, application)
    buys_for_itself = step == "number" and await _buys_for_itself(
        session, tenant_id=tenant_id, engine=engine
    )
    return Journey(
        tenant_id=tenant_id,
        client=str(client),
        slug=str(slug),
        step=step,
        engine=engine,
        account=account,
        kyc=kyc,
        task=task,
        application=application,
        new_numbers=new,
        buys_for_itself=buys_for_itself,
    )


# --- what an operator and a client do ------------------------------------------------------


async def start(
    session: AsyncSession, *, tenant_id: UUID, engine: EngineName | None = None
) -> None:
    """Put this client in line, on `engine` when one is chosen. A client that has its number on
    one platform is not moved to another from here."""
    if engine is not None:
        before = await read_journey(session, tenant_id=tenant_id, prefer=engine)
        if before.engine != engine and before.new_numbers:
            raise ProblemError.conflict(
                "new_number_already_given",
                "This client already has its number on another platform.",
                remediation="Give that number up under Agents and numbers first.",
            )
    await session.execute(
        text(
            "INSERT INTO new_number_tasks (id, tenant_id, engine) VALUES (:id, :tid, :engine) "
            "ON CONFLICT (tenant_id) DO UPDATE SET "
            "engine = COALESCE(EXCLUDED.engine, new_number_tasks.engine), updated_at = now()"
        ),
        {"id": uuid7(), "tid": tenant_id, "engine": engine},
    )


async def tell_client(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    engine: EngineName | None = None,
    certificate: CertificateKind | None = None,
    note: str | None = None,
    approved_before: bool = False,
) -> Journey:
    """Write to the client about the one thing that is its turn, starting its journey if it has
    none. `certificate` asks for a further certificate, which makes that its turn. `engine` is the
    platform to plan for where none was chosen: a client that has its own stays on it.
    `approved_before`: it has heard of its approval, and only the choosing is new."""
    planned = (await read_journey(session, tenant_id=tenant_id, prefer=engine)).engine
    await start(session, tenant_id=tenant_id, engine=planned)
    if certificate is not None:
        if (await read_journey(session, tenant_id=tenant_id)).step not in (
            "send",
            "fix",
            "certificate",
        ):
            raise ProblemError.conflict(
                "new_number_certificate_not_needed",
                "A certificate is asked for only before the documents are sent.",
                remediation="Read where this client stands again.",
            )
        await session.execute(
            text(
                "UPDATE new_number_tasks SET certificate_wanted = :kind, "
                "certificate_asked_at = now(), updated_at = now() WHERE tenant_id = :tid"
            ),
            {"kind": certificate, "tid": tenant_id},
        )
    journey = await read_journey(session, tenant_id=tenant_id)
    if journey.turn != "client":
        raise ProblemError.conflict(
            "new_number_not_the_clients_turn",
            "There is nothing for this client to do right now.",
            remediation="Read where it stands again.",
        )
    await session.execute(
        text(
            "UPDATE new_number_tasks SET told_step = :step, told_at = now(), ask_note = :note, "
            "updated_at = now() WHERE tenant_id = :tid"
        ),
        {"step": journey.step, "note": (note or "").strip() or None, "tid": tenant_id},
    )
    # The literal, so `scripts/check_job_wiring` reads the job name at its enqueue site.
    await enqueue_outbox(
        session,
        job="notify_new_number",
        payload={
            "tenant_id": str(tenant_id),
            "step": journey.step,
            "approved_before": approved_before,
        },
    )
    return await read_journey(session, tenant_id=tenant_id)


async def assert_certificate_asked(session: AsyncSession, *, tenant_id: UUID, kind: str) -> None:
    """A further certificate is taken only while one is asked for, and only that one."""
    task = await read_task(session, tenant_id=tenant_id)
    if not await certificate_owed(session, tenant_id=tenant_id, task=task):
        raise ProblemError.business_rule(
            "new_number_certificate_not_asked",
            "No further certificate is needed right now.",
            remediation="Your phone numbers page says what is next.",
        )
    assert task is not None and task.certificate_wanted is not None
    if kind not in CERTIFICATES[task.certificate_wanted]:
        raise ProblemError.business_rule(
            "new_number_other_certificate",
            "This is not the certificate we asked for.",
            remediation="Check which one your new number needs, and send that.",
        )


async def planned_on(session: AsyncSession, *, tenant_id: UUID, engine: str) -> None:
    """The client's journey goes on from `engine`, where it now has a number."""
    await start(session, tenant_id=tenant_id)
    await session.execute(
        text(
            "UPDATE new_number_tasks SET engine = :engine, updated_at = now() "
            "WHERE tenant_id = :tid"
        ),
        {"engine": engine, "tid": tenant_id},
    )


async def given(session: AsyncSession, *, tenant_id: UUID, number_id: UUID, engine: str) -> None:
    """A client was given a number on an account of ours: its journey goes on from there. The same
    number, taken back less than a month ago and recorded again, is remembered so the client pays
    one rent (`billing/number_rental.covered_by_old_number`)."""
    if engine not in ENGINE_NUMBER_PROVIDER:
        return
    await planned_on(session, tenant_id=tenant_id, engine=engine)
    await session.execute(
        text(
            "UPDATE phone_numbers me SET replaces_number_id = (SELECT o.id FROM phone_numbers o "
            "WHERE o.id <> me.id AND o.engine_owned AND o.e164 = me.e164 "
            "AND o.released_at > now() - interval '1 month' "
            "ORDER BY o.released_at DESC, o.created_at, o.id LIMIT 1), updated_at = now() "
            "WHERE me.id = :nid AND me.replaces_number_id IS NULL"
        ),
        {"nid": number_id},
    )


_CLIENTS_SQL: Final = (
    "SELECT id FROM organizations WHERE deleted_at IS NULL AND closed_at IS NULL "
    "ORDER BY created_at, id"
)
_TURN_ORDER: Final[dict[Turn, int]] = {"operator": 0, "client": 1, "carrier": 2, "nobody": 3}


async def journeys(directory: AsyncSession, *, prefer: EngineName | None) -> list[Journey]:
    """Every open client that has a number or is on its way to one, each read in its own session:
    the ones we can move first."""
    tenants = [UUID(str(t)) for t in (await directory.scalars(text(_CLIENTS_SQL))).all()]
    found: list[Journey] = []
    holding = await clients_holding(directory, "new_numbers")
    async with untenanted_session() as session:
        for tenant_id in tenants:
            if tenant_id not in holding:
                continue
            await enter_tenant(session, tenant_id)
            journey = await read_journey(session, tenant_id=tenant_id, prefer=prefer)
            if journey.task is not None or journey.new_numbers:
                found.append(journey)
    return sorted(found, key=lambda j: (_TURN_ORDER[j.turn], j.client.casefold()))


def engine_choice(name: EngineName | None) -> EngineName | None:
    """A platform a client's number can be got on, or a refusal."""
    if name is None or name in {account.engine for account in number_accounts()}:
        return name
    raise ProblemError(
        kind="validation",
        code="number_account_not_reachable",
        title="That phone-number account is not set up",
        detail="This deployment has no key for the platform that holds these numbers.",
        remediation="Add that platform's key in Platform configuration, then try again.",
    )


__all__ = [
    "MAX_NUMBERS",
    "WHOSE_TURN",
    "Application",
    "FiledBy",
    "HeldNumber",
    "Journey",
    "Step",
    "Task",
    "Turn",
    "assert_certificate_asked",
    "certificate_owed",
    "certificates",
    "engine_choice",
    "given",
    "held_numbers",
    "journeys",
    "next_engine",
    "planned_on",
    "read_application",
    "read_journey",
    "read_task",
    "start",
    "tell_client",
]
