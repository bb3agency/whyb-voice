"""The questions an account's agents need answered, in one list (D-893, PIP-AGENT-PLAN §5).

Four kinds of question, merged by topic key so one subject is asked once:

1. **Callers asked it** (`callers`): open knowledge gaps, every agent's gaps on one topic
   together, ranked by the calls they cost. The quote is the caller's redacted words.
2. **Callers are likely to ask it** (`likely`, D-1154): read once a campaign's or an inbound
   line's script is saved, from what the business is and does, what it calls about and what it
   has told us (`workers/likely_questions`): the few answers its callers will most need and
   nothing holds, worst first. Asked beside Start and Put it live, and never in their way.
3. **Practice callers need it** (`practice`): a fact callers commonly ask for that nothing
   the business gave has (`test_conversations.missing_facts`, today prices), the same
   reading that writes "Add your prices first" above a practice run.
4. **Setup leaves it open** (`setup`): opening hours and the address, which the after-hours
   branch and every "where are you?" depend on (`business_profile.BLOCKER_STEPS`), while
   neither the profile nor a fact gives them; and each fact the business type asks for
   (`verticals.json` `facts`) that the profile does not hold yet, so a shop is asked where it
   delivers and a coaching centre when its batches run, never the other way round.

A question is answered through the teach path: the answer becomes a fact every agent searches
(`facts.add_facts`, D-821's store), the topic's open gaps close as taught, and the facts
source is republished so the next call carries it. "Not something we answer" closes the
gaps as dismissed, and can be taken back (`undo_dismissal`). Words that only say somebody
will explain are refused as an answer (`teach/holding`): the agent says that already when it
has nothing, and the question would close with nobody asked again. When the real answer comes,
facts on the same topic that only said so are taken off the agents. A practice, likely or setup
question has no gap to close, so
its settlement is kept in `teach_questions`; a later gap on the same topic asks it again,
because a caller did.

A practice, likely or setup question is left out once a grounded draft for its current inputs
exists: the business already said it, and the model reads any language where `_HOURS_PATTERN` and
`_ADDRESS_PATTERN` read only English and the founder's word lists. They stay as the free
first pass, so a covered question is not drafted at all.

DRAFTS. Where what the business already gave us (its profile, its facts, its earlier answers,
its files) answers a question, Pip drafts the answer and names that source; a draft without
a source is never offered. Drafting calls a model, so it runs in the worker
(`workers/teach_questions.py`), never here. A read queues at most `MAX_DRAFTS_PER_READ`
drafts, each once per change of its inputs (the `teach_questions` row), and a cached draft
is reused until those inputs change.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript
from whyb_shared.call_words import Live as _Live
from whyb_shared.call_words import extend as _extend
from whyb_shared.verticals import FactSlot

from apps.api.agents.test_conversations import PRICE_PATTERN, missing_facts
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.errors import ProblemError
from apps.api.crm.note_language import quote, quotes_shown
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.insights.detection import (
    topics_in,
    withheld_topics,
)
from apps.api.kb.figures import figures
from apps.api.reliability.service import enqueue_outbox
from apps.api.retrieval.query_terms import expanded
from apps.api.retrieval.query_terms import words as query_words
from apps.api.teach import facts as fact_store
from apps.api.teach.holding import holding_answer, said_in_knowledge
from apps.api.teach.models import (
    MAX_DISMISS_REASON_CHARS,
    MAX_QUESTION_KEY_CHARS,
    MAX_TOPIC_CHARS,
)
from apps.api.tenancy.business_copy import Capabilities, capabilities_for
from apps.api.tenancy.business_profile import (
    Profile,
    fact_slots,
    fact_words,
    load_profile,
    profile_fact_lines,
)
from apps.workers.redaction import redact

#: The worker job that drafts one question's answer (`workers/teach_questions.py`).
DRAFT_JOB: Final = "draft_teach_question"
#: The worker job that finds what a saved script's callers will ask (`workers/likely_questions`).
LIKELY_JOB: Final = "find_likely_questions"
#: The most likely questions one script puts on the list: a short list gets answered.
MAX_LIKELY: Final = 3
MAX_QUESTIONS: Final = 50
#: Drafts one read may queue: the top of the list is what the owner answers first.
MAX_DRAFTS_PER_READ: Final = 10
#: Minutes a draft may stay `queued` before the list stops showing it as being written. A
#: run that died outright (no try left, a worker lost) never settles its row, and the job is
#: queued once per inputs, so without this the question shimmered "drafting" for ever. The
#: draft is one model call, well inside the worker's 5-minute job limit.
DRAFT_STALE_MINUTES: Final = 15

Why = Literal["callers", "likely", "practice", "setup"]
HolderKind = Literal["campaign", "line"]
SourceKind = Literal["profile", "fact", "answer", "file"]

#: The plain question for each canonical gap topic (`insights/detection._TOPICS`). A topic
#: made from a caller's own words is asked in those (redacted) words instead.
TOPIC_QUESTIONS: Final[dict[str, str]] = {
    "pricing": "What do your products or services cost?",
    "refund": "Do you give refunds or take returns?",
    "warranty": "Is there a warranty?",
    "delivery": "Do you deliver, and where?",
    "timings": "When are you open?",
    "location": "Where are you, and how do callers find you?",
    "availability": "What do you have in stock?",
    "booking": "How can callers book?",
    "offers": "Do you have any offers or discounts now?",
    "payment": "How can customers pay?",
    "documents": "What documents do customers need?",
}

#: Something that reads as opening times in a fact or a document. Postgres regex.
#: The Indian-language words of both are the founder's (`call_words.json`).
_HOURS_PATTERN: Final = _Live(
    lambda: _extend(
        r"\m[0-9]{1,2}(:[0-9]{2})?\s*(am|pm)\M|o'?clock|\mopen(s|ing)?\M|\mclosed\M|\mtimings?\M"
        r"|\mhours\M",
        "teach_questions._HOURS_PATTERN",
    ),
    postgres=True,
)
#: Something that reads as an address.
_ADDRESS_PATTERN: Final = _Live(
    lambda: _extend(
        r"\maddress|\mroad\M|\mstreet|nagar\M|\mnear\M|\mopposite\M|\mlocated|\mbranch",
        "teach_questions._ADDRESS_PATTERN",
    ),
    postgres=True,
)

_WHY_ORDER: Final[dict[Why, int]] = {"callers": 0, "likely": 1, "practice": 2, "setup": 3}


@dataclass(frozen=True, slots=True)
class Question:
    key: str
    question: str
    topic: str
    why: Why
    #: Calls on which a caller asked it; 0 for practice and setup questions.
    callers: int
    times: int
    agent_ids: tuple[UUID, ...]
    latest_call_id: UUID | None
    latest_at: datetime | None
    #: What a caller said, redacted (hard rule 6); None for practice and setup questions.
    example: str | None
    draft: str | None = None
    draft_source_kind: SourceKind | None = None
    draft_source_label: str | None = None
    drafting: bool = False
    #: A likely question's place, worst first; 0 for every other kind.
    rank: int = 0


@dataclass(frozen=True, slots=True)
class QuestionList:
    items: list[Question]
    open_count: int


_GAPS_SQL: Final = (
    "SELECT g.topic_key, min(g.topic_label) AS label, sum(g.call_count) AS calls, "
    "  sum(g.occurrence_count) AS times, array_agg(DISTINCT g.agent_id) AS agents, "
    "  max(g.last_seen_at) AS last_seen, "
    "  (array_agg(g.example_question_redacted ORDER BY g.last_seen_at DESC))[1] AS example, "
    "  (SELECT o.call_id FROM knowledge_gap_occurrences o WHERE o.topic_key = g.topic_key "
    "   AND (CAST(:aid AS uuid) IS NULL OR o.agent_id = CAST(:aid AS uuid)) "
    "   ORDER BY o.created_at DESC LIMIT 1) AS last_call, "
    "  (SELECT q.question FROM teach_questions q WHERE q.question_key = g.topic_key) AS wording "
    "FROM knowledge_gaps g WHERE g.status = 'open' "
    "  AND (CAST(:aid AS uuid) IS NULL OR g.agent_id = CAST(:aid AS uuid)) "
    "GROUP BY g.topic_key ORDER BY calls DESC, last_seen DESC LIMIT :limit"
)

#: The likely questions still open, while the campaign or line they were found for can still
#: place or take a call.
_LIKELY_SQL: Final = (
    "SELECT q.question_key, q.question, q.topic, q.likely_rank FROM teach_questions q "
    "WHERE q.likely_rank IS NOT NULL AND q.settled IS NULL AND q.question IS NOT NULL AND ("
    "EXISTS (SELECT 1 FROM campaigns c WHERE c.id = q.likely_for "
    "        AND c.archived_at IS NULL AND c.status NOT IN ('completed', 'cancelled')) "
    "OR EXISTS (SELECT 1 FROM inbound_lines l WHERE l.id = q.likely_for "
    "           AND l.archived_at IS NULL)) "
    "ORDER BY q.likely_rank, q.question_key LIMIT :limit"
)

#: What a draft is written from, as change markers: any edit to the facts, the profile, the
#: live knowledge or the earlier answers moves it, and nothing else does. The document the facts
#: are published as is not counted beside them: it follows each fact by seconds, and every open
#: question was drafted twice, on the client's AI allowance, for one fact typed.
_INPUTS_SQL: Final = (
    "SELECT concat_ws('|', "
    "(SELECT COALESCE(max(updated_at)::text, '-') || ':' || count(*) FROM kb_facts "
    " WHERE removed_at IS NULL), "
    "(SELECT COALESCE(max(updated_at)::text, '-') FROM business_profiles), "
    "(SELECT COALESCE(max(updated_at)::text, '-') || ':' || count(*) FROM kb_sources "
    " WHERE is_active AND name <> :facts), "
    "(SELECT COALESCE(max(resolved_at)::text, '-') || ':' || count(*) FROM knowledge_gaps "
    " WHERE status = 'taught'))"
)


def _gap_question(
    key: str,
    label: str,
    example: str | None,
    withheld: frozenset[str] = frozenset(),
    wording: str | None = None,
) -> str:
    """The question for a gap. A canonical topic this business cannot have (an old gap filed
    before its capability profile, `detection.withheld_topics`) is asked as it was worded for
    this business (`wording`, `workers/gap_topics`), else in the caller's own words: "What do
    your products cost?" to a business that sells nothing is a wrong question, while what the
    caller asked is still worth an answer."""
    asked = None if key in withheld else TOPIC_QUESTIONS.get(key)
    return asked or wording or (example or "").strip() or label


MAX_WORDING_CHARS: Final = 160
MIN_WORDING_CHARS: Final = 8


def plain_question(value: object) -> str | None:
    """A question a model worded for the owner, as it may be shown; None for one that is no
    question, is too long, or holds a number or anything else that could name who asked."""
    asked = " ".join(str(value or "").split())
    if not MIN_WORDING_CHARS <= len(asked) <= MAX_WORDING_CHARS or not asked.endswith("?"):
        return None
    return None if figures(asked) or redact(asked).changed else asked


async def store_wording(
    session: AsyncSession, *, tenant_id: UUID, key: str, topic: str, question: str | None
) -> None:
    """Keep the plain question a gap's topic is asked with. One that a saved script put on the list
    keeps its own words (`store_likely`): written from a caller's, they would outlive that
    caller's, because a likely question is kept for the script."""
    if question is None or len(key) > MAX_QUESTION_KEY_CHARS:
        return
    await session.execute(
        text(
            "INSERT INTO teach_questions (id, tenant_id, question_key, question, topic, "
            "created_at, updated_at) VALUES (:id, :tid, :key, :question, :topic, now(), now()) "
            "ON CONFLICT (tenant_id, question_key) DO UPDATE SET question = EXCLUDED.question, "
            "topic = EXCLUDED.topic, updated_at = now() WHERE teach_questions.likely_rank IS NULL"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "key": key,
            "question": question,
            "topic": topic[:MAX_TOPIC_CHARS],
        },
    )


