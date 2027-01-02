"""One answer to one question, whichever part of what the agent is told holds it.

A script's honest "I don't have that" stands until the owner gives the real answer, and the real one
is kept elsewhere: a fact every agent has or searches, answered on the teaching page after the
script was written. Both reached the call, and which one a caller heard was chance. So as a script
is put together for its calls, a fact that answers the question takes the honest answers off, and a
pinned fact that only says somebody will tell them goes, since the script says that in words written
to be spoken. Nothing stored is changed: take the fact away and the honest answer is back.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Final

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import QUICK_FACTS_HEADER, CallScript, Objection
from whyb_shared.call_words import say

from apps.api.agents.turn_checks import content_words
from apps.api.teach.facts import MAX_FACTS
from apps.api.teach.holding import holding_answer

#: The share of a question's words a fact must hold to be about it.
_ABOUT: Final = 0.6


def asked_again(asked: str) -> str:
    """How a script names a question asked a second time (`workers/honest_answers`)."""
    return say("honest_answers.ASKED_AGAIN").format(asked=asked)


def honest_pairs(script: CallScript) -> dict[str, tuple[int, ...]]:
    """Each question the script answers only by saying the agent does not have it, with the places
    of its answers: the ones written with a second answer for a person who asks again."""
    places = {o.objection: i for i, o in enumerate(script.objections)}
    return {
        asked: (i, places[asked_again(asked)])
        for asked, i in places.items()
        if asked_again(asked) in places
    }


def _about(question: str, fact: str) -> bool:
    asked = content_words(question)
    return bool(asked) and len(asked & content_words(fact)) >= _ABOUT * len(asked)


def _pinned(body: str) -> list[str]:
    """The pinned facts of an agent's prompt, each as its lines ("Q: ...\\nA: ..." or "- ...")."""
    _, found, rest = body.partition(QUICK_FACTS_HEADER)
    if not found:
        return []
    section = re.split(r"\n(?=\[)", rest, maxsplit=1)[0]
    lines = [line for line in section.splitlines()[1:] if line.strip()]
    out: list[str] = []
    for line in lines:
        if line.startswith("A: ") and out and out[-1].startswith("Q: "):
            out[-1] = f"{out[-1]}\n{line}"
        else:
            out.append(line)
    return out


def _answer_of(fact: str) -> str:
    return fact.partition("\nA: ")[2] or fact.removeprefix("- ")


async def settled(session: AsyncSession, script: CallScript) -> CallScript:
    """`script` without each honest answer the business has since answered."""
    if not honest_pairs(script):
        return script
    rows = await session.execute(
        text(
            "SELECT coalesce(question, ''), text FROM kb_facts WHERE removed_at IS NULL "
            "ORDER BY created_at DESC LIMIT :n"
        ),
        {"n": MAX_FACTS},
    )
    return without_answered(script, [(str(q), str(a)) for q, a in rows])


def without_answered(script: CallScript, facts: Sequence[tuple[str, str]]) -> CallScript:
    """`script` without each honest answer one of `facts` (question or "", answer) answers."""
    pairs = honest_pairs(script)
    told = [f"{q} {a}" for q, a in facts if not holding_answer(a)]
    gone = {
        i for asked, places in pairs.items() if any(_about(asked, f) for f in told) for i in places
    }
    if not gone:
        return script
    kept: list[Objection] = [o for i, o in enumerate(script.objections) if i not in gone]
    return script.model_copy(update={"objections": kept})


def without_holding(body: str, script: CallScript) -> str:
    """`body` (a prompt) without each pinned fact that only says somebody will tell them, where
    `script` answers the question in words of its own."""
    asked: Sequence[str] = tuple(honest_pairs(script))
    for fact in _pinned(body) if asked else ():
        if holding_answer(_answer_of(fact)) and any(_about(a, fact) for a in asked):
            body = body.replace(f"\n{fact}", "", 1)
    return body


__all__ = ["asked_again", "honest_pairs", "settled", "without_answered", "without_holding"]
