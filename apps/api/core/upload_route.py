"""A route that takes a file asks who is sending it before the file is taken in.

FastAPI reads a form to its end before it runs a route's dependencies (`fastapi/routing.py`,
`get_request_handler`), and Starlette keeps what is over 1 MB in `/tmp`. That is one small place
in memory for everybody (256 MB, `compose.prod.yml`), so without this somebody with no sign-in
could fill it, and nobody's file would arrive until they stopped.

An account sends a few files at a time for the same reason. The next one waits its turn: its bytes
stay with the browser, because nothing asks for them yet.

Every router with a `File` or `Form` route is made with `route_class=UploadRoute`
(`tests/upload_sign_in_first_test.py` walks the live routes).
"""

from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import AsyncIterator, Callable, Coroutine
from contextlib import asynccontextmanager
from typing import Any, Final

from fastapi import Request, Response, params
from fastapi.routing import APIRoute

from apps.api.core.auth import current_admin, current_any
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import route_realms

#: Files one account may be sending to one process at once. At the largest a file may be
#: (`kb.uploads.MAX_UPLOAD_BYTES`), under a third of `/tmp`.
AT_ONCE: Final = 4
#: The longest a file waits for its turn. Inside the edge's 60 s for a request that moves nothing.
WAIT_S: Final = 40.0
_LOOK_AGAIN_S: Final = 0.25

_sending: Counter[object] = Counter()


def takes_a_form(route: APIRoute) -> bool:
    return route.body_field is not None and isinstance(route.body_field.field_info, params.Form)


@asynccontextmanager
async def _turn(sender: object) -> AsyncIterator[None]:
    waited = 0.0
    while _sending[sender] >= AT_ONCE:
        if waited >= WAIT_S:
            raise ProblemError(
                kind="transient",
                code="uploads_in_progress",
                title="Your other files are still being sent",
                detail=f"We take {AT_ONCE} files at a time.",
                remediation="Wait until they are done, then send this one again.",
                status=429,
                headers={"Retry-After": "30"},
            )
        await asyncio.sleep(_LOOK_AGAIN_S)
        waited += _LOOK_AGAIN_S
    _sending[sender] += 1
    try:
        yield
    finally:
        _sending[sender] -= 1
        if _sending[sender] <= 0:
            del _sending[sender]


class UploadRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handle = super().get_route_handler()
        if not takes_a_form(self):
            return handle
        who = current_admin if route_realms(self) == {"admin"} else current_any

        async def signed_in_first(request: Request) -> Response:
            # Remembered on the request, so the route's own check does not look again.
            principal: Principal = await who(request)
            async with _turn(principal.tenant_id or principal.user_id):
                return await handle(request)

        return signed_in_first


__all__ = ["AT_ONCE", "WAIT_S", "UploadRoute", "takes_a_form"]