async def caller_questions(
    session: AsyncSession, *, tenant_id: UUID, agent_id: UUID | None = None
) -> list[Question]:
    """What callers asked and nobody has answered, most asked first."""
    caps = await capabilities_for(session, tenant_id)
    return list((await _asked_by_callers(session, agent_id, withheld_topics(caps))).values())


async def _asked_by_callers(
    session: AsyncSession, agent_id: UUID | None, withheld: frozenset[str]
) -> dict[str, Question]:
    rows = (await session.execute(text(_GAPS_SQL), {"aid": agent_id, "limit": MAX_QUESTIONS})).all()
    # The caller's line in English once their call has it (D-1221); the gap keeps their words.
    shown = await quotes_shown(session, [r.example for r in rows])
    found: dict[str, Question] = {}
    for r in rows:
        key = str(r.topic_key)
        example = quote(shown, r.example)
        found[key] = Question(
            key=key,
            question=_gap_question(key, str(r.label), example, withheld, r.wording),
            topic=str(r.label),
            why="callers",
            callers=int(r.calls),
            times=int(r.times),
            agent_ids=tuple(sorted(r.agents)),
            latest_call_id=r.last_call,
            latest_at=r.last_seen,
            example=(example or None),
        )
    return found


async def _open_questions(
    session: AsyncSession, *, tenant_id: UUID, agent_id: UUID | None
) -> list[Question]:
    caps = await capabilities_for(session, tenant_id)
    withheld = withheld_topics(caps)
    found = await _asked_by_callers(session, agent_id, withheld)

    # The setup questions ask only for what this business has: no price list from one that
    # quotes none, no address from one callers never visit (`Capabilities`, False only).
    extra: list[Question] = await _likely_questions(session)
    words = await fact_words(session, tenant_id=tenant_id)
    if (
        words.quotes_prices
        and words.on_request
        and "prices" in await missing_facts(session)
        and not await said_in_knowledge(session, PRICE_PATTERN(), scripts=True)
    ):
        extra.append(_asked("pricing", "Pricing", "practice"))
    profile = await load_profile(session, tenant_id=tenant_id)
    if not profile.hours and not await said_in_knowledge(session, _HOURS_PATTERN(), scripts=True):
        extra.append(_asked("timings", "Opening hours", "setup"))
    has_premises = caps.has_premises.applies is not False
    if (
        has_premises
        and not profile.branches
        and not await said_in_knowledge(session, _ADDRESS_PATTERN(), scripts=True)
    ):
        extra.append(_asked("location", "Location & directions", "setup"))
    extra.extend(
        await _slot_questions(
            session, tenant_id=tenant_id, answered=profile, withheld=withheld, caps=caps
        )
    )
    settled = await _settled_keys(session, [q.key for q in extra])
    for question in extra:
        if question.key not in found and question.key not in settled:
            found[question.key] = question

    return sorted(
        found.values(),
        key=lambda q: (
            -q.callers,
            _WHY_ORDER[q.why],
            q.rank,
            -(q.latest_at.timestamp() if q.latest_at else 0.0),
            q.key,
        ),
    )


