"""Knowledge after the day it was added: replaced, removed, no longer opening, and the odd file.

1. A page that changes daily never pushes the files in use off the Knowledge page.
2. Remove takes the versions the item replaced, their files with them, and frees its name.
3. A campaign or line whose picked note was removed is written from what the agents know.
4. A page that stops opening, or turns into the site's front page, says so until it is back.
5. Marks nobody can see do not refuse a file, and an old page's punctuation is read.
6. "EMI" is asked for, though "emi" is a Telugu filler word, and the words people pay, send, park
   and ask the way with find the note that answers them.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns import workspace
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.kb import picks, service, store, uploads, versions
from apps.api.retrieval.pgvector import PgVectorRetriever
from apps.api.retrieval.query_terms import content, expansion
from apps.workers import kb_ingest, kb_read, script_context
from sqlalchemy import text
from tests.campaign_sources_audit_test import _campaign
from tests.conftest import FakeS3
from tests.kb_workflow_test import _tenant_with_published_agent
from whyb_shared.retrieval import RetrievalRequest

pytestmark = pytest.mark.rls


async def _tenant() -> UUID:
    tenant_id, _agent = await _tenant_with_published_agent()
    return UUID(str(tenant_id))


async def _file(
    tenant_id: UUID, words: str, *, name: str | None = None, filename: str = "prices.csv"
) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        row = await uploads.create_upload(
            session,
            tenant_id=tenant_id,
            name=name,
            filename=filename,
            content_type=None,
            data=words.encode(),
            submitted_by=None,
            auto_approve=True,
        )
    job = {
        "tenant_id": str(tenant_id),
        "source_id": str(row["source_id"]),
        "may_self_approve": True,
    }
    row["outcome"] = await kb_ingest.ingest_kb_source({"job_try": 1}, job)
    return row


async def _link(tenant_id: UUID, monkeypatch: pytest.MonkeyPatch, page: bytes) -> dict[str, Any]:
    async def opened(_url: str) -> bytes:
        return page

    monkeypatch.setattr(kb_ingest, "fetch_page", opened)
    async with tenant_session(tenant_id) as session:
        row = await uploads.create_link(
            session,
            tenant_id=tenant_id,
            name="Opening hours",
            url="https://example.com/hours",
            submitted_by=None,
            auto_approve=True,
        )
    job = {"tenant_id": str(tenant_id), "source_id": str(row["source_id"])}
    assert (await kb_ingest.ingest_kb_source({"job_try": 1}, job)).startswith("published")
    return row


async def test_a_page_that_changes_every_day_leaves_the_files_in_use_on_the_list(
    s3: FakeS3,
) -> None:
    tenant_id = await _tenant()
    in_use = await _file(tenant_id, "Item,Price\nTea,10\n")
    async with tenant_session(tenant_id) as session:
        for version in range(1, 6):
            source_id = uuid7()
            await session.execute(
                text(
                    "INSERT INTO kb_sources (id, tenant_id, kind, name, status, version, "
                    "is_active) VALUES (:id, :t, 'url', 'News', 'archived', :v, false)"
                ),
                {"id": source_id, "t": tenant_id, "v": version},
            )
            await session.execute(
                text(
                    "INSERT INTO kb_uploads (id, tenant_id, source_id, source_kind, source_url, "
                    "ingest_status) VALUES (:id, :t, :s, 'url', 'https://example.com', "
                    "'processed')"
                ),
                {"id": uuid7(), "t": tenant_id, "s": source_id},
            )
    async with tenant_session(tenant_id) as session:
        listed = await uploads.list_uploads(session, limit=3)
        rest = await uploads.list_uploads(session, limit=3, offset=3)
    assert listed[0]["id"] == in_use["id"]
    assert [row["review_state"] for row in listed] == ["approved", "archived", "archived"]
    # Past the first page nothing is missed and nothing comes twice, also at one same minute.
    assert len({row["id"] for row in listed + rest}) == len(listed) + len(rest) == 6


@pytest.mark.parametrize("went_back", [False, True])
async def test_removing_a_file_takes_its_other_versions_and_frees_its_name(
    s3: FakeS3, went_back: bool
) -> None:
    tenant_id = await _tenant()
    first = await _file(tenant_id, "Item,Price\nTea,10\n", name="Price list")
    second = await _file(tenant_id, "Item,Price\nTea,12\n", name="Price list")
    if went_back:
        async with tenant_session(tenant_id) as session:
            await versions.put_back(session, tenant_id=tenant_id, source_id=first["source_id"])
    in_use = first if went_back else second
    async with tenant_session(tenant_id) as session:
        await uploads.remove_upload(session, tenant_id=tenant_id, upload_id=in_use["id"])
    async with tenant_session(tenant_id) as session:
        left = await session.scalar(text("SELECT count(*) FROM kb_sources WHERE kind = 'file'"))
        named = await uploads.name_for_new_item(
            session, tenant_id=tenant_id, given=None, fallback="Price list"
        )
    async with untenanted_session() as session:
        dropped = (
            await session.execute(
                text(
                    "SELECT payload->>'upload_id' FROM outbox_messages "
                    "WHERE job = 'delete_kb_upload_objects' AND payload->>'tenant_id' = :t"
                ),
                {"t": str(tenant_id)},
            )
        ).scalars()
        assert set(dropped) == {str(first["id"]), str(second["id"])}
    assert left == 0
    assert named == "Price list"


async def test_a_picked_note_that_was_removed_does_not_leave_its_script_without_knowledge() -> None:
    tenant_id, campaign_id = await _campaign()

    async def note(name: str, words: str) -> UUID:
        async with tenant_session(tenant_id) as session:
            made = await service.submit_source(
                session, tenant_id=tenant_id, name=name, body=words, auto_approve=True
            )
            source_id = UUID(str(made["id"]))
            await service.publish_source(session, tenant_id=tenant_id, source_id=source_id)
        return source_id

    picked = await note("Old offer", "Half price until Diwali.")
    await note("About", "We build homes in Kompally.")
    async with tenant_session(tenant_id) as session:
        await workspace.set_sources(
            session,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
            kb_source_ids=[picked],
            created_by=None,
        )
        await store.remove_note(session, tenant_id=tenant_id, source_id=picked)
        found = await picks.read_picks(session, picks.CAMPAIGN_PICKS, [campaign_id])
    assert found[campaign_id] == []
    inputs = await script_context.holder_context(tenant_id, "campaign", campaign_id)
    assert ("About", "We build homes in Kompally.") in inputs.words

    async with tenant_session(tenant_id) as session:
        await store.restore_note(session, tenant_id=tenant_id, source_id=picked)
        found = await picks.read_picks(session, picks.CAMPAIGN_PICKS, [campaign_id])
    assert found[campaign_id] == [picked], "put back, it is picked again"


async def test_a_page_that_stops_opening_says_so_until_it_opens_again(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id = await _tenant()
    page = b"<html><body><p>Open 9 to 6, closed on Sunday</p></body></html>"
    row = await _link(tenant_id, monkeypatch, page)

    home = b"<html><body><p>Welcome to our shop</p></body></html>"

    async def check(answer: bytes | None) -> dict[str, Any]:
        async def fetched(url: str) -> bytes | None:
            return home if url == "https://example.com/" else answer

        monkeypatch.setattr(kb_ingest, "fetch_page", fetched)
        async with tenant_session(tenant_id) as session:
            digest = await session.scalar(
                text("SELECT content_digest FROM kb_uploads WHERE id = :u"), {"u": row["id"]}
            )
        await kb_ingest._recheck_link(
            upload_id=UUID(str(row["id"])),
            tenant_id=tenant_id,
            url="https://example.com/hours",
            known_digest=digest,
            name="Opening hours",
        )
        async with tenant_session(tenant_id) as session:
            return await uploads.get_upload(session, UUID(str(row["id"])))

    gone = await check(None)
    assert gone["is_live"] and gone["reaches_agents"]
    assert gone["read_detail"].startswith("This page has not opened since ")
    assert (await check(None))["read_detail"] == gone["read_detail"]
    assert (await check(page))["read_detail"] is None
    # The address is no longer there and the site answers it with its front page.
    assert (await check(home))["read_detail"] == gone["read_detail"]
    async with tenant_session(tenant_id) as session:
        versions_held = await session.scalar(
            text("SELECT count(*) FROM kb_sources WHERE name = 'Opening hours'")
        )
    assert versions_held == 1, "the front page's words never replaced the page's"
    assert (await check(page))["read_detail"] is None


@pytest.mark.parametrize("path", ["index.html", "?ref=whatsapp"])
async def test_another_address_of_the_front_page_goes_on_being_followed(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch, path: str
) -> None:
    """It answers like the front page because it is the front page, on the day it was linked too."""
    tenant_id = await _tenant()

    def page(price: int) -> bytes:
        words = f"Welcome to Sri Sai Homes in Kompally. A plot costs {price} rupees a yard."
        return f"<html><body><p>{words}</p></body></html>".encode()

    row = await _link(tenant_id, monkeypatch, page(300))

    async def fetched(url: str) -> bytes | None:
        return page(350)

    monkeypatch.setattr(kb_ingest, "fetch_page", fetched)
    async with tenant_session(tenant_id) as session:
        digest = await session.scalar(
            text("SELECT content_digest FROM kb_uploads WHERE id = :u"), {"u": row["id"]}
        )
    changed = await kb_ingest._recheck_link(
        upload_id=UUID(str(row["id"])),
        tenant_id=tenant_id,
        url=f"https://example.com/{path}",
        known_digest=digest,
        name="Opening hours",
    )
    assert changed, "the new price never reached the agents"
    async with tenant_session(tenant_id) as session:
        assert (await uploads.get_upload(session, UUID(str(row["id"]))))["read_detail"] is None


async def test_a_file_with_marks_nobody_can_see_is_read_without_them(s3: FakeS3) -> None:
    """A number copied out of a phone's contacts comes wrapped in U+202A and U+202C."""
    tenant_id = await _tenant()
    row = await _file(tenant_id, "Name,Phone\nRavi\u200b,\u202a+91 98765 43210\u202c\n")
    assert row["outcome"].startswith("published")
    async with tenant_session(tenant_id) as session:
        said = await session.scalar(
            text("SELECT content FROM kb_documents WHERE source_id = :s"), {"s": row["source_id"]}
        )
    assert said == "Name: Ravi; Phone: +91 98765 43210"


