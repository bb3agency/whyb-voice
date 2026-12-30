"""The first run, "Meet your agent": a new owner's first agent, from its job and their words.

D-855, D-863.

Founder, 23 Oct 2026. The first thing a new owner sees is their agent taking shape, not the
business setup wizard: its jobs (one agent does every job picked, D-863), its languages, a
brief in their own words (typed, spoken, or the trade's own example), up to three follow-up
questions our AI writes for the business, a build they watch step by step, and a test call
to their own phone. The wizard stays on the dashboard checklist and in Settings.

WHERE THE OWNER IS LIVES IN ONE ROW (`first_runs`), so a reload, a second device or a return
next week lands on the same step, and the sign-in junction can tell a first-time owner from
one who has moved on (`is_due`). `business_profiles.setup_started_at` could not serve: any
profile save sets it, including the answers this flow writes.

NOTHING HERE CALLS A MODEL OR A SPEECH SERVICE. Hearing a recording and choosing the follow-up
questions are worker jobs (`workers/first_run.py`) queued through the
outbox in the caller's transaction (BACKEND-PATTERNS §4); the screen polls this row. Every
write after a job is queued is a compare-and-set on the job's own state, so a second delivery
or a stale job never overwrites a newer request.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.verticals import FactSlot

from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.first_run.documents import Document, read_documents
from apps.api.first_run.models import (
    MAX_DOCUMENTS,
    MAX_QUESTION_RUNS,
    MAX_QUESTIONS,
    MAX_RECORDINGS,
    MIN_BRIEF_CHARS,
)
from apps.api.first_run.questions import (
    CHOICE_KINDS,
    Question,
    fallback_questions,
    given_in,
    question_words,
    stored_questions,
    with_one_thing,
)
from apps.api.first_run.reading import NOTHING_READ, Reading, stored_reading
from apps.api.reliability.service import enqueue_outbox
from apps.api.tenancy.business_profile import (
    DAYS,
    FAQ_ANSWER_MAX,
    MAX_BRANCHES,
    MAX_FACTS,
    MAX_FAQS,
    MAX_SERVICES,
    Branch,
    BusinessFact,
    DayHours,
    Faq,
    Profile,
    ServiceItem,
    fact_slots,
    hours_map,
    load_profile,
    openings_problem,
)
from apps.api.tenancy.profile_service import ProfilePatch, save_profile

#: The worker jobs (`workers/first_run.py`).
HEAR_JOB: Final = "hear_first_run_recording"
QUESTIONS_JOB: Final = "write_first_run_questions"

#: The label of the branch the "Where are you?" answer creates.
MAIN_BRANCH_LABEL: Final = "Main branch"
#: An address answer, the old `location` answer's bound.
MAX_ADDRESS_CHARS: Final = 400

_COLUMNS: Final = (
    "id, jobs, language_primary, languages_extra, brief, reading, document_ids, agent_id, line_id, "
    "campaign_id, questions_status, "
    "questions, answers, questions_disclosure, question_runs, build_status, build_steps, "
    "build_disclosure, build_runs, build_requested_at, finished_at, dismissed_at, updated_at"
)


@dataclass(frozen=True, slots=True)
class RunState:
    #: None until the owner's first answer creates the row.
    id: UUID | None
    jobs: list[str]
    language_primary: str | None
    languages_extra: list[str]
    brief: str | None
    agent_id: UUID | None
    questions_status: str
    questions: list[Question]
    questions_disclosure: str | None
    question_runs: int
    build_status: str
    build_steps: dict[str, Any]
    build_disclosure: str | None
    build_runs: int
    finished_at: datetime | None
    dismissed_at: datetime | None
    recordings_used: int = 0
    due: bool = False
    #: The documents added on the brief step that are still knowledge uploads (D-918).
    documents: tuple[Document, ...] = ()
    #: The first work "What first?" drafted (`first_run/work.start_work`).
    line_id: UUID | None = None
    campaign_id: UUID | None = None
    #: What the owner answered, as `_stored` keeps it.
    answers: tuple[dict[str, Any], ...] = ()
    #: What the description was read as saying (D-1350).
    reading: Reading = NOTHING_READ


def brief_hash(brief: str, document_ids: Sequence[UUID] = (), job: str | None = None) -> str:
    """What the follow-up questions were written from: the brief, the documents and websites
    beside it (`document_ids`) and the job picked with it, so changing any of them asks again. A
    run with none keeps the hash it had before D-918."""
    words = " ".join(brief.split()).casefold()
    if document_ids:
        words += "\n" + ",".join(str(i) for i in document_ids)
    if job:
        words += f"\njob {job}"
    return hashlib.sha256(words.encode()).hexdigest()


#: A build still `building` after this long is reported as failed, so the owner can try again.
#: The worker finishes or records its failure well inside it (at most three model budgets,
#: `workers/script_assist`); past it the job was lost, and a screen ticking forever is the
#: worse answer.
BUILD_STALE_AFTER: Final = timedelta(minutes=10)


def _build_status(row: Any, *, now: datetime | None = None) -> str:
    status = str(row.build_status)
    started = row.build_requested_at
    stale = started is not None and (now or datetime.now(UTC)) - started > BUILD_STALE_AFTER
    return "failed" if status == "building" and stale else status


#: Questions still `writing` this long after the row last changed are reported as failed, for
#: `BUILD_STALE_AFTER`'s reason: the worker answers well inside it (one model budget), and a
#: job killed by a database error or `job_timeout` — which arq does not retry — would
#: otherwise leave the owner's screen reading the brief for ever. Reported `failed`, saving
#: the same brief again queues a fresh run instead of returning early.
QUESTIONS_STALE_AFTER: Final = timedelta(minutes=10)


def _questions_status(row: Any, *, now: datetime | None = None) -> str:
    status = str(row.questions_status)
    changed = row.updated_at
    stale = changed is not None and (now or datetime.now(UTC)) - changed > QUESTIONS_STALE_AFTER
    return "failed" if status == "writing" and stale else status


async def live_work_ids(session: AsyncSession, row: Any) -> tuple[UUID | None, UUID | None]:
    """The run's line and campaign, each only while it is not archived.

    Archiving keeps the row, so the run's link to it survives; read as it stands, the
    screen would wait on a work whose read is a 404, and "What first?" would hand the
    archived one back instead of drafting another. A deleted campaign needs no check: its
    foreign key clears the link."""
    if row.line_id is None and row.campaign_id is None:
        return None, None
    found = (
        await session.execute(
            text(
                "SELECT (SELECT id FROM inbound_lines WHERE id = :lid AND archived_at IS NULL), "
                "(SELECT id FROM campaigns WHERE id = :cid AND archived_at IS NULL)"
            ),
            {"lid": row.line_id, "cid": row.campaign_id},
        )
    ).one()
    return found[0], found[1]


def _state(
    row: Any,
    *,
    recordings_used: int,
    due: bool,
    vertical: str | None,
    documents: Sequence[Document] = (),
    work_ids: tuple[UUID | None, UUID | None] = (None, None),
) -> RunState:
    return RunState(
        id=row.id,
        jobs=list(row.jobs or []),
        language_primary=row.language_primary,
        languages_extra=list(row.languages_extra or []),
        brief=row.brief,
        agent_id=row.agent_id,
        questions_status=_questions_status(row),
        questions=stored_questions(row.questions or [], vertical),
        questions_disclosure=row.questions_disclosure,
        question_runs=int(row.question_runs),
        build_status=_build_status(row),
        build_steps=dict(row.build_steps or {}),
        build_disclosure=row.build_disclosure,
        build_runs=int(row.build_runs),
        finished_at=row.finished_at,
        dismissed_at=row.dismissed_at,
        recordings_used=recordings_used,
        due=due,
        documents=tuple(documents),
        line_id=work_ids[0],
        campaign_id=work_ids[1],
        answers=tuple(a for a in row.answers or [] if isinstance(a, dict)),
        reading=stored_reading(row.reading),
    )


async def _row(session: AsyncSession, *, lock: bool = False) -> Any:
    suffix = " FOR UPDATE" if lock else ""
    return (await session.execute(text(f"SELECT {_COLUMNS} FROM first_runs{suffix}"))).first()


async def _ensure(session: AsyncSession, *, tenant_id: UUID) -> Any:
    """The client's row, created on first use and locked for the caller's write."""
    await session.execute(
        text(
            "INSERT INTO first_runs (id, tenant_id) VALUES (:id, :tid) "
            "ON CONFLICT (tenant_id) DO NOTHING"
        ),
        {"id": uuid7(), "tid": tenant_id},
    )
    return await _row(session, lock=True)


#: For the steps `first_run/work.py` holds.
ensure_run = _ensure


async def _working_agents(session: AsyncSession) -> list[UUID]:
    rows = await session.execute(
        text("SELECT id FROM agents WHERE deleted_at IS NULL AND status <> 'archived' LIMIT 3")
    )
    return [r[0] for r in rows.all()]


def due_for(row: Any, agents: list[UUID]) -> bool:
    """Is this a first run still under way? Not finished or put aside, and no agent made any
    other way: an account whose owner built an agent on the Agents screen, or whose agents
    predate D-855, is past its first run whether or not this row exists."""
    if row is not None and (row.finished_at is not None or row.dismissed_at is not None):
        return False
    own = None if row is None else row.agent_id
    return all(agent == own for agent in agents)


#: A recording still `hearing` this long after it was claimed lost its worker: one
#: transcription is `STT_TIMEOUT_S` (40 s), and a job cancelled mid-way is not retried while
#: its claim is spent. One still `queued` had its message given up on. Either reads as failed so
#: the screen stops waiting and the slot is free; `workers/interrupted_work` ends the row and
#: deletes its sound.
HEARING_STALE_MINUTES: Final = 10

_DEAD_RECORDING: Final = (
    "(status IN ('queued', 'hearing') AND updated_at < now() - make_interval(mins => :stale))"
)
#: `status <> 'failed'` for counting, with a dead one counted as the failure it is.
_LIVE_RECORDING: Final = f"status <> 'failed' AND NOT {_DEAD_RECORDING}"


async def _recordings_used(session: AsyncSession, run_id: UUID) -> int:
    return int(
        (
            await session.execute(
                text(
                    "SELECT count(*) FROM first_run_recordings "
                    f"WHERE first_run_id = :rid AND {_LIVE_RECORDING}"
                ),
                {"rid": run_id, "stale": HEARING_STALE_MINUTES},
            )
        ).scalar_one()
    )


async def read_state(session: AsyncSession, *, tenant_id: UUID) -> RunState:
    """The first run as the screen reads it. An account with no row yet reads as a run not
    started, which costs no write: a GET never creates the row."""
    row = await _row(session)
    agents = await _working_agents(session)
    due = due_for(row, agents)
    if row is None:
        return RunState(
            id=None,
            jobs=[],
            language_primary=None,
            languages_extra=[],
            brief=None,
            agent_id=None,
            questions_status="idle",
            questions=[],
            questions_disclosure=None,
            question_runs=0,
            build_status="idle",
            build_steps={},
            build_disclosure=None,
            build_runs=0,
            finished_at=None,
            dismissed_at=None,
            due=due,
        )
    return _state(
        row,
        recordings_used=await _recordings_used(session, row.id),
        due=due,
        vertical=await _vertical(session),
        documents=await read_documents(session, list(row.document_ids or [])),
        work_ids=await live_work_ids(session, row),
    )


async def _vertical(session: AsyncSession) -> str | None:
    value = (
        await session.execute(text("SELECT vertical_template FROM organizations LIMIT 1"))
    ).scalar()
    return None if value is None else str(value)


async def save_brief(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    brief: str,
    job: str | None = None,
    user_id: UUID | None = None,
) -> RunState:
    """Keep the brief and the job picked with it, and find the follow-up questions for them.

    The job is kept here so the questions fit it: an owner whose agent answers calls was asked
    when it may call people (founder, 24 Dec 2026). Its work is still drafted only once there
    is an agent (`work.start_work`), and a run whose work exists keeps that work's job.

    A brief with something to read is sent to the model to write questions (queued, once per
    distinct brief, at most `MAX_QUESTION_RUNS` times); a short one, or one past that bound,
    gets the fixed questions for the profile's own gaps at once with no model at all.
    """
    row = await _ensure(session, tenant_id=tenant_id)
    cleaned = brief.strip()
    documents = [d.upload_id for d in await read_documents(session, list(row.document_ids or []))]
    # A website's words are read with them, so giving one asks again.
    documents += (await session.execute(text("SELECT id FROM kb_sites ORDER BY id"))).scalars()
    if row.line_id is not None or row.campaign_id is not None:
        job = None
    asked_for = job or next(iter(row.jobs or []), None)
    digest = brief_hash(cleaned, documents, asked_for) if cleaned or documents else None
    await session.execute(
        text(
            "UPDATE first_runs SET brief = :brief, updated_at = now(), "
            # What the old words said is not what the new ones say.
            "reading = CASE WHEN brief IS DISTINCT FROM :brief THEN '{}'::jsonb ELSE reading END, "
            "jobs = CASE WHEN CAST(:job AS text) IS NULL THEN jobs "
            "ELSE ARRAY[CAST(:job AS text)] END WHERE id = :id"
        ),
        {"id": row.id, "brief": cleaned or None, "job": job},
    )
    await _brief_as_overview(session, tenant_id=tenant_id, brief=cleaned, before=row.brief or "")
    # The owner's own words describe the business as well as a list of what it sells does:
    # each is enough to name its details, write its job steps (`starter_plans`) and word its
    # business profile (`profile_wording`).
    from apps.api.agents.lead_fields import maybe_name_core_details
    from apps.api.agents.starter_plans import maybe_write_starter_steps
    from apps.api.tenancy.profile_wording import maybe_write_profile_wording

    await maybe_name_core_details(session, tenant_id=tenant_id)
    await maybe_write_starter_steps(session, tenant_id=tenant_id)
    await maybe_write_profile_wording(session, tenant_id=tenant_id)
    from apps.api.first_run.changed_words import carry

    await carry(session, tenant_id=tenant_id, before=row, user_id=user_id)
    current = (
        await session.execute(
            text("SELECT questions_brief_hash FROM first_runs WHERE id = :id"), {"id": row.id}
        )
    ).scalar()
    if digest == current and _questions_status(row) in ("writing", "ready"):
        return await read_state(session, tenant_id=tenant_id)
    # A document is something to read even with the box left empty (D-918).
    readable = len(cleaned) >= MIN_BRIEF_CHARS or bool(documents)
    use_model = readable and int(row.question_runs) < MAX_QUESTION_RUNS
    if use_model:
        await session.execute(
            text(
                "UPDATE first_runs SET questions_status = 'writing', questions = '[]'::jsonb, "
                "questions_disclosure = NULL, questions_brief_hash = :hash, "
                "question_runs = question_runs + 1, updated_at = now() WHERE id = :id"
            ),
            {"id": row.id, "hash": digest},
        )
        await enqueue_outbox(
            session,
            job=QUESTIONS_JOB,
            payload={"tenant_id": str(tenant_id), "run_id": str(row.id), "brief_hash": digest},
        )
    else:
        profile = await load_profile(session, tenant_id=tenant_id)
        fixed = fallback_questions(
            profile,
            await _vertical(session),
            limit=MAX_QUESTIONS,
            words=await question_words(session, tenant_id=tenant_id),
        )
        await store_questions(
            session,
            run_id=row.id,
            brief_hash=digest,
            questions=fixed,
            disclosure=None,
            writing=False,
            ask_one_thing=not given_in(cleaned).tells_one_thing,
        )
    return await read_state(session, tenant_id=tenant_id)


async def _brief_as_overview(
    session: AsyncSession, *, tenant_id: UUID, brief: str, before: str
) -> None:
    """The owner's words about the business are the company training's overview (founder,
    16 Nov 2026), the words Pip writes the training from. Once a training is saved, only while it
    is still Pip's and the overview still the description as it stood `before`: a price put right
    here would otherwise stay wrong in what every agent is taught. What the owner changed under
    How they speak is never changed from here."""
    from apps.api.agents import company_training

    if not brief:
        return
    training = await company_training.read_training(session, tenant_id)
    longest = company_training.OVERVIEW_MAX
    ours = not training.owner_edited and training.overview == before[:longest].strip()
    if training.version == 0 or ours:
        await company_training.save_overview(session, tenant_id, brief[:longest])


def _answers_beside(stored: Sequence[object], asked: Sequence[Question]) -> list[dict[str, Any]]:
    """The answers given before `asked` replaced the questions they answered, marked `earlier`.
    One whose question is asked again goes with it; any other keeps its own words under an id no
    question has, so it is never read as the answer to a new question that took its old id."""
    out: list[dict[str, Any]] = []
    for item in stored:
        if not isinstance(item, dict):
            continue
        same = next(
            (
                q
                for q in asked
                if (q.prompt, q.kind) == (item.get("prompt"), item.get("kind"))
                and set(item.get("choices") or []) <= set(q.options)
            ),
            None,
        )
        out.append({**item, "id": same.id if same else f"was{len(out) + 1}", "earlier": True})
    return out


async def store_questions(
    session: AsyncSession,
    *,
    run_id: UUID,
    brief_hash: str | None,
    questions: Sequence[Question],
    disclosure: str | None,
    writing: bool = True,
    ask_one_thing: bool = True,
    reading: Reading = NOTHING_READ,
) -> bool:
    """Write the questions for the brief they were written for. False when the owner has since
    changed the brief, so the job that wrote them for the old one writes nothing. Answers
    given to the previous questions are kept beside them (`_answers_beside`): the owner did not
    take them back, and the first work is written from them. `ask_one_thing`: the one thing every
    caller should know (D-945) is asked only while the brief states no fact of its own; one
    that does already answered it, and its facts are pinned (`work._pin_owner_statements`)."""
    guard = "AND questions_status = 'writing' AND questions_brief_hash = :hash" if writing else ""
    asked = with_one_thing(questions) if ask_one_thing else list(questions)
    given = (
        await session.execute(
            text("SELECT answers FROM first_runs WHERE id = :id FOR UPDATE"), {"id": run_id}
        )
    ).scalar()
    stored = (
        await session.execute(
            text(
                "UPDATE first_runs SET questions_status = 'ready', "
                "questions = CAST(:questions AS jsonb), answers = CAST(:answers AS jsonb), "
                "questions_disclosure = :disclosure, "
                # Words nobody could read again still say what they were read as saying:
                # `save_brief` clears the reading when they change.
                "reading = CASE WHEN CAST(:read AS boolean) THEN CAST(:reading AS jsonb) "
                "ELSE reading END, "
                "questions_brief_hash = :hash, updated_at = now() "
                f"WHERE id = :id {guard} RETURNING id"
            ),
            {
                "id": run_id,
                "hash": brief_hash,
                "questions": json.dumps([q.stored() for q in asked]),
                "answers": json.dumps(_answers_beside(given or [], asked)),
                "disclosure": disclosure,
                "read": reading.said,
                "reading": json.dumps(reading.stored()),
            },
        )
    ).first()
    return stored is not None


# ---------------------------------------------------------------------- the documents


async def add_document(session: AsyncSession, *, tenant_id: UUID, upload_id: UUID) -> RunState:
    """Make one knowledge upload a document of this run (D-918). The upload itself was made
    through `POST /v1/kb/uploads`; this records only that the brief step added it.

    An id already listed is a repeat and changes nothing. Ids whose upload has since been
    removed are dropped here, so they do not hold a place."""
    row = await _ensure(session, tenant_id=tenant_id)
    visible = (
        await session.execute(text("SELECT 1 FROM kb_uploads WHERE id = :id"), {"id": upload_id})
    ).first()
    if visible is None:
        raise ProblemError.not_found("Knowledge upload")
    held = [d.upload_id for d in await read_documents(session, list(row.document_ids or []))]
    if upload_id not in held:
        if len(held) >= MAX_DOCUMENTS:
            raise ProblemError.business_rule(
                "first_run_documents_full",
                f"You have added {MAX_DOCUMENTS} files, the most this step takes.",
                remediation="Remove one to add another, or add more under Knowledge later.",
            )
        held.append(upload_id)
    await session.execute(
        text(
            "UPDATE first_runs SET document_ids = CAST(:ids AS uuid[]), updated_at = now() "
            "WHERE id = :id"
        ),
        {"id": row.id, "ids": [str(i) for i in held]},
    )
    return await read_state(session, tenant_id=tenant_id)


async def remove_document(session: AsyncSession, *, tenant_id: UUID, upload_id: UUID) -> RunState:
    """Stop using one document for the brief. The upload stays in the knowledge base, where
    it is removed like any other; this run only stops reading it. An id that is not one of
    the run's documents is 404, the answer a neighbour's id gets too."""
    row = await _ensure(session, tenant_id=tenant_id)
    if upload_id not in list(row.document_ids or []):
        raise ProblemError.not_found("Knowledge upload")
    await session.execute(
        text(
            "UPDATE first_runs SET document_ids = array_remove(document_ids, CAST(:uid AS uuid)), "
            "updated_at = now() WHERE id = :id"
        ),
        {"id": row.id, "uid": str(upload_id)},
    )
    return await read_state(session, tenant_id=tenant_id)


# ---------------------------------------------------------------------- the spoken brief


async def assert_recording_room(session: AsyncSession, *, tenant_id: UUID) -> Any:
    """The run, locked, with room for one more spoken piece; refused past `MAX_RECORDINGS`.
    The route asks before it stores the audio, which a refusal afterwards would leave in the
    object store with no row naming it."""
    row = await _ensure(session, tenant_id=tenant_id)
    if await _recordings_used(session, row.id) >= MAX_RECORDINGS:
        raise ProblemError.business_rule(
            "first_run_recordings_used",
            f"You have recorded {MAX_RECORDINGS} pieces, which is the most we take.",
            remediation="Type the rest into the box, or change the words you already have.",
        )
    return row


async def start_recording(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    recording_id: UUID,
    language: str,
    object_key: str,
    content_type: str,
) -> UUID:
    """Record one spoken piece and queue it to be heard, refusing a fourth."""
    row = await assert_recording_room(session, tenant_id=tenant_id)
    await session.execute(
        text(
            "INSERT INTO first_run_recordings (id, tenant_id, first_run_id, status, language, "
            "object_key, content_type) VALUES (:id, :tid, :rid, 'queued', :lang, :key, :ctype)"
        ),
        {
            "id": recording_id,
            "tid": tenant_id,
            "rid": row.id,
            "lang": language,
            "key": object_key,
            "ctype": content_type,
        },
    )
    await enqueue_outbox(
        session,
        job=HEAR_JOB,
        payload={"tenant_id": str(tenant_id), "recording_id": str(recording_id)},
    )
    return recording_id


@dataclass(frozen=True, slots=True)
class Recording:
    id: UUID
    status: str
    words: str | None
    error_code: str | None


async def read_recording(session: AsyncSession, recording_id: UUID) -> Recording:
    row = (
        await session.execute(
            text(
                f"SELECT id, CASE WHEN {_DEAD_RECORDING} THEN 'failed' ELSE status END AS status, "
                f"words, CASE WHEN {_DEAD_RECORDING} THEN 'crashed' ELSE error_code END "
                "AS error_code "
                "FROM first_run_recordings WHERE id = :id"
            ),
            {"id": recording_id, "stale": HEARING_STALE_MINUTES},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Recording")
    return Recording(id=row.id, status=str(row.status), words=row.words, error_code=row.error_code)


# ---------------------------------------------------------------------- the answers


@dataclass(frozen=True, slots=True)
class OpenHours:
    """The hours question's whole answer: the same hours every day, closed on these days."""

    opens: str
    closes: str
    closed: tuple[str, ...] = ()
    shut_from: str | None = None
    opens_again: str | None = None


