"""Knowledge-gap service: detect-and-store (worker) and list. Gaps are answered and dismissed
by topic through `teach/questions.py` (D-893).

THE IDEMPOTENCY CONTRACT (spec 1). `record_call_gaps` is exactly-once per call: it deletes
the call's existing occurrence rows, inserts the freshly detected set, and recomputes every
aggregate the call touched — old topics AND new — so a re-drive REPLACES this call's
contribution and can never double-count. `knowledge_gap_occurrences` is the source of
truth; `knowledge_gaps` is a pure function of it.

THE RACE (spec 2). Two calls of the same (agent, topic) finishing at once must not lose an
aggregate update. `_recompute_aggregate` takes the aggregate ROW LOCK first (an
INSERT … ON CONFLICT DO UPDATE), then reads the occurrences and writes the roll-up in a
SEPARATE statement. Under READ COMMITTED the second statement's snapshot is taken after the
lock is held, so it sees every occurrence any concurrent writer had committed before
releasing the lock — the classic "lock the aggregate, then recompute from the detail"
pattern, correct without SERIALIZABLE. A single INSERT … SELECT … ON CONFLICT would compute
its EXCLUDED values from a snapshot taken BEFORE the lock and is the lost-update bug this
avoids.

RLS (hard rule 1). Every statement runs in the caller's tenant session, so occurrences,
calls and aggregates are all scoped by the FORCEd `tenant_isolation` policy — a query here
can only ever see one tenant's rows, proven by `insights/rls_test.py`.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.logging import get_logger
from apps.api.crm.note_language import quote, quotes_shown
from apps.api.crm.step_progress import Unanswered, stored_progress
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.db.session import tenant_session
from apps.api.insights import detection
from apps.api.insights.schemas import (
    KnowledgeGapListOut,
    KnowledgeGapOut,
)
from apps.api.reliability.service import enqueue_outbox, enqueue_outbox_once
from apps.api.tenancy.business_copy import capabilities_for

log = get_logger(__name__)

#: The worker job that names one call's gap topics (`workers/gap_topics.py`).
NAME_TOPICS_JOB: Final = "name_gap_topics"

#: The most gaps one listing returns. A ceiling, not a target — the urgent surface shows a
#: handful and the count says how many there are (`open_count`), the same split
#: `crm.attention` keeps.
MAX_PAGE = 100


async def record_call_gaps(
    *,
    tenant_id: UUID,
    agent_id: UUID,
    call_id: UUID,
    turns: Sequence[detection.Turn],
    raised: Collection[int] = (),
    unanswered: Sequence[tuple[int, int | None]] = (),
) -> int:
    """Detect the gaps on one completed call and fold them into the aggregates.

    Idempotent per call (see module docstring). Returns the number of distinct gap topics
    this call contributed, for the pipeline's stage span. `turns` MUST carry redacted text
    — the pipeline passes `transcript_turns.text_redacted` — so every stored quote is
    redacted by construction (hard rule 6). `raised` and `unanswered` are what the call's
    readings found, as positions in `turns` (`detection.detect_gaps`).

    The topics written here are the keyword ones. A call with gaps also queues
    `NAME_TOPICS_JOB` in the same transaction, which re-files them under topics named from
    the business's own context (`workers/gap_topics.py`); if that cannot run, the keyword
    topics stay. Queued on every run rather than once per call, because a re-drive writes
    the keyword topics again and they must be named again.
    """
    async with tenant_session(tenant_id) as session:
        withheld = detection.withheld_topics(await capabilities_for(session, tenant_id))
    gaps = detection.detect_gaps(turns, withheld=withheld, raised=raised, unanswered=unanswered)
    async with tenant_session(tenant_id) as session:
        if not await _replace_call_gaps(
            session, tenant_id=tenant_id, agent_id=agent_id, call_id=call_id, gaps=gaps
        ):
            return 0
        # A question the agent guessed at is not among what is detected here, so a re-drive has
        # just removed it. Freeing its key lets the next step of `workers/speech_heal` file it.
        await session.execute(
            text(
                "UPDATE outbox_messages SET dedupe_key = dedupe_key || ':' || id::text "
                "WHERE dedupe_key = :key"
            ),
            {"key": _asked_key(call_id)},
        )
        if gaps:
            await enqueue_outbox(
                session,
                job=NAME_TOPICS_JOB,
                payload={
                    "tenant_id": str(tenant_id),
                    "agent_id": str(agent_id),
                    "call_id": str(call_id),
                },
            )
    return len(gaps)


async def hold_call(session: AsyncSession, call_id: UUID) -> bool:
    """Lock the call until this transaction ends, before anything is written from its words. False
    once the caller's data is erased: an erasure that is committing is waited for, and one that
    comes after finds what was written here.

    Taken before any gap row, as the erasure takes them (`workers/retention`: the calls, their
    quotes, the aggregates, the rewordings), so neither can hold what the other waits for."""
    row = (
        await session.execute(
            text("SELECT erased_subject_ref FROM calls WHERE id = :c FOR NO KEY UPDATE"),
            {"c": call_id},
        )
    ).first()
    return row is not None and row[0] is None


async def _replace_call_gaps(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    call_id: UUID,
    gaps: Sequence[detection.DetectedGap],
) -> bool:
    """Replace this call's occurrence rows with `gaps` and recompute every aggregate the
    call touched, old topics and new, in the caller's transaction. False, with nothing
    changed, once the caller's data is erased. A caller that reads the call's gaps first
    holds the call first (`hold_call`)."""
    if not await hold_call(session, call_id):
        return False
    # Topics this call PREVIOUSLY contributed — recomputed too, so a re-drive that no
    # longer detects a topic correctly shrinks its aggregate instead of stranding it.
    previous = {gap.topic_key for gap in await _gaps_of_call(session, tenant_id, call_id)}
    # Replace this call's contribution wholesale — the delete + re-insert is the whole of
    # "exactly-once, keyed by call_id". One transaction, so a re-drive interrupted
    # mid-flight cannot leave a partial set behind.
    await session.execute(
        text("DELETE FROM knowledge_gap_occurrences WHERE call_id = :cid AND tenant_id = :tid"),
        {"cid": call_id, "tid": tenant_id},
    )
    for gap in gaps:
        await session.execute(
            text(
                "INSERT INTO knowledge_gap_occurrences "
                "(id, tenant_id, agent_id, call_id, topic_key, topic_label, "
                " question_redacted, answer_redacted, signal, hit_count, "
                " created_at, updated_at) "
                "VALUES (:id, :tid, :aid, :cid, :key, :label, :q, :a, :sig, :hits, "
                " now(), now())"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "aid": agent_id,
                "cid": call_id,
                "key": gap.topic_key,
                "label": gap.topic_label,
                "q": gap.question_redacted,
                "a": gap.answer_redacted,
                "sig": gap.signal,
                "hits": gap.hit_count,
            },
        )
    # SORTED, because each recompute locks its aggregate row until this transaction
    # commits. A `set` iterates in string-hash order, which is randomised per process, so
    # two workers finishing calls that share topics would lock them in different orders and
    # deadlock. `scrub_quotes_for_calls` takes the same order.
    affected = sorted(previous | {gap.topic_key for gap in gaps})
    for topic_key in affected:
        await _recompute_aggregate(
            session, tenant_id=tenant_id, agent_id=agent_id, topic_key=topic_key
        )
    return True


async def _gaps_of_call(
    session: AsyncSession, tenant_id: UUID, call_id: UUID
) -> list[detection.DetectedGap]:
    """This call's stored gaps in the order they were written (uuid7 ids sort by time),
    locked until the transaction ends: a re-drive and a renaming of one call take the
    occurrence rows first and the aggregates after, so neither interleaves the other."""
    rows = await session.execute(
        text(
            "SELECT topic_key, topic_label, question_redacted, answer_redacted, signal, "
            "hit_count FROM knowledge_gap_occurrences "
            "WHERE call_id = :cid AND tenant_id = :tid ORDER BY id FOR UPDATE"
        ),
        {"cid": call_id, "tid": tenant_id},
    )
    return [
        detection.DetectedGap(
            topic_key=str(r.topic_key),
            topic_label=str(r.topic_label),
            question_redacted=str(r.question_redacted),
            answer_redacted=str(r.answer_redacted),
            signal=r.signal,
            hit_count=int(r.hit_count),
        )
        for r in rows
    ]


@dataclass(frozen=True, slots=True)
class Raised:
    """What a call's two stored readings say the caller raised, by `transcript_turns.idx`."""

    #: Caller lines the first reading marked as a complaint or doubt.
    doubts: frozenset[int]
    #: What was left without an answer: the step reading's word, else the first reading's.
    unanswered: tuple[Unanswered, ...]