@pytest.mark.parametrize(
    ("body", "said"),
    [
        (b"Children\x92s haircut \x96 300", "Children\u2019s haircut \u2013 300"),
        ("Children\u2019s haircut".encode(), "Children\u2019s haircut"),
        # One damaged byte in a Telugu page costs that letter, never the page.
        ("ధర 300".encode() + b"\x96", "ధర 300\ufffd"),
    ],
)
def test_an_older_pages_punctuation_is_read(body: bytes, said: str) -> None:
    assert kb_read.page_text(b"<p>" + body + b"</p>") == said


def test_a_question_about_emi_keeps_the_word_it_is_about() -> None:
    assert content("EMI undha?") == "EMI"
    assert content("emi cheppandi") == content("cheppandi")


#: A note and the ways people ask for it, by words alone.
_ASKED_FOR: dict[str, tuple[str, tuple[str, ...]]] = {
    "Delivery": ("We bring it to you within 5 km.", ("ghar tak bhejte ho", "ఇంటికి పంపిస్తారా")),
    "Address": ("Our shop is beside the metro station.", ("adress", "location cheppandi")),
    "Refund": ("Nothing is given back once the work is done.", ("money back",)),
    "Parking": ("Bikes are free, cars 50 rupees.", ("गाड़ी खड़ी करने की जगह", "bandi pettukovacha")),
    "Payment": ("UPI, cards and cash.", ("gpay", "phonepe theesukuntara", "ఫోన్ పే తీసుకుంటారా")),
}