@dataclass(frozen=True, slots=True)
class Answers:
    trade: tuple[str, ...] = ()
    location: str | None = None
    offer: tuple[ServiceItem, ...] = ()
    hours: OpenHours | None = None
    booking: str | None = None
    #: The open `facts` answers, each as the FAQ it becomes: the question as asked, the
    #: owner's answer.
    facts: tuple[Faq, ...] = ()
    #: The business type's facts answered, by slot key.
    slots: tuple[tuple[str, str], ...] = ()


def _fact_name(label: str) -> str:
    """A fact's name as the profile compares it (`profile_service._distinct_facts`)."""
    return " ".join(label.split()).casefold()


def _merged_facts(
    existing: list[BusinessFact], slots: Sequence[FactSlot], added: tuple[tuple[str, str], ...]
) -> list[BusinessFact]:
    """The profile's facts with the slots answered, each under its type's own label; one on
    file for the same slot, or typed by the owner under the same name, takes the new answer."""
    labels = {slot.key: slot.label for slot in slots}
    new = {key: value for key, value in added if key in labels}
    named = {_fact_name(labels[key]) for key in new}
    kept = [f for f in existing if f.slot not in new and _fact_name(f.label) not in named]
    room = MAX_FACTS - len(kept)
    return [
        *kept,
        *[
            BusinessFact(slot=key, label=labels[key], value=value)
            for key, value in list(new.items())[: max(0, room)]
        ],
    ]


