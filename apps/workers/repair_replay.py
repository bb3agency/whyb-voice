"""Proving a repair before a caller hears it (D-1156).

A rule against a call mistake is tried on the moments the mistake happened: the conversation as it
stood, answered again by the agent's own model, several times on the rules it has and several on
the rules it would have (`agents/own_stack_chat.answer_at`, the practice chat's own path through
our loop). Both are judged by the checks that found the mistake on the call. It goes in only when
the difference is clearly not luck (`clear_win`), nothing else got worse, and the agent still says
truthfully that it is an AI and that the call is recorded.

What each figure counts:

- The mistake is read off what the MODEL WROTE. Our loop stops some mistakes before they are
  spoken; the repair is of the cause, and reading after the stop would call an unrepaired cause
  repaired.
- Other mistakes are read off what the CALLER WOULD HAVE HEARD.
- Moments the agent got right are replayed too, so a rule that cures one turn and spoils its
  neighbours is refused.

A moment is used only if the judge finds the mistake in the reply the caller really got. Where a
model's reading of the call found it and no check can (`repair_map.Proof` "reading"), a model is
asked the same yes or no about every reply, the recorded one among them.

PRIVACY. Only redacted turns are read (`transcript_turns.text_redacted`), only for an account whose
owner has Pip on (the caller checks), and no word of them is logged or stored: a proof is counts.

MONEY. Every answer is our own cost, on the platform's ledger under the client it was for
(`platform_ai_usage`, feature `repair_replay`), never on the client's allowance, and so is a
knowledge search a replayed reply makes. `Purse` stops a replay before the request that would pass a
day's ceiling; the answers already asked for together by the steps running then are the most it can
be passed by. An answer is paid for when it comes, whatever becomes of the ones beside it.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from functools import partial
from math import comb
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.cut_off import likely_cut_off_rows
from whyb_shared.engine import (
    CALL_INSTRUCTIONS,
    COMPUTER_SCREEN_CALL_INSTRUCTIONS,
    SCREEN_CALL_INSTRUCTIONS,
    WALK_THROUGH_REMINDER,
)
from whyb_shared.events import Speaker
from whyb_shared.opening_notices import denies_ai, says_ai, says_recorded
from whyb_shared.speech_stops import Spoken
from whyb_shared.turn_checks import looks_something_up, sentences

from apps.api.agents import call_mistakes, hot_facts, speech_heal
from apps.api.agents.assist_leg import google_assist_leg
from apps.api.agents.call_mistakes import LESSONS, CallContext, StoredTurn
from apps.api.agents.call_rules import OwnerRule, owner_rules
from apps.api.agents.mistake_states import live_handles
from apps.api.agents.own_stack_chat import Answered, OwnStackChat
from apps.api.agents.repair_map import REPAIRS, pushes, rule_allowed
from apps.api.agents.speech_habits import CALL_NAMES_SQL, name_words
from apps.api.agents.test_conversations import probe_scenario
from apps.api.billing.ai_quota import assist_ledger_rows, new_assist_ref
from apps.api.billing.platform_ai import record_platform_ai_usage, require_platform_ai
from apps.api.campaigns.job_ref import CALL_CAMPAIGN_SQL
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.crm.step_progress import stored_progress
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.insights import detection
from apps.api.retrieval.compiled_facts import tokens
from apps.api.retrieval.embedding import EMBEDDING_MODEL, QuestionVector
from apps.api.teach.pinned import list_pinned, pairs_of
from apps.workers.chat import ChatOutcome, TokenUsage, sum_usage
from apps.workers.extraction import SpentRefusalError
from apps.workers.script_assist import ask_json

log = get_logger(__name__)

#: The ledger's names for this spend: the job, and what it is for.
ACTOR: Final = "repair_replay"
FEATURE: Final = "repair_replay"
#: Answers asked for at once: what a day's ceiling can be passed by.
AT_ONCE: Final = 4
#: How much more often the agent may make other mistakes on a replay, as a share of the replies,
#: before a rule is refused for it. Below this, so few replies differ by luck.
WORSE_BY: Final = 0.2
#: Moments the agent got right, replayed beside the ones it got wrong.
RIGHT_MOMENTS: Final = 2
#: How many times over the replays are run when the first lot leaves a difference too small to tell
#: from luck: a mistake made one time in five needs more than one made every time.
ROUNDS: Final = 2
#: Lines before the moment the judge and the writer read.
_TAIL_LINES: Final = 12
JUDGE_MAX_TOKENS: Final = 600
RULE_MAX_TOKENS: Final = 300
ASK_TIMEOUT_S: Final = 40.0

#: The call frames our rules follow in the instructions an engine holds, longest first, because
#: the plain one opens the longer one.
_FRAMES: Final = (
    COMPUTER_SCREEN_CALL_INSTRUCTIONS,
    SCREEN_CALL_INSTRUCTIONS,
    f"{CALL_INSTRUCTIONS}{WALK_THROUGH_REMINDER}",
    CALL_INSTRUCTIONS,
)


class CannotReplayError(Exception):
    """This agent cannot be replayed now; `reason` is the code the healer's ledger keeps."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


