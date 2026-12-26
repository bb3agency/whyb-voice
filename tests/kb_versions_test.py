"""Going back to an earlier version of what a client's agents know (FLOWS §7).

The list an operator chooses from holds only what can really be put back, says who made each
version and when it was live, and says when it is cut; the put-back changes what a caller is
answered with; and it is refused where it would take away facts the client still sees, or
bring back what the client removed.
"""

from __future__ import annotations

import uuid

import pytest
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.kb import picks, service, store, versions
from apps.api.main import app
from apps.api.teach import facts
from apps.api.worker.in_call_knowledge import search_knowledge
from apps.workers import kb_ingest
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import text
from tests.call_handling_test import _operator, _tenant

pytestmark = [pytest.mark.rls]

OLD = "The visit fee is 500 rupees for every patient."
NEW = "The visit fee is 900 rupees for every patient."


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


def _at(tenant_id: uuid.UUID, source_id: object, what: str) -> str:
    return f"/v1/admin/tenants/{tenant_id}/kb/{source_id}/{what}"


async def _live(
    tenant_id: uuid.UUID, body: str, *, name: str = "Fees", by: uuid.UUID | None = None
) -> uuid.UUID:
    """A typed note saved and gone live, the way the workers do it."""
    async with tenant_session(tenant_id) as session:
        made = await service.submit_source(
            session, tenant_id=tenant_id, name=name, body=body, submitted_by=by, auto_approve=True
        )
    async with tenant_session(tenant_id) as session:
        await service.publish_source(session, tenant_id=tenant_id, source_id=made["id"])
    return uuid.UUID(str(made["id"]))


async def _read(tenant_id: uuid.UUID, source_id: uuid.UUID, who: dict[str, str]) -> Response:
    async with _client() as http:
        return await http.get(_at(tenant_id, source_id, "versions"), headers=who)


async def _put_back(tenant_id: uuid.UUID, source_id: uuid.UUID) -> Response:
    async with _client() as http:
        return await http.post(_at(tenant_id, source_id, "publish"), headers=await _operator())


def _owner(headers: dict[str, str]) -> uuid.UUID:
    return uuid.UUID(headers["Authorization"].rsplit(":", 1)[1])


async def test_the_list_says_who_made_each_version_and_when_it_was_live() -> None:
    tenant_id, _agent, headers = await _tenant()
    operator = await _operator()
    owner = _owner(headers)
    first = await _live(tenant_id, OLD, by=owner)
    second = await _live(tenant_id, NEW, by=_owner(operator))
    third = await _live(tenant_id, "The visit fee is 950 rupees.", by=owner)

    answer = await _read(tenant_id, third, operator)
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert body["cut"] is False
    assert [
        (v["source_id"], v["version"], v["made_by"], v["person"]) for v in body["versions"]
    ] == [
        (str(second), 2, "operator", "Ops"),
        (str(first), 1, "client", f"{owner}@example.com"),
    ]
    assert all(v["live_from"] and v["chunks"] == 1 for v in body["versions"])
    async with _client() as http:
        listed = (await http.get("/v1/kb/sources?status=approved", headers=headers)).json()
    assert [(s["id"], s["earlier_versions"]) for s in listed] == [(str(third), 2)]


async def test_a_version_put_back_is_what_a_caller_is_told() -> None:
    tenant_id, _agent, headers = await _tenant()
    first = await _live(tenant_id, OLD)
    second = await _live(tenant_id, NEW)
    asked = {"tenant_id": tenant_id, "question": "What is the visit fee?"}
    assert "900" in str(await search_knowledge(**asked))  # type: ignore[arg-type]

    done = await _put_back(tenant_id, first)
    assert done.status_code == 200, done.text
    told = str(await search_knowledge(**asked))  # type: ignore[arg-type]
    assert "500" in told and "900" not in told

    # The way forward again is the same list.
    again = (await _read(tenant_id, first, await _operator())).json()
    assert [v["source_id"] for v in again["versions"]] == [str(second)]
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT object_id FROM audit_log WHERE tenant_id = :t AND action = 'kb.published'"
            ),
            {"t": tenant_id},
        )
        assert list(rows.scalars()) == [str(first)]

    # The client's own page shows the note in use, not removed, and a campaign that picked it
    # reads the version the agents do.
    async with tenant_session(tenant_id) as session:
        (note,) = await store.list_notes(session)
    assert (note.id, note.state, note.version) == (first, "in_use", 1)
    del headers