#: A caller's line and the agent's reply to it, for a line of either marked as not answered.
_ASKED_AND_ANSWERED_SQL: Final = (
    "SELECT asked.idx, reply.idx FROM unnest(CAST(:marked AS int[])) AS m(idx) "
    "CROSS JOIN LATERAL (SELECT t.idx FROM transcript_turns t WHERE t.call_id = :c "
    "  AND t.speaker = 'caller' AND t.idx <= m.idx ORDER BY t.idx DESC LIMIT 1) asked "
    "LEFT JOIN LATERAL (SELECT t.idx FROM transcript_turns t WHERE t.call_id = :c "
    "  AND t.speaker = 'agent' AND t.idx > asked.idx ORDER BY t.idx LIMIT 1) reply ON true "
    "ORDER BY asked.idx"
)


async def raised_on_call(session: AsyncSession, call_id: UUID) -> Raised:
    """Both readings of one call. A doubt said as a statement is heard no other way (D-1154).

    A call with no step reading (its owner has not turned Pip on, or no model answered) is asked
    of the first reading's own marks, which the call's page shows as "Agent could not answer":
    left out, the page said so and the owner was never asked."""
    stored = (
        await session.execute(
            text("SELECT moments FROM call_extractions WHERE call_id = :c"), {"c": call_id}
        )
    ).scalar()
    marked: dict[str, list[int]] = {"complaint": [], "could_not_answer": []}
    for moment in stored if isinstance(stored, list) else []:
        if (
            isinstance(moment, dict)
            and moment.get("source") == "model"
            and moment.get("kind") in marked
            and isinstance(moment.get("turn_idx"), int)
        ):
            marked[moment["kind"]].append(moment["turn_idx"])
    progress = await stored_progress(session, call_id)
    unanswered = progress.unanswered if progress is not None else ()
    if progress is None and marked["could_not_answer"]:
        rows = await session.execute(
            text(_ASKED_AND_ANSWERED_SQL), {"c": call_id, "marked": marked["could_not_answer"]}
        )
        unanswered = tuple(
            Unanswered(turn_idx=int(asked), reply_idx=None if reply is None else int(reply))
            for asked, reply in dict.fromkeys((row[0], row[1]) for row in rows)
        )
    return Raised(doubts=frozenset(marked["complaint"]), unanswered=unanswered)