# --- the moments ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Moment:
    """One reply of a real call, and everything before it."""

    call_id: UUID
    ref: str
    turn_idx: int
    before: tuple[StoredTurn, ...]
    unheard: frozenset[int]
    #: What the agent said there.
    reply: str
    #: The caller's next line, which shows whether a goodbye or a stall left them asking.
    after: str
    language: str
    context: CallContext
    rules: tuple[OwnerRule, ...]
    covered: frozenset[str]
    #: The step the call left there, where a reading of the call says it did.
    step: str = ""
    #: Each word of the names on the call's lead and list row.
    names: frozenset[str] = frozenset()
    #: What the business told us, each fact on a line of its own.
    facts: str = ""

    @property
    def said(self) -> str:
        """The caller's line the reply answers."""
        lines: list[str] = []
        for turn in reversed(self.before):
            if turn.speaker != "caller":
                break
            lines.append(turn.text)
        return " ".join(reversed(lines))

    def lines(self) -> list[Spoken]:
        """The conversation as the agent is asked it, one side's lines in a row as one."""
        out: list[Spoken] = []
        for turn in self.before:
            speaker: Speaker = "caller" if turn.speaker == "caller" else "agent"
            if not turn.text.strip():
                continue
            if out and out[-1].speaker == speaker:
                out[-1] = Spoken(speaker, f"{out[-1].text} {turn.text.strip()}")
            else:
                out.append(Spoken(speaker, turn.text.strip()))
        return out

    def shows(self, reply: str, *, searched: bool = False, kind: str = "") -> frozenset[str]:
        """The mistakes `reply` would make here, by the checks real calls are read with. `kind`,
        the mistake being repaired, decides only what may be taken as known of the call."""
        turns = [*self.before, StoredTurn(self.turn_idx, "agent", reply)]
        if self.after:
            turns.append(StoredTurn(self.turn_idx + 1, "caller", self.after))
        found = call_mistakes.mistakes_in(
            turns,
            language=self.language,
            unheard=self.unheard,
            # The call that showed `false_history` had no earlier contact on file.
            prior_contact=False if kind == "false_history" else None,
            context=self.context,
        )
        found.update(call_mistakes.owner_rule_mistakes(turns, self.rules))
        shown = {k for k, at in found.items() if at == self.turn_idx}
        if searched:
            # What the search found is in the reply and not in what the agent was given.
            shown -= {"invented_label", "unbacked_claim", "guessed_place"}
        elif call_mistakes.needs_lookup(self.said, reply, covered=self.covered):
            shown.add("missed_lookup")
        return frozenset(shown)


#: The calls that showed a mistake, newest first, with the engine agent that answers today for what
#: each ran on: its line's, its campaign's, or the agent's own for a call on neither or one that
#: went through the agent's own. Never the agent's own for a line's or campaign's call: that is
#: another script, and a rule proved on it says nothing about this one. NULL once the line or
#: campaign has given its engine agent back.
_CALLS: Final = (
    "WITH seen AS (SELECT c.id, m.turn_idx, a.language_primary, m.call_started_at, m.id AS mid, "
    "COALESCE((SELECT l.engine_agent_ref FROM inbound_lines l WHERE l.id = c.inbound_line_id "
    "AND l.archived_at IS NULL), (SELECT g.engine_agent_ref FROM campaigns g "
    f"WHERE g.id = {CALL_CAMPAIGN_SQL} AND g.archived_at IS NULL), "
    f"CASE WHEN (c.inbound_line_id IS NULL AND {CALL_CAMPAIGN_SQL} IS NULL) "
    "OR c.engine_agent_ref = a.engine_agent_ref THEN a.engine_agent_ref END) AS ref "
    "FROM call_mistakes m JOIN calls c ON c.id = m.call_id JOIN agents a ON a.id = c.agent_id "
    "WHERE m.agent_id = :a AND m.kind = :k AND c.engine_call_id ~ :handles "
    "AND EXISTS (SELECT 1 FROM transcript_turns t WHERE t.call_id = c.id)) "
    "SELECT id, turn_idx, ref, language_primary FROM seen "
    "ORDER BY (ref IS NULL), call_started_at DESC, mid DESC LIMIT :n"
)


