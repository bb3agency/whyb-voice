"""A changed agreement (D-1230): the owner is emailed, nothing stops for the thirty days our Terms
promise, and after them it stops as an agreement never accepted does."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.compliance.audit import write_audit
from apps.api.core.owner_text import ist_day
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
PUBLISHED = catalogue.DOCUMENTS


@pytest.fixture(autouse=True)
def _the_day_it_is(monkeypatch: pytest.MonkeyPatch) -> None:
    """A long run reads this file before midnight and can run it after."""
    monkeypatch.setitem(globals(), "TODAY", datetime.now(IST).date())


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


def _release(monkeypatch: pytest.MonkeyPatch, *new: tuple[str, str, date, str]) -> None:
    """Release material revisions, `(document, revision, day, what changed)`, with no other notice
    running: what was really released lately would share its week with them."""
    documents = []
    for spec in PUBLISHED:
        revisions = [replace(rev, notified_on=None, summary="") for rev in spec.revisions]
        revisions += [
            catalogue.Revision(revision, True, "New.", notified_on=day, summary=summary)
            for slug, revision, day, summary in new
            if slug == spec.slug
        ]
        documents.append(replace(spec, revisions=tuple(revisions)))
    monkeypatch.setattr(catalogue, "DOCUMENTS", tuple(documents))


@pytest.fixture
def changed(monkeypatch: pytest.MonkeyPatch) -> Callable[[date], None]:
    """Release a new material revision of the Terms on a day."""
    return lambda day: _release(monkeypatch, ("terms", "999", day, "We answer within one day."))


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
        assert "Your calls are not stopped before then." in sent["body"]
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
    assert "What changed" in mail.html and "Your calls are not stopped before then." in mail.text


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


def test_what_is_released_within_a_week_of_the_last_email_goes_together(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The first goes at once; the ones after it wait for the end of the week. One released on the
    day a week's email goes may have missed it, so it waits for the next."""
    released = {1: 1, 2: 8, 4: 8, 8: 15, 9: 15, 21: 22, 30: 30}
    _release(
        monkeypatch,
        *(("terms", str(900 + day), date(2027, 6, day), f"Change {day}.") for day in released),
    )
    for day, goes in released.items():
        assert catalogue.announced_on(date(2027, 6, day)) == date(2027, 6, goes), day
    for rev in _spec("terms").revisions[-len(released) :]:
        assert rev.notified_on is not None and rev.binds_from is not None
        # Thirty whole days from the email, not from the release.
        assert rev.binds_from - catalogue.announced_on(rev.notified_on) == catalogue.NOTICE
    assert terms_notice.notices_running(date(2027, 6, 7)) == ["terms@901"]
    assert terms_notice.notices_running(date(2027, 6, 8)) == ["terms@901", "terms@902", "terms@904"]


def test_the_days_told_before_the_weekly_email_stand() -> None:
    """Each release day of 26 to 29 December 2026 was emailed on its own, with its last day."""
    for day in (26, 27, 28, 29):
        assert catalogue.announced_on(date(2026, 12, day)) == date(2026, 12, day)
    assert catalogue.announced_on(date(2026, 12, 30)) == date(2027, 1, 5)


def test_the_corrected_sentences_go_in_the_email_already_planned() -> None:
    """D-1378's and D-1383's revisions join those of 30 December, and the email says each thing
    once."""
    day = date(2026, 12, 31)
    new = {
        "privacy": ("45", "47"),
        "terms": ("32", "33"),
        "dpa": ("29", "30"),
        "subprocessors": ("39", "41"),
    }
    changed = []
    for slug, revisions in new.items():
        spec = _spec(slug)
        for rev in [rev for rev in spec.revisions if rev.revision in revisions]:
            assert rev.material and rev.notified_on == day
        assert catalogue.announced_on(day) == date(2027, 1, 5)
        changed.append(
            (spec, [r for r in spec.revisions if r.notified_on in (date(2026, 12, 30), day)])
        )
    mail = terms_notice.compose(changed, by=date(2027, 2, 4), business="Sunrise", slug="sunrise")
    text = " ".join(mail.text.split())
    for said in (
        "make changes, each recorded under their own name.",
        "charged for each started 30 seconds, at the price on our pricing page.",
        "are masked first, except in what you type for the assistant to learn and in the",
        "about a caller being put through to them",
        "You can switch it on, and our staff can when they view your account,",
        "keeps their number until it is closed, and never more than 90 days.",
    ):
        assert text.count(said) == 1, said