async def ask_what_was_guessed(*, tenant_id: UUID, agent_id: UUID, call_id: UUID, at: int) -> bool:
    """Put what a caller asked on the owner's questions, where the agent's line `at` answered it
    from nowhere (D-1156). A doubt said as a statement is asked of the owner like a question; what
    the call's own readings filed already is not asked again, whichever piece of the caller's turn
    they named."""
    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT idx, speaker, btrim(COALESCE(text_redacted, '')) FROM transcript_turns "
                    "WHERE call_id = :c AND idx <= :at ORDER BY idx DESC"
                ),
                {"c": call_id, "at": at},
            )
        ).all()
        raised = await raised_on_call(session, call_id)
    if not rows or rows[0][0] != at:
        return False
    lines: dict[int, str] = {}
    for idx, speaker, words in rows[1:]:
        if speaker == "caller":
            if words:
                lines[int(idx)] = str(words)
        elif lines:
            break
    if any(u.turn_idx in lines for u in raised.unanswered):
        return False
    asked = next(
        (i for i, said in lines.items() if i in raised.doubts or detection.caller_asked(said)),
        None,
    )
    if asked is None:
        return False
    return await _add_call_gap(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=call_id,
        question=lines[asked],
        turn=frozenset(lines.values()),
        answer=str(rows[0][2]),
    )


def _asked_key(call_id: UUID) -> str:
    """The one message that says this call's guessed question was filed."""
    return f"unbacked-answer:{call_id}"


async def calls_asked_about(session: AsyncSession, call_ids: Collection[UUID]) -> set[UUID]:
    """Of these calls, the ones whose guessed question was filed already."""
    keys = {_asked_key(call_id): call_id for call_id in call_ids}
    rows = await session.execute(
        text("SELECT dedupe_key FROM outbox_messages WHERE dedupe_key = ANY(:keys)"),
        {"keys": list(keys)},
    )
    return {keys[str(key)] for key in rows.scalars()}


