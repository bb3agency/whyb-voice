"""Get a call's actions ready while the agent is still saying hello.

A client's booking, lookup or message runs while the caller waits in silence, and two parts of
that wait do not depend on what the caller says: a fresh access token from the client's
connection, and an open connection to the service. Both are fetched here when the call opens.

Nothing is sent on the client's behalf: the token request is the one the action would have made,
and the connection is opened with a bare request that carries no credential. Whatever fails here
is left for the action itself, which meets it, reports it and tells the caller as it always has.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable
from typing import Final
from urllib.parse import urlsplit
from uuid import UUID

import httpx

from apps.api.actions import crm, oauth
from apps.api.actions.credentials import (
    CredentialUnusableError,
    ResolvedCredential,
    resolve_credential,
)
from apps.api.actions.execution import (
    REQUEST_TIMEOUT_S,
    access_for_call,
    keep_replaced_refresh,
    refresh_was_replaced,
)
from apps.api.actions.jobs import in_call_tools
from apps.api.actions.service import LoadedTool
from apps.api.actions.whatsapp import META_GRAPH_HOST
from apps.api.billing.payments import BASE_URL as RAZORPAY_API
from apps.api.campaigns.job_ref import Job
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session
from apps.api.integrations.egress_guard import egress_client

log = get_logger(__name__)

#: All of it. Past this the caller is already talking, and the action fetches its own.
READY_BUDGET_S: Final = 8.0
#: A token with less than this left is renewed now rather than in the middle of the call.
TOKEN_LEFT_S: Final = 600.0

#: Where each kind of action sends its requests. The client's own system and their sheet's CRM
#: are not here: a server we do not know gets only the requests the client set up.
_HOST_OF_KIND: Final[dict[str, str]] = {
    "calendar": "https://www.googleapis.com/",
    "sheets": "https://sheets.googleapis.com/",
    "payment_link": f"{RAZORPAY_API}/",
}
_HOST_OF_PROVIDER: Final[dict[str, str]] = {
    "meta_cloud": f"{META_GRAPH_HOST}/",
    "aisensy": "https://backend.aisensy.com/",
    "interakt": "https://api.interakt.ai/",
    "sheet": "https://sheets.googleapis.com/",
    "hubspot": f"{crm.HUBSPOT_API}/",
}

_READYING: set[asyncio.Task[None]] = set()


def make_ready_soon(tenant_id: UUID, agent_id: UUID, job: Job | None) -> None:
    """Beside the call and never before it: the caller is answered at once either way."""
    task = asyncio.create_task(make_ready(tenant_id, agent_id, job))
    _READYING.add(task)
    task.add_done_callback(_READYING.discard)


async def make_ready(tenant_id: UUID, agent_id: UUID, job: Job | None) -> None:
    try:
        async with asyncio.timeout(READY_BUDGET_S):
            await _make_ready(tenant_id, agent_id, job)
    except Exception as exc:  # the action itself meets and reports whatever this was
        log.info(
            "actions_not_made_ready",
            extra={"agent_id": str(agent_id), "error": type(exc).__name__},
        )


async def _make_ready(tenant_id: UUID, agent_id: UUID, job: Job | None) -> None:
    async with tenant_session(tenant_id) as session:
        tools = await in_call_tools(session, agent_id=agent_id, job=job)
        accounts: dict[UUID, tuple[LoadedTool, ResolvedCredential]] = {}
        for tool in tools:
            if tool.credential_id is None or tool.credential_id in accounts:
                continue
            try:
                held = await resolve_credential(
                    session, tenant_id=tenant_id, credential_id=tool.credential_id
                )
            except CredentialUnusableError:
                continue
            if held is not None and held.kind in oauth.OAUTH_KINDS:
                accounts[tool.credential_id] = (tool, held)
    # The database is let go before anybody outside is asked.
    hosts = _hosts(tools, [held for _, held in accounts.values()])
    if not hosts and not accounts:
        return
    async with egress_client(timeout=REQUEST_TIMEOUT_S, follow_redirects=False) as http:
        results = await asyncio.gather(
            *(_renew(tenant_id, tool, held, http) for tool, held in accounts.values()),
            *(_open(host, http) for host in hosts),
            return_exceptions=True,
        )
    failed = sorted({type(r).__name__ for r in results if isinstance(r, BaseException)})
    if failed:
        log.info("actions_partly_ready", extra={"agent_id": str(agent_id), "errors": failed})


async def _renew(
    tenant_id: UUID, tool: LoadedTool, held: ResolvedCredential, http: httpx.AsyncClient
) -> None:
    assert tool.credential_id is not None
    await access_for_call(
        held, credential_id=tool.credential_id, client=http, min_left_s=TOKEN_LEFT_S
    )
    if refresh_was_replaced(tool.credential_id, held):
        async with tenant_session(tenant_id) as session:
            await keep_replaced_refresh(session, tool=tool, cred=held)


async def _open(url: str, http: httpx.AsyncClient) -> None:
    await http.head(url)


def _hosts(tools: Iterable[LoadedTool], accounts: Iterable[ResolvedCredential]) -> set[str]:
    hosts: set[str] = set()
    for tool in tools:
        if tool.kind in _HOST_OF_KIND:
            hosts.add(_HOST_OF_KIND[tool.kind])
        message = tool.config.get("message")
        sender = message.get("provider") if isinstance(message, dict) else None
        hosts.update(
            _HOST_OF_PROVIDER[p] for p in (tool.provider, sender) if p in _HOST_OF_PROVIDER
        )
    for held in accounts:
        domain = held.non_secret.get("api_domain")
        zoho = crm.zoho_api_domain(domain) if held.kind == "zoho_crm" else None
        if zoho is not None:
            hosts.add(f"https://{urlsplit(zoho).hostname}/")
    return hosts


__all__ = ["READY_BUDGET_S", "TOKEN_LEFT_S", "make_ready", "make_ready_soon"]
