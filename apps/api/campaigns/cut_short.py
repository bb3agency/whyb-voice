"""The people whose campaign call we cut short (D-1149): who they are, and how each leaves.

`campaign_contacts.status = 'cut_short'` is a person a fault of ours stopped the conversation with
(`crm/cut_short`). They are not counted as reached, nothing rings them by itself, and the try is
handed back. The owner decides: Call again, which is the call-back door every call has
(`crm/lead_dial.place_call_back`), or "No need", which is the call's own "handled" mark
(`calls.follow_up_state`). They also leave when somebody speaks with them on another call, either
way (`settle_spoken`).

Call again moves the person to the new call in the transaction that writes that call
(`claim_for_call`), so from there the campaign settles it like any dial of its own. A call that
rang nobody puts them back where they were (`put_back`).

A call back the campaign promised leaves the person on the call it was promised on
(`callbacks.service.link_callback_to_call`). One we cut short moves them to it, so it is listed
and Call again follows the call that broke. It was no try of the campaign's, so none is handed back.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.crm.cut_short import cut_short_sql, was_cut_short
from apps.api.crm.outcomes import said_no_sql
from apps.api.db.result import rowcount_of

#: The most people one read names; the total says how many there are.
SHOWN: Final = 50
#: The longest piece of the last line said, cut on a word.
LAST_WORDS_MAX: Final = 90

#: The other party of the call `k`. A forwarded call that showed the business's own number is
#: the call-back number its caller gave (D-746).
_PARTY: Final = (
    "CASE WHEN k.direction = 'outbound' THEN k.to_e164 "
    "WHEN k.caller_id_hidden THEN (SELECT l.phone_e164 FROM leads l WHERE l.id = k.lead_id) "
    "ELSE k.from_e164 END"
)
#: `k` was a conversation: somebody stayed on it, and we did not break it too.
_SPOKE: Final = (
    f"k.status = 'completed' AND (k.outcome_tag IS DISTINCT FROM 'hung_up_early' "
    f"OR {said_no_sql('k')}) "
    f"AND NOT k.trial_call AND NOT k.paid_test_call AND NOT {cut_short_sql('k')}"
)

#: The call `:call` was a try of the campaign's, and not a call back.
_A_TRY: Final = (
    "NOT EXISTS (SELECT 1 FROM scheduled_callbacks s WHERE s.last_call_id = CAST(:call AS uuid))"
)

#: Also from `connected`: what shows that a call was cut short can arrive after it was filed.
_MARK_SQL: Final = text(
    "UPDATE campaign_contacts cc SET status = 'cut_short', "
    f"attempts = greatest(cc.attempts - CASE WHEN {_A_TRY} THEN 1 ELSE 0 END, 0), "
    "last_call_id = c.id, last_attempt_at = CASE WHEN cc.last_call_id = c.id "
    "THEN cc.last_attempt_at ELSE c.created_at END, updated_at = now() FROM calls c "
    "WHERE c.id = :call AND ((cc.last_call_id = c.id AND cc.status IN ('dialing', 'connected')) "
    "OR (cc.campaign_id = c.campaign_id AND cc.phone_e164 = c.to_e164 "
    f"  AND cc.status IN ('connected', 'cut_short') AND NOT {_A_TRY} "
    "  AND c.created_at > COALESCE((SELECT was.created_at FROM calls was "
    "    WHERE was.id = cc.last_call_id), '-infinity'))) "
    "AND NOT EXISTS (SELECT 1 FROM calls k WHERE k.tenant_id = c.tenant_id "
    "  AND k.created_at > c.created_at "
    "  AND (k.to_e164 = cc.phone_e164 OR k.from_e164 = cc.phone_e164 OR k.caller_id_hidden) "
    f"  AND {_PARTY} = cc.phone_e164 AND {_SPOKE}) "
    "RETURNING cc.id"
)

_ANSWERED_SQL: Final = text(
    "UPDATE campaign_contacts SET status = 'connected', "
    f"attempts = attempts + CASE WHEN status = 'cut_short' AND {_A_TRY} THEN 1 ELSE 0 END, "
    "updated_at = now() "
    "WHERE last_call_id = :call AND status IN ('dialing', 'cut_short')"
)

_SPOKEN_SQL: Final = text(
    "UPDATE campaign_contacts cc SET status = 'connected', updated_at = now() "
    "FROM calls k, calls cut WHERE k.id = :call AND cc.tenant_id = k.tenant_id "
    f"AND cc.status = 'cut_short' AND cc.phone_e164 = {_PARTY} AND cut.id = cc.last_call_id "
    f"AND cut.created_at < k.created_at AND {_SPOKE}"
)

#: The try's time is the call's, so a claim that made a call never reads as one that made none
#: (`campaign_dispatch._GIVE_BACK_UNDIALLED_SQL`).
_CLAIM_SQL: Final = text(
    "UPDATE campaign_contacts cc SET status = 'dialing', attempts = cc.attempts + 1, "
    "last_call_id = k.id, last_attempt_at = k.created_at, waiting_rule = NULL, "
    "waiting_reason = NULL, updated_at = now() FROM calls k "
    "WHERE k.id = :call AND cc.last_call_id = :cut AND cc.status = 'cut_short' "
    "RETURNING cc.campaign_id"
)

#: Only Call again gives a contact's call a call it follows; the campaign's own dials have none.
_PUT_BACK_SQL: Final = text(
    "UPDATE campaign_contacts cc SET status = 'cut_short', "
    "attempts = greatest(cc.attempts - 1, 0), last_call_id = cut.id, "
    "last_attempt_at = cut.created_at, updated_at = now() "
    "FROM calls k JOIN calls cut ON cut.id = k.callback_of_call_id "
    "WHERE k.id = :call AND cc.last_call_id = k.id AND cc.status = 'dialing'"
)

#: Not for a stopped or archived campaign, which rings nobody; nor for a person who has asked,
#: anywhere, not to be called; nor past the days a call-back may follow a call
#: (`crm.service.CALLBACK_WINDOW_DAYS`), when the button would only refuse.
_FROM: Final = (
    "FROM campaign_contacts cc JOIN calls c ON c.id = cc.last_call_id "
    "JOIN campaigns cm ON cm.id = cc.campaign_id "
)
_WAITING: Final = (
    "WHERE cc.status = 'cut_short' AND c.follow_up_state IS DISTINCT FROM 'resolved' "
    "AND cm.status <> 'cancelled' AND cm.archived_at IS NULL "
    "AND c.created_at > now() - make_interval(days => :days) "
    "AND NOT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = cc.phone_e164)"
)
_LIST_SQL: Final = text(
    "SELECT c.id, cc.campaign_id, cm.name, cc.name, cc.phone_e164, "
    "COALESCE(c.started_at, c.created_at), said.speaker, said.words, "
    "(SELECT min(s.requested_at) FROM scheduled_callbacks s WHERE s.phone_e164 = cc.phone_e164 "
    " AND s.status IN ('scheduled', 'dialing')), "
    f"count(*) OVER () AS matching {_FROM}"
    "LEFT JOIN LATERAL (SELECT t.speaker, btrim(t.text_redacted) AS words "
    " FROM transcript_turns t WHERE t.call_id = c.id AND btrim(t.text_redacted) <> '' "
    " ORDER BY t.idx DESC LIMIT 1) said ON true "
    f"{_WAITING} AND (CAST(:cid AS uuid) IS NULL OR cc.campaign_id = :cid) "
    "ORDER BY c.created_at DESC, c.id DESC LIMIT :limit"
)

#: For the lists that would otherwise name the same person a second time. Takes `:days`
#: (`listed_days`).
WAITING_CALLS_SQL: Final = f"SELECT c.id {_FROM}{_WAITING}"


@dataclass(frozen=True, slots=True)
class CutShortPerson:
    call_id: UUID
    campaign_id: UUID
    campaign_name: str
    name: str | None
    phone_e164: str
    at: datetime
    #: The last thing said before the break, personal details masked, and who said it.
    last_words: str | None
    last_said_by: Literal["caller", "agent"] | None
    #: A call to them is already booked for then (any door booked it).
    call_back_at: datetime | None


def listed_days() -> int:
    """`plan_callback` counts whole days and refuses past the window, so its last day counts."""
    from apps.api.crm.service import CALLBACK_WINDOW_DAYS

    return CALLBACK_WINDOW_DAYS + 1


def _few(words: str | None) -> str | None:
    said = " ".join((words or "").split())
    if len(said) <= LAST_WORDS_MAX:
        return said or None
    head = said[: LAST_WORDS_MAX + 1].rsplit(" ", 1)[0]
    return f"{head[:LAST_WORDS_MAX]}…"


async def people(
    session: AsyncSession, *, campaign_id: UUID | None = None, limit: int = SHOWN
) -> tuple[int, list[CutShortPerson]]:
    """(how many there are, the latest of them), for one campaign or the whole account."""
    rows = (
        await session.execute(
            _LIST_SQL, {"cid": campaign_id, "days": listed_days(), "limit": limit}
        )
    ).all()
    return (int(rows[0].matching) if rows else 0), [
        CutShortPerson(
            call_id=UUID(str(r[0])),
            campaign_id=UUID(str(r[1])),
            campaign_name=str(r[2]),
            name=" ".join(str(r[3]).split()) if r[3] else None,
            phone_e164=str(r[4]),
            at=r[5],
            last_words=_few(r[7]),
            last_said_by=r[6],
            call_back_at=r[8],
        )
        for r in rows
    ]


async def _mark(session: AsyncSession, call_id: UUID) -> bool:
    """The campaign's call `call_id` was cut short: its person waits for the owner. False when
    somebody has spoken with them since, or the call is no contact's last."""
    return (await session.execute(_MARK_SQL, {"call": call_id})).first() is not None


