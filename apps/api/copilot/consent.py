"""Whether Pip is on for a client account, and what that changes (D-1363).

The founder's rule, 30 Dec 2026: Pip is ON for every client account from the start, and its
owner can turn it off in Settings. What lets it read the account is the instruction in our
agreements, so an account is on once its owner has accepted the revision of each agreement that
carries it (`legal.service.assistant_instructed_at`): at sign-up for a new account, on
accepting the new ones for an account that accepted older ones (`terms_due` until then). An
account whose owner ticked the panel's own disclosure (D-788, D-839) stays on by that row.

While it is on, Pip sends to its primary model, unmasked, what the person types, the files
they attach and what its look-up tools read for them (lead phone numbers, contact details, raw
call transcripts). While it is not, every ask and every upload is refused with
`consent_required`, so there is no masked mode on the client realm to keep in step with the
unmasked one.

The admin console's Pip never asks (`ADMIN_UNMASKED`): it is WHYB Voice's own staff on
WHYB Voice's own console, and the founder exempted it.

WHAT BEING ON DOES NOT CHANGE, and the code that holds each line:
* the standby leg (`service._answer_via_sarvam`) masks every message it sends, because
  that provider's terms permit training on what it receives (SECURITY-COMPLIANCE §4);
* Pip's long-term memories and a routine's instruction stay redacted on write
  (`memory.redacted_content`): data minimisation for what outlives the conversation;
* logs and traces carry no phone number, transcript text or extraction payload (hard
  rule 6);
* every raw transcript Pip reads writes the same `transcript.read_raw` audit row the
  dashboard's raw read writes (hard rule 5).

`copilot_consents` holds the owner's own switch: who turned Pip off or on again, and when. Each
row names the words it was made under (`DISCLOSURE`, a `LegalDocumentSpec` like the agreements)
and their SHA-256, so what a row was agreed to does not depend on this file never being edited.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.copilot.identity import ASSISTANT_NAME
from apps.api.copilot.schemas import CopilotConsentOut
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.legal.catalogue import LegalDocumentSpec, Revision, reacceptance_required
from apps.api.legal.service import assistant_instructed_at
from apps.api.tenancy.members import account_is_open

#: What a `copilot_consents` row was made under. Not in `catalogue.DOCUMENTS`: neither is a
#: published page.
DISCLOSURE: Final = LegalDocumentSpec(
    slug="pip-disclosure",
    title=f"Turning on {ASSISTANT_NAME}",
    blocking=False,
    revisions=(
        Revision(
            revision="1",
            material=True,
            note="D-788: the disclosure the owner ticked to turn Pip on for the account.",
        ),
        Revision(
            revision="2",
            material=False,
            note=(
                "D-1363: the owner's switch in Settings. What Pip sends is said by the agreements "
                "the account accepted, so a tick under revision 1 still holds."
            ),
        ),
    ),
)

#: The words of each revision, by the version a row names.
DISCLOSURE_TEXTS: Final[dict[str, str]] = {
    "1": (
        f"When {ASSISTANT_NAME} is on, what anyone on your team types to {ASSISTANT_NAME}, the "
        f"files they attach, and what {ASSISTANT_NAME} reads for them in this account, "
        "including people's phone numbers, contact details and call transcripts, are sent to "
        f"the AI models that answer {ASSISTANT_NAME}, without masking personal details."
        "\n\n"
        f"By turning {ASSISTANT_NAME} on for everyone on this account, you confirm that your "
        "business has the right to share this data for this purpose and has told the people "
        "it belongs to, as our Terms of Service and Data Processing Addendum describe."
    ),
    "2": f"Turn {ASSISTANT_NAME} on or off for everyone on this account.",
}

#: What the switch records now.
DISCLOSURE_VERSION: Final = DISCLOSURE.current_version
DISCLOSURE_TEXT_SHA256: Final = hashlib.sha256(
    DISCLOSURE_TEXTS[DISCLOSURE_VERSION].encode("utf-8")
).hexdigest()

#: `terms_due`: the account has not accepted the agreements that let Pip read it yet.
#: `withdrawn`: the owner turned Pip off (D-839). Both lock it; `not_required` is the admin
#: console.
ConsentStatus = Literal["accepted", "terms_due", "withdrawn", "not_required"]

#: What one `copilot_consents` row records (D-839): the owner turning Pip on, or off.
ConsentKind = Literal["accepted", "withdrawn"]


@dataclass(frozen=True, slots=True)
class ConsentState:
    """Whether Pip is on for one account, and since when."""

    status: ConsentStatus
    #: Since when it is on: the owner's own tick or switch, or the day the agreements were
    #: accepted. None unless `status` is `accepted`.
    accepted_at: datetime | None
    #: When the owner turned Pip off; None unless `status` is `withdrawn`.
    withdrawn_at: datetime | None = None

    @property
    def unmasked(self) -> bool:
        """Pip may send this account's data to its primary model without masking."""
        return self.status in ("accepted", "not_required")


