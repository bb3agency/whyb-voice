"""How a client's names are said, taught to Plivo's Koyal voices as a pronunciation dictionary.

THERE IS NO SECOND PLACE TO TEACH A NAME. The rules are the names the client already teaches: the
business's (`company_training.save_said_names`) and those in each agent's script, read off the
agents as our loop holds them. A client has one dictionary for all its agents, because Plivo gives
one account 100 of them.

IT IS THE SECOND OF TWO. Our own loop writes each taught name the way it is said before a voice has
the text (`VoiceSession.said_names`), for every voice we have, and that stays: the Sarvam voice
that stands in for a Koyal one knows no dictionary. What it leaves alone is a sentence that says a
notice, whose words are checked, and there the dictionary says the name without changing a word.

SO NO CALL WAITS FOR ONE. A dictionary is used only while it holds what the agents teach now
(`held_digest` is `wanted_digest`), so one that is being changed, that failed or that Plivo lost is
left out, and the voice speaks without it.

VENDOR-PUBLISHED, www.plivo.com/docs/models/text-to-speech `api/pronunciation-dictionaries` and
`concepts/pronunciation`, read 22 Dec 2026.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Collection, Iterable, Sequence
from dataclasses import asdict, dataclass
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import business_names_of, pronunciations_of
from whyb_shared.engine import AgentConfig, EngineAgentRef
from whyb_shared.opening_notices import says_ai, says_recorded
from whyb_shared.spoken_names import SaidName, name_pattern

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine.clear_companies import KOYAL
from apps.api.engine.koyal_voices import ask, listed
from apps.api.engine.vendor_http import EngineRejectedError, unreadable_answer
from apps.api.engine.voice_records import load_config
from apps.api.engine.voice_sessions import sentences_of

log = get_logger(__name__)

_LIST_ROUTE: Final = "/v1/Account/{auth_id}/TTS/PronunciationDictionaries/"
_ONE_ROUTE: Final = f"{_LIST_ROUTE}{{id}}/"

#: Plivo's limits, for one organisation and for one dictionary.
MOST_DICTIONARIES: Final = 100
MOST_RULES: Final = 100
_WORD_MAX: Final = 100
_SAID_MAX: Final = 120
#: How often one save is tried again without a rule Plivo refused.
_REFUSALS: Final = 8
#: Longer than one save can take, and short enough that a worker that died holds nobody up.
_LOCK_S: Final = 300
_ROUNDS: Final = 3
#: Goes up when the rules are made differently, so every dictionary is saved again.
_MADE_AS: Final = 1

FULL_CODE: Final = "koyal_dictionaries_full"


# --- the rules ------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Rule:
    word: str
    value: str

    def on_wire(self) -> dict[str, str]:
        return {"word": self.word, "kind": "respell", "value": self.value}


_UNJOINED: Final = re.compile("[\u200b-\u200d\u2060\ufeff]")
_HYPHENS: Final = re.compile("[\u2010-\u2015]")
_QUOTES: Final = re.compile("[\u2018\u2019\u02bc]")
_LOOSE: Final = re.compile(r"(?<!\S)[-']+|[-']+(?!\S)|(?<=[-'])[-']+")


def respelled(said: str) -> str | None:
    """`said` in the form a `respell` rule takes: words of letters with one space between them, a
    hyphen or an apostrophe only inside one. None for one that has no such form: a digit is not
    said here, because how to say it is what the rule was for.

    The marks an Indian letter carries are kept as part of it. Whether Plivo counts them as letters
    is not stated; where it does not, it names the rule and that rule is left out (`_saved`)."""
    plain = _QUOTES.sub(
        "'", _HYPHENS.sub("-", _UNJOINED.sub("", unicodedata.normalize("NFC", said)))
    )
    if any(unicodedata.category(letter).startswith("N") for letter in plain):
        return None
    kept = "".join(
        letter if letter in "-'" or unicodedata.category(letter)[0] in "LM" else " "
        for letter in plain
    )
    form = " ".join(_LOOSE.sub("", " ".join(kept.split())).split())
    return form if form and len(form) <= _SAID_MAX else None


def _taught_once(names: Iterable[SaidName]) -> dict[str, SaidName]:
    """Each name by its spelling, without those taught two ways: one rule cannot say both, and the
    text already says each agent's own."""
    held: dict[str, SaidName] = {}
    twice: set[str] = set()
    for word, said in names:
        spelled = " ".join(word.split())
        key = spelled.casefold()
        if key in held and held[key][1] != said:
            twice.add(key)
        held.setdefault(key, (spelled, said))
    return {key: name for key, name in held.items() if key not in twice}


