"""What an owner whose own number forwards here must do when our number stops answering.

The forward is a setting on the owner's phone and no act of ours ends it: with the account closed,
the number held or the credit gone, their shop's callers still arrive here and reach nobody, and a
number we give up may belong to somebody else next. Every email that says our number stops says
this too, in the words for that owner's own line.
"""

from __future__ import annotations

from typing import Final

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.forwarding.codes import GUIDES

_JIO: Final = "Switch it off in the MyJio app, or in that phone's call settings."
_PROVIDER: Final = "Ask your phone company to switch it off."


def how_to_switch_off(line_kind: str, carrier: str) -> str:
    guide = GUIDES.get(carrier) if line_kind == "mobile" else None
    if guide is not None and guide.method == "app":
        return _JIO
    everything = next(
        (c.deactivate for c in (guide.codes if guide else ()) if c.condition == "everything"), None
    )
    if everything is None:
        return _PROVIDER
    return f"Dial {everything} on that phone, or switch it off in its call settings."


async def switch_off_words(session: AsyncSession) -> str | None:
    """How this client switches its forwarding off, or None when no number of theirs forwards."""
    rows = (
        await session.execute(
            text("SELECT line_kind, carrier FROM forwarded_lines ORDER BY created_at")
        )
    ).all()
    return " ".join(dict.fromkeys(how_to_switch_off(str(k), str(c)) for k, c in rows)) or None


__all__ = ["how_to_switch_off", "switch_off_words"]