async def test_the_words_people_use_find_the_note_that_answers_them() -> None:
    tenant_id = await _tenant()
    for name, (body, _asked) in _ASKED_FOR.items():
        async with tenant_session(tenant_id) as session:
            made = await service.submit_source(
                session, tenant_id=tenant_id, name=name, body=body, auto_approve=True
            )
            await service.publish_source(session, tenant_id=tenant_id, source_id=made["id"])
    missed: list[str] = []
    async with tenant_session(tenant_id) as session:
        for name, (_body, asked) in _ASKED_FOR.items():
            for question in asked:
                found = await PgVectorRetriever(session, words_only=True).retrieve(
                    RetrievalRequest(tenant_id=tenant_id, question=question, k=3, tier="t3")
                )
                if name not in [p.provenance.label for p in found.passages]:
                    missed.append(question)
    assert missed == []
    assert expansion("emi cheppandi") == (), "the Telugu for what is no question about instalments"


async def test_removed_notes_never_push_a_note_in_use_off_the_page() -> None:
    tenant_id, _agent_id = await _tenant_with_published_agent()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO kb_sources (id, tenant_id, name, kind, status, is_active, version, "
                "published_at, created_at, updated_at) SELECT gen_random_uuid(), :t, "
                "'Note ' || n, 'text', CASE WHEN n = 0 THEN 'approved' ELSE 'archived' END, "
                "n = 0, 1, now(), now(), now() + make_interval(secs => n) "
                "FROM generate_series(0, 200) n"
            ),
            {"t": tenant_id},
        )
        notes = await store.list_notes(session)
    assert [n.name for n in notes if n.state == "in_use"] == ["Note 0"]
