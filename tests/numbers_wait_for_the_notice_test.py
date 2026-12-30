"""A client's emails carry a person's whole number from the day its owner has been told so (D-1364).

Privacy Policy section 13: a material change is told by email before it takes effect."""

from __future__ import annotations

from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from apps.api.core.owner_text import number_ending
from apps.api.db.session import tenant_session
from apps.api.legal import catalogue
from apps.api.legal.service import full_numbers_in_emails
from sqlalchemy import text
from tests.conftest import _owner_of
from tests.credit_lots_helpers import make_tenant

pytestmark = pytest.mark.rls

_PRIVACY = catalogue.document("privacy")
assert _PRIVACY is not None
_CHANGE = next(rev for rev in _PRIVACY.revisions if rev.revision == "43")
assert _CHANGE.notified_on is not None
TOLD_ON = catalogue.announced_on(_CHANGE.notified_on)


async def _accepts(tenant_id: UUID, revision: str) -> None:
    owner = await _owner_of(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO legal_acceptances (id, tenant_id, document_slug, document_version, "
                "statement_version, accepted_by_user_id) "
                "VALUES (:id, :t, 'privacy', :v, '1', :user)"
            ),
            {"id": uuid4(), "t": tenant_id, "v": revision, "user": owner},
        )


async def test_the_whole_number_waits_for_the_owners_yes_or_the_email() -> None:
    tenant_id = await make_tenant("numbers-wait")
    async with tenant_session(tenant_id) as session:
        for day, whole in ((TOLD_ON - timedelta(days=1), False), (TOLD_ON, False)):
            assert (await full_numbers_in_emails(session, tenant_id=tenant_id, today=day)) is whole
        after = TOLD_ON + timedelta(days=1)
        assert await full_numbers_in_emails(session, tenant_id=tenant_id, today=after)
    await _accepts(tenant_id, "42")
    async with tenant_session(tenant_id) as session:
        assert not await full_numbers_in_emails(session, tenant_id=tenant_id, today=TOLD_ON)
    await _accepts(tenant_id, "43")
    async with tenant_session(tenant_id) as session:
        assert await full_numbers_in_emails(session, tenant_id=tenant_id, today=TOLD_ON)


def test_what_stands_for_a_number_until_then_gives_its_ending_alone() -> None:
    assert number_ending("+919800000021") == "number ending 21"
    assert number_ending("anonymous") == "number hidden"


def test_a_change_nobody_is_told_of_is_no_answer() -> None:
    """FAILS IF: a wrong name or number reads as "not yet", and an account waits for ever."""
    for slug, revision in (("privacy", "1"), ("privacy", "999"), ("no-such-page", "43")):
        with pytest.raises(StopIteration):
            catalogue.told_revision(slug, revision)