async def _likely_questions(session: AsyncSession) -> list[Question]:
    rows = await session.execute(text(_LIKELY_SQL), {"limit": MAX_QUESTIONS})
    return [
        replace(
            _asked_as(str(r.question_key), str(r.topic or r.question), "likely"),
            question=str(r.question),
            rank=int(r.likely_rank),
        )
        for r in rows
    ]


#: The key of a business-type fact question that answers no caller topic: `fact.<slot>`.
SLOT_KEY_PREFIX: Final = "fact."


async def open_slots(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    answered: Profile,
    withheld: frozenset[str],
    caps: Capabilities,
) -> list[FactSlot]:
    """The facts the business type asks for that the profile does not hold, in the type's own
    order. A topic this business cannot have is skipped, and so is a slot every capability it
    needs is judged False for (`FactSlot.needs`). The first run asks them too
    (`first_run/questions`), so what an owner answers there is not asked again here."""
    held = {
        fact.slot
        for fact in answered.facts
        if fact.slot is not None and not holding_answer(fact.value)
    }
    return [
        slot
        for slot in await fact_slots(session, tenant_id=tenant_id)
        if slot.key not in held
        and not (slot.topic is not None and slot.topic in withheld)
        and not (slot.needs and all(getattr(caps, need).applies is False for need in slot.needs))
    ]