async def _add_call_gap(
    *,
    tenant_id: UUID,
    agent_id: UUID,
    call_id: UUID,
    question: str,
    turn: frozenset[str],
    answer: str,
) -> bool:
    """File one question the agent guessed at: it did not say it could not answer, so the string
    match above never saw a gap. `turn` is every line of the caller's turn `question` is in. All
    of it is redacted text. False when this call has the question already."""
    async with tenant_session(tenant_id) as session:
        withheld = detection.withheld_topics(await capabilities_for(session, tenant_id))
        if not await hold_call(session, call_id):
            return False
        known = await _gaps_of_call(session, tenant_id, call_id)
        gap = detection.unbacked_answer(question, answer, withheld=withheld)
        if any(g.question_redacted in turn for g in known):
            return False
        if any(gap.topic_key == g.topic_key for g in known):
            return False
        # Naming the topics may fold this question into another of the call, so what says it was
        # filed is the naming's own message, queued once per call.
        queued = await enqueue_outbox_once(
            session,
            job=NAME_TOPICS_JOB,
            payload={
                "tenant_id": str(tenant_id),
                "agent_id": str(agent_id),
                "call_id": str(call_id),
            },
            dedupe_key=_asked_key(call_id),
        )
        if queued is None:
            return False
        await _replace_call_gaps(
            session, tenant_id=tenant_id, agent_id=agent_id, call_id=call_id, gaps=[*known, gap]
        )
    return True


async def call_gaps(*, tenant_id: UUID, call_id: UUID) -> list[detection.DetectedGap]:
    """This call's stored gaps, in the order they were detected."""
    async with tenant_session(tenant_id) as session:
        return await _gaps_of_call(session, tenant_id, call_id)


async def rename_call_topics(
    *,
    tenant_id: UUID,
    agent_id: UUID,
    call_id: UUID,
    named: Sequence[tuple[str, tuple[str, str] | None]],
) -> bool:
    """Re-file this call's gaps under the topics the model named. `named` pairs each stored
    topic key, in detection order, with its new (key, label), or with None where the caller asked
    nothing the owner could answer: that gap is dropped. Two gaps named one topic
    become one, counts added and the first one's quotes kept, as `detect_gaps` merges.

    A compare-and-set on the call's keys: when they are no longer the ones that were named
    (a re-drive wrote new ones meanwhile and queued its own naming), or the caller's data is
    erased, nothing changes and this returns False.
    """
    async with tenant_session(tenant_id) as session:
        if not await hold_call(session, call_id):
            return False
        stored = await _gaps_of_call(session, tenant_id, call_id)
        if [gap.topic_key for gap in stored] != [old for old, _ in named]:
            return False
        merged: dict[str, detection.DetectedGap] = {}
        for gap, (_old, topic) in zip(stored, named, strict=True):
            if topic is None:
                continue
            key, label = topic
            first = merged.get(key)
            merged[key] = (
                replace(gap, topic_key=key, topic_label=label)
                if first is None
                else replace(first, hit_count=first.hit_count + gap.hit_count)
            )
        await _replace_call_gaps(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            call_id=call_id,
            gaps=list(merged.values()),
        )
    return True


#: A call may start while a new answer is still being published to the agents, so only one
#: started this long after it shows the answer was not enough.
ANSWER_REACHES_CALLS_MINUTES: Final = 10
_ASKED_SINCE: Final = (
    "g.status = 'taught' AND agg.last_seen > g.resolved_at + "
    f"interval '{ANSWER_REACHES_CALLS_MINUTES} minutes'"
)


