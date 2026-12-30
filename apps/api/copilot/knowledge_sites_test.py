"""Pip and whole websites, what a source says in short, and the owner's answer about calls
(D-1348, D-1349): found, opened, added, read further, answered, removed and diagnosed, each
through the call a chat makes.

`kb/sites` is stood in for by a small module over the same tables, so what is proven here is
Pip's half: what it asks of that module, what its cards say, and what is recorded.
"""

from __future__ import annotations

import json
import sys
import uuid
from types import ModuleType
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.api_security_test import _make_tenant

import apps.api.kb as kb_package
from apps.api.copilot import service, tools, write_tools
from apps.api.copilot.write_tools_test import _audit, _confirm, _principal, _user_of
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.kb import digest as digests
from apps.api.kb import service as kb_service
from apps.api.kb import store, uploads, versions
from apps.api.teach import knows

HOST = "sunrise.example"
CARD_COST = "Uses some of this month's AI help."


def _out(row: Any) -> dict[str, Any]:
    return {
        "id": row.id,
        "home_url": row.home_url,
        "host": row.host,
        "state": row.state,
        "detail": row.detail,
        "pages_read": row.held,
        "pages_found": row.pages_found,
        "can_read_more": row.pages_found > row.held,
        "pages": [],
        "digest": row.digest,
        "digest_state": row.digest_state,
        "read_at": row.read_at,
        "created_at": row.created_at,
    }


_SITES = (
    "SELECT k.*, (SELECT count(*) FROM kb_uploads u WHERE u.site_id = k.id) AS held FROM kb_sites k"
)


