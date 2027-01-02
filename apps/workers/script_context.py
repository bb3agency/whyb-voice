"""Everything a holder's script is written and checked from, read by one loader (DESIGN §3.3).

Every writing path reads its context here: the campaign and line writer, the repair of a
saved script's faulted lines (`workers/script_heal`), the call-mistake fix's re-check
(`workers/mistake_fix`), and the practice-test fixes. Before this, a repair rebuilt its brief
from the agent alone (`script_proposal._repair_draft`): no call direction, no grounding, no
owner plan, no fields to collect and the agent's language instead of the campaign's, so a
campaign's repair was written and judged as an inbound script with no sources.

Read when the job runs, not when it was asked for (D-1031), so a draft asked for as the holder
is made reads the same main task, sources, settings and details as one asked for later.
Tenant-authored configuration only (D-127 G-2); nothing here is logged but ids (hard rule 6).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript, CollectField

from apps.api.agents import script_proposals
from apps.api.agents.asked_details import AskedRead
from apps.api.agents.assist_leg import google_assist_leg
from apps.api.agents.capability_manifest import lint_context_for
from apps.api.agents.languages import LANGUAGE_LABELS
from apps.api.agents.owner_plan import OwnerPlan, opening_folded, owner_plan
from apps.api.agents.owner_plan_text import laid_out
from apps.api.agents.script_lint import LintContext, agent_lines, instruction_fields
from apps.api.agents.script_plan import EXAMPLE_LIMITS, ExampleLimits
from apps.api.billing.ai_quota import read_ai_quota
from apps.api.campaigns import workspace
from apps.api.campaigns.job_ref import Job
from apps.api.campaigns.script_history import TASK_CHANGED_KEY, owner_kept, pip_owns
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session
from apps.api.first_run.models import KNOWLEDGE_DOCUMENT_CHARS
from apps.api.teach.facts import list_facts
from apps.workers.call_language import is_english
from apps.workers.campaign_people import read_campaign_people
from apps.workers.campaign_script_ask import TONES, situation_block
from apps.workers.first_run import NOTES_NAME, cleaned_documents, fenced_documents
from apps.workers.lead_fields_draft import OWNERS_WORDS_SQL
from apps.workers.script_assist import ScriptBrief

if TYPE_CHECKING:
    from apps.api.agents.prompt_size import PromptSize
    from apps.api.agents.script_builder import JobDetails
    from apps.workers.extraction import TenantModelLeg

log = get_logger(__name__)

HolderKind = Literal["campaign", "line"]

#: The name the owner's description has among the sources of the work it drafted.
SIGN_UP_WORDS: Final = "What the owner said when they signed up"


@dataclass(frozen=True, slots=True)
class ScriptContext:
    """What one holder's script is written and checked from."""

    tenant_id: UUID
    kind: HolderKind
    holder_id: UUID
    agent_id: UUID
    #: The business, the call's direction and language, collect labels, facts and notices.
    brief: ScriptBrief
    main_task: str
    #: The holder's saved script, or None.
    saved: CallScript | None
    #: The script an open draft was asked from (`proposal.base_script`), else `saved`.
    asked_from: CallScript | None
    words: tuple[tuple[str, str], ...] = ()
    situation: str = ""
    details: JobDetails | None = None
    #: The owner's tone (`campaign_script_ask.TONES` key) and typed request for this draft.
    tone: str | None = None
    instruction: str = ""
    #: The person's own message to Pip that asked for this draft, word for word, beside Pip's
    #: wording of it (`instruction`), which is known to drop what they named.
    owner_said: str = ""
    #: What the campaign's calls are for, as the owner set it ("" for a line).
    goal: str = ""
    #: A request to rewrite every line under the current rules (`script_heal._ask_rewrite`).
    rewrite: bool = False
    #: The saved script is still the one Pip wrote (`script_history.pip_owns`): a line
    #: carried over from it is Pip's to repair, not the owner's to keep.
    pip_owned: bool = False
    #: The owner has had `saved` before them and kept it: not one Pip saved on its own, as the
    #: first run's and a rewrite are (`script_history.owner_kept`).
    owner_kept: bool = True
    #: A one-part ask from the Script section (`focus.part`) and its language.
    part: str | None = None
    part_language: str | None = None
    #: What this work is for was changed since Pip last wrote its script: its steps are the old
    #: goal's.
    task_changed: bool = False
    #: What of the part is written: "examples" writes only a step's example turns.
    want: str | None = None
    #: The call's other languages (`languages_extra`: the campaign's, else the agent's), in
    #: which every step's examples are written too.
    extra_languages: tuple[str, ...] = ()
    tenant_leg: TenantModelLeg | None = None
    quota_exhausted: bool = False
    #: The agent's AI and recording sentences, said outside the script.
    spoken_elsewhere: tuple[str, ...] = ()
    #: The lines of an Inbound line's draft found to fit only a placed call, by their text
    #: (`workers/answered_lines`), set by the writer as it reads them.
    reads_placed: frozenset[str] = frozenset()
    #: The details the calls note that no part of the goal needs, set by the writer as it reads
    #: the goal (`workers/goal_reading`): no step asks for one and nobody is asked where to.
    unneeded: tuple[str, ...] = ()
    #: Which details to note a model found a step to ask, and of which steps
    #: (`agents/asked_details`).
    asked_read: AskedRead = field(default_factory=AskedRead)
    #: The main task's numbered list read as steps by the writer, when that was asked.
    task_plan: OwnerPlan | None = None

    @property
    def placed(self) -> bool:
        """A campaign's calls are placed whatever the agent's direction; a line's answered."""
        return self.kind == "campaign"

    @property
    def language(self) -> str:
        return self.brief.language

    @property
    def languages(self) -> tuple[str, ...]:
        """The call languages each step's examples are written in: the main one first, then
        the call's others; a one-part ask writes only the language it names.

        A call whose main language is not English gets no English examples (founder, 27 Nov
        2026): the in-call model speaks English unprompted when a caller does, and English
        examples beside every step doubled the script (Rytu Khata draft, 19,162 characters,
        refused as too long). Another Indian language a caller may switch to keeps its
        examples, which the model cannot produce as naturally unshown."""
        if self.part is not None:
            return (self.brief.language,)
        main = self.brief.language
        extra = (t for t in self.extra_languages if is_english(main) or not is_english(t))
        return tuple(dict.fromkeys((main, *extra)))

    @property
    def limits(self) -> ExampleLimits:
        return EXAMPLE_LIMITS

    @property
    def document_words(self) -> tuple[tuple[str, str], ...]:
        """Each source's name and words as a writer may read them: redacted, in the budget."""
        return tuple(cleaned_documents(self.words, budget=KNOWLEDGE_DOCUMENT_CHARS))

    @property
    def said_at_sign_up(self) -> str:
        """The owner's description, where this is the work it drafted."""
        return next((said for name, said in self.words if name == SIGN_UP_WORDS), "")

    @property
    def documents(self) -> str:
        return fenced_documents(self.document_words)

    @property
    def owners_words(self) -> str:
        """The holder in the owner's own words: a line taken from them word for word is
        theirs, and a figure in them may be spoken.

        The main task is laid out here as the request is where it is stored
        (`owner_plan_text.laid_out`): it is saved as typed, and a first run's brief written
        under bare headings ("OPENING" on its own line) would otherwise reach every step's
        writer as one undivided paragraph."""
        return "\n".join(p for p in (laid_out(self.main_task), self.request) if p)

    @property
    def request(self) -> str:
        """What the owner asked of this draft as the writer reads it: their own message first,
        then Pip's wording of it where that says anything theirs does not. `instruction`
        stays Pip's alone for what decides how the draft is written (an edit or a whole
        script, a laid-out plan)."""
        said, asked = self.owner_said.strip(), self.instruction.strip()
        if not said or _folded(said) in _folded(asked):
            return asked
        if not asked or _folded(asked) in _folded(said):
            return said
        return f"{said}\n{asked}"

    @property
    def owners_typed(self) -> str:
        """What the owner typed for these calls and this draft, without Pip's wording of it: the
        only text their quick facts are read from."""
        return "\n".join(
            p for p in (self.main_task, self.owner_said.strip() or self.instruction) if p.strip()
        )

    @property
    def kept_text(self) -> str:
        """The holder's saved script as the owner kept it, for the writer's checks: every
        instruction, action, what-they-see and line. Its screens and buttons are the ones the
        app really has, which a whole rewrite (written with no base) would otherwise not see."""
        script = self.saved
        if script is None or script.raw_override is not None:
            return ""
        return "\n".join(
            text
            for _path, text in (*instruction_fields(script), *agent_lines(script))
            if text.strip()
        )

    @property
    def kept_figures(self) -> str:
        """The text of the script the owner kept, its quick facts too, whose figures are theirs: a
        visit time they had kept was called unknown when one part was written again. Nothing
        for a script no owner has kept, whose figures may be Pip's own."""
        script = self.saved
        if script is None or not self.owner_kept or script.raw_override is not None:
            return ""
        facts = (f"{f.question} {f.answer}" for f in script.faqs)
        answers = (o.response for o in script.objections)
        return "\n".join((self.kept_text, *facts, *answers))

    @property
    def kept_steps(self) -> tuple[tuple[str, tuple[str, ...]], ...]:
        """Each step of the saved script the person acts in: its name and its actions."""
        script = self.saved
        if script is None or script.raw_override is not None:
            return ()
        return tuple(
            (stage.name, tuple(p.action for p in stage.procedure))
            for stage in script.stages
            if stage.procedure
        )

    @property
    def grounding(self) -> str:
        """Every text a figure or a claim in a line may come from. The sources' own words
        alone: the marks around them in a prompt (`documents`) speak of documents, rules and
        changes, and an answer is held to these texts by the words it shares with them
        (`script_lint.unsupported_answer`)."""
        sources = (f"{name}\n{words}" for name, words in self.document_words)
        return "\n".join(p for p in (self.owners_words, self.situation, *sources) if p.strip())

    @property
    def owner_sources(self) -> str:
        """What the owner wrote and set about these calls, for the passages a step's request
        carries. Steps they laid out reach each step as its plan entry, so a request that
        lays them out is left out here."""
        asked = "" if self.replans else self.request
        return "\n".join(p for p in (laid_out(self.main_task), asked, self.situation) if p.strip())

    @property
    def owner_plan(self) -> OwnerPlan | None:
        """The steps the owner laid out: in the request, else (written whole) in the main
        task or as Pip read the main task's numbered list. On a placed call, without a first
        step that only redoes the opening (`owner_plan.opening_folded`)."""
        asked = owner_plan(self.instruction)
        if asked is None and self.asked_from is not None and not self.rewrite:
            return None
        plan = asked or owner_plan(self.main_task) or self.task_plan
        return opening_folded(plan) if plan is not None and self.placed else plan

    @property
    def replans(self) -> bool:
        """The request lays out the call's steps itself, so it is written whole."""
        return owner_plan(self.instruction) is not None

    @property
    def whole(self) -> bool:
        return self.asked_from is None or self.replans or self.rewrite

    def written_brief(self) -> ScriptBrief:
        """The brief with the grounding, call direction and plan this holder's script is
        written against."""
        return replace(
            self.brief,
            grounding=self.grounding,
            placed_calls=self.placed,
            owner_plan=self.owner_plan,
        )

    def lint(self) -> LintContext:
        """The one lint context every path checks this holder's script against: the agent's
        manifest and names, the holder's language, facts and sources, what its calls ask and
        which of those are judged after the call, and whether its calls are placed."""
        brief = self.written_brief()
        lint = brief.lint_context()
        details = self.details
        return replace(
            lint,
            promo=False,
            language=self.language,
            collect=tuple(
                label
                for label in (details.labels() if details is not None else ())
                if label not in self.unneeded
            ),
            call_back=details.call_back if details is not None else (),
            judged=details.judged if details is not None else (),
            spoken_elsewhere=self.spoken_elsewhere,
            reads_placed=self.reads_placed,
            asked_read=self.asked_read,
        )


