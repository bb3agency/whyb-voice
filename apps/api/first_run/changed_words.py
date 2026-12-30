"""What the owner changes on "Your business" after the first work is drafted reaches that work.

The rail lets an owner go back to their description and its questions at any time. The work
reads both once, when it is drafted (`work.start_work`), so a price added or put right
afterwards would be saved on the run and reach no call. Here the change is carried on with no
AI call: the pinned facts every call reads, the work's main task, a campaign's calling hours
and the ready-made script. A script Pip wrote is left as it is, since its calls read the
pinned facts, and rewriting it on every change would spend the account's AI allowance. It is
written again once, while the work is a draft and the script still Pip's, when the description is
read for the first time and turns out to ask for something else (D-1357).
"""

from __future__ import annotations

import json
import re
from types import SimpleNamespace
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns import workspace
from apps.api.first_run.later_knowledge import rewrite_first_work
from apps.api.first_run.reading import stored_reading
from apps.api.first_run.service import answers_for_script, ensure_run, live_work_ids
from apps.api.first_run.work import (
    ANSWERS_LEAD,
    FirstWork,
    calling_hours_of,
    drop_the_publics_notes,
    owner_statements,
    resave_ready_made,
    work_words,
)
from apps.api.inbound import lines
from apps.api.teach.pinned import pin_pairs, unpin_pairs

_NEXT_ANSWER: Final = re.compile(r"\n(?=Q: )")


def _by_question(said: str) -> dict[str, str]:
    """The answers in `answers_for_script`'s own form, by their question line."""
    return {part.split("\n", 1)[0]: part for part in _NEXT_ANSWER.split(said) if part.strip()}


def _unmapped(row: Any) -> list[dict[str, Any]]:
    return [a for a in row.answers or [] if isinstance(a, dict) and not a.get("maps_to")]


#: How far under the main task's limit a cut one may end: the space at the cut is dropped.
_CUT_SLACK: Final = 20


def _is_it(words: str, was: str, held: str) -> bool:
    """Whether the main task `held` opens with the first run's words `was`, whole or cut to make
    room for the answers (`work.main_task_of`). Both the description and what it was read as
    asking for are the first run's: the reading lands after work an owner in a hurry drafted."""
    was = was.strip()
    cut = len(held) >= workspace.MAIN_TASK_MAX - _CUT_SLACK
    return bool(words) and (words == was or (cut and was.startswith(words)))


def _task_now(held: str, *, before: Any, now: Any, job: FirstWork) -> str | None:
    """The main task with the owner's changed words, or None where it is no longer the one the
    first run wrote (the owner edited it on the work's page) or it would not change."""
    words, _, said_then = held.partition(f"\n\n{ANSWERS_LEAD}\n")
    if not any(_is_it(words, was, held) for was in (work_words(before, job), before.brief or "")):
        return None
    answers = _by_question(said_then.strip())
    unmapped = _by_question(answers_for_script(_unmapped(now)))
    # An answer the owner took back leaves the work with the run it was on.
    for question in _by_question(answers_for_script(_unmapped(before))).keys() - unmapped.keys():
        answers.pop(question, None)
    answers |= unmapped
    said = "\n".join(answers.values())
    limit = workspace.MAIN_TASK_MAX
    end = f"\n\n{ANSWERS_LEAD}\n{said}"[:limit] if said else ""
    words = work_words(now, job)
    task = f"{words[: limit - len(end)].rstrip()}{end}".strip()
    return None if task == held else task


async def carry(
    session: AsyncSession, *, tenant_id: UUID, before: Any, user_id: UUID | None
) -> None:
    """Carry what changed on the run since `before` (its row then) to the work it drafted."""
    row = await ensure_run(session, tenant_id=tenant_id)
    line_id, campaign_id = await live_work_ids(session, row)
    if line_id is None and campaign_id is None:
        return
    # A new description clears the answers given to the old one's questions, but the owner did
    # not take those back.
    same_brief = (row.brief or "") == (before.brief or "")
    now = SimpleNamespace(
        brief=row.brief,
        reading=row.reading,
        answers=row.answers if same_brief else before.answers,
    )
    # Its words were read since, and nothing else about them changed: a script written from the
    # raw description is written from what they ask for.
    read_since = (
        same_brief and not stored_reading(before.reading).said and stored_reading(row.reading).said
    )
    goal_moved = False
    old, new = owner_statements(before), owner_statements(now)
    await unpin_pairs(session, tenant_id=tenant_id, pairs=[p for p in old if p not in new])
    await pin_pairs(
        session,
        tenant_id=tenant_id,
        pairs=[p for p in new if p not in old],
        created_by=user_id,
        within_room=True,
    )
    if line_id is not None:
        held = (await lines.read_line(session, line_id)).main_task
        task = _task_now(held, before=before, now=now, job="answer_calls")
        if task is not None:
            await lines.update_line(session, line_id, main_task=task)
            goal_moved = True
    if campaign_id is not None:
        held = (await workspace.read_workspace(session, campaign_id)).main_task
        task = _task_now(held, before=before, now=now, job="call_leads")
        if task is not None:
            await workspace.save_main_task(session, campaign_id, task)
            goal_moved = True
        hours, hours_before = calling_hours_of(now), calling_hours_of(before)
        if hours is not None and hours != hours_before:
            # Only a window nobody has set on the campaign's own page since.
            await session.execute(
                text(
                    "UPDATE campaigns SET calling_hours = CAST(:now AS jsonb), updated_at = now() "
                    "WHERE id = :cid AND status = 'draft' AND "
                    "coalesce(calling_hours, 'null'::jsonb) = CAST(:was AS jsonb)"
                ),
                {"now": json.dumps(hours), "was": json.dumps(hours_before), "cid": campaign_id},
            )
    await resave_ready_made(session, tenant_id=tenant_id, line_id=line_id, campaign_id=campaign_id)
    # Its notes were written for a caller this business does not ring, and so was its script.
    dropped = stored_reading(before.reading).calls_the_public and await drop_the_publics_notes(
        session, tenant_id=tenant_id, line_id=line_id, campaign_id=campaign_id
    )
    if dropped or (read_since and goal_moved):
        await rewrite_first_work(session, tenant_id=tenant_id)


__all__ = ["carry"]