async def test_a_campaign_that_picked_the_note_follows_it_back() -> None:
    from apps.api.campaigns import service as campaigns
    from apps.api.campaigns.workspace import CAMPAIGN_PICKS

    tenant_id, agent_id, _headers = await _tenant()
    first = await _live(tenant_id, OLD)
    second = await _live(tenant_id, NEW)
    async with tenant_session(tenant_id) as session:
        campaign_id = await campaigns.create_campaign(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            name="Reminders",
            classification="service",
            number_id=None,
            dlt_template_id=None,
            concurrency=1,
        )
        await picks.add_pick(
            session,
            CAMPAIGN_PICKS,
            tenant_id=tenant_id,
            holder_id=campaign_id,
            kb_source_id=second,
            created_by=None,
        )
    assert (await _put_back(tenant_id, first)).status_code == 200
    async with tenant_session(tenant_id) as session:
        found = await picks.read_picks(session, CAMPAIGN_PICKS, [campaign_id])
    assert found[campaign_id] == [first]


async def test_a_note_removed_after_a_put_back_comes_back_as_it_last_was() -> None:
    tenant_id, _agent, _headers = await _tenant()
    first = await _live(tenant_id, OLD)
    await _live(tenant_id, NEW)
    assert (await _put_back(tenant_id, first)).status_code == 200
    async with tenant_session(tenant_id) as session:
        await store.remove_note(session, tenant_id=tenant_id, source_id=first)
    async with tenant_session(tenant_id) as session:
        assert await store.restore_note(session, tenant_id=tenant_id, source_id=first) == 1


async def test_the_taught_facts_are_never_put_back_as_a_list() -> None:
    tenant_id, _agent, headers = await _tenant()
    sources: list[uuid.UUID] = []
    for fact in ("Parking is free behind the shop.", "We close on Sundays."):
        async with tenant_session(tenant_id) as session:
            await facts.add_facts(
                session,
                tenant_id=tenant_id,
                texts=[fact],
                origin="taught",
                teaching_id=None,
                created_by=None,
                auto_approve=True,
            )
            newest = await session.execute(
                text("SELECT id FROM kb_sources WHERE name = :n ORDER BY version DESC LIMIT 1"),
                {"n": facts.FACTS_SOURCE_NAME},
            )
            sources.append(newest.scalar_one())
        async with tenant_session(tenant_id) as session:
            await service.publish_source(session, tenant_id=tenant_id, source_id=sources[-1])

    refused = await _put_back(tenant_id, sources[0])
    assert refused.status_code == 422, refused.text
    assert refused.json()["type"].endswith("/kb_facts_not_put_back")
    assert "Knowledge page" in refused.json()["remediation"]
    assert (await _read(tenant_id, sources[1], await _operator())).json()["versions"] == []
    async with _client() as http:
        listed = (await http.get("/v1/kb/sources?status=approved", headers=headers)).json()
    assert [s["earlier_versions"] for s in listed] == [0]


async def test_what_the_client_removed_stays_removed() -> None:
    tenant_id, _agent, _headers = await _tenant()
    first = await _live(tenant_id, OLD)
    second = await _live(tenant_id, NEW)
    async with tenant_session(tenant_id) as session:
        await store.remove_note(session, tenant_id=tenant_id, source_id=second)

    for version in (first, second):
        refused = await _put_back(tenant_id, version)
        assert refused.status_code == 422, refused.text
        assert refused.json()["type"].endswith("/kb_item_removed")
        assert "Knowledge page" in refused.json()["remediation"]
    assert (await _read(tenant_id, second, await _operator())).json()["versions"] == []


