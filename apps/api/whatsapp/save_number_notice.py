"""What the owner is told about a "save our number" message that is switched on (D-1159).

Until D-1152 WHYB Voice sent it from its own WhatsApp and paid for it. An account that had it on
then would otherwise find it stopped, or on its card, without a word. Two facts, both read live and
shown in Needs attention and the bell (`crm/attention.save_number_message`), never sent anywhere:

* `stopped`: nothing can carry the message, because no WhatsApp is connected, or because the one
  connected belongs to another company and the message was never added there. True for any account
  with the switch on, whenever it was turned on: disconnecting stops the message too.
* `charged`: it goes through Meta, and the switch was on before the message moved
  (`organizations.save_number_moved_at`). Until the owner says they have read it, or uses the
  switch, whose own panel says who pays.

Other states (Meta reviewing the words, a number that cannot send) are the WhatsApp screen's own.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.db.result import rowcount_of
from apps.api.whatsapp import caller_messages as cm

#: `since`: when it became so, which is what the bell counts as new. A pasted key leaves no
#: record of its removal, so the account's own last change stands in for it.
_READ = text(
    "SELECT o.save_number_message_enabled, o.save_number_moved_at, COALESCE(GREATEST("
    "o.save_number_moved_at, (SELECT max(a.disconnected_at) FROM whatsapp_accounts a)), "
    "o.updated_at) FROM organizations o"
)


@dataclass(frozen=True, slots=True)
class Notice:
    state: Literal["stopped", "charged"]
    since: datetime
    #: The state the message is in (`caller_messages.State`), for which way out to offer.
    because: cm.State


async def read(session: AsyncSession) -> Notice | None:
    row = (await session.execute(_READ)).first()
    if row is None or not row[0]:
        return None
    ready = await cm.readiness(session, "save_number")
    if ready.state in ("not_connected", "provider_setup"):
        return Notice("stopped", row[2], ready.state)
    moved_at: datetime | None = row[1]
    own_meta_key = any(route.provider == "meta_cloud" for route in ready.routes)
    if moved_at is None or not (ready.account is not None or own_meta_key):
        return None
    connected = ready.account.connected_at if ready.account is not None else None
    return Notice("charged", max(moved_at, connected or moved_at), ready.state)


async def settle(session: AsyncSession) -> bool:
    """The owner has read who pays. False when there was nothing to settle."""
    done = await session.execute(
        text(
            "UPDATE organizations SET save_number_moved_at = NULL "
            "WHERE save_number_moved_at IS NOT NULL"
        )
    )
    return rowcount_of(done) > 0


__all__ = ["Notice", "read", "settle"]