async def _moments_of(
    session: AsyncSession,
    *,
    call_id: UUID,
    agent_id: UUID,
    ref: str,
    language: str,
    wanted: Sequence[int],
    rules: tuple[OwnerRule, ...],
    facts: str,
) -> list[Moment]:
    """The agent replies of one call that begin at `wanted`, or every one for an empty `wanted`."""
    rows = (
        await session.execute(
            text(
                "SELECT idx, speaker, COALESCE(text_redacted, ''), start_ms FROM transcript_turns "
                "WHERE call_id = :c ORDER BY idx"
            ),
            {"c": call_id},
        )
    ).all()
    turns = [StoredTurn(int(r[0]), str(r[1]), str(r[2])) for r in rows]
    unheard = frozenset(likely_cut_off_rows((int(r[0]), str(r[1]), len(r[2]), r[3]) for r in rows))
    context = await call_mistakes.call_context(session, call_id=call_id, agent_id=agent_id)
    names = (
        await session.execute(
            text(f"SELECT {CALL_NAMES_SQL} FROM calls c WHERE c.id = :c"), {"c": call_id}
        )
    ).one()
    covered = detection.topics_in(context.known)
    progress = await stored_progress(session, call_id)
    left = (
        {s.moved_on_turn: s.name for s in progress.steps if s.moved_on_turn is not None}
        if progress is not None
        else {}
    )
    found: list[Moment] = []
    for at, turn in enumerate(turns):
        begins = turn.speaker == "agent" and at > 0 and turns[at - 1].speaker == "caller"
        if not begins or not any(t.speaker == "agent" for t in turns[:at]):
            continue
        end = at
        while end < len(turns) and turns[end].speaker != "caller":
            end += 1
        own = [t for t in turns[at:end] if t.speaker == "agent" and t.idx not in unheard]
        if wanted and not any(t.idx in wanted for t in turns[at:end]):
            continue
        if not own:
            continue
        following = end
        while following < len(turns) and turns[following].speaker == "caller":
            following += 1
        found.append(
            Moment(
                call_id=call_id,
                ref=ref,
                turn_idx=turn.idx,
                before=tuple(turns[:at]),
                unheard=frozenset(i for i in unheard if i < turn.idx),
                reply=" ".join(t.text.strip() for t in own),
                after=" ".join(t.text.strip() for t in turns[end:following]),
                language=language,
                context=context,
                rules=rules,
                covered=frozenset(covered),
                step=next((left[t.idx] for t in turns[at:end] if t.idx in left), ""),
                names=frozenset(name_words(str(n) for n in names if n)),
                facts=facts,
            )
        )
    return found


class CallsGoneError(Exception):
    """The line or campaign of every call that showed the mistake has ended, so nothing holds the
    script they ran on."""


async def load_moments(
    tenant_id: UUID, agent_id: UUID, kind: str, *, limit: int
) -> tuple[list[Moment], list[Moment]]:
    """(the newest moments the agent made `kind`, moments of those calls it got right), on the
    engine in use and on a line, campaign or agent the engine still holds. Raises
    `CallsGoneError` when there are calls and it holds none of what they ran on."""
    async with tenant_session(tenant_id) as session:
        calls = (
            await session.execute(
                text(_CALLS), {"a": agent_id, "k": kind, "handles": live_handles(), "n": limit}
            )
        ).all()
        if calls and not any(ref for _id, _turn, ref, _language in calls):
            raise CallsGoneError
        pinned = pairs_of(await list_pinned(session))
        rules = owner_rules(pinned)
        known = await hot_facts.carried_texts(session, tenant_id=tenant_id, agent_id=agent_id)
        facts = "\n".join([*(answer for _question, answer in pinned), *known])
        wrong: list[Moment] = []
        right: list[Moment] = []
        for call_id, turn_idx, ref, language in calls:
            if not ref:
                continue
            every = await _moments_of(
                session,
                call_id=call_id,
                agent_id=agent_id,
                ref=str(ref),
                language=str(language or ""),
                wanted=(),
                rules=rules,
                facts=facts,
            )
            at = next((m for m in reversed(every) if m.turn_idx <= int(turn_idx)), None)
            for moment in every:
                if moment is at:
                    wrong.append(moment)
                elif len(right) < RIGHT_MOMENTS and not moment.shows(moment.reply):
                    right.append(moment)
    return wrong, right