def _merged_faqs(existing: list[Faq], added: tuple[Faq, ...]) -> list[Faq]:
    """The profile's FAQs with the answers added. A question already on file takes the new
    answer, so an answer sent again is not kept twice; a full list takes no more."""
    out = list(existing)
    for item in added:
        index = next(
            (i for i, f in enumerate(out) if f.question.casefold() == item.question.casefold()),
            None,
        )
        if index is not None:
            out[index] = item
        elif len(out) < MAX_FAQS:
            out.append(item)
    return out


def _merged_services(
    existing: list[ServiceItem], added: tuple[ServiceItem, ...]
) -> list[ServiceItem]:
    """The profile's services with the answers added: one per name, a new price replacing an
    old one, nothing the owner had removed brought back. A full list takes no more."""
    out = list(existing)
    for item in added:
        name = item.name.strip()
        index = next((i for i, s in enumerate(out) if s.name.casefold() == name.casefold()), None)
        if index is None:
            if len(out) < MAX_SERVICES:
                out.append(item)
        elif item.price_inr is not None:
            out[index] = out[index].model_copy(update={"price_inr": item.price_inr})
    return out


def _with_main_branch(existing: list[Branch], address: str) -> list[Branch]:
    """The profile's branches with the "Where are you?" answer as the main branch.

    The same answer reaches this save again whenever the screen re-sends it: "Build my agent"
    pressed again after a refused build, or the questions answered again after going back. So
    an existing main branch takes the new address rather than a second one being appended,
    and an address already on file is left alone; either way the agent never reads the same
    place out twice. A full list of branches takes no more."""
    if any(branch.address.casefold() == address.casefold() for branch in existing):
        return list(existing)
    main = next((i for i, b in enumerate(existing) if b.label == MAIN_BRANCH_LABEL), None)
    if main is not None:
        return [
            b.model_copy(update={"address": address}) if i == main else b
            for i, b in enumerate(existing)
        ]
    if len(existing) >= MAX_BRANCHES:
        return list(existing)
    return [*existing, Branch(label=MAIN_BRANCH_LABEL, address=address)]


