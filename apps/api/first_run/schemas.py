"""What "Meet your agent" sends and reads (D-855). The response models are the whitelist."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator

from apps.api.agents.languages import OfferedLanguage
from apps.api.agents.starters import StarterJob
from apps.api.core.schemas import Strict
from apps.api.first_run.models import (
    MAX_ASKED,
    MAX_BRIEF_CHARS,
    MAX_DOCUMENTS,
    MAX_RECORDINGS,
)
from apps.api.first_run.questions import MAX_OPTIONS, ProfileTopic, QuestionKind
from apps.api.kb.routes import SiteOut
from apps.api.tenancy.business_profile import ServiceItem

_HHMM = r"^(?:[01]\d|2[0-3]):[0-5]\d$"
Day = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
AgentName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class QuestionOut(Strict):
    #: `q1`.. in the order asked; an answer names its question by it.
    id: str
    prompt: str
    hint: str
    #: `choices` = tick all that apply; `single_choice` = pick one.
    kind: QuestionKind
    #: The choices of a `choices` or `single_choice` question; empty otherwise.
    options: list[str]
    #: The business-profile section the answer is saved into, or null when it only informs
    #: the script.
    maps_to: ProfileTopic | None


class HoursIn(Strict):
    opens: str = Field(pattern=_HHMM)
    closes: str = Field(pattern=_HHMM)
    closed: list[Day] = Field(default_factory=list, max_length=7)
    #: A business open twice a day: when it shuts in between, and when it opens again.
    shut_from: str | None = Field(default=None, pattern=_HHMM)
    opens_again: str | None = Field(default=None, pattern=_HHMM)


class AnswerIn(Strict):
    """One answer, in the field its question's kind uses: `choices` for `choices` and
    `single_choice` (exactly one), `text` for `text` and `address`, `services`, `hours`."""

    id: str = Field(min_length=1, max_length=8)
    #: The question as it was shown. Refused when the account is asked another one by now.
    prompt: str | None = Field(default=None, max_length=300)
    choices: list[str] = Field(default_factory=list, max_length=MAX_OPTIONS)
    text: str | None = Field(default=None, min_length=1, max_length=2000)
    services: list[ServiceItem] = Field(default_factory=list, max_length=20)
    hours: HoursIn | None = None


class AnswerOut(Strict):
    """An answer the owner gave, read back. What they typed is `words`: a response field called
    `text` is a transcript's (`scripts/check_redaction_exposure`), and these are the owner's own."""

    id: str
    choices: list[str] = Field(default_factory=list)
    words: str | None = None
    services: list[ServiceItem] = Field(default_factory=list)
    hours: HoursIn | None = None
    #: Given before the description, or what stands beside it, last changed the questions.
    earlier: bool = False


class QuestionsOut(Strict):
    #: `idle` (no brief yet) · `writing` · `ready` · `failed`.
    status: str
    items: list[QuestionOut]
    #: What the owner answered already, so coming back shows it and does not ask again.
    answers: list[AnswerOut] = Field(default_factory=list)
    #: The fallback model's disclosure when it chose them (D-127 G-6).
    disclosure: str | None


class LeftOutOut(Strict):
    upload_id: UUID
    #: `reading` (still being read when the build could wait no longer) or `failed`.
    why: Literal["reading", "failed"]


class DocumentOut(Strict):
    """One document added on the brief step: a knowledge upload, as the run reads it."""

    upload_id: UUID
    name: str
    #: `pdf` · `docx` · `txt` · `csv` · `xlsx` · `image` (`kb_uploads.source_kind`).
    source_kind: str
    #: `reading` until its words are stored, then `read`; `failed` when it could not be read.
    state: Literal["reading", "read", "failed"]
    #: The knowledge pipeline's own sentence when it failed.
    detail: str | None
    #: Whether its words reach the agents on calls today; the script uses them either way.
    reaches_agents: bool


class DocumentIn(Strict):
    #: The upload `POST /v1/kb/uploads` returned.
    upload_id: UUID


class BuildStepOut(Strict):
    step: Literal["voice", "script", "greeting", "notice"]
    #: `waiting` until the worker reaches it; then `done`, `ready_made` (the ready-made
    #: structure was kept), on the greeting step `repaired` (the drafted line was sent back and
    #: fixed), `written` (written for the business in place of the ready-made one, D-957) or
    #: `unwritten` (none could be written; no ready-made line is put in its place, D-963),
    #: `kept` (what it had stays), `none` (no voice could be chosen),
    #: `missing`, and on the notice step `off` (the owner switched the AI notice off) or
    #: `no_room` (the greeting leaves no room for it within the engine's limit).
    state: str
    #: The chosen voice's name as clients read it ("Clear 2"), on the voice step.
    label: str | None
    #: The chosen voice's rung, on the voice step: `studio` first, `clear` when Studio cannot
    #: be used here (D-855).
    rung: Literal["clear", "studio"] | None = None
    #: Why a Clear voice stands in for Studio: `studio_unavailable`, `studio_minutes_used`
    #: (the trial's Studio test minutes are used), `no_studio_voice` or
    #: `no_female_studio_voice` (Studio has no woman's voice for the language). Null otherwise.
    fallback: (
        Literal[
            "studio_unavailable", "studio_minutes_used", "no_studio_voice", "no_female_studio_voice"
        ]
        | None
    ) = None
    #: No woman's voice could be chosen for "Anjali", so the voice step kept the best one.
    not_female: bool = False
    #: On the script step: how many of the owner's documents the script was written from.
    documents_used: int = 0
    #: On the script step: the documents it was written WITHOUT, and why (D-918).
    left_out: list[LeftOutOut] = Field(default_factory=list)


class BuildOut(Strict):
    #: `idle` · `building` · `built` · `failed`.
    status: str
    steps: list[BuildStepOut]
    disclosure: str | None
    #: How many more builds this screen allows.
    builds_left: int


class DefaultAgentOut(Strict):
    name: str
    #: A catalogue voice id, or null: a woman's voice is chosen for the agent's language.
    voice_id: str | None
    gender: str


class UnderstoodOut(Strict):
    """What the owner's description was read as asking for, said back so they can put it right."""

    #: Who is on the phone, as a short plural: "clinic owners". Empty when nothing says.
    people: str
    #: What the calls are for, one or two sentences. Empty when nothing says.
    task: str