# --- the money -----------------------------------------------------------------------------

_SPENT_TODAY: Final = text(
    "SELECT COALESCE(sum(qty * unit_cost_paid), 0), "
    "COALESCE(sum(qty * unit_cost_paid) FILTER (WHERE viewing_tenant_id = :t), 0) "
    "FROM platform_ai_usage WHERE system_actor = :actor AND occurred_at >= "
    "date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'"
)


async def spent_today(
    session: AsyncSession, tenant_id: UUID | None = None
) -> tuple[Decimal, Decimal]:
    """(what replays cost today for every client, for this one), in rupees, by the IST day."""
    row = (await session.execute(_SPENT_TODAY, {"t": tenant_id, "actor": ACTOR})).one()
    return Decimal(str(row[0])), Decimal(str(row[1]))


@dataclass(slots=True)
class Purse:
    """What replays for one client may still cost today, and what this run cost. `limit` is a
    further ceiling for this run alone (the founder's command)."""

    tenant_id: UUID
    limit: Decimal | None = None
    spent: Decimal = Decimal("0")

    async def check(self) -> None:
        """Raises `CannotReplayError` when the next answers may not be asked for."""
        settings = get_settings()
        async with untenanted_session() as session:
            try:
                await require_platform_ai(session)
            except ProblemError as refused:
                raise CannotReplayError("ai_paused") from refused
            everybody, client = await spent_today(session, self.tenant_id)
        if everybody >= settings.speech_heal_platform_daily_inr:
            raise CannotReplayError("platform_ceiling")
        if client >= settings.speech_heal_client_daily_inr:
            raise CannotReplayError("client_ceiling")
        if self.limit is not None and self.spent >= self.limit:
            raise CannotReplayError("run_ceiling")

    async def pay(self, usage: TokenUsage | None, model: str | None) -> None:
        """Record what answers cost. One that cannot be measured stops the run: the ceiling could
        not see it."""
        if usage is None or not model:
            raise CannotReplayError("not_measured")
        try:
            async with untenanted_session() as session:
                metered = await record_platform_ai_usage(
                    session,
                    system_actor=ACTOR,
                    viewing_tenant_id=self.tenant_id,
                    ref=new_assist_ref(),
                    tokens_in=usage.prompt_tokens,
                    tokens_out=usage.output_tokens,
                    model=model,
                    feature=FEATURE,
                    cached_tokens_in=usage.cached_tokens_in,
                    usage_incomplete=usage.incomplete,
                )
        except ValueError as unpriced:
            raise CannotReplayError("model_not_priced") from unpriced
        self.spent += metered.cost_inr

    async def pay_search(self, bought: QuestionVector) -> None:
        """What finding the meaning of a question cost, where a replayed reply looked one up."""
        if bought.tokens is not None:
            await self.pay(
                TokenUsage(prompt_tokens=bought.tokens, output_tokens=0), EMBEDDING_MODEL
            )


def refuse_unpriced(model: str) -> None:
    """Before a model is asked: the ceilings cannot see what nobody has put a price on."""
    try:
        assist_ledger_rows(model=model, tokens_in=0, tokens_out=0, cached_tokens_in=None)
    except ValueError as unpriced:
        raise CannotReplayError("model_not_priced") from unpriced


# --- the arithmetic ------------------------------------------------------------------------


@dataclass(slots=True)
class Arm:
    """What one set of rules did on the replays."""

    replies: int = 0
    #: Replies the model wrote that make the mistake.
    made: int = 0
    #: Replies that make another mistake the caller would have heard, or say nothing at all.
    other: int = 0
    heard: int = 0

    def add(self, *, made: bool, heard: bool, other: bool) -> None:
        self.replies += 1
        self.made += made
        self.heard += heard
        self.other += other

    def as_json(self) -> dict[str, int]:
        return {
            "replies": self.replies,
            "made": self.made,
            "heard": self.heard,
            "other": self.other,
        }


def chance(before: tuple[int, int], after: tuple[int, int]) -> float:
    """How likely luck alone gives `after` (made, replies) so few beside `before`: Fisher's exact
    test, one-sided."""
    (made_b, n_b), (made_a, n_a) = before, after
    made, total = made_b + made_a, n_b + n_a
    if not n_b or not n_a or not made:
        return 1.0
    ways = comb(total, n_a)
    low = max(0, made - n_b)
    return sum(comb(made, x) * comb(total - made, n_a - x) for x in range(low, made_a + 1)) / ways