def _week(hours: OpenHours) -> list[DayHours]:
    """The hours question's one answer as the profile's seven days."""
    return [
        DayHours.model_validate(
            {"day": day, "closed": True}
            if day in hours.closed
            else {
                "day": day,
                "opens": hours.opens,
                "closes": hours.closes,
                "shut_from": hours.shut_from,
                "opens_again": hours.opens_again,
            }
        )
        for day in DAYS
    ]


async def save_answers(
    session: AsyncSession, *, tenant_id: UUID, answers: Answers, user_id: UUID | None
) -> set[str]:
    """Write the follow-up answers into the business profile, the store every agent reads.

    Through `save_profile`, the setup wizard's own save, so the facts reach every agent by the
    same fan-out. A list section is sent whole (that is the save's rule), so the answers are
    merged into what the profile already holds rather than replacing it.
    """
    profile = await load_profile(session, tenant_id=tenant_id)
    patch: dict[str, Any] = {}
    added = tuple(ServiceItem(name=name) for name in answers.trade) + answers.offer
    if added:
        patch["services"] = _merged_services(profile.services, added)
    if answers.location:
        patch["branches"] = _with_main_branch(profile.branches, answers.location.strip())
    if answers.hours is not None:
        patch["hours"] = _week(answers.hours)
    if answers.booking:
        patch["booking_rules"] = answers.booking.strip()
    if answers.facts:
        patch["faqs"] = _merged_faqs(profile.faqs, answers.facts)
    if answers.slots:
        patch["facts"] = _merged_facts(
            profile.facts, await fact_slots(session, tenant_id=tenant_id), answers.slots
        )
    if not patch:
        return set()
    steps, _updated = await save_profile(
        session, tenant_id=tenant_id, patch=ProfilePatch(**patch), user_id=user_id
    )
    return steps