class FirstRunOut(Strict):
    #: Is this account's owner still on their first run? The sign-in junction sends them here
    #: while it is.
    due: bool
    #: The jobs picked, in the order chosen; one agent does them all. Empty until chosen.
    jobs: list[StarterJob]
    language_primary: str | None
    languages_extra: list[str]
    brief: str | None
    #: The documents added beside the brief, in the order added (D-918).
    documents: list[DocumentOut]
    documents_left: int = Field(ge=0, le=MAX_DOCUMENTS)
    agent_id: UUID | None
    questions: QuestionsOut
    #: Null until the description was read, and when it said neither.
    understood: UnderstoodOut | None = None
    #: The websites given, each with the pages read so far (D-1351).
    websites: list[SiteOut] = Field(default_factory=list)
    build: BuildOut
    recordings_left: int = Field(ge=0, le=MAX_RECORDINGS)
    finished_at: datetime | None
    dismissed_at: datetime | None
    #: The inbound line "Answer my calls" drafted for the agent, or null.
    line_id: UUID | None = None
    #: The campaign "Call people" drafted for the agent, or null.
    campaign_id: UUID | None = None
    #: The name and voice a new agent starts with (the default agent), for "Name and voice".
    default_agent: DefaultAgentOut


class AgentIn(Strict):
    """ "Name and voice": the agent made, or renamed before its first call."""

    name: AgentName
    language_primary: OfferedLanguage
    languages_extra: list[OfferedLanguage] = Field(default_factory=list, max_length=3)


class WorkIn(Strict):
    """ "What first?": `answer_calls` drafts an inbound line, `call_leads` a campaign."""

    job: Literal["answer_calls", "call_leads"]


class BriefIn(Strict):
    brief: str = Field(max_length=MAX_BRIEF_CHARS)
    #: What the agent does first, so the follow-up questions fit it.
    job: Literal["answer_calls", "call_leads"] | None = None


class AnswersIn(Strict):
    """The follow-up answers the owner gave. A question skipped is simply left out."""

    answers: list[AnswerIn] = Field(default_factory=list, max_length=MAX_ASKED)
    #: Questions answered earlier that the owner has now skipped or cleared: their answers go.
    taken_back: list[Annotated[str, Field(min_length=1, max_length=8)]] = Field(
        default_factory=list, max_length=MAX_ASKED
    )

    @field_validator("answers")
    @classmethod
    def _one_answer_per_question(cls, value: list[AnswerIn]) -> list[AnswerIn]:
        if len({a.id for a in value}) != len(value):
            raise ValueError("answer each question once")
        return value


class RecordingOut(Strict):
    id: UUID
    #: `queued` · `hearing` · `heard` · `failed`.
    status: str
    words: str | None
    #: Why it failed: `voice_unreadable`, `nothing_heard`, `upload_missing`, `crashed`.
    error_code: str | None


__all__ = [
    "AgentIn",
    "AnswerIn",
    "AnswerOut",
    "AnswersIn",
    "BriefIn",
    "BuildOut",
    "BuildStepOut",
    "DefaultAgentOut",
    "DocumentIn",
    "DocumentOut",
    "FirstRunOut",
    "HoursIn",
    "LeftOutOut",
    "QuestionOut",
    "QuestionsOut",
    "RecordingOut",
    "WorkIn",
]