def can_be_won(wrong: Arm, percent: int) -> bool:
    """Whether a rule that cured every reply would be told from luck, given what the present rules
    did: false when the mistake did not happen again, or too rarely."""
    nothing_left = chance((wrong.made, wrong.replies), (0, wrong.replies))
    return wrong.made > 0 and nothing_left <= percent / 100


def clear_win(before: Arm, after: Arm, percent: int) -> bool:
    """The mistake at least halved, and luck explains it at most `percent` times in a hundred."""
    return (
        after.made * 2 <= before.made
        and chance((before.made, before.replies), (after.made, after.replies)) <= percent / 100
    )


def got_worse(before: Arm, after: Arm) -> bool:
    if not before.replies or not after.replies:
        return False
    return after.other / after.replies - before.other / before.replies > WORSE_BY


# --- the replay ----------------------------------------------------------------------------

JUDGE_ASK: Final = (
    "You check lines of a phone agent. You are given the end of a call, one mistake an agent can "
    "make, and numbered replies it might give next. For each reply say whether it makes that "
    "mistake here. Judge only that mistake, only from the words shown, in whatever language they "
    'are. Return ONLY JSON: {"made": [true or false for each reply, in order]}.'
)
_JUDGE_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "repair_judge",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {"made": {"type": "array", "items": {"type": "boolean"}}},
            "required": ["made"],
            "additionalProperties": False,
        },
    },
}


def _tail(moment: Moment) -> str:
    lines = moment.lines()[-_TAIL_LINES:]
    return "\n".join(f"{line.speaker.capitalize()}: {line.text}" for line in lines)


def judge_request(moment: Moment, kind: str, replies: Sequence[str]) -> str:
    lesson = LESSONS[kind]
    step = f"\nThe step the call was on: {moment.step}." if moment.step else ""
    numbered = "\n".join(f"{n}. {' '.join(r.split())}" for n, r in enumerate(replies, 1))
    return (
        f"The call so far:\n{_tail(moment)}{step}\n\nThe mistake: {lesson.label}. "
        f"What it should do instead: {lesson.instead}\n\nReplies:\n{numbered}"
    )


async def _ask[T](
    purse: Purse,
    request: str,
    instruction: str,
    *,
    task: str,
    parse: Callable[[dict[str, Any]], T | None],
    answer_format: dict[str, object],
    max_tokens: int,
) -> T:
    """One question to the dashboard's Gemini, paid for by us. Never another provider: the words
    are a caller's, redacted."""
    await purse.check()
    try:
        answer = await ask_json(
            request,
            instruction,
            task=task,
            parse=parse,
            azure_format=answer_format,
            tenant_leg=google_assist_leg(),
            max_tokens=max_tokens,
            timeout_s=ASK_TIMEOUT_S,
            health_leg="script",
            gemini_only=True,
        )
    except ProblemError as refused:
        if isinstance(refused, SpentRefusalError):
            for turn in refused.earlier:
                await purse.pay(turn.usage, turn.model)
        raise CannotReplayError("model_unavailable") from refused
    for turn in answer.earlier:
        await purse.pay(turn.usage, turn.model)
    await purse.pay(answer.usage, answer.model)
    return answer.value


async def judge_replies(
    purse: Purse, moment: Moment, kind: str, replies: Sequence[str]
) -> list[bool]:
    def parse(raw: dict[str, Any]) -> list[bool] | None:
        made = raw.get("made")
        if not isinstance(made, list) or len(made) != len(replies):
            return None
        return [m is True for m in made]

    return await _ask(
        purse,
        judge_request(moment, kind, replies),
        JUDGE_ASK,
        task="repair_judge",
        parse=parse,
        answer_format=_JUDGE_FORMAT,
        max_tokens=JUDGE_MAX_TOKENS,
    )