async def _emailed(tenant_id: UUID, object_id: str) -> None:
    async with untenanted_session() as session:
        await write_audit(
            session,
            action=terms_notice.NOTICE_SENT_ACTION,
            actor_type="system",
            tenant_id=tenant_id,
            object_type="legal_document",
            object_id=object_id,
        )


async def test_a_week_of_revisions_is_one_email_that_repeats_nothing(
    monkeypatch: pytest.MonkeyPatch, post: Post
) -> None:
    """FAILS IF: each release is an email of its own, a change is never told, or one that was is
    told again."""
    org, _token = await _agreed("week")
    tenant_id = org["tenant_id"]
    payload = {"tenant_id": str(tenant_id)}
    monkeypatch.setattr(catalogue, "WEEKLY_FROM", TODAY - timedelta(days=60))
    first = ("terms", "901", TODAY - timedelta(days=6), "First change.")
    second = ("terms", "902", TODAY - timedelta(days=4), "Second change.")
    page = ("subprocessors", "903", TODAY, "A page nobody accepts changed.")
    _release(monkeypatch, first, second, page)
    await _emailed(tenant_id, "terms@901")
    assert await terms_notice.notify_terms_change({"job_try": 1}, payload) == "already_told"
    assert post.sent == [], "the week of the first is not over"

    # A day later. The page came out that day and would wait for the next email: it is said now.
    week = [(slug, rev, day - timedelta(days=1), what) for slug, rev, day, what in (first, second)]
    _release(monkeypatch, *week, page)
    assert await terms_notice.notify_terms_change({"job_try": 1}, payload) == "sent"
    (sent,) = post.sent
    assert "Second change." in sent["body"] and "A page nobody accepts changed." in sent["body"]
    assert "First change." not in sent["body"]
    # The day to accept by is still the first one's.
    assert ist_day(TODAY - timedelta(days=7) + timedelta(days=30)) in sent["body"]
    assert await terms_notice.notify_terms_change({"job_try": 1}, payload) == "already_told"
    assert len(post.sent) == 1


async def test_a_change_there_is_nothing_to_accept_for_is_told_and_asks_nothing(
    monkeypatch: pytest.MonkeyPatch, post: Post
) -> None:
    org, _token = await _agreed("page")
    newcomer = await _org("pagenew")
    _release(monkeypatch, ("subprocessors", "903", TODAY, "A company receives more."))
    payload = {"tenant_id": str(org["tenant_id"])}
    assert await terms_notice.notify_terms_change({"job_try": 1}, payload) == "sent"
    (sent,) = post.sent
    assert sent["subject"] == "We have updated our Sub-processors"
    assert "A company receives more." in sent["body"]
    assert "There is nothing you need to accept." in sent["body"]
    assert "Accept by" not in sent["body"] and "refund" not in sent["body"]
    # The same change with an agreement is said once, and one that agreed to nothing owes nothing.
    other = {"tenant_id": str(newcomer["tenant_id"])}
    assert await terms_notice.notify_terms_change({"job_try": 1}, other) == "nothing_to_accept"
    assert len(post.sent) == 1


async def test_what_an_older_email_said_is_not_said_again(
    monkeypatch: pytest.MonkeyPatch, post: Post
) -> None:
    """One sent before the weekly email names its documents alone."""
    org, _token = await _agreed("older")
    yesterday = TODAY - timedelta(days=1)
    _release(monkeypatch, ("terms", "901", yesterday, "First change."))
    await _emailed(org["tenant_id"], "terms")
    payload = {"tenant_id": str(org["tenant_id"])}
    assert await terms_notice.notify_terms_change({"job_try": 1}, payload) == "already_told"
    _release(
        monkeypatch,
        ("terms", "901", yesterday, "First change."),
        ("privacy", "902", yesterday, "Second change."),
    )
    assert await terms_notice.notify_terms_change({"job_try": 1}, payload) == "sent"
    assert "Second change." in post.sent[0]["body"]
    assert "First change." not in post.sent[0]["body"]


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
