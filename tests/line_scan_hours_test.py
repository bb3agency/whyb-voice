"""The database's own copy of a campaign's hours says what the code says.

`call_line_scan` deals the phone lines by the hours each campaign may call in. It is a function in
the database, so it holds `effective_hours_sql` as text: when only the code learned that a business
without saved calling hours calls inside its opening hours, closed businesses were dealt lines.
"""

from __future__ import annotations

from apps.api.campaigns.business_window import effective_hours_sql
from apps.api.db.session import untenanted_session
from sqlalchemy import text


async def test_the_line_scan_reads_a_campaigns_hours_as_the_code_does() -> None:
    async with untenanted_session() as session:
        stored = await session.scalar(
            text("SELECT prosrc FROM pg_proc WHERE proname = 'call_line_scan'")
        )
    assert effective_hours_sql("c") in str(stored), (
        "`effective_hours_sql` changed: replace `call_line_scan` in a migration"
    )