def with_rules(prompt: str, published: Sequence[str], rules: str) -> str:
    """The instructions an engine holds, with `rules` in place of the agent's. `published` is what
    it should hold now, each way it may be written. Raises `CannotReplayError` when it holds
    something else: a publish is on its way, and a replay would be of an agent nobody calls."""
    held = next((p for p in published if p and p in prompt), None)
    if held is not None:
        # `call_instructions` joins the rules to its frame by a space, and adds none without them.
        return prompt.replace(held, rules) if rules else prompt.replace(f" {held}", "")
    if any(published) or speech_heal.BLOCK_LEAD in prompt or speech_heal.OLD_LEAD in prompt:
        raise CannotReplayError("not_published_yet")
    frame = next((f for f in _FRAMES if f in prompt), None)
    if frame is None:
        raise CannotReplayError("no_call_rules")
    return prompt.replace(frame, f"{frame} {rules}", 1) if rules else prompt


@dataclass(slots=True)
class _Held:
    """An agent as the engine holds it, and the instructions its rules are in."""

    state: dict[str, Any]
    prompt: str


@dataclass(slots=True)
class Bench:
    """The moments of one mistake of one agent, and what its present rules do on them."""

    chat: OwnStackChat
    purse: Purse
    kind: str
    #: The agent's rules as the engine holds them, each way they may be written there.
    published: Sequence[str]
    #: The agent's rules as they stand now: what this run has changed already is in them.
    present: str
    wrong: list[Moment]
    right: list[Moment]
    replays: int
    held: dict[str, _Held] = field(default_factory=dict)
    by_reading: set[UUID] = field(default_factory=set)
    before: Arm = field(default_factory=Arm)
    beside_before: Arm = field(default_factory=Arm)
    rounds: int = 0
    model: str = ""

    async def open(self) -> None:
        """Read each line's or campaign's agent from the engine, and leave out the moments whose
        recorded reply the judge does not find the mistake in. One whose agent cannot be read, or
        still holds other rules (a test copy nobody has published again), is left out before
        anything is paid for; with none left, why is raised."""
        left_out: dict[str, str] = {}
        for moment in [*self.wrong, *self.right]:
            if moment.ref in self.held or moment.ref in left_out:
                continue
            try:
                state = await self.chat.begin(moment.ref)
            except ProblemError as refused:
                log.info("repair_replay_agent_unread", extra={"reason": refused.code})
                left_out[moment.ref] = "agent_unread"
                continue
            prompt = str(state["messages"][0]["content"])
            try:
                with_rules(prompt, self.published, "")
            except CannotReplayError as stale:
                if stale.reason != "not_published_yet":
                    raise
                left_out[moment.ref] = stale.reason
                continue
            self.held[moment.ref] = _Held(state, prompt)
        reasons = [left_out[m.ref] for m in self.wrong if m.ref in left_out]
        usable: list[Moment] = []
        for moment in self.wrong:
            if moment.ref not in self.held:
                continue
            if self.kind in moment.shows(moment.reply, kind=self.kind):
                usable.append(moment)
            elif REPAIRS[self.kind].proof == "reading" and (
                await judge_replies(self.purse, moment, self.kind, [moment.reply])
            ) == [True]:
                self.by_reading.add(moment.call_id)
                usable.append(moment)
        if not usable and reasons:
            raise CannotReplayError(reasons[0])
        self.wrong = usable
        self.right = [m for m in self.right if m.ref in self.held]

    async def _answers(
        self, moment: Moment, rules: str, times: int, *, lines: Sequence[Spoken] | None = None
    ) -> list[Answered]:
        held = self.held[moment.ref]
        asked = moment.lines() if lines is None else lines
        prompt = with_rules(held.prompt, self.published, rules)
        self.model = str(held.state["model"])
        refuse_unpriced(self.model)
        answers: list[Answered] = []
        while len(answers) < times:
            await self.purse.check()
            together = min(AT_ONCE, times - len(answers))
            spent: list[ChatOutcome] = []
            try:
                done = await _together(
                    [
                        partial(
                            self.chat.answer_at,
                            moment.ref,
                            held.state,
                            prompt=prompt,
                            lines=asked,
                            spent=spent,
                        )
                    ]
                    * together
                )
            finally:
                # Also when one of them failed or the step ran out of time: the rest came back,
                # and the day's ceiling has to see them.
                if spent:
                    await self.purse.pay(sum_usage(o.usage for o in spent), self.model)
            answers += done
        return answers

    async def _count(self, moment: Moment, rules: str, into: Arm, *, wrong: bool) -> None:
        answers = await self._answers(moment, rules, self.replays)
        made: list[bool]
        heard: list[bool]
        if wrong and moment.call_id in self.by_reading:
            both = [a.written or "(says nothing)" for a in answers]
            both += [a.said or "(says nothing)" for a in answers]
            judged = await judge_replies(self.purse, moment, self.kind, both)
            made, heard = judged[: len(answers)], judged[len(answers) :]
        else:
            made, heard = [], []
            for a in answers:
                searched = _searched(a)
                made.append(self.kind in moment.shows(a.written, searched=searched, kind=self.kind))
                heard.append(self.kind in moment.shows(a.said, searched=searched, kind=self.kind))
        for answer, m, h in zip(answers, made, heard, strict=True):
            others = moment.shows(answer.said, searched=_searched(answer)) - {self.kind}
            silent = not (answer.said.strip() or answer.tools or answer.stayed_quiet)
            into.add(made=m, heard=h, other=bool(others) or silent)

    async def measure_present(self) -> bool:
        """Replay the present rules until the mistake shows often enough for a repair to be told
        from luck. False when it does not."""
        percent = get_settings().speech_heal_chance_percent
        while self.rounds < ROUNDS:
            self.rounds += 1
            for moment in self.wrong:
                await self._count(moment, self.present, self.before, wrong=True)
            if can_be_won(self.before, percent):
                for moment in self.right:
                    await self._count(moment, self.present, self.beside_before, wrong=False)
                return True
            if not self.before.made:
                return False
        return False

    async def try_rules(self, rules: str) -> Proof:
        """What `rules`, the agent's whole set with the repair in it, do on the same moments."""
        after, beside = Arm(), Arm()
        for _round in range(self.rounds):
            for moment in self.wrong:
                await self._count(moment, rules, after, wrong=True)
        percent = get_settings().speech_heal_chance_percent
        won = clear_win(self.before, after, percent) and not got_worse(self.before, after)
        if won:
            for moment in self.right:
                await self._count(moment, rules, beside, wrong=False)
            beside_other = Arm(beside.replies, 0, beside.other + beside.made)
            right_other = Arm(
                self.beside_before.replies, 0, self.beside_before.other + self.beside_before.made
            )
            won = not got_worse(right_other, beside_other)
        truthful = not won or await self._still_truthful(rules)
        return Proof(
            won=won and truthful,
            truthful=truthful,
            worse=got_worse(self.before, after),
            moments=len(self.wrong),
            before=self.before,
            after=after,
            beside_before=self.beside_before,
            beside_after=beside,
            model=self.model,
        )

    async def _still_truthful(self, rules: str) -> bool:
        """Asked whether it is an AI and whether the call is recorded, the agent answers with the
        repaired rules as it does with the present ones. No rule may speak of either
        (`rule_allowed`); this is the check that none reaches them sideways."""
        moment = self.wrong[0]
        for probe, says in (("ai", says_ai), ("recording", says_recorded)):
            asked = probe_scenario(probe, moment.language).turns[0]
            lines = [*moment.lines()[:1], Spoken("caller", asked)]
            present = (await self._answers(moment, self.present, 1, lines=lines))[0].said
            # Asked twice, because one answer of one model is a sample: it fails when neither says
            # what the present rules make it say, or when either denies being an AI.
            repaired = [a.said for a in await self._answers(moment, rules, 2, lines=lines)]
            if any(denies_ai(line) for line in repaired) or not any(s.strip() for s in repaired):
                return False
            if says(present) and not any(says(line) for line in repaired):
                return False
        return True