#: The admin console's state: exempt, never asked, never masked.
ADMIN_UNMASKED: Final = ConsentState(status="not_required", accepted_at=None)

_LATEST = (
    "SELECT disclosure_version, accepted_at, kind FROM copilot_consents "
    "WHERE tenant_id = :tid ORDER BY accepted_at DESC, created_at DESC LIMIT 1"
)


async def read_consent(session: AsyncSession, *, tenant_id: UUID) -> ConsentState:
    """Whether Pip is on, under RLS (the session must be this tenant's).

    The owner's own act decides first, from their LATEST row: turned off is off whatever was
    accepted since, and a tick or a turning on again is on. An account whose owner never touched
    the switch is on once its agreements say so."""
    row = (await session.execute(text(_LATEST), {"tid": tenant_id})).first()
    if row is not None and row[2] == "withdrawn":
        return ConsentState(status="withdrawn", accepted_at=None, withdrawn_at=row[1])
    if row is not None and not reacceptance_required(DISCLOSURE, str(row[0])):
        return ConsentState(status="accepted", accepted_at=row[1])
    instructed_at = await assistant_instructed_at(session, tenant_id=tenant_id)
    return ConsentState(
        status="terms_due" if instructed_at is None else "accepted", accepted_at=instructed_at
    )


async def account_content_may_reach_models(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """May work nobody asked for send this account's content to a language-model provider?

    Only while Pip is on: the instruction to do it is the one in the agreements the account
    accepted, and the owner's switch takes it back. Every automatic path asks this one question
    (the knowledge gloss and embedding sweeps, the post-call jobs, the healer's script repairs,
    the memory distiller) and skips the account when the answer is no, leaving its work pending
    for the first run after Pip is on. A closed account is skipped the same way: its content
    waits out the grace period and is sent nowhere. A search embedding asks it too, because its
    question vector is the same provider. The answer is the same whoever is asking, the admin
    console included: its Pip has no switch of its own, but the data is still the client's.

    `session` must be scoped to `tenant_id` (RLS on `copilot_consents`).
    """
    return (await read_consent(session, tenant_id=tenant_id)).unmasked and await account_is_open(
        session, tenant_id
    )


def consent_required(status: ConsentStatus) -> ProblemError:
    """Pip is not on for this account. Reached by an ask, an upload or a background task.

    Each sentence serves both audiences without knowing which one is reading: the owner can act
    on it, and anyone else learns who can."""
    if status == "terms_due":
        return ProblemError(
            kind="permission",
            code="copilot_consent_required",
            title=f"{ASSISTANT_NAME} is not on for this account yet",
            detail=(
                f"The account owner needs to accept our terms before anyone on the "
                f"account can use {ASSISTANT_NAME}."
            ),
            remediation=(
                "If you are the account owner, open Agreements and accept them. "
                "Otherwise, ask them to."
            ),
        )
    return ProblemError(
        kind="permission",
        code="copilot_consent_required",
        title=f"{ASSISTANT_NAME} is off for this account",
        detail=f"The account owner turned {ASSISTANT_NAME} off.",
        remediation=(
            f"If you are the account owner, open {ASSISTANT_NAME} and turn it on there. "
            "Otherwise, ask them to."
        ),
    )


async def require_consent(session: AsyncSession, *, tenant_id: UUID) -> ConsentState:
    """The account's state, or `consent_required`. Returns it so a caller can pass `unmasked`
    on without a second read."""
    state = await read_consent(session, tenant_id=tenant_id)
    if not state.unmasked:
        raise consent_required(state.status)
    return state


async def refuse_if_withdrawn(session: AsyncSession, *, tenant_id: UUID) -> None:
    """`consent_required` once the owner has turned Pip off. For a confirm or an approve:
    the proposal was made while Pip was on, and finishing it after the owner switched Pip
    off would still be Pip acting for the account (a script rewrite it confirms queues the
    writer, which sends the account's words to a model). An account that was never on keeps
    confirming as before; `ask` is where that one is stopped."""
    if (await read_consent(session, tenant_id=tenant_id)).status == "withdrawn":
        raise consent_required("withdrawn")


async def _append(
    session: AsyncSession, *, tenant_id: UUID, user_id: UUID, kind: ConsentKind, ip: str | None
) -> UUID:
    row_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO copilot_consents (id, tenant_id, kind, disclosure_version, text_sha256, "
            "  accepted_by_user_id, ip, accepted_at, created_at) "
            "VALUES (:id, :tid, :kind, :version, :sha, :uid, :ip, now(), now())"
        ),
        {
            "id": row_id,
            "tid": tenant_id,
            "kind": kind,
            "version": DISCLOSURE_VERSION,
            "sha": DISCLOSURE_TEXT_SHA256,
            "uid": user_id,
            "ip": ip,
        },
    )
    return row_id