async def _recompute_aggregate(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    topic_key: str,
    deprioritise: str | None = None,
) -> None:
    """Re-derive one aggregate from its occurrences, race-safe (see module docstring).

    STEP 1 locks (or creates) the aggregate row. STEP 2, holding that lock, reads the
    occurrences and writes the roll-up; the example quotes and `top_signal` are taken from
    the MOST RECENT contributing call (`array_agg … ORDER BY call time DESC`).

    `status` goes back to `open` in one case: the gap was TAUGHT and a call placed after that
    answer reached the agents left the same topic unanswered, so the answer did not cover it
    ("₹200 for the basic plan", then a caller asking for the yearly one). Topics are broad, and
    a taught gap that never came back hid every later question on its subject (D-1154). A
    DISMISSED gap stays closed: the client said it is not something they answer.

    `deprioritise` IS THE ERASURE'S DOING AND IS A NO-OP ON THE NORMAL PATH. When an
    erasure or a retention sweep marks a quote, that occurrence is usually still the most
    recent one, so a plain "newest wins" pick would put the MARKER on the client's card
    while a perfectly good older example sat unused — a dashboard degraded as a side
    effect of an unrelated caller's erasure request. Sorting `(quote = :dep)` first puts
    marked quotes last (`false` sorts before `true`), so a surviving sentence wins and the
    marker is chosen only when nothing else is left. Passing `None` compares against NULL,
    which is NULL for every row and therefore orders nothing — the normal path is
    byte-identical to what it was, which is why this is safe to do in the shared
    recompute rather than in a second one. STEP 3
    deletes the aggregate when no occurrences remain, so a re-drive that removed a topic's
    last occurrence leaves no orphan open gap behind.
    """
    # STEP 1 — lock or create. DO UPDATE (not DO NOTHING) so the conflicting row is locked;
    # the placeholder values are overwritten by STEP 2 or removed by STEP 3.
    await session.execute(
        text(
            "INSERT INTO knowledge_gaps "
            "(id, tenant_id, agent_id, topic_key, topic_label, status, occurrence_count, "
            " call_count, example_question_redacted, example_answer_redacted, top_signal, "
            " first_seen_at, last_seen_at, created_at, updated_at) "
            "VALUES (:id, :tid, :aid, :key, :key, 'open', 0, 0, '', '', 'dont_know', "
            " now(), now(), now(), now()) "
            "ON CONFLICT (tenant_id, agent_id, topic_key) "
            "DO UPDATE SET updated_at = now()"
        ),
        {"id": uuid7(), "tid": tenant_id, "aid": agent_id, "key": topic_key},
    )
    # STEP 2 — recompute from the detail, now that the row is locked. The subquery's
    # snapshot is fresh (a new statement), so it sees every occurrence a concurrent writer
    # committed before releasing the lock. No row is produced when there are no
    # occurrences, so this UPDATE is a no-op in that case and STEP 3 handles it.
    await session.execute(
        text(
            "UPDATE knowledge_gaps g SET "
            "  occurrence_count = agg.occ, "
            "  call_count = agg.calls, "
            "  topic_label = agg.topic_label, "
            "  example_question_redacted = agg.ex_q, "
            "  example_answer_redacted = agg.ex_a, "
            "  top_signal = agg.top_signal, "
            "  first_seen_at = agg.first_seen, "
            "  last_seen_at = agg.last_seen, "
            f"  status = CASE WHEN {_ASKED_SINCE} THEN 'open' ELSE g.status END, "
            f"  resolution = CASE WHEN {_ASKED_SINCE} THEN NULL ELSE g.resolution END, "
            f"  resolved_by = CASE WHEN {_ASKED_SINCE} THEN NULL ELSE g.resolved_by END, "
            f"  resolved_at = CASE WHEN {_ASKED_SINCE} THEN NULL ELSE g.resolved_at END, "
            "  updated_at = now() "
            "FROM ( "
            "  SELECT sum(o.hit_count) AS occ, count(*) AS calls, "
            "    min(coalesce(c.started_at, c.created_at)) AS first_seen, "
            "    max(coalesce(c.started_at, c.created_at)) AS last_seen, "
            "    (array_agg(o.topic_label ORDER BY coalesce(c.started_at, c.created_at) DESC))[1] "
            "      AS topic_label, "
            "    (array_agg(o.question_redacted ORDER BY (o.question_redacted = :dep), "
            "      coalesce(c.started_at, c.created_at) DESC))[1] AS ex_q, "
            "    (array_agg(o.answer_redacted ORDER BY (o.answer_redacted = :dep), "
            "      coalesce(c.started_at, c.created_at) DESC))[1] AS ex_a, "
            "    (array_agg(o.signal ORDER BY coalesce(c.started_at, c.created_at) DESC))[1] "
            "      AS top_signal "
            "  FROM knowledge_gap_occurrences o JOIN calls c ON c.id = o.call_id "
            "  WHERE o.tenant_id = :tid AND o.agent_id = :aid AND o.topic_key = :key "
            ") agg "
            "WHERE g.tenant_id = :tid AND g.agent_id = :aid AND g.topic_key = :key "
            "  AND agg.occ IS NOT NULL"
        ),
        {"tid": tenant_id, "aid": agent_id, "key": topic_key, "dep": deprioritise},
    )
    # STEP 3 — no occurrences left: the aggregate is derived, so it goes with them. Runs
    # under the same lock; the NOT EXISTS is evaluated now, so a concurrent call that
    # committed an occurrence for this topic keeps the row.
    await session.execute(
        text(
            "DELETE FROM knowledge_gaps g "
            "WHERE g.tenant_id = :tid AND g.agent_id = :aid AND g.topic_key = :key "
            "  AND NOT EXISTS ( "
            "    SELECT 1 FROM knowledge_gap_occurrences o "
            "    WHERE o.tenant_id = :tid AND o.agent_id = :aid AND o.topic_key = :key "
            "  )"
        ),
        {"tid": tenant_id, "aid": agent_id, "key": topic_key},
    )