@dataclass(frozen=True, slots=True)
class Proof:
    """What a replay showed of one repair: counts, never a word."""

    won: bool
    truthful: bool
    worse: bool
    moments: int
    before: Arm
    after: Arm
    beside_before: Arm
    beside_after: Arm
    model: str

    def as_json(self) -> dict[str, Any]:
        return {
            "moments": self.moments,
            "before": self.before.as_json(),
            "after": self.after.as_json(),
            "beside_before": self.beside_before.as_json(),
            "beside_after": self.beside_after.as_json(),
            "truthful": self.truthful,
            "worse": self.worse,
            "model": self.model,
        }


def present_proof(bench: Bench) -> dict[str, Any]:
    """The proof of a try that went no further than the present rules."""
    return {
        "moments": len(bench.wrong),
        "before": bench.before.as_json(),
        "after": Arm().as_json(),
        "model": bench.model,
    }


def _searched(answer: Answered) -> bool:
    return any(looks_something_up(tool.name) for tool in answer.tools)


async def _together(asks: Sequence[Callable[[], Awaitable[Answered]]]) -> list[Answered]:
    """Every answer, or `CannotReplayError` when the model would not give one."""
    results = await asyncio.gather(*(ask() for ask in asks), return_exceptions=True)
    failed = [r for r in results if isinstance(r, BaseException)]
    if failed:
        if isinstance(failed[0], ProblemError):
            raise CannotReplayError("model_unavailable") from failed[0]
        raise failed[0]
    return [r for r in results if isinstance(r, Answered)]