@pytest.fixture
def asked(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    """Every call Pip made of `kb/sites`, in order."""
    calls: list[tuple[str, dict[str, Any]]] = []
    fake = ModuleType("apps.api.kb.sites")

    async def list_sites(session: AsyncSession) -> list[dict[str, Any]]:
        return [_out(row) for row in await session.execute(text(_SITES))]

    async def get_site(session: AsyncSession, site_id: UUID) -> dict[str, Any]:
        row = (await session.execute(text(f"{_SITES} WHERE k.id = :id"), {"id": site_id})).first()
        if row is None:
            raise ProblemError.not_found("Website")
        return _out(row)

    async def add_site(session: AsyncSession, **kwargs: Any) -> dict[str, Any]:
        calls.append(("add", kwargs))
        site_id = await _site(session, kwargs["tenant_id"], state="reading")
        return await get_site(session, site_id)

    async def read_site(session: AsyncSession, **kwargs: Any) -> dict[str, Any]:
        calls.append(("read", kwargs))
        return await get_site(session, kwargs["site_id"])

    async def remove_site(session: AsyncSession, *, tenant_id: UUID, site_id: UUID) -> int:
        calls.append(("remove", {"site_id": site_id}))
        pages = (await store.pages_by_site(session, only=site_id))[site_id]
        for page in pages:
            await uploads.remove_upload(session, tenant_id=tenant_id, upload_id=page.upload_id)
        await session.execute(text("DELETE FROM kb_sites WHERE id = :id"), {"id": site_id})
        return len(pages)

    for one in (list_sites, get_site, add_site, read_site, remove_site):
        setattr(fake, one.__name__, one)
    monkeypatch.setitem(sys.modules, "apps.api.kb.sites", fake)
    monkeypatch.setattr(kb_package, "sites", fake, raising=False)
    return calls


async def _site(
    session: AsyncSession,
    tenant_id: UUID,
    *,
    state: str = "ready",
    found: int = 9,
    digest: digests.Digest | None = None,
) -> UUID:
    site_id = uuid.uuid4()
    await session.execute(
        text(
            "INSERT INTO kb_sites (id, tenant_id, home_url, host, state, pages_wanted, "
            "pages_found, digest, digest_state, created_at, updated_at) VALUES (:id, :t, :url, "
            ":host, :state, 15, :found, CAST(:digest AS jsonb), :written, now(), now())"
        ),
        {
            "id": site_id,
            "t": tenant_id,
            "url": f"https://{HOST}/",
            "host": HOST,
            "state": state,
            "found": found,
            "digest": None if digest is None else json.dumps(digest.stored()),
            "written": None if digest is None else "ready",
        },
    )
    return site_id


async def _source(
    session: AsyncSession,
    tenant_id: UUID,
    name: str,
    body: str,
    *,
    site_id: UUID | None = None,
    live: bool = True,
    digest: digests.Digest | None = None,
) -> UUID:
    """One text file, or a page of `site_id`, read and (unless `live` is off) in use."""
    source_id, _, _ = await kb_service.insert_source_version(
        session,
        tenant_id=tenant_id,
        name=name,
        kind="file" if site_id is None else "url",
        uri=None,
        submitted_by=None,
        auto_approve=False,
    )
    upload_id = uuid.uuid4()
    await session.execute(
        text(
            "INSERT INTO kb_uploads (id, tenant_id, source_id, source_kind, original_key, "
            "original_filename, source_url, ingest_status, read_state, site_id, created_at, "
            "updated_at) VALUES (:id, :t, :s, :kind, :key, :file, :url, 'processed', :read, "
            ":site, now(), now())"
        ),
        {
            "id": upload_id,
            "t": tenant_id,
            "s": source_id,
            "kind": "txt" if site_id is None else "url",
            "key": "kb/x.txt" if site_id is None else None,
            "file": "x.txt" if site_id is None else None,
            "url": None if site_id is None else f"https://{HOST}/{name.lower()}",
            "read": None if site_id is None else "ready",
            "site": site_id,
        },
    )
    await kb_service.store_extracted_text(
        session, tenant_id=tenant_id, source_id=source_id, body=body
    )
    if live:
        await kb_service.approve_source(session, source_id=source_id, approved_by=None)
        await kb_service.publish_source(session, tenant_id=tenant_id, source_id=source_id)
    if digest is not None:
        await digests.store_digest(
            session, upload_id=upload_id, site_id=None, digest=digest, of="x"
        )
    return upload_id


REPORT = digests.Digest(
    "A yearly report about the shops.",
    "investors",
    True,
    (digests.Point("place", "There are four shops in Guntur."),),
)


async def _read(tenant_id: UUID, name: str, args: dict[str, Any]) -> str:
    return await tools.run_read_tool(
        name,
        json.dumps(args),
        context=tools.ToolContext(tenant_id=tenant_id, role="owner", user_id=uuid.uuid4()),
        registry=service._read_tool_registry("client"),
    )


async def _find(tenant_id: UUID, **args: Any) -> str:
    empty = dict.fromkeys(("kind", "state", "find", "detail", "page"))
    return await _read(tenant_id, "knowledge_sources", {**empty, **args})


async def _card(tenant_id: UUID, token: str, name: str, args: dict[str, Any]) -> Any:
    principal = _principal(tenant_id, _user_of(token))
    return await write_tools.plan_write(
        name, json.dumps(args), actor=write_tools.actor_for(principal)
    )


async def _answer(tenant_id: UUID, token: str, ref: str, act: str) -> Any:
    card = await _card(tenant_id, token, "knowledge_refresh", {"item": ref, "act": act})
    return card, await _confirm(tenant_id, _user_of(token), card.token)


def _link(whole_site: bool | None) -> dict[str, Any]:
    return {"name": None, "url": f"https://www.{HOST}/", "whole_site": whole_site}


# --- a website ------------------------------------------------------------------------------


async def test_a_website_is_added_on_a_card_that_says_how_much_is_read(
    asked: list[tuple[str, dict[str, Any]]],
) -> None:
    tenant_id, _slug, token = await _make_tenant()
    card = await _card(tenant_id, token, "knowledge_link_add", _link(True))
    assert (card.title, card.cost) == ("Add your website to your knowledge", CARD_COST)
    assert f"www.{HOST}, up to 15" in card.summary and "go to every agent" in card.summary
    done = await _confirm(tenant_id, _user_of(token), card.token)
    assert done.applied and "few minutes" in done.detail
    [(name, given)] = asked
    assert name == "add" and given["auto_approve"] is True and given["submitted_by"]
    assert "kb.site_added" in [row[0] for row in await _audit(tenant_id)]

    # Still being read: a second ask is told so, and nothing is asked for again.
    with pytest.raises(write_tools.WriteRefusedError) as busy:
        await _card(tenant_id, token, "knowledge_link_add", _link(True))
    assert busy.value.plain == "We are still reading that website." and len(asked) == 1
    assert "being read" in await _find(tenant_id, kind="site")


async def test_one_page_is_still_one_page(asked: list[tuple[str, dict[str, Any]]]) -> None:
    tenant_id, _slug, token = await _make_tenant()
    card = await _card(tenant_id, token, "knowledge_link_add", _link(None))
    assert card.title == "Add a web page to your knowledge" and asked == []


async def test_a_website_stands_for_its_pages_and_opens_to_them(asked: object) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        public = digests.Digest(
            "A shop's website.", "callers", False, (digests.Point("hours", "Open till nine."),)
        )
        site_id = await _site(session, tenant_id, digest=public)
        prices = await _source(session, tenant_id, "Prices", "A saree is 900.", site_id=site_id)
        await _source(session, tenant_id, "About", "We are weavers.", site_id=site_id)
    listed = await _find(tenant_id, detail="full")
    assert f"{HOST} · website · agents use it" in listed and f"[site:{site_id}]" in listed
    assert "2 pages; more pages can be read" in listed and "Prices" not in listed
    # A page is found by its own name.
    assert f"[link:{prices}]" in await _find(tenant_id, find="prices")

    opened = await _find(tenant_id, find=f"site:{site_id}")
    assert "In short: A shop's website.\n- Open till nine.\nWritten for: callers" in opened
    assert f"- Prices · https://{HOST}/prices · in use [link:{prices}]" in opened
    page = await _find(tenant_id, find=f"link:{prices}")
    assert f"a page of {HOST} [site:{site_id}]" in page and "A saree is 900." in page


async def test_more_pages_are_read_only_where_there_are_more(
    asked: list[tuple[str, dict[str, Any]]],
) -> None:
    tenant_id, _slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        site_id = await _site(session, tenant_id, found=2)
        page = await _source(session, tenant_id, "Prices", "A saree is 900.", site_id=site_id)
    card, _done = await _answer(tenant_id, token, f"site:{site_id}", "read_more")
    assert card.summary == f"Read more pages of “{HOST}” (1 page), up to 50 in all."
    assert card.cost == CARD_COST
    (done, given), *rest = asked
    assert (done, given["site_id"], given["more"], rest) == ("read", site_id, True, [])
    assert given["auto_approve"] is True and given["submitted_by"], "its owner's own pages"
    _card_again, _done = await _answer(tenant_id, token, f"site:{site_id}", "read_again")
    assert asked[-1][1]["more"] is False

    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE kb_sites SET pages_found = 1"))
    for ref, said in (
        (f"site:{site_id}", "There are no more pages of that website to read."),
        (f"link:{page}", "Only a website has more pages to read."),
    ):
        with pytest.raises(write_tools.WriteRefusedError) as refused:
            await _card(tenant_id, token, "knowledge_refresh", {"item": ref, "act": "read_more"})
        assert refused.value.plain == said


async def test_a_website_is_removed_with_its_pages_and_never_renamed(asked: object) -> None:
    tenant_id, _slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        site_id = await _site(session, tenant_id)
        for name in ("Prices", "About"):
            await _source(session, tenant_id, name, f"{name} of the shop.", site_id=site_id)
    ref = f"site:{site_id}"
    for name, args in (
        ("knowledge_rename", {"item": ref, "name": "Our site"}),
        ("knowledge_note_save", {"item": ref, "text": "The shop closes at nine now."}),
    ):
        with pytest.raises(write_tools.WriteRefusedError) as refused:
            if name == "knowledge_rename":
                await write_tools.run_immediate(
                    name,
                    json.dumps(args),
                    principal=_principal(tenant_id, _user_of(token)),
                    seed=str(uuid.uuid4()),
                    ip=None,
                )
            else:
                await _card(tenant_id, token, name, args)
        assert "one of its pages" in refused.value.plain
    card = await _card(tenant_id, token, "knowledge_remove", {"item": ref, "put_back": None})
    assert f"“{HOST}” and 2 pages" in card.summary and "cannot be undone" in card.reversal
    done = await _confirm(tenant_id, _user_of(token), card.token)
    assert done.detail == "The website and 2 pages are off every agent and deleted."
    assert "kb.site_removed" in [row[0] for row in await _audit(tenant_id)]
    assert "website" not in await _find(tenant_id)


async def test_another_accounts_website_is_not_there(asked: object) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    other, _other_slug, other_token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        site_id = await _site(session, tenant_id)
        await _source(session, tenant_id, "Prices", "A saree is 900.", site_id=site_id)
    assert "no such item" in await _find(other, find=f"site:{site_id}")
    for name, args in (
        ("knowledge_refresh", {"item": f"site:{site_id}", "act": "keep_off_calls"}),
        ("knowledge_remove", {"item": f"site:{site_id}", "put_back": None}),
    ):
        with pytest.raises(write_tools.WriteRefusedError):
            await _card(other, other_token, name, args)


# --- what it says in short, and the owner's answer ------------------------------------------


async def test_a_report_is_asked_about_kept_off_and_used_again(asked: object) -> None:
    tenant_id, _slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        report = await _source(
            session, tenant_id, "Yearly report", "Sales grew. Four shops stay open.", digest=REPORT
        )
    ref = f"file:{report}"
    waiting = await _find(tenant_id, state="asked")
    assert "agents use it · ask the owner: use on calls?" in waiting and f"[{ref}]" in waiting
    opened = await _find(tenant_id, find=ref)
    assert "In short: A yearly report about the shops." in opened
    assert "investors, not callers" in opened and "It says it is private." in opened
    assert opened.index("In short") < opened.index("Sales grew.")

    card, done = await _answer(tenant_id, token, ref, "keep_off_calls")
    assert card.summary == (
        "Agents stop using “Yearly report” on calls. It stays in your knowledge."
    )
    assert (card.current, card.proposed) == ("Used on calls", "Kept off calls")
    assert done.detail == "It is off calls and still in your knowledge."

    kept = await _find(tenant_id, state="kept_off_calls")
    assert "kept off calls, your choice" in kept and "removed" not in kept
    async with tenant_session(tenant_id) as session:
        [item] = (await knows.what_it_knows(session)).items
        source_id = (await uploads.get_upload(session, report))["source_id"]
        with pytest.raises(ProblemError) as theirs:
            await versions.put_back(session, tenant_id=tenant_id, source_id=source_id)
    assert item.state == "kept_off_calls" and theirs.value.code == "kb_kept_off_calls"
    search = {"question": "how many shops", "scope": "everything"}
    assert "kept off calls, your choice" in await _read(tenant_id, "search_knowledge", search)
    said = await _read(tenant_id, "search_knowledge", {"question": "how many shops"})
    assert "Yearly report: kept off calls, the owner's own choice" in said
    why = await _read(tenant_id, "knowledge_diagnose", {"agent_id": None})
    assert "“Yearly report” is kept off calls, your choice." in why

    card, _done = await _answer(tenant_id, token, ref, "use_on_calls")
    assert card.summary == (
        "Agents may use “Yearly report” on calls. It says it is private. "
        "It was written for investors."
    )
    assert "agents use it" in await _find(tenant_id, find="yearly")
    acts = [row[0] for row in await _audit(tenant_id)]
    assert {"kb.kept_off_calls", "kb.used_on_calls"} <= set(acts)
    with pytest.raises(write_tools.WriteRefusedError) as already:
        await _answer(tenant_id, token, ref, "use_on_calls")
    assert already.value.plain == "Your agents already use this."


async def test_what_is_not_with_the_agents_yet_has_nothing_to_answer(asked: object) -> None:
    tenant_id, _slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        file = await _source(session, tenant_id, "Prices", "A saree is 900.", live=False)
    for act in ("use_on_calls", "keep_off_calls"):
        with pytest.raises(write_tools.WriteRefusedError) as early:
            await _answer(tenant_id, token, f"file:{file}", act)
        assert early.value.plain.startswith("Your agents do not have this yet")


async def test_the_answer_for_a_website_is_every_pages(
    asked: list[tuple[str, dict[str, Any]]],
) -> None:
    tenant_id, _slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        site_id = await _site(session, tenant_id, digest=REPORT)
        for name in ("Prices", "About"):
            await _source(session, tenant_id, name, f"{name} of the shop.", site_id=site_id)
    ref = f"site:{site_id}"
    # Its pages have no digest of their own: the website's says to ask.
    assert "ask the owner" in await _find(tenant_id, state="asked")
    card, _done = await _answer(tenant_id, token, ref, "keep_off_calls")
    assert f"“{HOST}” (2 pages)" in card.summary
    assert "website · kept off calls, your choice" in await _find(tenant_id)
    async with tenant_session(tenant_id) as session:
        live = await session.execute(text("SELECT id FROM kb_sources WHERE is_active"))
        assert live.first() is None
    said = await _read(tenant_id, "search_knowledge", {"question": "prices"})
    assert said.count(HOST) == 1

    # Reading it again would put new pages on calls against the answer.
    for name, args in (
        ("knowledge_refresh", {"item": ref, "act": "read_again"}),
        ("knowledge_link_add", _link(True)),
    ):
        with pytest.raises(write_tools.WriteRefusedError) as refused:
            await _card(tenant_id, token, name, args)
        assert refused.value.plain.startswith("You keep that website off calls.")
    assert asked == []
    await _answer(tenant_id, token, ref, "use_on_calls")
    assert "website · agents use it" in await _find(tenant_id)


async def test_the_pages_of_a_website_that_wait_are_approved_together(asked: object) -> None:
    tenant_id, _slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        site_id = await _site(session, tenant_id)
        for name in ("Prices", "About"):
            await _source(
                session, tenant_id, name, f"{name} of the shop.", site_id=site_id, live=False
            )
    card, _done = await _answer(tenant_id, token, f"site:{site_id}", "approve")
    assert card.summary == f"2 pages of “{HOST}” go to every agent."
    async with tenant_session(tenant_id) as session:
        states = (await session.execute(text("SELECT DISTINCT status FROM kb_sources"))).scalars()
        assert set(states) == {"approved"}
