"""The calling hours of a business that has saved none (Sources and hours): its opening hours.

The days its profile says it is open, at the hours it is open inside the permitted calling
window (`DEFAULT_WINDOW`, which bounds every plan). A day nobody filled in is not known to be
closed, so it stays. On a day open twice (`business_hours.day_sittings`) it runs from the first
opening to the last closing: these are hours for ringing people, who are not in the shop, so the
gap in the afternoon closes nothing.

In SQL because two readers need it: `lead_policy.load_plan`, for a new lead's call and the
screens, and `campaigns.business_window.effective_hours_sql`, inside the
statements that dial. When only the first knew it, a campaign told its owner "10am to 7pm, Mon
to Sat" and rang people until 9pm and on Sunday.
"""

from __future__ import annotations

from typing import Final

#: `DEFAULT_WINDOW` and `models.WEEKDAYS` as SQL literals, spelled out because
#: `scripts/check_raw_sql` reads a statement's text; `ingest_lead_plan_test` holds them equal.
_FIRST: Final = "'09:00'"
_LAST: Final = "'21:00'"
_WEEK: Final = "ARRAY['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']"
#: A stored time as `business_hours` reads one; the first five characters are `HH:MM`.
_CLOCK: Final = "'^([01][0-9]|2[0-3]):[0-5][0-9]'"


def starting_hours_sql(hours: str) -> str:
    """A jsonb expression `{start, end, days}` from the jsonb expression `hours` (a profile's
    opening hours); NULL when the profile says nothing usable or closes every day."""
    opens, closes = f"{hours}->week.day->>'opens'", f"{hours}->week.day->>'closes'"
    usable = f"{opens} ~ {_CLOCK} AND {closes} ~ {_CLOCK} AND left({closes}, 5) > left({opens}, 5)"
    return (
        "(SELECT CASE WHEN said.days IS NULL THEN NULL "
        "WHEN said.first < said.last THEN "
        "jsonb_build_object('start', said.first, 'end', said.last, 'days', said.days) "
        f"ELSE jsonb_build_object('start', {_FIRST}, 'end', {_LAST}, 'days', said.days) END "
        "FROM (SELECT "
        f"greatest({_FIRST}, coalesce(min(left({opens}, 5)) FILTER (WHERE {usable}), {_FIRST})) "
        "AS first, "
        f"least({_LAST}, coalesce(max(left({closes}, 5)) FILTER (WHERE {usable}), {_LAST})) "
        "AS last, "
        "jsonb_agg(week.day ORDER BY week.n) AS days "
        f"FROM unnest({_WEEK}) WITH ORDINALITY AS week(day, n) "
        f"WHERE jsonb_typeof({hours}) = 'object' AND {hours} <> '{{}}'::jsonb "
        f"AND ({hours}->week.day) IS DISTINCT FROM 'null'::jsonb) AS said)"
    )


__all__ = ["starting_hours_sql"]