def _keeps_the_notices(rule: re.Pattern[str], value: str, notices: Sequence[str]) -> bool:
    """Hard rule 5: does every sentence that says a notice still say it with this rule applied?"""
    for sentence in notices:
        changed = rule.sub(lambda _: value, sentence)
        if (says_ai(sentence) and not says_ai(changed)) or (
            says_recorded(sentence) and not says_recorded(changed)
        ):
            return False
    return True


def rules_for(agents: Sequence[AgentConfig]) -> list[Rule]:
    """What the client's dictionary holds, its business's names first.

    A rule is applied to text our loop has written the taught names into already, so one whose word
    is part of the way another name is said, or of a name said as it is written, would change it a
    second time and is left out."""
    business = [name for cfg in agents for name in business_names_of(cfg.system_prompt)]
    scripts = [name for cfg in agents for name in pronunciations_of(cfg.system_prompt)]
    of_business = _taught_once(business)
    taught = {**_taught_once(scripts), **of_business}
    said_forms = {said for _, said in (*business, *scripts) if said}
    as_written = {
        " ".join(name.split()) for cfg in agents for name in (cfg.business, cfg.spoken_name)
    }
    notices = [
        sentence
        for cfg in agents
        for sentence in sentences_of(cfg.opening_line)
        if says_ai(sentence) or says_recorded(sentence)
    ]
    rules: list[Rule] = []
    for key in dict.fromkeys((*of_business, *taught)):
        word, said = taught[key]
        value, pattern = respelled(said), name_pattern(word)
        if (
            value is None
            or pattern is None
            or len(word) > _WORD_MAX
            or any(mark in word for mark in "[]{}")
            or says_ai(word)
            or says_recorded(word)
            or any(pattern.search(form) for form in said_forms)
            or any(pattern.search(name) for name in as_written if name.casefold() != key)
            or not _keeps_the_notices(pattern, value, notices)
        ):
            continue
        rules.append(Rule(word, value))
    return rules[:MOST_RULES]


def digest_of(rules: Sequence[Rule]) -> str:
    told = {"made_as": _MADE_AS, "rules": [asdict(rule) for rule in rules]}
    return hashlib.sha256(json.dumps(told, sort_keys=True).encode()).hexdigest()


# --- what we hold ---------------------------------------------------------------------------

#: Not an archived agent's: its record stays as it was last published, so a name it teaches the old
#: way would count for ever as one taught two ways, and be left out for the agents in use.
_KOYAL_AGENTS: Final = (
    "FROM pipecat_agents WHERE starts_with(resolved_config->>'engine_voice_id', :prefix) "
    "AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.id = pipecat_agents.agent_id "
    "AND a.archived_at IS NOT NULL) ORDER BY pipecat_agents.id"
)


@dataclass(frozen=True, slots=True)
class Held:
    vendor_id: str | None
    wanted_digest: str
    held_digest: str | None

    @property
    def settled(self) -> bool:
        return self.held_digest == self.wanted_digest


async def koyal_agents(session: AsyncSession) -> list[EngineAgentRef]:
    """This client's agents on a Koyal voice."""
    rows = await session.scalars(
        text(f"SELECT engine_agent_ref {_KOYAL_AGENTS}"), {"prefix": KOYAL.id_prefix}
    )
    return [str(ref) for ref in rows]


async def _wanted(session: AsyncSession, tenant_id: UUID) -> list[Rule]:
    """Empty while the account may not use these voices, so nothing of it is sent to Plivo."""
    if not KOYAL.ready(tenant_id):
        return []
    rows = await session.scalars(
        text(f"SELECT resolved_config {_KOYAL_AGENTS}"), {"prefix": KOYAL.id_prefix}
    )
    return rules_for([load_config(row) for row in rows])


async def _held(session: AsyncSession) -> Held | None:
    row = (
        await session.execute(
            text("SELECT vendor_id, wanted_digest, held_digest FROM voice_dictionaries")
        )
    ).first()
    return Held(row[0], str(row[1]), row[2]) if row is not None else None


async def note_wanted(session: AsyncSession, tenant_id: UUID) -> bool:
    """Record what this client's agents teach as they stand in this transaction, which takes a
    dictionary that holds something else out of use at once. True when Plivo has to be told."""
    if not KOYAL.ready(tenant_id):
        return False
    return await _note(session, tenant_id, await _wanted(session, tenant_id))


