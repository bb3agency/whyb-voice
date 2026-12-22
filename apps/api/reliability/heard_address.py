"""The address the words of one recorded call are sent to (D-1175).

Plivo's pages name no signature on that callback, so the address is the proof: it names one hearing
of one client and when it ends, signed with the intake key. The signature is in the query,
where nginx's log format takes it out of the access log (`infra/nginx/00-log-format`).
"""

from __future__ import annotations

import time
from typing import Final, Literal
from uuid import UUID

from apps.api.reliability.engine_intake_keys import heard_address_signed, sign_heard_address

HEARD_PATH: Final = "/hooks/v1/plivo/heard"
#: What an answer is noted, claimed and sealed under.
HEARD_PROVIDER: Final = "plivo_heard"
HEARD_EVENT: Final = "heard"
#: Longer than an asking waits for its answer (`workers/recording_hearings.ANSWER_WAIT`), so words
#: that come late are still taken: they were paid for.
VALID_FOR_S: Final = 24 * 3600

Verdict = Literal["ok", "mismatch", "stale"]


def _claim(tenant_id: UUID, hearing_id: UUID, until: int) -> str:
    return f"{tenant_id}/{hearing_id}/{until}"


def heard_address(base: str, *, tenant_id: UUID, hearing_id: UUID) -> str:
    until = int(time.time()) + VALID_FOR_S
    signature = sign_heard_address(_claim(tenant_id, hearing_id, until))
    path = f"{HEARD_PATH}/{tenant_id}/{hearing_id}"
    return f"{base.rstrip('/')}{path}?until={until}&signature={signature}"


def check_heard_address(
    *, tenant_id: UUID, hearing_id: UUID, until: int, signature: str
) -> Verdict:
    if not heard_address_signed(_claim(tenant_id, hearing_id, until), signature):
        return "mismatch"
    return "ok" if time.time() < until else "stale"


__all__ = [
    "HEARD_EVENT",
    "HEARD_PATH",
    "HEARD_PROVIDER",
    "VALID_FOR_S",
    "check_heard_address",
    "heard_address",
]