async def _slot_questions(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    answered: Profile,
    withheld: frozenset[str],
    caps: Capabilities,
) -> list[Question]:
    """One setup question per open slot. A slot that answers a caller topic is asked under that
    topic's key, so a caller's question and the slot are one question."""
    return [
        replace(
            _asked_as(slot.topic or f"{SLOT_KEY_PREFIX}{slot.key}", slot.label, "setup"),
            question=slot.question,
        )
        for slot in await open_slots(
            session, tenant_id=tenant_id, answered=answered, withheld=withheld, caps=caps
        )
    ]


def _asked(key: str, topic: str, why: Why) -> Question:
    return replace(_asked_as(key, topic, why), question=TOPIC_QUESTIONS[key])


def _asked_as(key: str, topic: str, why: Why) -> Question:
    return Question(
        key=key,
        question=topic,
        topic=topic,
        why=why,
        callers=0,
        times=0,
        agent_ids=(),
        latest_call_id=None,
        latest_at=None,
        example=None,
    )


@dataclass(frozen=True, slots=True)
class Likely:
    """One question a saved script's callers are likely to ask that nothing answers."""

    key: str
    topic: str
    question: str


async def queue_likely(
    session: AsyncSession, kind: HolderKind, holder_id: UUID, script: CallScript | None
) -> bool:
    """In the transaction that saved a script: ask for the answers its callers will need and
    nothing holds. Nobody pressed a button for it, so an account Pip is not on
    for is left with the questions no model is needed for."""
    if script is None or script.raw_override or not script.stages:
        return False
    table = "campaigns" if kind == "campaign" else "inbound_lines"
    tenant_id = (
        await session.execute(
            text(f"SELECT tenant_id FROM {table} WHERE id = :h"), {"h": holder_id}
        )
    ).scalar()
    if tenant_id is None or not await account_content_may_reach_models(
        session, tenant_id=tenant_id
    ):
        return False
    await enqueue_outbox(
        session,
        job=LIKELY_JOB,
        payload={"tenant_id": str(tenant_id), "kind": kind, "holder_id": str(holder_id)},
    )
    return True


#: The campaigns and lines, newest change first, read for likely questions when Pip comes
#: on. Each is one request on the client's AI allowance.
LIKELY_WHEN_PIP_IS_ON: Final = 10


async def queue_likely_for_saved(session: AsyncSession, *, tenant_id: UUID) -> int:
    """In the transaction that turned Pip on: what `queue_likely` passed over while it was off, for
    the campaigns and lines that can still place or take a call. Returns how many were queued."""
    rows = (
        await session.execute(
            text(
                "SELECT kind, id, script FROM ("
                "SELECT 'campaign' AS kind, id, script, updated_at FROM campaigns "
                "WHERE tenant_id = :t AND archived_at IS NULL "
                "AND status NOT IN ('completed', 'cancelled') AND script IS NOT NULL "
                "UNION ALL SELECT 'line', id, script, updated_at FROM inbound_lines "
                "WHERE tenant_id = :t AND archived_at IS NULL AND script IS NOT NULL) held "
                "ORDER BY updated_at DESC, id LIMIT :n"
            ),
            {"t": tenant_id, "n": LIKELY_WHEN_PIP_IS_ON},
        )
    ).all()
    queued = 0
    for kind, holder_id, script in rows:
        queued += await queue_likely(
            session,
            "campaign" if kind == "campaign" else "line",
            holder_id,
            CallScript.model_validate(script),
        )
    return queued


async def store_likely(
    session: AsyncSession, *, tenant_id: UUID, holder_id: UUID, found: list[Likely]
) -> None:
    """Replace what an earlier save of this campaign or line put on the list. A question the
    owner already settled stays settled, and one another script also found keeps its place."""
    await session.execute(
        text(
            "UPDATE teach_questions SET likely_rank = NULL, likely_for = NULL, "
            "updated_at = now() WHERE likely_for = :h AND question_key <> ALL(:keys)"
        ),
        {"h": holder_id, "keys": [q.key for q in found]},
    )
    for rank, question in enumerate(found[:MAX_LIKELY], start=1):
        await session.execute(
            text(
                "INSERT INTO teach_questions (id, tenant_id, question_key, question, topic, "
                "likely_rank, likely_for, created_at, updated_at) VALUES (:id, :tid, :key, "
                ":question, :topic, :rank, :h, now(), now()) "
                "ON CONFLICT (tenant_id, question_key) DO UPDATE SET "
                "question = EXCLUDED.question, topic = EXCLUDED.topic, "
                "likely_rank = EXCLUDED.likely_rank, likely_for = EXCLUDED.likely_for, "
                "updated_at = now() WHERE teach_questions.settled IS NULL"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "key": question.key,
                "question": question.question,
                "topic": question.topic[:MAX_TOPIC_CHARS],
                "rank": rank,
                "h": holder_id,
            },
        )