async def _note(session: AsyncSession, tenant_id: UUID, rules: Sequence[Rule]) -> bool:
    held = await _held(session)
    if held is None and not rules:
        return False
    digest = digest_of(rules)
    await session.execute(
        text(
            "INSERT INTO voice_dictionaries (id, tenant_id, wanted_digest) "
            "VALUES (:id, :tid, :digest) ON CONFLICT (tenant_id) DO UPDATE "
            "SET wanted_digest = EXCLUDED.wanted_digest, updated_at = now() "
            "WHERE voice_dictionaries.wanted_digest <> EXCLUDED.wanted_digest"
        ),
        {"id": uuid7(), "tid": tenant_id, "digest": digest},
    )
    return held is None or held.held_digest != digest


# --- what Plivo holds -----------------------------------------------------------------------


def _prefix() -> str:
    """Before every name of ours, so that a deployment sweeps away only its own."""
    return f"whyb-{get_settings().app_env}-"


def name_of(tenant_id: UUID) -> str:
    """What Plivo files it under. It names no business."""
    return f"{_prefix()}{tenant_id}"


def _owner_of(name: object) -> UUID | None:
    if not isinstance(name, str) or not name.startswith(_prefix()):
        return None
    try:
        return UUID(name.removeprefix(_prefix()))
    except ValueError:
        return None


class _RuleRefusedError(ProblemError):
    def __init__(self, at: int) -> None:
        super().__init__(
            kind="dependency",
            code="koyal_rule_refused",
            title="A name could not be taught to the voice",
            detail="The voice service refused the way one name is said.",
        )
        self.at = at


_RULE: Final = re.compile(r"rules\.(\d+)")


def _rule_refused(status: int, body: dict[str, Any] | None) -> ProblemError | None:
    named = _RULE.match(str((body or {}).get("param") or ""))
    return _RuleRefusedError(int(named[1])) if named is not None else None


@dataclass(frozen=True, slots=True)
class Listed:
    vendor_id: str
    owner: UUID


async def at_plivo() -> tuple[list[Listed], int]:
    """The dictionaries of this deployment on the account, and how many the account has in all."""
    rows = await listed(_LIST_ROUTE, "dictionary")
    ours = []
    for row in rows:
        named = row if isinstance(row, dict) else {}
        owner, vendor_id = _owner_of(named.get("name")), named.get("pronunciation_dictionary_id")
        if owner is not None and isinstance(vendor_id, str) and vendor_id:
            ours.append(Listed(vendor_id, owner))
    return ours, len(rows)


async def _forget_at_plivo(vendor_id: str) -> None:
    await ask("DELETE", _ONE_ROUTE, route_id=vendor_id, absent_is_success=True)


async def _made_before(tenant_id: UUID) -> str | None:
    """One whose making we never heard the answer to. Refuses when there is no room for another."""
    ours, held = await at_plivo()
    mine = next((one.vendor_id for one in ours if one.owner == tenant_id), None)
    if mine is None and held >= MOST_DICTIONARIES:
        raise ProblemError(
            kind="dependency",
            code=FULL_CODE,
            title="No room for another list of names",
            detail="The voice account holds as many pronunciation dictionaries as it may.",
        )
    return mine


async def _saved(
    tenant_id: UUID, vendor_id: str | None, rules: Sequence[Rule]
) -> tuple[str, int, int]:
    """Make the dictionary or give it these rules. Its id, its version, and how many rules it holds:
    one Plivo refuses is left out, because a refused rule saves none of them."""
    left = list(rules)
    vendor_id = vendor_id or await _made_before(tenant_id)
    for _ in range(_REFUSALS):
        body: dict[str, Any] = {"rules": [rule.on_wire() for rule in left]}
        try:
            if vendor_id is None:
                answer = await ask(
                    "POST",
                    _LIST_ROUTE,
                    refusal=_rule_refused,
                    body={"name": name_of(tenant_id), **body},
                )
            else:
                answer = await ask(
                    "PATCH", _ONE_ROUTE, route_id=vendor_id, refusal=_rule_refused, body=body
                )
        except _RuleRefusedError as refused:
            if refused.at >= len(left):
                raise
            left = _without(left, refused.at)
            log.warning("koyal_rule_refused", extra={"rules_left": len(left)})
            if not left:
                raise
            continue
        except EngineRejectedError as exc:
            if vendor_id is None or not exc.object_absent:
                raise
            vendor_id = None
            continue
        made, version = answer.get("pronunciation_dictionary_id"), answer.get("version")
        if not isinstance(made, str) or not made or not isinstance(version, int):
            raise unreadable_answer("the dictionary came back without its id or its version")
        return made, version, len(left)
    raise unreadable_answer("the dictionary was refused again and again")