async def _rekey_worded_topics(
    session: AsyncSession, call_ids: Sequence[UUID]
) -> set[tuple[UUID, UUID, str]]:
    """Move these calls' occurrences off topics named from the caller's own words.

    A question no topic names is keyed and labelled from up to three of its words
    (`detection.WORDED_TOPIC_PREFIX`), so scrubbing the quotes alone left those words on the
    owner's card. They are re-filed under `detection.GENERAL_TOPIC`, merged with any general
    occurrence the call already has (one row per call and topic), counts kept. Returns every
    aggregate the move touched, old and new, for the caller to re-derive."""
    general_key, general_label = detection.GENERAL_TOPIC
    rows = (
        await session.execute(
            text(
                "DELETE FROM knowledge_gap_occurrences "
                "WHERE call_id = ANY(:ids) AND starts_with(topic_key, :prefix) "
                "RETURNING tenant_id, agent_id, call_id, topic_key, question_redacted, "
                "answer_redacted, signal, hit_count"
            ),
            {"ids": list(call_ids), "prefix": detection.WORDED_TOPIC_PREFIX},
        )
    ).all()
    touched: set[tuple[UUID, UUID, str]] = set()
    merged: dict[tuple[UUID, UUID, UUID], Any] = {}
    for row in rows:
        touched.add((row[0], row[1], str(row[3])))
        touched.add((row[0], row[1], general_key))
        key = (row[0], row[1], row[2])
        earlier = merged.get(key)
        merged[key] = row if earlier is None else _summed_hits(earlier, row)
    for (tenant_id, agent_id, call_id), row in merged.items():
        await session.execute(
            text(
                "INSERT INTO knowledge_gap_occurrences "
                "(id, tenant_id, agent_id, call_id, topic_key, topic_label, "
                " question_redacted, answer_redacted, signal, hit_count, created_at, updated_at) "
                "VALUES (:id, :tid, :aid, :cid, :key, :label, :q, :a, :sig, :hits, now(), now()) "
                "ON CONFLICT (tenant_id, call_id, topic_key) DO UPDATE SET "
                "hit_count = knowledge_gap_occurrences.hit_count + EXCLUDED.hit_count, "
                "updated_at = now()"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "aid": agent_id,
                "cid": call_id,
                "key": general_key,
                "label": general_label,
                "q": row[4],
                "a": row[5],
                "sig": row[6],
                "hits": row[7],
            },
        )
    return touched


def _summed_hits(first: Any, second: Any) -> tuple[Any, ...]:
    """`first` with the two rows' hit counts summed."""
    return (*first[:7], int(first[7]) + int(second[7]))


