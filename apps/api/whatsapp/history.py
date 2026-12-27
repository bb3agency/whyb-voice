"""What WHYB Voice sent from a client's own number, from the records each sender already
keeps (D-1148):

* a message to a lead, typed on their page or sent by a Follow-up: `lead_events`, where Meta's
  later "not delivered" is a second row with the same `message_ref`. A row written before rows
  named their account shows under every account;
* the two messages to callers (`caller_messages`): `lead_events` again for a person a campaign
  could not reach, `save_number_messages` for one who booked. One refused before this account was
  asked (do-not-call, hours, no opt-in) is on the person's own page, not here;
* a message an agent's action sent on or after a call: `action_invocations`, kept 90 days
  (`workers/action_audit.INVOCATION_LOG_DAYS`), for actions that use this account's key;
* an alert to the client's own team: `team_alerts`, for a contact that uses this account's key.

A number leaves here as its last four digits, as on every list (`crm/find`). The words of a
message are not kept anywhere, so only its name is shown. `sent` means Meta took it: none of
these rows proves that it arrived.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.crm.swipe import NOT_DELIVERED_RULE
from apps.api.whatsapp import templates

HISTORY_LIMIT: Final = 50

Source = Literal["lead", "caller", "call", "team"]
#: `unconfirmed`: the provider never answered, so the message may have gone.
Outcome = Literal["sent", "not_sent", "not_delivered", "unconfirmed"]


@dataclass(frozen=True, slots=True)
class SentMessage:
    id: UUID
    at: datetime
    source: Source
    outcome: Outcome
    #: The template's name, or the action's.
    what: str | None
    name: str | None
    phone_last4: str | None
    lead_id: UUID | None
    #: Our code for why a message to a caller did not go.
    reason: str | None = None


#: Each arm reads at most the page on its own, so a busy source cannot make the sort read the
#: whole table. `delivered` and `link_sent` are the two action outcomes that put a message on
#: WhatsApp (`actions/execution`), `not_delivered` is one Meta took and could not deliver
#: (`caller_messages.record_not_delivered`); every other outcome sent nothing.
_SQL: Final = """
(SELECT e.id, e.created_at AS at, 'lead' AS source,
        CASE WHEN e.payload->>'status' <> 'sent' THEN 'not_sent'
             WHEN e.payload->>'message_ref' IS NOT NULL AND EXISTS (
                 SELECT 1 FROM lead_events f WHERE f.lead_id = e.lead_id
                 AND f.type = 'notification' AND f.payload->>'status' = 'failed'
                 AND f.payload->>'message_ref' = e.payload->>'message_ref'
             ) THEN 'not_delivered' ELSE 'sent' END AS outcome,
        e.payload->>'template' AS what, l.name,
        right(l.phone_e164, 4) AS last4, l.id AS lead_id, NULL AS reason
   FROM lead_events e JOIN leads l ON l.id = e.lead_id AND l.deleted_at IS NULL
  WHERE e.type = 'notification' AND e.payload->>'channel' = 'whatsapp'
    AND e.payload->>'kind' = 'client_follow_up'
    AND e.payload->>'status' IN ('sent', 'failed')
    AND coalesce(e.payload->>'rule', '') <> :not_delivered
    AND (e.payload->>'account_id' IS NULL OR e.payload->>'account_id' IN (
        SELECT w.id::text FROM whatsapp_accounts w JOIN whatsapp_accounts this
        ON this.waba_id = w.waba_id WHERE this.id::text = :account))
  ORDER BY e.created_at DESC LIMIT :n)
UNION ALL
(SELECT e.id, e.updated_at, 'caller',
        CASE e.payload->>'status' WHEN 'delivered' THEN 'sent'
             WHEN 'not_delivered' THEN 'not_delivered'
             WHEN 'unanswered' THEN 'unconfirmed' ELSE 'not_sent' END,
        :missed_call, l.name, right(l.phone_e164, 4), l.id, NULLIF(e.payload->>'reason', '')
   FROM lead_events e JOIN leads l ON l.id = e.lead_id AND l.deleted_at IS NULL
  WHERE e.type = 'notification' AND e.payload->>'kind' = 'campaign_escalation'
    AND e.payload->>'account_id' = :account AND e.payload->>'status' NOT IN ('sending', 'scheduled')
  ORDER BY e.updated_at DESC LIMIT :n)
UNION ALL
(SELECT s.id, s.updated_at, 'caller',
        CASE WHEN s.status IN ('sent', 'not_delivered') THEN s.status
             WHEN s.refusal_code = 'whatsapp_unanswered' THEN 'unconfirmed'
             ELSE 'not_sent' END,
        :save_number, l.name,
        right(CASE WHEN c.direction = 'outbound' THEN c.to_e164 ELSE c.from_e164 END, 4), l.id,
        s.refusal_code
   FROM save_number_messages s LEFT JOIN calls c ON c.id = s.call_id
   LEFT JOIN leads l ON l.id = c.lead_id AND l.deleted_at IS NULL
  WHERE s.account_id = CAST(:account AS uuid) AND s.status NOT IN ('queued', 'scheduled')
  ORDER BY s.updated_at DESC LIMIT :n)
UNION ALL
(SELECT i.id, i.created_at, 'call',
        CASE i.status WHEN 'not_delivered' THEN 'not_delivered' ELSE 'sent' END, t.name, l.name,
        right(CASE WHEN c.direction = 'outbound' THEN c.to_e164 ELSE c.from_e164 END, 4), l.id,
        NULL
   FROM action_invocations i JOIN action_tools t ON t.id = i.tool_id
   LEFT JOIN calls c ON c.engine_call_id = i.call_ref
   LEFT JOIN leads l ON l.id = c.lead_id AND l.deleted_at IS NULL
  WHERE i.status IN ('delivered', 'link_sent', 'not_delivered')
    AND CASE t.kind WHEN 'whatsapp' THEN t.credential_id::text
        WHEN 'payment_link' THEN t.config->'message'->>'credential_id' END = :cred
  ORDER BY i.created_at DESC LIMIT :n)
UNION ALL
(SELECT a.id, coalesce(a.sent_at, a.updated_at), 'team',
        CASE a.status WHEN 'sent' THEN 'sent' ELSE 'not_sent' END,
        k.whatsapp_template, NULL, right(k.address, 4), NULL, NULL
   FROM team_alerts a JOIN team_alert_contacts k ON k.id = a.contact_id
  WHERE k.channel = 'whatsapp' AND a.status IN ('sent', 'failed')
    AND k.whatsapp_credential_id = CAST(:cred AS uuid)
  ORDER BY coalesce(a.sent_at, a.updated_at) DESC LIMIT :n)
ORDER BY at DESC LIMIT :n
"""


async def recent(
    session: AsyncSession, *, account_id: UUID, credential_id: UUID
) -> list[SentMessage]:
    rows = (
        await session.execute(
            text(_SQL),
            {
                "account": str(account_id),
                "cred": str(credential_id),
                "missed_call": templates.MISSED_CALL,
                "save_number": templates.SAVE_NUMBER,
                "n": HISTORY_LIMIT,
                "not_delivered": NOT_DELIVERED_RULE,
            },
        )
    ).all()
    return [
        SentMessage(
            id=UUID(str(r.id)),
            at=r.at,
            source=r.source,
            outcome=r.outcome,
            what=r.what,
            name=r.name,
            phone_last4=r.last4,
            lead_id=UUID(str(r.lead_id)) if r.lead_id is not None else None,
            reason=r.reason,
        )
        for r in rows
    ]


__all__ = ["HISTORY_LIMIT", "Outcome", "SentMessage", "Source", "recent"]
