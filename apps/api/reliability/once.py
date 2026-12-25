"""One press makes one thing: a create that answers a repeat of itself from the first answer.

For a write whose repeat is harmless to the outside world but leaves a second row (a campaign
draft, an inbound line, a logged data request). The browser holds one `Idempotency-Key` per
attempt until it has an answer, so the press after a lost answer carries the same key.

The claim, the work and the stored answer are ONE transaction, the caller's. So a refusal rolls
the claim back and the person may press again with the same key, and a second request arriving
while the first runs waits on the claim's unique index and then reads the stored answer. A
write that rings a phone or spends money cannot use this: its effect outlives a rollback
(`service.mark_idempotency_in_doubt`).

The key is honoured and not required: a caller that sends none creates as before.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Mapping
from typing import Any

from fastapi import Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.context import Principal
from apps.api.reliability.service import (
    body_hash,
    claim_idempotency,
    complete_idempotency,
    scope_key,
    sized_idempotency_key,
)


async def make_once[Made: BaseModel](
    session: AsyncSession,
    *,
    request: Request,
    principal: Principal,
    route: str,
    asked: Mapping[str, Any],
    made: type[Made],
    work: Callable[[], Awaitable[Made]],
) -> Made:
    """`work()` the first time this person sends this key to `route`, its stored answer after.

    `asked` is what the key stands for; the same key with something else is refused. It is
    hashed and stored, so name a person by their `subject_ref` and never by a phone number.
    """
    key = request.headers.get("Idempotency-Key")
    if not key:
        return await work()
    claim = await claim_idempotency(
        session,
        scope=scope_key(tenant_id=principal.tenant_id, user_id=principal.user_id),
        route=route,
        method="POST",
        key=sized_idempotency_key(key),
        request_hash=body_hash(dict(asked)),
    )
    if claim.state == "replay":
        return made.model_validate(claim.response_payload)
    result = await work()
    await complete_idempotency(
        session,
        claim=claim,
        response_status=201,
        response_payload=result.model_dump(mode="json"),
    )
    return result


__all__ = ["make_once"]
