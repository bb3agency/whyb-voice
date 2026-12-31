"""A WhatsApp account that connects again gets back the messages it had (D-1162).

Disconnecting keeps the account's row and its messages as history, and Meta keeps the templates
themselves. Only our record says which detail stands in which blank, so a message an owner wrote or
changed can be sent again only from that record: read from Meta alone, `{{1}}` has no name, and the
client's own messages would be gone from the screen while their names stay taken at Meta.
"""

from __future__ import annotations

from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.whatsapp import graph, template_users, templates

#: Never at Meta, or no longer: nothing there to compare with.
_NOT_THERE: Final = frozenset({"draft", "submit_failed", "deleted"})

# The newest copy of each, and none the account holds under its new connection already.
_LEFT = (
    "SELECT DISTINCT ON (t.name, t.language) t.id, t.name, t.language, t.status, "
    "t.meta_template_id, t.body, t.button FROM whatsapp_templates t "
    "JOIN whatsapp_accounts a ON a.id = t.account_id "
    "WHERE a.waba_id = :waba AND a.status = 'disconnected' AND NOT EXISTS ("
    "SELECT 1 FROM whatsapp_templates n WHERE n.account_id = :aid AND n.name = t.name "
    "AND n.language = t.language) "
    "ORDER BY t.name, t.language, a.disconnected_at DESC NULLS LAST, t.updated_at DESC"
)


async def take_back(
    session: AsyncSession, *, tenant_id: UUID, account_id: UUID, waba_id: str, token: str
) -> int:
    """Move the messages of this WhatsApp account's last connection here, each as Meta holds it
    now. Returns how many."""
    rows = (await session.execute(text(_LEFT), {"waba": waba_id, "aid": account_id})).all()
    for row in rows:
        await session.execute(
            text(
                "UPDATE whatsapp_templates SET account_id = :aid, updated_at = now() WHERE id = :id"
            ),
            {"aid": account_id, "id": row.id},
        )
        if row.meta_template_id is not None and row.status not in _NOT_THERE:
            await _as_meta_has_it(session, row, tenant_id=tenant_id, waba_id=waba_id, token=token)
    return len(rows)


async def _as_meta_has_it(
    session: AsyncSession, row: Any, *, tenant_id: UUID, waba_id: str, token: str
) -> None:
    """Nobody told us of verdicts, changes or deletions while the account was disconnected."""
    template_id = UUID(str(row.id))
    try:
        held = await graph.find_template(
            waba_id=waba_id, token=token, name=str(row.name), language=str(row.language)
        )
    except graph.GraphError:
        # Unread is not approved: it waits, and the template check asks again.
        await templates.with_meta(
            session,
            template_id=template_id,
            tenant_id=tenant_id,
            meta_id=str(row.meta_template_id),
            meta_status=None,
        )
        return
    ours = graph.MessageParts(template_users.closed_up(str(row.body)), button=row.button)
    if held is None:
        await _mark(session, template_id, "deleted")
    elif not templates.can_stand_for(held, ours):
        # Its details or buttons were changed in WhatsApp Manager, and nothing says what the new
        # ones are.
        await _mark(session, template_id, "submit_failed")
    else:
        await templates.adopt(
            session,
            template_id=template_id,
            tenant_id=tenant_id,
            held=held,
            places=template_users.in_use(str(row.body)),
        )


async def _mark(session: AsyncSession, template_id: UUID, status: str) -> None:
    await session.execute(
        text(
            "UPDATE whatsapp_templates SET status = :s, meta_template_id = NULL, "
            "meta_status = NULL, decided_at = now(), updated_at = now() WHERE id = :id"
        ),
        {"s": status, "id": template_id},
    )


__all__ = ["take_back"]