@dataclass(frozen=True, slots=True)
class GivenAnswer:
    """One answer as the owner sent it, before it is checked against its question."""

    id: str
    choices: tuple[str, ...] = ()
    text: str | None = None
    services: tuple[ServiceItem, ...] = ()
    hours: OpenHours | None = None
    #: The question as the owner saw it. New questions take the ids of the old ones, so a tab
    #: left open would otherwise file its answer under a question nobody showed it.
    prompt: str | None = None


def _mismatch(index: int, reason: str) -> ProblemError:
    return ProblemError(
        kind="validation",
        code="first_run_answer_mismatch",
        title="That answer does not fit its question",
        detail="Answer the questions shown, in the way each one asks.",
        fields=[{"name": f"answers[{index}]", "reason": reason}],
    )


def _checked(index: int, answer: GivenAnswer, question: Question) -> None:
    """Refuse an answer to another question, or in a shape its question did not ask for."""
    if answer.prompt is not None and answer.prompt != question.prompt:
        raise _mismatch(index, "the questions have changed since this one was shown")
    kind = question.kind
    uses = {
        "choices": bool(answer.choices),
        "text": answer.text is not None,
        "services": bool(answer.services),
        "hours": answer.hours is not None,
    }
    field = (
        "choices"
        if kind in CHOICE_KINDS
        else "text"
        if kind in ("text", "address")
        else "services"
        if kind == "services"
        else "hours"
    )
    if not uses[field] or any(used for name, used in uses.items() if name != field):
        raise _mismatch(index, f"a {kind} question is answered in `{field}` alone")
    if kind in CHOICE_KINDS:
        if any(choice not in question.options for choice in answer.choices):
            raise _mismatch(index, "not one of the choices offered")
        if len(set(answer.choices)) != len(answer.choices):
            raise _mismatch(index, "each choice once")
        if kind == "single_choice" and len(answer.choices) != 1:
            raise _mismatch(index, "pick exactly one")
    if kind == "address" and answer.text is not None and len(answer.text) > MAX_ADDRESS_CHARS:
        raise _mismatch(index, f"at most {MAX_ADDRESS_CHARS} characters")
    if answer.hours is not None:
        problem = openings_problem(
            answer.hours.opens,
            answer.hours.closes,
            answer.hours.shut_from,
            answer.hours.opens_again,
        )
        if problem is not None:
            raise _mismatch(index, problem)
    facts = question.maps_to == "facts"
    if facts and answer.text is not None and len(answer.text.strip()) > FAQ_ANSWER_MAX:
        raise _mismatch(index, f"at most {FAQ_ANSWER_MAX} characters")
    if answer.text is not None and not answer.text.strip():
        raise _mismatch(index, "empty")