async def settled_questions(session: AsyncSession) -> list[str]:
    """The questions the owner has answered or said they do not answer, newest first."""
    rows = await session.execute(
        text(
            "SELECT COALESCE(question, question_key) FROM teach_questions "
            "WHERE settled IS NOT NULL ORDER BY settled_at DESC LIMIT :limit"
        ),
        {"limit": MAX_QUESTIONS},
    )
    return [TOPIC_QUESTIONS.get(str(r[0]), str(r[0])) for r in rows]


async def _settled_keys(session: AsyncSession, keys: list[str]) -> set[str]:
    if not keys:
        return set()
    rows = await session.execute(
        text(
            "SELECT question_key FROM teach_questions "
            "WHERE question_key = ANY(:keys) AND settled IS NOT NULL"
        ),
        {"keys": keys},
    )
    return {str(r[0]) for r in rows}


async def inputs_marker(session: AsyncSession) -> str:
    marker = await session.execute(text(_INPUTS_SQL), {"facts": fact_store.FACTS_SOURCE_NAME})
    return str(marker.scalar_one())


def inputs_hash(marker: str, question: Question) -> str:
    """The fingerprint of what one question's draft is written from."""
    return hashlib.sha256(f"{marker}\n{question.key}\n{question.question}".encode()).hexdigest()


async def list_questions(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID | None = None,
    queue_drafts: bool = False,
) -> QuestionList:
    """The open questions, most-asked first, each with its cached draft.

    `queue_drafts` lets this read queue the worker for questions whose draft is missing or
    was written from inputs that have since changed. A view-as read passes False: an
    operator looking must not spend the client's AI allowance."""
    questions = await _open_questions(session, tenant_id=tenant_id, agent_id=agent_id)
    if not questions:
        return QuestionList(items=[], open_count=0)
    marker = await inputs_marker(session)
    cached = {
        str(r.question_key): r
        for r in await session.execute(
            text(
                "SELECT question_key, inputs_hash, draft_status, draft, draft_source_kind, "
                "draft_source_label, "
                "updated_at < now() - make_interval(mins => :stale) AS draft_stale "
                "FROM teach_questions WHERE question_key = ANY(:keys)"
            ),
            {"keys": [q.key for q in questions], "stale": DRAFT_STALE_MINUTES},
        )
    }
    out: list[Question] = []
    queued = 0
    for question in questions:
        fingerprint = inputs_hash(marker, question)
        row = cached.get(question.key)
        if row is not None and row.inputs_hash == fingerprint:
            if row.draft_status == "ready" and question.why != "callers":
                # What the business already gave us answers it, in whatever language it
                # was written: the patterns above hear only English and the founder's
                # word lists. A caller's question stays, its draft offered, because
                # answering it closes the caller's gaps.
                continue
            if row.draft_status == "ready":
                question = replace(
                    question,
                    draft=row.draft,
                    draft_source_kind=row.draft_source_kind,
                    draft_source_label=row.draft_source_label,
                )
            elif row.draft_status == "queued" and not row.draft_stale:
                question = replace(question, drafting=True)
        elif queue_drafts and queued < MAX_DRAFTS_PER_READ:
            await _queue_draft(
                session, tenant_id=tenant_id, key=question.key, fingerprint=fingerprint
            )
            queued += 1
            question = replace(question, drafting=True)
        out.append(question)
    return QuestionList(items=out, open_count=len(out))


async def _queue_draft(
    session: AsyncSession, *, tenant_id: UUID, key: str, fingerprint: str
) -> None:
    """Mark the draft as being written for these inputs, and queue the worker when this call
    moved the row onto them. A draft from older inputs is cleared, so it is never offered stale.

    The row is the dedupe, not an outbox key: a key per fingerprint was spent for good, so
    inputs that went A, B and back to A left the row `queued` for A with no job ever coming.
    The upsert only writes when the fingerprint differs, and a concurrent read waits on the
    row lock and then writes nothing, so one move queues one job."""
    moved = await session.execute(
        text(
            "INSERT INTO teach_questions (id, tenant_id, question_key, inputs_hash, "
            "draft_status, created_at, updated_at) VALUES (:id, :tid, :key, :hash, 'queued', "
            "now(), now()) ON CONFLICT (tenant_id, question_key) DO UPDATE SET "
            "inputs_hash = EXCLUDED.inputs_hash, draft_status = 'queued', draft = NULL, "
            "draft_source_kind = NULL, draft_source_label = NULL, updated_at = now() "
            "WHERE teach_questions.inputs_hash IS DISTINCT FROM EXCLUDED.inputs_hash "
            "RETURNING id"
        ),
        {"id": uuid7(), "tid": tenant_id, "key": key, "hash": fingerprint},
    )
    if moved.first() is None:
        return
    await enqueue_outbox(
        session,
        job=DRAFT_JOB,
        payload={"tenant_id": str(tenant_id), "question_key": key, "inputs_hash": fingerprint},
    )