def _without(rules: list[Rule], at: int) -> list[Rule]:
    """`rules` without the refused one, and without every other that is written as it is: when an
    Indian vowel sign is refused in one, it is refused in all, and each refusal is a request."""

    def marked(rule: Rule) -> bool:
        return any(unicodedata.category(letter)[0] == "M" for letter in rule.value)

    refused = rules[at]
    return [
        rule for n, rule in enumerate(rules) if n != at and not (marked(refused) and marked(rule))
    ]


# --- bringing the two together --------------------------------------------------------------


def _lock_key(tenant_id: UUID) -> str:
    return f"whyb:koyal:dictionary:{tenant_id}"


async def bring_up(tenant_id: UUID) -> str:
    """Make Plivo hold what this client's agents teach. Raises what Plivo's refusal raises, and the
    dictionary then stays out of use."""
    if not KOYAL.key_saved():
        return "off"
    redis = get_redis()
    if not await redis.set(_lock_key(tenant_id), "1", nx=True, ex=_LOCK_S):
        # Whoever holds it looks again before letting go, so what was saved meanwhile is seen.
        return "busy"
    try:
        outcome = "kept"
        for _ in range(_ROUNDS):
            outcome = await _once(tenant_id)
            async with tenant_session(tenant_id) as session:
                held = await _held(session)
            if held is None or held.settled:
                break
        return outcome
    finally:
        await redis.delete(_lock_key(tenant_id))


async def _once(tenant_id: UUID) -> str:
    async with tenant_session(tenant_id) as session:
        rules, before = await _wanted(session, tenant_id), await _held(session)
        if rules:
            await _note(session, tenant_id, rules)
    if not rules:
        if before is None:
            return "none"
        if before.vendor_id is not None:
            await _forget_at_plivo(before.vendor_id)
        async with tenant_session(tenant_id) as session:
            await session.execute(text("DELETE FROM voice_dictionaries"))
        return "removed"
    digest = digest_of(rules)
    vendor_id = before.vendor_id if before is not None else None
    if vendor_id is not None and before is not None and before.held_digest == digest:
        return "kept"
    async with tenant_session(tenant_id) as session:
        # Before Plivo is asked: an answer that never comes leaves nobody knowing what it holds.
        await session.execute(text("UPDATE voice_dictionaries SET held_digest = NULL"))
    vendor_id, version, held = await _saved(tenant_id, vendor_id, rules)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE voice_dictionaries SET vendor_id = :vendor, version = :version, "
                "held_digest = :digest, rules = :rules, updated_at = now()"
            ),
            {"vendor": vendor_id, "version": version, "digest": digest, "rules": held},
        )
    log.info(
        "koyal_dictionary_saved",
        extra={"tenant_id": str(tenant_id), "rules": held, "left_out": len(rules) - held},
    )
    return "made"


async def behind(tenant_id: UUID, ours: Collection[Listed]) -> bool:
    """Does this client's dictionary need `bring_up`? Sees what no save does: an account switched on
    or off, and a dictionary somebody deleted in Plivo's console."""
    async with tenant_session(tenant_id) as session:
        rules, held = await _wanted(session, tenant_id), await _held(session)
        lost = (
            held is not None
            and held.vendor_id is not None
            and Listed(held.vendor_id, tenant_id) not in ours
        )
        if lost:
            await session.execute(
                text(
                    "UPDATE voice_dictionaries SET vendor_id = NULL, version = NULL, "
                    "held_digest = NULL, updated_at = now()"
                )
            )
        return (await _note(session, tenant_id, rules) if rules else held is not None) or lost


async def drop_if_nobodys(one: Listed, *, known: bool) -> bool:
    """Delete a dictionary of ours that no client uses. `known` is whether its client still has an
    account here."""
    redis = get_redis()
    if not await redis.set(_lock_key(one.owner), "1", nx=True, ex=_LOCK_S):
        return False
    try:
        if known:
            # Read under the lock: a dictionary made since the list was read is in our books by now.
            async with tenant_session(one.owner) as session:
                held = await _held(session)
            if held is not None and held.vendor_id in (None, one.vendor_id):
                return False
        await _forget_at_plivo(one.vendor_id)
        return True
    finally:
        await redis.delete(_lock_key(one.owner))


__all__ = [
    "FULL_CODE",
    "MOST_DICTIONARIES",
    "MOST_RULES",
    "Listed",
    "Rule",
    "at_plivo",
    "behind",
    "bring_up",
    "digest_of",
    "drop_if_nobodys",
    "koyal_agents",
    "name_of",
    "note_wanted",
    "respelled",
    "rules_for",
]