def _profile_part(pairs: Sequence[tuple[GivenAnswer, Question]]) -> Answers:
    """The answers whose questions name a profile section, as that section's patch."""
    by_topic = {question.maps_to: answer for answer, question in pairs if question.maps_to}
    trade, location, offer = by_topic.get("trade"), by_topic.get("location"), by_topic.get("offer")
    hours, booking = by_topic.get("hours"), by_topic.get("booking")
    return Answers(
        trade=trade.choices if trade else (),
        location=location.text if location else None,
        offer=offer.services if offer else (),
        hours=hours.hours if hours else None,
        booking=booking.text if booking else None,
        facts=tuple(
            Faq(question=question.prompt, answer=answer.text.strip())
            for answer, question in pairs
            if question.maps_to == "facts" and answer.text and question.slot is None
        ),
        slots=tuple(
            (question.slot, answer.text.strip())
            for answer, question in pairs
            if question.slot is not None and answer.text
        ),
    )


def _stored(answer: GivenAnswer, question: Question) -> dict[str, Any]:
    return {
        "id": question.id,
        "prompt": question.prompt,
        "kind": question.kind,
        "maps_to": question.maps_to,
        "slot": question.slot,
        "choices": list(answer.choices),
        "text": None if answer.text is None else answer.text.strip(),
        "services": [item.model_dump(mode="json") for item in answer.services],
        "hours": None
        if answer.hours is None
        else {
            "opens": answer.hours.opens,
            "closes": answer.hours.closes,
            "closed": list(answer.hours.closed),
            "shut_from": answer.hours.shut_from,
            "opens_again": answer.hours.opens_again,
        },
    }