async def find_question(session: AsyncSession, *, tenant_id: UUID, key: str) -> Question:
    """One open question by key, or a 409 that says it is no longer waiting."""
    if not key or len(key) > MAX_QUESTION_KEY_CHARS:
        raise ProblemError.not_found("Question")
    for question in await _open_questions(session, tenant_id=tenant_id, agent_id=None):
        if question.key == key:
            return question
    raise ProblemError.conflict(
        "question_not_open",
        "This question was already answered or dismissed.",
        remediation="Reload the list of questions to answer.",
    )


@dataclass(frozen=True, slots=True)
class Settled:
    key: str
    #: The fact the answer became; None when the agents already knew those exact words.
    fact_id: UUID | None
    gaps_closed: int
    #: When a dismissal was made, which is also its name: `undo_dismissal` takes it back by
    #: this. None for an answer.
    dismissed_at: datetime | None = None


async def _settle(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    key: str,
    settled: Literal["answered", "dismissed"],
    reason: str | None,
    by: UUID | None,
) -> None:
    """Keep how the account settled the question. A dismissal never writes over an earlier
    settlement: that one already keeps the question off the list and only the gaps are newly
    closed, so taking the dismissal back leaves the earlier one as it was."""
    await session.execute(
        text(
            "INSERT INTO teach_questions (id, tenant_id, question_key, settled, settled_reason, "
            "settled_by, settled_at, created_at, updated_at) VALUES (:id, :tid, :key, :settled, "
            ":reason, :by, now(), now(), now()) ON CONFLICT (tenant_id, question_key) DO UPDATE "
            "SET settled = EXCLUDED.settled, settled_reason = EXCLUDED.settled_reason, "
            "settled_by = EXCLUDED.settled_by, settled_at = now(), updated_at = now() "
            "WHERE EXCLUDED.settled = 'answered' OR teach_questions.settled IS NULL"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "key": key,
            "settled": settled,
            "reason": reason,
            "by": by,
        },
    )


async def _close_gaps(
    session: AsyncSession,
    *,
    key: str,
    status: Literal["taught", "dismissed"],
    resolution: str | None,
    by: UUID | None,
) -> int:
    # Every agent's open gap on this topic closes: the answer is a fact every agent carries
    # (D-689). `status = 'open'` in the WHERE is the compare-and-set that `insights.service.
    # _claim_gap` keeps for one gap: a gap settled meanwhile keeps its own resolution.
    rows = await session.execute(
        text(
            "UPDATE knowledge_gaps SET status = :status, resolution = :resolution, "
            "resolved_by = :by, resolved_at = now(), updated_at = now() "
            "WHERE topic_key = :key AND status = 'open' RETURNING id"
        ),
        {"key": key, "status": status, "resolution": resolution, "by": by},
    )
    return len(rows.all())


async def answer_question(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    key: str,
    answer: str,
    saved_by: UUID | None,
    client_user_id: UUID | None,
    auto_approve: bool,
) -> Settled:
    """Save the owner's answer as a fact every agent searches, and close the question. The
    facts lock is taken before the question is read, so of two people answering at once the
    second is told it was answered instead of adding a second answer. An answer that only says
    somebody will explain is refused, and the question stays."""
    await fact_store.lock_facts(session, tenant_id)
    question = await find_question(session, tenant_id=tenant_id, key=key)
    refuse_holding(answer)
    await _retire_holding_facts(
        session,
        tenant_id=tenant_id,
        topics=topics_in(f"{question.question} {question.topic}") | {key},
        by=saved_by,
        auto_approve=auto_approve,
    )
    added = await fact_store.add_facts(
        session,
        tenant_id=tenant_id,
        texts=[fact_store.asked_fact(_asked_in_our_words(question), answer)],
        origin="call_gap" if question.why == "callers" else "taught",
        teaching_id=None,
        created_by=saved_by,
        auto_approve=auto_approve,
    )
    closed = await _close_gaps(
        session,
        key=key,
        status="taught",
        resolution=fact_store.clean_fact(answer),
        by=client_user_id,
    )
    await _settle(
        session, tenant_id=tenant_id, key=key, settled="answered", reason=None, by=client_user_id
    )
    return Settled(key=key, fact_id=added[0] if added else None, gaps_closed=closed)


def _asked_in_our_words(question: Question) -> str:
    """What an answer is kept under: a question of ours, and nothing for one only callers asked.
    Their words, and a model's name or rewording for them, may tell who asked: an erasure takes
    those back, and would not find a copy inside a fact."""
    if question.why != "callers":
        return question.question
    return TOPIC_QUESTIONS.get(question.key, "")


def keeps_the_question(question: Question) -> bool:
    """Whether the fact an answer becomes says what it answers. Where it does not, "Yes, till
    eight" tells the agents nothing and no search finds it, so whoever answers is asked for words
    that stand by themselves."""
    return bool(_asked_in_our_words(question))


def refuse_holding(answer: str) -> None:
    if holding_answer(answer):
        raise ProblemError.business_rule(
            "answer_says_nothing_yet",
            "This only says your team will explain. Your agents already say that when they do "
            "not know.",
            remediation="Write the real answer, or choose Not something we answer.",
        )