async def scrub_quotes_for_calls(
    session: AsyncSession, *, call_ids: Sequence[UUID], mark: str
) -> int:
    """Remove the caller's own words from both gap tables for these calls. Counts stay.

    **THE HOLE THIS CLOSES.** A DPDP erasure does not DELETE a call — it scrubs the call
    in place (`transcript_turns.text`/`.text_redacted` → the marker, the phone columns →
    NULL, `call_extractions.data` → `{}`) and keeps the row, because the call is billing
    evidence. `knowledge_gap_occurrences.call_id` is `ON DELETE CASCADE`, which reads like
    protection and is not: nothing is ever deleted, so the cascade never fires. The
    quotes in `question_redacted` / `answer_redacted` were copied out of
    `transcript_turns.text_redacted` at detection time, so after an erasure they were the
    LAST surviving copy of what that caller said — and `knowledge_gaps` held a second one
    in `example_question_redacted` / `example_answer_redacted`, with no `call_id` on it at
    all. Neither table appeared in any erasure path or in `DERIVED_COPIES`.

    **REDACTED IS NOT ERASED, and the column name invites exactly that mistake.**
    Redaction removes identifiers — a phone number, an email — from a sentence. It does
    not remove the sentence. "Do you do IVF, my wife and I have been trying for six
    years" survives redaction intact, and it is still that caller's words.

    **SCRUBBED, NOT DELETED, and the choice matters to the client.** The row is kept and
    emptied, which is what `call_extractions` does two statements up the same function.
    Deleting the occurrence would silently move the client's analytics as a side effect of
    a stranger's erasure request — "12 callers asked about parking" becoming 11, with the
    aggregate's `call_count` following it. The count is not the caller's data; the
    sentence is. So the sentence goes and the count stays.

    THE AGGREGATE IS RE-DERIVED RATHER THAN PATCHED. `knowledge_gaps` cannot say which
    occurrence its example came from, so there is nothing to compare against. Re-running
    `_recompute_aggregate` answers the question properly: it re-picks the example from the
    most recent contributing call, which is now either a surviving caller's quote or the
    marker. That is also why this reuses the recompute instead of writing a second
    UPDATE — one definition of what an aggregate row means, not two that can drift.

    Returns the number of occurrence rows scrubbed, for the proof certificate.
    """
    if not call_ids:
        return 0
    ids = list(call_ids)
    # The affected aggregates, read BEFORE the scrub. Afterwards the rows are still there
    # (they are emptied, not deleted) so this could be read either side — it is read first
    # so the set is fixed even if a concurrent call adds a topic mid-statement, which
    # would otherwise be recomputed on data this function has not finished writing.
    rows = (
        await session.execute(
            text(
                "SELECT DISTINCT tenant_id, agent_id, topic_key "
                "FROM knowledge_gap_occurrences WHERE call_id = ANY(:ids)"
            ),
            {"ids": ids},
        )
    ).all()
    # The recompute below locks each aggregate row, and `record_call_gaps` locks them in
    # Python `sorted` topic order; any other order here could deadlock with a pipeline run.
    # Sorted HERE rather than by `ORDER BY`, because a database's locale collation orders a
    # Telugu or `_`-joined phrase key differently from `sorted`'s codepoint order.
    affected = sorted(rows, key=lambda row: (str(row[0]), str(row[1]), str(row[2])))

    result = await session.execute(
        text(
            "UPDATE knowledge_gap_occurrences "
            "SET question_redacted = :mark, answer_redacted = :mark, updated_at = now() "
            # Idempotent, and for `call_extractions`'s reason: a re-run of an erasure must
            # not report a second, larger count for work the first one already did.
            "WHERE call_id = ANY(:ids) "
            "  AND (question_redacted <> :mark OR answer_redacted <> :mark)"
        ),
        {"ids": ids, "mark": mark},
    )
    scrubbed = int(rowcount_of(result) or 0)
    aggregates: set[tuple[UUID, UUID, str]] = {(r[0], r[1], str(r[2])) for r in affected}
    aggregates |= await _rekey_worded_topics(session, ids)

    for tenant_id, agent_id, topic_key in sorted(
        aggregates, key=lambda row: (str(row[0]), str(row[1]), row[2])
    ):
        await _recompute_aggregate(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            topic_key=str(topic_key),
            deprioritise=mark,
        )
    return scrubbed


async def recheck_open_gaps(session: AsyncSession) -> int:
    """Drop the occurrences behind OPEN gaps that `detection.is_gap` no longer reads as a gap,
    and re-derive their aggregates; a gap left with none goes with them. Returns the number
    of occurrences dropped.

    For gaps detected before a detection fix (D-970: a caller's "I will try." listed as a
    question). Only open gaps are touched: an answered or dismissed one carries the owner's
    resolution, which a teach draft reads as a source. An erased quote (both sides the same
    marker, `scrub_quotes_for_calls`) is kept, so an erasure never moves a count."""
    rows = (
        await session.execute(
            text(
                "SELECT o.id, o.tenant_id, o.agent_id, o.topic_key, o.question_redacted, "
                "o.answer_redacted FROM knowledge_gap_occurrences o JOIN knowledge_gaps g "
                "ON g.tenant_id = o.tenant_id AND g.agent_id = o.agent_id "
                "AND g.topic_key = o.topic_key WHERE g.status = 'open'"
            )
        )
    ).all()
    stale = [
        r
        for r in rows
        if r.question_redacted != r.answer_redacted
        and detection.is_gap(r.question_redacted, r.answer_redacted) is None
    ]
    if not stale:
        return 0
    await session.execute(
        text("DELETE FROM knowledge_gap_occurrences WHERE id = ANY(:ids)"),
        {"ids": [r.id for r in stale]},
    )
    # Sorted for `record_call_gaps`'s reason: the recompute locks each aggregate row.
    for tenant_id, agent_id, topic_key in sorted(
        {(str(r.tenant_id), str(r.agent_id), str(r.topic_key)) for r in stale}
    ):
        await _recompute_aggregate(
            session, tenant_id=UUID(tenant_id), agent_id=UUID(agent_id), topic_key=topic_key
        )
    return len(stale)


# --- read + mutate (client realm) --------------------------------------------