def _without(profile: Profile, taken: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """The profile sections that still hold exactly what the answers `taken` back put there,
    without it. A section said another way since is the owner's own by now and stays."""
    patch: dict[str, Any] = {}
    for held in taken:
        topic, words = held.get("maps_to"), str(held.get("text") or "")
        services = held.get("services") or [{"name": name} for name in held.get("choices") or []]
        if topic == "facts" and held.get("slot"):
            facts = patch.get("facts", profile.facts)
            patch["facts"] = [f for f in facts if (f.slot, f.value) != (held["slot"], words)]
        elif topic == "facts":
            asked = (str(held.get("prompt")).casefold(), words)
            faqs = patch.get("faqs", profile.faqs)
            patch["faqs"] = [f for f in faqs if (f.question.casefold(), f.answer) != asked]
        elif topic == "location":
            patch["branches"] = [
                b for b in profile.branches if (b.label, b.address) != (MAIN_BRANCH_LABEL, words)
            ]
        elif topic == "booking" and profile.booking_rules == words:
            patch["booking_rules"] = None
        elif topic in ("trade", "offer"):
            gone = {(str(s["name"]).casefold(), s.get("price_inr")) for s in services}
            on_file = patch.get("services", profile.services)
            patch["services"] = [s for s in on_file if (s.name.casefold(), s.price_inr) not in gone]
        elif topic == "hours" and isinstance(hours := held.get("hours"), dict):
            given = OpenHours(**{**hours, "closed": tuple(hours.get("closed") or ())})
            if hours_map(_week(given)) == profile.hours:
                patch["hours"] = []
    return {key: value for key, value in patch.items() if value != getattr(profile, key)}


async def answer_questions(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    answers: Sequence[GivenAnswer],
    user_id: UUID | None,
    taken_back: Sequence[str] = (),
) -> set[str]:
    """Check each answer against the question it names, keep every answer with its question
    on the run, and write the ones that name a profile section into the profile
    (`save_answers`). Returns the profile sections written.

    An answer to a question already answered replaces it; the others are kept, but for those
    whose question is in `taken_back`: the owner skipped or cleared them, so they leave the
    run, the pinned facts, the first work and the profile sections they alone filled. Refused
    whole, with nothing written, when any answer names no question asked or does not fit it."""
    row = await _ensure(session, tenant_id=tenant_id)
    asked = {q.id: q for q in stored_questions(row.questions or [], await _vertical(session))}
    pairs: list[tuple[GivenAnswer, Question]] = []
    for index, answer in enumerate(answers):
        question = asked.get(answer.id)
        if question is None:
            raise _mismatch(index, "no such question was asked")
        _checked(index, answer, question)
        pairs.append((answer, question))
    given = {answer.id for answer in answers}
    held = [stored for stored in row.answers or [] if isinstance(stored, dict)]
    gone = {id_ for id_ in taken_back if id_ in asked} - given
    taken = [stored for stored in held if stored.get("id") in gone]
    kept = [stored for stored in held if stored.get("id") not in given | gone]
    # In the order asked, after the answers whose questions are asked no more.
    place = {question_id: at for at, question_id in enumerate(asked)}
    merged = sorted(
        [*kept, *(_stored(answer, question) for answer, question in pairs)],
        key=lambda stored: place.get(str(stored.get("id")), -1),
    )
    await session.execute(
        text(
            "UPDATE first_runs SET answers = CAST(:answers AS jsonb), updated_at = now() "
            "WHERE id = :id"
        ),
        {"id": row.id, "answers": json.dumps(merged)},
    )
    if taken and (patch := _without(await load_profile(session, tenant_id=tenant_id), taken)):
        await save_profile(
            session, tenant_id=tenant_id, patch=ProfilePatch(**patch), user_id=user_id
        )
    sections = await save_answers(
        session, tenant_id=tenant_id, answers=_profile_part(pairs), user_id=user_id
    )
    # Imported here: the work a run drafts imports this module.
    from apps.api.first_run.changed_words import carry

    await carry(session, tenant_id=tenant_id, before=row, user_id=user_id)
    return sections


Marker = Literal["finished", "dismissed"]


async def mark(session: AsyncSession, *, tenant_id: UUID, marker: Marker) -> RunState:
    """The owner finished the flow, or put it aside for now. Either way the junction stops
    sending them here; the dashboard still offers it while they have no agent."""
    row = await _ensure(session, tenant_id=tenant_id)
    column = "finished_at" if marker == "finished" else "dismissed_at"
    await session.execute(
        text(
            f"UPDATE first_runs SET {column} = coalesce({column}, now()), updated_at = now() "
            "WHERE id = :id"
        ),
        {"id": row.id},
    )
    return await read_state(session, tenant_id=tenant_id)


def answers_for_script(stored: Sequence[object]) -> str:
    """The owner's answers as plain lines for the script writer: each question, then what
    they said. Empty when there are none."""
    lines: list[str] = []
    for item in stored:
        if not isinstance(item, dict):
            continue
        said: list[str] = []
        said += [str(choice) for choice in item.get("choices") or []]
        if item.get("text"):
            said.append(str(item["text"]))
        for service in item.get("services") or []:
            price = service.get("price_inr")
            said.append(f"{service.get('name')}" + (f", Rs {price}" if price else ""))
        hours = item.get("hours")
        if isinstance(hours, dict):
            closed = ", ".join(hours.get("closed") or []) or "none"
            between = (
                f"{hours['shut_from']} and {hours['opens_again']} to "
                if hours.get("shut_from") and hours.get("opens_again")
                else ""
            )
            said.append(
                f"{hours.get('opens')} to {between}{hours.get('closes')}, closed on: {closed}"
            )
        if said:
            lines.append(f"Q: {item.get('prompt')}\nA: {'; '.join(said)}")
    return "\n".join(lines)


__all__ = [
    "HEAR_JOB",
    "MAIN_BRANCH_LABEL",
    "QUESTIONS_JOB",
    "Answers",
    "GivenAnswer",
    "Marker",
    "OpenHours",
    "Recording",
    "RunState",
    "add_document",
    "answer_questions",
    "answers_for_script",
    "assert_recording_room",
    "brief_hash",
    "due_for",
    "ensure_run",
    "mark",
    "read_recording",
    "read_state",
    "remove_document",
    "save_answers",
    "save_brief",
    "start_recording",
    "store_questions",
]