async def _retire_holding_facts(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    topics: frozenset[str],
    by: UUID | None,
    auto_approve: bool,
) -> None:
    """Take facts on these topics that only say somebody will explain off the agents: left in
    place, a search finds both and the caller may still be told to wait for the team."""
    for fact in await fact_store.list_facts(session):
        if holding_answer(fact.text) and topics & topics_in(f"{fact.question or ''} {fact.text}"):
            await fact_store.remove_fact(
                session,
                tenant_id=tenant_id,
                fact_id=fact.id,
                removed_by=by,
                auto_approve=auto_approve,
            )


async def close_topic(session: AsyncSession, *, label: str, answer: str, by: UUID | None) -> int:
    """Close the open gaps shown under `label`, answered somewhere else than the list (a
    campaign's own questions), so one answer is asked for once."""
    keys = await session.execute(
        text(
            "SELECT DISTINCT topic_key FROM knowledge_gaps "
            "WHERE topic_label = :l AND status = 'open'"
        ),
        {"l": label},
    )
    closed = 0
    for key in sorted(str(k) for k in keys.scalars()):
        closed += await _close_gaps(session, key=key, status="taught", resolution=answer, by=by)
    return closed


async def dismiss_question(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    key: str,
    reason: str | None,
    client_user_id: UUID | None,
) -> Settled:
    """ "Not something we answer": the question leaves the list; occurrences stay, so a gap
    that keeps being asked still counts its calls. The facts lock is `answer_question`'s: of
    two people settling one question at once, the second is told it was settled.

    The gaps and the row are stamped with one `now()`, the transaction's, which no other
    settlement shares: that instant is how `undo_dismissal` finds exactly what this closed."""
    await fact_store.lock_facts(session, tenant_id)
    await find_question(session, tenant_id=tenant_id, key=key)
    note = " ".join((reason or "").split())[:MAX_DISMISS_REASON_CHARS] or None
    closed = await _close_gaps(
        session, key=key, status="dismissed", resolution=note, by=client_user_id
    )
    await _settle(
        session,
        tenant_id=tenant_id,
        key=key,
        settled="dismissed",
        reason=note,
        by=client_user_id,
    )
    return Settled(
        key=key,
        fact_id=None,
        gaps_closed=closed,
        dismissed_at=(await session.execute(text("SELECT now()"))).scalar_one(),
    )


@dataclass(frozen=True, slots=True)
class Reopened:
    key: str
    gaps_reopened: int
    #: False when the question was already back on the list, so a second press changed nothing.
    changed: bool


async def undo_dismissal(
    session: AsyncSession, *, tenant_id: UUID, key: str, dismissed_at: datetime
) -> Reopened:
    """Take back the one dismissal made at `dismissed_at`: the question returns to the list
    with its calls and counts, which went on being counted meanwhile.

    Only what that dismissal closed is reopened. A gap dismissed at another time, or taught
    since, keeps its own resolution, and so does an earlier settlement of the question. An
    answer given after the dismissal stands for every agent (D-689), so then nothing reopens.
    Asking twice is one undo; when the question can no longer wait for an answer, nothing
    changes and the refusal says so."""
    if not key or len(key) > MAX_QUESTION_KEY_CHARS:
        raise ProblemError.not_found("Question")
    await fact_store.lock_facts(session, tenant_id)
    which = {"key": key, "at": dismissed_at}
    answered_since = (
        await session.execute(
            text(
                "SELECT 1 FROM teach_questions WHERE question_key = :key "
                "AND settled = 'answered' AND settled_at > :at"
            ),
            which,
        )
    ).first() is not None
    reopened = 0
    unsettled = 0
    if not answered_since:
        reopened = rowcount_of(
            await session.execute(
                text(
                    "UPDATE knowledge_gaps SET status = 'open', resolution = NULL, "
                    "resolved_by = NULL, resolved_at = NULL, updated_at = now() "
                    "WHERE topic_key = :key AND status = 'dismissed' AND resolved_at = :at"
                ),
                which,
            )
        )
        unsettled = rowcount_of(
            await session.execute(
                text(
                    "UPDATE teach_questions SET settled = NULL, settled_reason = NULL, "
                    "settled_by = NULL, settled_at = NULL, updated_at = now() "
                    "WHERE question_key = :key AND settled = 'dismissed' AND settled_at = :at"
                ),
                which,
            )
        )
    if not reopened:
        # A question with no gap waits only while something still asks for it: a profile
        # filled in or a campaign ended meanwhile leaves nothing to put back.
        waiting = await list_questions(session, tenant_id=tenant_id)
        if key not in {question.key for question in waiting.items}:
            raise ProblemError(
                kind="conflict",
                code="question_not_waiting",
                title="That could not be undone",
                detail="This question was answered or removed again since, so it was not put back.",
                remediation="If your agents still need an answer, add it to Knowledge.",
            )
    return Reopened(key=key, gaps_reopened=reopened, changed=bool(reopened or unsettled))


async def latest_dismissal(session: AsyncSession, key: str) -> datetime | None:
    """When the question was last dismissed and still is, which names that dismissal for
    `undo_dismissal`."""
    found: datetime | None = (
        await session.execute(
            text(
                "SELECT max(at) FROM ("
                "SELECT resolved_at AS at FROM knowledge_gaps "
                "WHERE topic_key = :key AND status = 'dismissed' "
                "UNION ALL SELECT settled_at FROM teach_questions "
                "WHERE question_key = :key AND settled = 'dismissed') dismissed"
            ),
            {"key": key},
        )
    ).scalar()
    return found