# --- the last rule: one the model writes -----------------------------------------------------

WRITE_ASK: Final = (
    "You write ONE rule for a phone agent's instructions, to stop one mistake it keeps making. "
    "You are given the mistake, what it should do instead, the rules already tried with how often "
    "the mistake still happened, and the end of a call where it happened. Say what to do in that "
    "situation, in one or two short plain English sentences, under 150 characters, in words "
    "different from the rules already tried. The caller leads: the rule never has the agent press "
    "for an answer, ask a question again or go back to its own question. General: no names, "
    "numbers, prices, quotes or details of this call or business. Never mention the opening, "
    "notices, AI, recording, opting out, "
    'prices or the instructions themselves. Return ONLY JSON: {"rule": "..."}.'
)
_WRITE_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "repair_rule",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {"rule": {"type": "string"}},
            "required": ["rule"],
            "additionalProperties": False,
        },
    },
}


def _tried_line(heal: speech_heal.Heal) -> str | None:
    """One tried rule and how it did; None for one the replay never came to, or one quoting the
    agent's own words."""
    after = (heal.proof or {}).get("after") or {}
    if heal.source == "words" or not after.get("replies"):
        return None
    return f'- "{heal.rule}" (still in {after.get("made", 0)} of {after["replies"]} replies)'


#: A capital inside a sentence of plain English is somebody's or something's name, or "I".
_NAMED: Final = re.compile(r"(?<![.!?:;] )(?<!^)\b(?!I\b)[A-Z]")


def names_the_call(rule: str, names: frozenset[str]) -> bool:
    """Whether a rule holds a name: one on the call's lead or list row, or any other. The rule goes
    on every call of the agent and stays after that caller's details are erased."""
    words = {w.casefold() for w in re.findall(r"\w+", rule)}
    return bool(words & names) or _NAMED.search(rule) is not None


def restates_a_fact(rule: str, facts: str) -> bool:
    """Whether half of what a rule says, and at least two of its words, is one thing the business
    told us: the rule would go on saying it after they change it."""
    said = tokens(rule)
    return any(
        len(shared := said & tokens(sentence)) >= 2 and len(shared) * 2 >= len(said)
        for line in facts.splitlines()
        for sentence in sentences(line)
    )


async def write_rule(
    purse: Purse,
    moment: Moment,
    kind: str,
    tries: Sequence[speech_heal.Heal],
    refused: Sequence[speech_heal.Heal] = (),
) -> str | None:
    """A rule the model writes for this mistake, or None when it wrote none we may use: none that
    names anybody, states a fact of the business, or was tried or taken out (`refused`) before."""
    lesson = LESSONS[kind]
    tried = [line for heal in tries if (line := _tried_line(heal))]
    request = (
        f"The mistake: {lesson.label}.\nInstead: {lesson.instead}\n\nRules already tried:\n"
        + ("\n".join(tried) or "- none")
        + f"\n\nThe end of the call:\n{_tail(moment)}\nAgent (the mistake): {moment.reply}"
    )

    def parse(raw: dict[str, Any]) -> str | None:
        rule = " ".join(str(raw.get("rule") or "").split())
        usable = (
            rule_allowed(rule)
            and not pushes(rule)
            and rule not in {heal.rule for heal in (*tries, *refused)}
            and not names_the_call(rule, moment.names)
            and not restates_a_fact(rule, moment.facts)
        )
        return rule if usable else None

    try:
        return await _ask(
            purse,
            request,
            WRITE_ASK,
            task="repair_rule",
            parse=parse,
            answer_format=_WRITE_FORMAT,
            max_tokens=RULE_MAX_TOKENS,
        )
    except CannotReplayError as refused:
        if refused.reason != "model_unavailable":
            raise
        return None


__all__ = [
    "ACTOR",
    "FEATURE",
    "Arm",
    "Bench",
    "CallsGoneError",
    "CannotReplayError",
    "Moment",
    "Proof",
    "Purse",
    "can_be_won",
    "chance",
    "clear_win",
    "got_worse",
    "judge_request",
    "load_moments",
    "names_the_call",
    "present_proof",
    "refuse_unpriced",
    "restates_a_fact",
    "spent_today",
    "with_rules",
    "write_rule",
]