def _folded(text: str) -> str:
    return " ".join(text.casefold().split())


def collect_labels(fields: Sequence[CollectField]) -> tuple[str, ...]:
    """What the holder's calls ask as the writer reads them, each with why or when it is
    asked where that is known."""
    return tuple(
        f"{f.label}: {f.reason}" if f.reason.strip() else f.label for f in fields if f.label
    )


def _asked(raw: Any) -> tuple[str | None, str, bool, str]:
    """The tone, instruction, rewrite flag and the person's own words a request stored
    (`request_proposal`'s `ask`)."""
    if not isinstance(raw, dict):
        return None, "", False, ""
    tone = raw.get("tone")
    instruction = raw.get("instruction")
    said = raw.get("owner_words")
    return (
        tone if isinstance(tone, str) and tone in TONES else None,
        instruction if isinstance(instruction, str) else "",
        bool(raw.get("rewrite")),
        said if isinstance(said, str) else "",
    )


async def _size(
    tenant_id: UUID, kind: HolderKind, holder_id: UUID, script: CallScript
) -> PromptSize | None:
    """The engine instructions `script` would make on the holder's own engine agent, by the
    one length measure the save refuses on (`script_builder.job_size`); None when it cannot
    be measured (the save still refuses)."""
    from apps.api.agents import script_builder

    try:
        async with tenant_session(tenant_id) as session:
            return await script_builder.job_size(
                session, kind=kind, tenant_id=tenant_id, job_id=holder_id, script=script
            )
    except Exception:
        log.exception("holder_script_unmeasured", extra={"holder_id": str(holder_id)})
        return None