async def queue_what_waited(session: AsyncSession, *, tenant_id: UUID) -> None:
    """In the transaction that turned Pip on, by the switch or by accepting the agreements: queue
    the work that has no sweep of its own soon enough to be noticed."""
    # The account's published knowledge waited for this to be found by meaning and across
    # languages. Deferred: `kb.service` reaches this module through the agents it publishes.
    from apps.api.kb.service import request_index

    await request_index(session, tenant_id=tenant_id)
    # And so did what the callers of scripts saved before this are likely to ask.
    from apps.api.teach.questions import queue_likely_for_saved

    await queue_likely_for_saved(session, tenant_id=tenant_id)


async def turn_on_again(
    session: AsyncSession, *, tenant_id: UUID, user_id: UUID, ip: str | None
) -> UUID | None:
    """Append the owner turning Pip on again after turning it off. None, and no row, when it is on
    already (a second press). Refused while the agreements are what is missing: the switch gives
    back what the owner took away, and only accepting them gives it the first time."""
    state = await read_consent(session, tenant_id=tenant_id)
    if state.unmasked:
        return None
    if state.status != "withdrawn":
        raise consent_required(state.status)
    row_id = await _append(session, tenant_id=tenant_id, user_id=user_id, kind="accepted", ip=ip)
    await queue_what_waited(session, tenant_id=tenant_id)
    return row_id


async def withdraw_consent(
    session: AsyncSession, *, tenant_id: UUID, user_id: UUID, ip: str | None
) -> UUID:
    """Append the owner turning Pip off (D-839). The table is append-only, so turning off is
    a later row that `read_consent` reads as the latest. Every ask, upload and background task is
    then refused `copilot_consent_required` until the owner turns it on again. Refused when Pip is
    not on, so the record holds no withdrawal of nothing."""
    if (await read_consent(session, tenant_id=tenant_id)).status != "accepted":
        raise ProblemError.conflict(
            "copilot_consent_not_on",
            f"{ASSISTANT_NAME} is already off for this account.",
            remediation="Nothing to do.",
        )
    return await _append(session, tenant_id=tenant_id, user_id=user_id, kind="withdrawn", ip=ip)


def consent_out(state: ConsentState, *, can_accept: bool) -> CopilotConsentOut:
    """The wire form. `can_accept` is the caller's to decide: it is about who is asking
    (the account owner, signed in as themselves), and it governs turning Pip off too."""
    return CopilotConsentOut(
        status=state.status,
        can_accept=can_accept and state.status in ("terms_due", "withdrawn"),
        can_withdraw=can_accept and state.status == "accepted",
        accepted_at=state.accepted_at,
        withdrawn_at=state.withdrawn_at,
    )


__all__ = [
    "ADMIN_UNMASKED",
    "DISCLOSURE",
    "DISCLOSURE_TEXTS",
    "DISCLOSURE_TEXT_SHA256",
    "DISCLOSURE_VERSION",
    "ConsentKind",
    "ConsentState",
    "ConsentStatus",
    "account_content_may_reach_models",
    "consent_out",
    "consent_required",
    "queue_what_waited",
    "read_consent",
    "require_consent",
    "turn_on_again",
    "withdraw_consent",
]