def _row_to_out(row: object, shown: dict[str, str]) -> KnowledgeGapOut:
    r = row  # a SQLAlchemy Row with the SELECT's labels
    return KnowledgeGapOut(
        id=r.id,  # type: ignore[attr-defined]
        agent_id=r.agent_id,  # type: ignore[attr-defined]
        agent_name=r.agent_name,  # type: ignore[attr-defined]
        topic_key=r.topic_key,  # type: ignore[attr-defined]
        topic_label=r.topic_label,  # type: ignore[attr-defined]
        status=r.status,  # type: ignore[attr-defined]
        signal=r.top_signal,  # type: ignore[attr-defined]
        occurrence_count=r.occurrence_count,  # type: ignore[attr-defined]
        call_count=r.call_count,  # type: ignore[attr-defined]
        example_question=quote(shown, r.example_question_redacted) or "",  # type: ignore[attr-defined]
        example_answer=quote(shown, r.example_answer_redacted) or "",  # type: ignore[attr-defined]
        first_seen_at=r.first_seen_at,  # type: ignore[attr-defined]
        last_seen_at=r.last_seen_at,  # type: ignore[attr-defined]
        resolution=r.resolution,  # type: ignore[attr-defined]
        resolved_by=r.resolved_by,  # type: ignore[attr-defined]
        resolved_at=r.resolved_at,  # type: ignore[attr-defined]
        kb_source_id=r.kb_source_id,  # type: ignore[attr-defined]
    )


async def list_gaps(
    session: AsyncSession,
    *,
    agent_id: UUID | None = None,
    status: str | None = "open",
    limit: int = 50,
    offset: int = 0,
) -> KnowledgeGapListOut:
    """Gaps for the org, urgency-ordered: OPEN first, then by how often it has happened,
    then most recent. `agent_id` scopes to one agent's page (spec 4b); `status=None`
    returns every status, `status='open'` (the default and what the dashboard uses) only
    the urgent ones.

    `open_count` and `total` are counted by their own query over the whole scope — never
    off the page — so a busy account's badge is honest, the split `crm.attention` argues
    for at length.
    """
    params: dict[str, object] = {"limit": min(limit, MAX_PAGE), "offset": offset}
    where = ["g.tenant_id = current_setting('app.tenant_id', true)::uuid"]
    if agent_id is not None:
        where.append("g.agent_id = :aid")
        params["aid"] = agent_id
    if status is not None:
        where.append("g.status = :status")
        params["status"] = status
    clause = " AND ".join(where)
    rows = (
        await session.execute(
            text(
                "SELECT g.id, g.agent_id, a.name AS agent_name, g.topic_key, g.topic_label, "
                "  g.status, g.top_signal, g.occurrence_count, g.call_count, "
                "  g.example_question_redacted, g.example_answer_redacted, "
                "  g.first_seen_at, g.last_seen_at, g.resolution, g.resolved_by, g.resolved_at, "
                "  g.kb_source_id "
                "FROM knowledge_gaps g LEFT JOIN agents a ON a.id = g.agent_id "
                f"WHERE {clause} "
                # Urgency: open before resolved, then the most-recurring, then the freshest.
                "ORDER BY (g.status = 'open') DESC, g.occurrence_count DESC, g.last_seen_at DESC "
                "LIMIT :limit OFFSET :offset"
            ),
            params,
        )
    ).all()

    # Counts over the SAME scope minus the status filter and the page window.
    count_params: dict[str, object] = {}
    count_where = ["tenant_id = current_setting('app.tenant_id', true)::uuid"]
    if agent_id is not None:
        count_where.append("agent_id = :aid")
        count_params["aid"] = agent_id
    counts = (
        await session.execute(
            text(
                "SELECT count(*) AS total, "
                "  count(*) FILTER (WHERE status = 'open') AS open_count "
                "FROM knowledge_gaps WHERE " + " AND ".join(count_where)
            ),
            count_params,
        )
    ).one()
    shown = await quotes_shown(
        session,
        [q for r in rows for q in (r.example_question_redacted, r.example_answer_redacted)],
    )
    return KnowledgeGapListOut(
        items=[_row_to_out(row, shown) for row in rows],
        open_count=int(counts.open_count),
        total=int(counts.total),
    )


__all__ = [
    "MAX_PAGE",
    "NAME_TOPICS_JOB",
    "Raised",
    "ask_what_was_guessed",
    "call_gaps",
    "calls_asked_about",
    "hold_call",
    "list_gaps",
    "record_call_gaps",
    "rename_call_topics",
    "scrub_quotes_for_calls",
]