async def settle_answered(session: AsyncSession, call_id: UUID) -> str | None:
    """File a call somebody answered on the contact it is the last call of: `connected`, or
    `cut_short`. Asked again whenever more is known of the call. None when nothing changed."""
    if await was_cut_short(session, call_id):
        return "cut_short" if await _mark(session, call_id) else None
    filed = rowcount_of(await session.execute(_ANSWERED_SQL, {"call": call_id}))
    return "connected" if filed else None


async def settle_spoken(session: AsyncSession, call_id: UUID) -> int:
    """`call_id` was a conversation, in either direction: whoever it was with is reached, on
    every campaign whose call to them we had cut short before it."""
    return rowcount_of(await session.execute(_SPOKEN_SQL, {"call": call_id}))


async def claim_for_call(session: AsyncSession, *, cut: UUID, call_id: UUID) -> UUID | None:
    """Call again's call `call_id` is being placed: its person is on it from here, and it is their
    campaign's. None when `cut` is not a call a person waits on."""
    campaign_id = await session.scalar(_CLAIM_SQL, {"call": call_id, "cut": cut})
    if campaign_id is None:
        return None
    await session.execute(
        text("UPDATE calls SET campaign_id = :cid WHERE id = :call"),
        {"cid": campaign_id, "call": call_id},
    )
    return UUID(str(campaign_id))


async def put_back(session: AsyncSession, call_id: UUID) -> bool:
    """Call again's call `call_id` rang nobody: its person waits for the owner once more."""
    return bool(rowcount_of(await session.execute(_PUT_BACK_SQL, {"call": call_id})))


__all__ = [
    "LAST_WORDS_MAX",
    "SHOWN",
    "WAITING_CALLS_SQL",
    "CutShortPerson",
    "claim_for_call",
    "listed_days",
    "people",
    "put_back",
    "settle_answered",
    "settle_spoken",
]