async def measured(context: ScriptContext, script: CallScript) -> PromptSize | None:
    return await _size(context.tenant_id, context.kind, context.holder_id, script)


async def holder_context(
    tenant_id: UUID, kind: HolderKind, holder_id: UUID, *, asked: bool = True
) -> ScriptContext:
    """The context of a campaign's or a line's script. `asked`: read the owner's request on
    the holder's open draft (its tone, words, one-part focus, the script it was asked
    from); False for a pass that writes the SAVED script for a reason of its own (a repair,
    the outcomes, a practice-test fix), which an old draft's request must not steer."""
    if kind == "campaign":
        await read_campaign_people(tenant_id, holder_id, asked=asked)
        context = await _campaign_context(tenant_id, holder_id, asked=asked)
    else:
        context = await _line_context(tenant_id, holder_id, asked=asked)
    if asked:
        return context
    return replace(
        context,
        tone=None,
        instruction="",
        owner_said="",
        rewrite=False,
        part=None,
        part_language=None,
        want=None,
        asked_from=context.saved,
    )


_TASK_CHANGED: Final[dict[HolderKind, str]] = {
    "campaign": (
        "SELECT (h.script_heal_fixed->>:key)::timestamptz > coalesce((SELECT max(v.created_at) "
        "FROM script_versions v WHERE v.campaign_id = h.id AND v.author = 'pip_draft'), "
        "'-infinity') FROM campaigns h WHERE h.id = :h"
    ),
    "line": (
        "SELECT (h.script_heal_fixed->>:key)::timestamptz > coalesce((SELECT max(v.created_at) "
        "FROM script_versions v WHERE v.inbound_line_id = h.id AND v.author = 'pip_draft'), "
        "'-infinity') FROM inbound_lines h WHERE h.id = :h"
    ),
}


