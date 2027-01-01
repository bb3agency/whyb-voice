"""The people whose campaign call we cut short (D-1149): who they are, and how each leaves.
Everybody else we cut short is `crm/cut_short_people`'s (D-1216).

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

from apps.api.crm.cut_short import party_sql, spoke_sql, was_cut_short
from apps.api.crm.note_language import shown_line
from apps.api.crm.outcomes import being_written_sql
from apps.api.db.result import rowcount_of

#: The most people one read names; the total says how many there are.
SHOWN: Final = 50
#: The longest piece of the last line said, cut on a word.
LAST_WORDS_MAX: Final = 90

#: The other party of the call `k`, and whether it was a conversation.
_PARTY: Final = party_sql("k")
_SPOKE: Final = spoke_sql("k")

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

#: `k` reached the contact `cc` after its last try, the call `was`, and leaves its campaign nothing
#: to ring them for. Where its agent talks, a conversation: they rang us, or it was the campaign's
#: own (a call back about that try among them); somebody else's call to them is
#: `campaigns.skip_recent_days`' to judge. Where it plays a message, hearing that message.
_SETTLES_THEIR_TRY: Final = (
    "cc.attempts > 0 AND was.id = cc.last_call_id AND was.created_at < k.created_at "
    f"AND cc.phone_e164 = {_PARTY} AND CASE "
    "WHEN (SELECT cm.plays_message FROM campaigns cm WHERE cm.id = cc.campaign_id) "
    "THEN k.played_s IS NOT NULL AND k.campaign_id = cc.campaign_id AND k.status = 'completed' "
    "ELSE (k.direction = 'inbound' OR k.campaign_id = cc.campaign_id "
    f"  OR k.callback_of_call_id = was.id) AND {_SPOKE} END"
)
#: Every call that ends asks this, so it reaches the person through `(campaign_id, phone_e164)`:
#: the campaigns, and the party worked out once. A number compared with the party of the joined row
#: is no index condition under row security, and read every contact on file.
_WAITING_SPOKEN_SQL: Final = text(
    "UPDATE campaign_contacts cc SET status = 'connected', next_attempt_at = NULL, "
    "waiting_rule = NULL, waiting_reason = NULL, updated_at = now() "
    "FROM calls k, calls was, campaigns held "
    # `failed` too: out of tries, they would be called again among those never reached.
    "WHERE k.id = :call AND cc.tenant_id = k.tenant_id AND cc.status IN ('pending', 'failed') "
    "AND held.id = cc.campaign_id "
    f"AND cc.phone_e164 = (SELECT {_PARTY} FROM calls k WHERE k.id = :call) "
    f"AND {_SETTLES_THEIR_TRY}"
)
_SINCE_THEIR_TRY: Final = (
    "FROM calls was JOIN calls k ON k.tenant_id = was.tenant_id "
    "WHERE (k.to_e164 = cc.phone_e164 OR k.from_e164 = cc.phone_e164 OR k.caller_id_hidden) "
    f"AND {_SETTLES_THEIR_TRY}"
)
_SPOKEN_SINCE_SQL: Final = text(
    "UPDATE campaign_contacts cc SET status = 'connected', next_attempt_at = NULL, "
    "updated_at = now() WHERE cc.id = :contact AND cc.status = 'dialing' "
    f"AND EXISTS (SELECT 1 {_SINCE_THEIR_TRY})"
)
#: NULL: no such call. False: there is one, and what it came to is not written yet.
_SPOKEN_BEFORE_DIAL_SQL: Final = text(
    f"SELECT (SELECT bool_or(NOT {being_written_sql('k')}) {_SINCE_THEIR_TRY}) "
    "FROM campaign_contacts cc WHERE cc.id = :contact AND cc.status = 'dialing'"
)
_UNCLAIM_SPOKEN_SQL: Final = text(
    "UPDATE campaign_contacts SET status = 'connected', attempts = greatest(attempts - 1, 0), "
    "last_attempt_at = :prior_at, next_attempt_at = NULL, updated_at = now() "
    "WHERE id = :contact AND status = 'dialing'"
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
    # A call that plays a message again takes a campaign's own try and is handed back as one.
    "WHERE k.id = :call AND cc.last_call_id = k.id AND cc.status = 'dialing' "
    "AND k.played_s IS NULL"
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
    # In English once the call's own language pass has written the line (D-1221).
    f"LEFT JOIN LATERAL (SELECT t.speaker, {shown_line('t')} AS words "
    " FROM transcript_turns t WHERE t.call_id = c.id AND btrim(t.text_redacted) <> '' "
    " ORDER BY t.idx DESC LIMIT 1) said ON true "
    f"{_WAITING} AND (CAST(:cid AS uuid) IS NULL OR cc.campaign_id = :cid) "
    "ORDER BY c.created_at DESC, c.id DESC LIMIT :limit"
)

#: For the lists that would otherwise name the same person a second time. Takes `:days`
#: (`listed_days`).
WAITING_CALLS_SQL: Final = f"SELECT c.id {_FROM}{_WAITING}"
#: Their numbers, for a list that has the person by number.
WAITING_NUMBERS_SQL: Final = f"SELECT cc.phone_e164 {_FROM}{_WAITING}"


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
    every campaign whose call to them we had cut short before it, and on one that had not
    reached them (`_SETTLES_THEIR_TRY`)."""
    settled = rowcount_of(await session.execute(_SPOKEN_SQL, {"call": call_id}))
    return settled + rowcount_of(await session.execute(_WAITING_SPOKEN_SQL, {"call": call_id}))


async def spoken_since(session: AsyncSession, contact_id: UUID) -> bool:
    """The contact's try reached nobody, and they have been spoken with since it: reached, and
    nothing more is owed. `settle_spoken` asked while the try was not filed yet, as it is when
    they ring back within the minute."""
    return bool(rowcount_of(await session.execute(_SPOKEN_SINCE_SQL, {"contact": contact_id})))


async def spoken_before_dial(
    session: AsyncSession, contact_id: UUID, *, prior_at: datetime | None
) -> Literal["spoken", "being_written"] | None:
    """Asked of a contact claimed for its next try and not dialled yet, whose last call is still
    the try before (`prior_at` its time): somebody has spoken with them since, so the claim is
    undone and they are reached; or a call with them is over and not written up yet, so wait.

    `settle_spoken` runs at the end of a call's write-up, minutes after it when a step of that is
    tried again, and finds nobody waiting once this claim is made."""
    written = await session.scalar(_SPOKEN_BEFORE_DIAL_SQL, {"contact": contact_id})
    if written is None:
        return None
    if not written:
        return "being_written"
    await settle_unrung(session, contact_id, prior_at=prior_at)
    return "spoken"


async def settle_unrung(
    session: AsyncSession, contact_id: UUID, *, prior_at: datetime | None
) -> None:
    """A contact claimed for a try nobody needs any more: the try is handed back, and the campaign
    is through with them."""
    await session.execute(_UNCLAIM_SPOKEN_SQL, {"contact": contact_id, "prior_at": prior_at})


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
    "WAITING_NUMBERS_SQL",
    "CutShortPerson",
    "claim_for_call",
    "listed_days",
    "people",
    "put_back",
    "settle_answered",
    "settle_spoken",
    "settle_unrung",
    "spoken_before_dial",
    "spoken_since",
]