async def test_only_what_was_live_and_still_has_its_words_is_offered() -> None:
    tenant_id, _agent, _headers = await _tenant()
    emptied = await _live(tenant_id, OLD)
    async with tenant_session(tenant_id) as session:
        refused = await service.submit_source(
            session, tenant_id=tenant_id, name="Fees", body="The fee is 600 rupees."
        )
        await service.reject_source(session, source_id=refused["id"], reason="Not right")
        await session.execute(text("DELETE FROM kb_documents WHERE source_id = :s"), {"s": emptied})
    newest = await _live(tenant_id, NEW)
    assert (await _read(tenant_id, newest, await _operator())).json()["versions"] == []


async def test_a_long_history_says_that_it_is_cut(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(versions, "MAX_VERSIONS", 2)
    tenant_id, _agent, _headers = await _tenant()
    made = [await _live(tenant_id, f"The visit fee is {n}00 rupees.") for n in range(1, 5)]
    body = (await _read(tenant_id, made[-1], await _operator())).json()
    assert body["cut"] is True
    assert [v["version"] for v in body["versions"]] == [3, 2]


async def test_the_list_is_an_operators_and_one_clients() -> None:
    tenant_id, _agent, headers = await _tenant()
    other, _other_agent, _other = await _tenant()
    mine = await _live(tenant_id, OLD)
    assert (await _read(tenant_id, mine, headers)).status_code in (401, 403)
    assert (await _read(other, mine, await _operator())).status_code == 404


async def test_a_page_put_back_waits_for_the_page_to_change_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The daily read finds the page still differs from the version put back. That difference is
    the one the operator went back from, so it is not filed again; the page's NEXT change is."""
    tenant_id, _agent, headers = await _tenant()
    owner = _owner(headers)
    page: dict[str, bytes] = {"now": b"<p>Open 9 to 9 every day of the week</p>"}

    async def fetched(url: str) -> bytes | None:
        if url == "https://example.com/":
            return None
        return page["now"]

    monkeypatch.setattr(kb_ingest, "_fetch_page", fetched)
    ids: list[tuple[uuid.UUID, uuid.UUID]] = []
    for body, by in ((b"<p>Open 9 to 5 every day of the week</p>", owner), (page["now"], None)):
        async with tenant_session(tenant_id) as session:
            source_id, _version, _status = await service.insert_source_version(
                session,
                tenant_id=tenant_id,
                name="Hours page",
                kind="url",
                uri="https://example.com/hours",
                submitted_by=by,
                auto_approve=True,
                approver=owner,
            )
            upload_id = uuid.uuid4()
            await session.execute(
                text(
                    "INSERT INTO kb_uploads (id, tenant_id, source_id, source_kind, source_url, "
                    "ingest_status, content_digest, created_at, updated_at) VALUES "
                    "(:id, :t, :s, 'url', 'https://example.com/hours', 'processed', :d, "
                    "now(), now())"
                ),
                {
                    "id": upload_id,
                    "t": tenant_id,
                    "s": source_id,
                    "d": kb_ingest.page_digest(body),
                },
            )
            await session.execute(
                text(
                    "INSERT INTO kb_documents (id, tenant_id, source_id, idx, content, created_at, "
                    "updated_at) VALUES (gen_random_uuid(), :t, :s, 0, :c, now(), now())"
                ),
                {"t": tenant_id, "s": source_id, "c": body.decode()[3:-4]},
            )
        async with tenant_session(tenant_id) as session:
            await service.publish_source(session, tenant_id=tenant_id, source_id=source_id)
        ids.append((source_id, upload_id))
    (old, old_upload), (new, _new_upload) = ids

    offered = (await _read(tenant_id, new, await _operator())).json()["versions"]
    assert [(v["made_by"], v["version"]) for v in offered] == [("client", 1)]
    assert (await _put_back(tenant_id, old)).status_code == 200
    back = (await _read(tenant_id, old, await _operator())).json()["versions"]
    assert [(v["made_by"], v["person"]) for v in back] == [("read_again", None)]

    async def reread() -> bool:
        return await kb_ingest._recheck_link(
            upload_id=old_upload,
            tenant_id=tenant_id,
            url="https://example.com/hours",
            known_digest=kb_ingest.page_digest(b"<p>Open 9 to 5 every day of the week</p>"),
            name="Hours page",
        )

    assert await reread() is False, "the page the operator went back from came straight back"
    page["now"] = b"<p>Open 10 to 6 every day of the week</p>"
    assert await reread() is True
