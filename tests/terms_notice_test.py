"""A changed agreement (D-1230): the owner is emailed, nothing stops for the thirty days our Terms
promise, and after them it stops as an agreement never accepted does."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.legal import catalogue
from apps.api.legal import service as legal_service
from apps.api.legal.readiness import agreements_upcoming
from apps.workers import terms_notice
from sqlalchemy import text
from tests.conftest import accept_agreements
from tests.legal_agreements_test import READINESS, _client, _headers, _member, _org, _spec
from whyb_shared.calling_window import IST

pytestmark = [pytest.mark.rls]

TODAY = datetime.now(IST).date()


class Post:
    def __init__(self) -> None:
        self.sent: list[dict[str, str]] = []

    def send(self, *, to: str, subject: str, body: str, html: str | None = None) -> bool:
        self.sent.append({"to": to, "subject": subject, "body": body})
        return True


@pytest.fixture
def post(monkeypatch: pytest.MonkeyPatch) -> Post:
    post = Post()
    monkeypatch.setattr(terms_notice, "get_transport", lambda _purpose=None: post)
    return post


@pytest.fixture
def changed(monkeypatch: pytest.MonkeyPatch) -> Callable[[date], None]:
    """Release a new material revision of the Terms on a day."""

    def release(day: date) -> None:
        terms = _spec("terms")
        newer = catalogue.Revision(
            "999", True, "New.", notified_on=day, summary="We answer within one day."
        )
        spec = replace(terms, revisions=(*terms.revisions, newer))
        monkeypatch.setattr(
            catalogue,
            "DOCUMENTS",
            tuple(spec if doc.slug == "terms" else doc for doc in catalogue.DOCUMENTS),
        )

    return release


async def _agreed(prefix: str) -> tuple[dict[str, Any], str]:
    org = await _org(prefix)
    user_id, token = await _member(org["tenant_id"])
    await accept_agreements(org["tenant_id"], user_id)
    return org, token


async def _stopped(tenant_id: UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        return await legal_service.agreements_blocker(session, tenant_id=tenant_id) is not None


@pytest.mark.parametrize(("days_ago", "stops"), [(0, False), (30, False), (31, True), (400, True)])
async def test_nothing_stops_until_the_notice_has_run_out(
    changed: Callable[[date], None], days_ago: int, stops: bool
) -> None:
    org, _token = await _agreed("notice")
    newcomer = await _org("never")
    changed(TODAY - timedelta(days=days_ago))
    assert await _stopped(org["tenant_id"]) is stops
    assert await _stopped(newcomer["tenant_id"]), "one that never agreed has nothing to go on under"


async def test_the_owner_is_asked_meanwhile_and_told_until_when(
    changed: Callable[[date], None],
) -> None:
    org, token = await _agreed("asked")
    changed(TODAY)
    last = TODAY + timedelta(days=30)
    async with _client() as http:
        body = (await http.get(READINESS, headers=_headers(token, org["slug"]))).json()
    terms = next(doc for doc in body["documents"] if doc["slug"] == "terms")
    assert (terms["state"], terms["accept_by"]) == ("reacceptance_required", last.isoformat())
    assert body["outstanding_documents"] == 1
    assert "agreements_not_accepted" not in [row["rule"] for row in body["blockers"]]
    assert body["upcoming"][0]["rule"] == "agreements_not_accepted"
    async with tenant_session(org["tenant_id"]) as session:
        accepted = await legal_service.latest_acceptances(session, tenant_id=org["tenant_id"])
    changed(TODAY - timedelta(days=31))
    assert agreements_upcoming(accepted) is None, "it stops now, so it is a blocker, not upcoming"


async def _promised(tenant_id: UUID) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :t"
            ),
            {"job": terms_notice.NOTICE_JOB, "t": str(tenant_id)},
        )
        return [row[0] for row in rows]


async def test_every_client_that_agreed_is_mailed_once(
    changed: Callable[[date], None], post: Post
) -> None:
    org, _token = await _agreed("mailed")
    newcomer = await _org("newcomer")
    changed(TODAY)
    try:
        for _ in range(2):
            await terms_notice.sweep_terms_notices({})
        (payload,) = await _promised(org["tenant_id"])
        assert await terms_notice.notify_terms_change({"job_try": 1}, payload) == "sent"
        (sent,) = post.sent
        assert sent["subject"] == "We have updated our Terms of Service"
        assert "We answer within one day." in sent["body"]
        assert "Nothing stops before then." in sent["body"]
        assert "refund what you have paid and not used" in sent["body"]

        (other,) = await _promised(newcomer["tenant_id"])
        assert await terms_notice.notify_terms_change({"job_try": 1}, other) == "nothing_to_accept"
        assert len(post.sent) == 1
    finally:
        async with untenanted_session() as session:
            await session.execute(
                text("DELETE FROM outbox_messages WHERE job = :job"),
                {"job": terms_notice.NOTICE_JOB},
            )


def test_a_client_that_owes_every_version_since_is_told_each_change() -> None:
    """Each change was a line, and an email of more than three lines is refused: a client that owed
    two of them was never told, and its calls would have stopped with the notice."""
    owed = []
    for slug, before in _BEFORE_NOTICES.items():
        spec = _spec(slug)
        known = [rev.revision for rev in spec.revisions]
        since = [rev for rev in spec.revisions[known.index(before) + 1 :] if rev.material]
        if since:
            owed.append((spec, since))
    changes = {rev.summary for _, revs in owed for rev in revs}
    assert len(changes) > 1
    mail = terms_notice.compose(owed, by=TODAY, business="Sunrise", slug="sunrise")
    for change in changes:
        assert mail.text.count(str(change)) == 1
    assert "What changed" in mail.html and "Nothing stops before then." in mail.text


async def test_one_that_has_accepted_meanwhile_is_not_mailed(
    changed: Callable[[date], None], post: Post
) -> None:
    org, _token = await _agreed("meanwhile")
    changed(TODAY)
    async with tenant_session(org["tenant_id"]) as session:
        user_id = await session.scalar(text("SELECT user_id FROM memberships"))
    await accept_agreements(org["tenant_id"], UUID(str(user_id)))
    payload = {"tenant_id": str(org["tenant_id"])}
    assert await terms_notice.notify_terms_change({"job_try": 1}, payload) == "nothing_to_accept"
    assert post.sent == []


async def test_no_notice_running_walks_nobody() -> None:
    far = datetime(2035, 1, 1, tzinfo=UTC).date()
    assert await terms_notice.sweep_terms_notices({}, today=far) == "no_notice_running"


#: The last revision of each agreement released before notices were given (D-1230).
_BEFORE_NOTICES = {"privacy": "33", "terms": "24", "acceptable-use": "9", "dpa": "21"}


def test_every_material_revision_released_since_gives_its_notice() -> None:
    for slug in catalogue.BLOCKING_SLUGS:
        spec = _spec(slug)
        known = [rev.revision for rev in spec.revisions]
        for rev in spec.revisions[known.index(_BEFORE_NOTICES[slug]) + 1 :]:
            if rev.material:
                assert rev.notified_on is not None and rev.summary, f"{slug} {rev.revision}"