# --- what a draft is written from (read by the worker) -----------------------------


@dataclass(frozen=True, slots=True)
class Source:
    kind: SourceKind
    #: How the owner reads the source beside the draft.
    label: str
    text: str


MAX_SOURCES: Final = 40
MAX_FILES: Final = 3
MAX_FILE_EXCERPT: Final = 1500
MAX_ANSWERS: Final = 20


_STOPWORDS: Final = frozenset(
    {
        "what",
        "when",
        "where",
        "how",
        "your",
        "you",
        "the",
        "and",
        "are",
        "any",
        "can",
        "for",
        "have",
        "now",
        "with",
        "there",
        "they",
        "this",
        "that",
        "callers",
        "find",
        "give",
        "take",
    }
)


def search_words(value: str) -> str:
    """`value`'s content words joined with `or`, for `websearch_to_tsquery`: a file that
    names any of them is a candidate, ranked by how many it names. Only letters and digits
    pass, so nothing in the question can be read as query syntax."""
    words: list[str] = []
    for word in query_words(expanded(value)):
        if len(word) >= 3 and word not in _STOPWORDS and word not in words:
            words.append(word)
    return " or ".join(words[:12])


#: A file's words and its English gloss, so a question asked in English finds a passage the
#: business wrote in its own script. The excerpt shown is always the business's own words.
_DRAFT_TSV: Final = "to_tsvector('simple', d.content || ' ' || coalesce(d.gloss, ''))"


async def draft_sources(
    session: AsyncSession, *, tenant_id: UUID, question: Question
) -> list[Source]:
    """Everything the business gave us that could answer `question`, bounded: its profile,
    its facts, its earlier answers to callers' questions, and the files whose words best
    match the question. The owner's own content (tenant-authored); no caller's words.

    The profile lines and the facts that share most words with the question come first, cut so
    the answers and files after them always keep their place: an account with a long list of
    facts was never offered a draft from its own files."""
    lead: list[Source] = [
        Source("profile", "Your business profile", line)
        for line in await profile_fact_lines(session, tenant_id=tenant_id)
    ]
    lead.extend(
        Source("fact", "What you taught", f"{fact.question or ''} {fact.text}".strip())
        for fact in await fact_store.list_facts(session)
    )
    asked = _content_words(f"{question.topic} {question.question}")
    lead.sort(key=lambda source: -len(asked & _content_words(source.text)))
    behind: list[Source] = []
    answers = await session.execute(
        text(
            "SELECT g.topic_label, g.resolution FROM knowledge_gaps g WHERE g.status = 'taught' "
            "AND COALESCE(g.resolution, '') <> '' "
            # An answer that became a fact is read as that fact: the owner may have changed or
            # removed it since. The two are written in one transaction, so at one instant.
            "AND NOT EXISTS (SELECT 1 FROM kb_facts f "
            "WHERE f.created_at = g.resolved_at "
            "OR right(f.text, length(g.resolution)) = g.resolution) "
            "ORDER BY g.resolved_at DESC NULLS LAST LIMIT :limit"
        ),
        {"limit": MAX_ANSWERS},
    )
    behind.extend(
        Source("answer", f"Your answer about {r.topic_label}", str(r.resolution)) for r in answers
    )
    files = await session.execute(
        text(
            "SELECT s.name, left(d.content, :excerpt) AS excerpt FROM kb_documents d "
            "JOIN kb_sources s ON s.id = d.source_id "
            "WHERE s.is_active AND s.published_at IS NOT NULL AND s.name <> :facts "
            f"AND {_DRAFT_TSV} @@ websearch_to_tsquery('simple', :q) "
            f"ORDER BY ts_rank({_DRAFT_TSV}, "
            "websearch_to_tsquery('simple', :q)) DESC LIMIT :limit"
        ),
        {
            "excerpt": MAX_FILE_EXCERPT,
            "facts": fact_store.FACTS_SOURCE_NAME,
            "q": search_words(f"{question.topic} {question.question}"),
            "limit": MAX_FILES,
        },
    )
    behind.extend(Source("file", str(r.name), str(r.excerpt)) for r in files)
    return [*lead[: MAX_SOURCES - len(behind)], *behind]


def _content_words(value: str) -> frozenset[str]:
    """The first letters of each content word, so "refunds" meets "refund" in any script."""
    return frozenset(w[:5] for w in query_words(expanded(value)) if w not in _STOPWORDS)


__all__ = [
    "DRAFT_JOB",
    "LIKELY_JOB",
    "MAX_DRAFTS_PER_READ",
    "MAX_LIKELY",
    "MAX_QUESTIONS",
    "SLOT_KEY_PREFIX",
    "TOPIC_QUESTIONS",
    "Likely",
    "Question",
    "QuestionList",
    "Reopened",
    "Settled",
    "Source",
    "answer_question",
    "close_topic",
    "dismiss_question",
    "draft_sources",
    "find_question",
    "inputs_hash",
    "inputs_marker",
    "keeps_the_question",
    "latest_dismissal",
    "list_questions",
    "plain_question",
    "queue_likely",
    "queue_likely_for_saved",
    "refuse_holding",
    "settled_questions",
    "store_likely",
    "store_wording",
    "undo_dismissal",
]