async def _task_changed(session: AsyncSession, kind: HolderKind, holder_id: UUID) -> bool:
    changed = await session.scalar(
        text(_TASK_CHANGED[kind]), {"h": holder_id, "key": TASK_CHANGED_KEY}
    )
    return bool(changed)


async def _said_at_sign_up(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> list[tuple[str, str]]:
    """The owner's description and the notes they typed beside it, as sources of the work they
    drafted: the main task holds only what these calls are for (`first_run/work.work_words`), and
    the rest of what they said is still theirs for the writer to use. A note is among the agent's
    known facts only once those have been chosen, which is after its first script is asked for."""
    row = (
        await session.execute(
            text(
                f"SELECT {OWNERS_WORDS_SQL} AS brief, r.reading, r.campaign_id, r.line_id "
                "FROM first_runs r LIMIT 1"
            )
        )
    ).first()
    if row is None:
        return []
    drafted = row.campaign_id if kind == "campaign" else row.line_id
    if drafted is None or UUID(str(drafted)) != holder_id:
        return []
    said = str(row.brief or "").strip()
    typed = "\n".join(fact.text for fact in await list_facts(session, pinned=False))
    return [
        *([(SIGN_UP_WORDS, said)] if said and row.reading else []),
        *([(NOTES_NAME, typed)] if typed else []),
    ]


async def _campaign_context(tenant_id: UUID, campaign_id: UUID, *, asked: bool) -> ScriptContext:
    from apps.api.agents.script_builder import campaign_details
    from apps.workers.company_training_draft import knowledge_words

    async with tenant_session(tenant_id) as session:
        space = await workspace.read_workspace(session, campaign_id)
        # No sources picked means everything the agents know, as on the call itself (D-689).
        words = [
            *await _said_at_sign_up(session, "campaign", campaign_id),
            *await knowledge_words(session, only=space.sources or None),
        ]
        row = (
            await session.execute(
                text(
                    "SELECT c.settings_overrides->>'language_primary' AS main_language, "
                    "c.settings_overrides->'languages_extra' AS own_extra, "
                    "a.languages_extra AS agent_extra, c.script_proposal->'focus' AS focus, "
                    "c.script_proposal->'ask' AS ask, c.name, c.purpose, c.goal, "
                    "c.consent_source FROM campaigns c JOIN agents a ON a.id = c.agent_id "
                    "WHERE c.id = :c"
                ),
                {"c": campaign_id},
            )
        ).one()
        focus = row.focus if asked and isinstance(row.focus, dict) else None
        part_language = focus.get("language") if focus is not None else None
        extra = row.own_extra if isinstance(row.own_extra, list) else row.agent_extra or []
        # A campaign only places calls, so its steps never ask the name of the contact it
        # dialled (`JobDetails.placed`).
        details = (await campaign_details(session, campaign_id)).placed()
        brief = await script_proposals.brief_for(
            session,
            tenant_id,
            space.agent_id,
            language=part_language or row.main_language,
            job=Job("campaign", campaign_id),
        )
        brief = replace(
            brief.on_calls(placed=True),
            collect=collect_labels(details.asked),
        )
        lint = await lint_context_for(
            session,
            tenant_id=tenant_id,
            agent_id=space.agent_id,
            job=Job("campaign", campaign_id),
        )
        tenant_leg = google_assist_leg()
        quota = await read_ai_quota(session, tenant_id=tenant_id)
        owned = await pip_owns(session, "campaign", campaign_id)
        kept = await owner_kept(session, "campaign", campaign_id)
        task_changed = await _task_changed(session, "campaign", campaign_id)
    tone, instruction, rewrite, said = _asked(row.ask)
    asked_from = space.proposal.base_script if space.proposal is not None else space.script
    return ScriptContext(
        tenant_id=tenant_id,
        kind="campaign",
        holder_id=campaign_id,
        agent_id=space.agent_id,
        brief=brief,
        main_task=space.main_task,
        saved=space.script,
        asked_from=asked_from,
        words=tuple(words),
        situation=situation_block(
            agent_name=brief.agent_name,
            holder_name=str(row.name or ""),
            purpose=str(row.purpose or ""),
            goal=str(row.goal or ""),
            consent_source=row.consent_source,
        ),
        details=details,
        asked_read=lint.asked_read,
        tone=tone,
        instruction=instruction,
        owner_said=said,
        goal=str(row.goal or ""),
        rewrite=rewrite,
        pip_owned=owned,
        owner_kept=kept,
        task_changed=task_changed,
        part=str(focus.get("part")) if focus is not None and part_language else None,
        want=str(focus.get("want")) if focus is not None and focus.get("want") else None,
        extra_languages=tuple(str(tag) for tag in extra),
        part_language=(
            LANGUAGE_LABELS.get(str(part_language), str(part_language)) if part_language else None
        ),
        tenant_leg=tenant_leg,
        quota_exhausted=quota.at_ceiling or quota.platform_paused,
        spoken_elsewhere=lint.spoken_elsewhere,
    )


async def _line_context(tenant_id: UUID, line_id: UUID, *, asked: bool) -> ScriptContext:
    from apps.api.agents.script_builder import line_details
    from apps.api.inbound import lines
    from apps.workers.company_training_draft import knowledge_words

    async with tenant_session(tenant_id) as session:
        line = await lines.read_line(session, line_id)
        words = [
            *await _said_at_sign_up(session, "line", line_id),
            *await knowledge_words(session, only=line.sources or None),
        ]
        details = await line_details(session, line_id)
        row = (
            await session.execute(
                text(
                    "SELECT l.script_proposal->'ask' AS ask, l.script_proposal->'focus' AS focus, "
                    "a.languages_extra AS agent_extra FROM inbound_lines l "
                    "JOIN agents a ON a.id = l.agent_id WHERE l.id = :l"
                ),
                {"l": line_id},
            )
        ).one()
        focus = row.focus if asked and isinstance(row.focus, dict) else None
        part_language = focus.get("language") if focus is not None else None
        brief = await script_proposals.brief_for(
            session, tenant_id, line.agent_id, language=part_language, job=Job("line", line_id)
        )
        brief = replace(brief.on_calls(placed=False), collect=collect_labels(details.asked))
        lint = await lint_context_for(
            session, tenant_id=tenant_id, agent_id=line.agent_id, job=Job("line", line_id)
        )
        tenant_leg = google_assist_leg()
        quota = await read_ai_quota(session, tenant_id=tenant_id)
        owned = await pip_owns(session, "line", line_id)
        kept = await owner_kept(session, "line", line_id)
        task_changed = await _task_changed(session, "line", line_id)
    tone, instruction, rewrite, said = _asked(row.ask)
    asked_from = line.proposal.base_script if line.proposal is not None else line.script
    return ScriptContext(
        tenant_id=tenant_id,
        kind="line",
        holder_id=line_id,
        agent_id=line.agent_id,
        brief=brief,
        main_task=line.main_task,
        saved=line.script,
        asked_from=asked_from,
        words=tuple(words),
        situation=situation_block(agent_name=brief.agent_name, holder_name=line.name, inbound=True),
        details=details,
        asked_read=lint.asked_read,
        tone=tone,
        instruction=instruction,
        owner_said=said,
        rewrite=rewrite,
        pip_owned=owned,
        owner_kept=kept,
        task_changed=task_changed,
        part=str(focus.get("part")) if focus is not None and part_language else None,
        part_language=(
            LANGUAGE_LABELS.get(str(part_language), str(part_language)) if part_language else None
        ),
        want=str(focus.get("want")) if focus is not None and focus.get("want") else None,
        extra_languages=tuple(str(tag) for tag in row.agent_extra or ()),
        tenant_leg=tenant_leg,
        quota_exhausted=quota.at_ceiling or quota.platform_paused,
        spoken_elsewhere=lint.spoken_elsewhere,
    )


__all__ = [
    "HolderKind",
    "ScriptContext",
    "collect_labels",
    "holder_context",
    "measured",
]
