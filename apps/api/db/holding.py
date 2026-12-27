"""Which clients hold something, in one read, so an operator's board opens only theirs.

`clients_holding()` asks each client under its own policy, one at a time (SECURITY INVOKER, the
shape of `kyc_hold_scan()`), so nothing is widened and a session without the operator's directory
gets nobody. It only names clients: every row a board shows is still read as that client, with
`enter_tenant` on one untenanted session rather than a session each.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

#: What may be asked about. `wanted` is, by kind: `qa_sample`, its id; `voices`, voice ids;
#: `voice_prefix`, one prefix; `live_languages_beyond`, the languages a live agent may speak
#: without being asked for; `engine_handles`, a handle pattern, the engine and its number
#: provider. The other kinds take none.
Kind = Literal[
    "whatsapp",
    "calling_number_notices",
    "vendor_deletions",
    "numbers",
    "new_numbers",
    "qa_sample",
    "voices",
    "voice_prefix",
    "live_languages_beyond",
    "engine_handles",
]

_SCAN: Final = text("SELECT scanned_tenant_id FROM clients_holding(:kind, CAST(:wanted AS text[]))")


async def clients_holding(
    directory: AsyncSession, kind: Kind, wanted: Sequence[str | None] = ()
) -> frozenset[UUID]:
    """The clients with at least one such row, closed and erased ones included.

    `directory` must be an `admin_session()`: the only one that lists clients."""
    rows = await directory.scalars(_SCAN, {"kind": kind, "wanted": list(wanted)})
    return frozenset(UUID(str(tenant_id)) for tenant_id in rows)


__all__ = ["Kind", "clients_holding"]
