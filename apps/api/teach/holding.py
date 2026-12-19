"""Whether what a business gave answers a question, or only says a person will (D-1154).

"About the fee, our team will explain" is an honest line for an agent that has nothing better.
It is not an answer: read as one, it matched the price pattern, so the prices question was never
asked; a draft was written from it; and an owner could close a caller's question with it. The
caller of 19 Dec 2026 who raised the fee met exactly that line and no owner had been asked.

The words are the founder's data (`call_words.json`). Only English is listed so far, so the
model readers (`workers/teach_questions`, `workers/likely_questions`) are told the same rule in
words, for every language.
"""

from __future__ import annotations

import re
from typing import Final

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_words import LivePattern, extend, say

from apps.api.kb.figures import figures

#: The same rule for a model that reads the business's words in any language.
HOLDING_RULE: Final = (
    "Words that only say the team, the owner or somebody will explain, confirm or share "
    "something are not an answer to it, in any language."
)

_HOLDING: Final = LivePattern(
    lambda: extend(
        say("teach_questions._HOLDING_ANSWER.english"), "teach_questions._HOLDING_ANSWER"
    ),
    re.IGNORECASE,
)
#: A word that answers by itself ("yes, our team will confirm the day").
_SHORT: Final = LivePattern(lambda: say("teach_questions._SHORT_ANSWER.english"), re.IGNORECASE)
_PARTS: Final = re.compile(r"[.!?।;:,\n]+|\s(?:and|but|so|then)\s", re.IGNORECASE)
#: How a part that only names the subject begins ("about the fee", "if they ask the price").
_LEADS_IN: Final = re.compile(
    r"^\s*(?:if|when|whenever|for|about|on|regarding|as\s+for|any|please|sorry)\b", re.IGNORECASE
)
#: The fewest words that can say something beside the holding part: "it is free".
_SAYS_MIN_WORDS: Final = 3


def holding_answer(value: str) -> bool:
    """Whether `value` says only that somebody will answer. A figure, or any other part that says
    something, makes it an answer: refusing an owner's real answer costs more than asking one
    question too many."""
    if not _HOLDING.search(value) or figures(value):
        return False
    return not any(
        (len(part.split()) >= _SAYS_MIN_WORDS or _SHORT.search(part))
        and not _HOLDING.search(part)
        and not _LEADS_IN.match(part)
        for part in _PARTS.split(value)
    )


#: Each sentence of what the agents read that matches a pattern. Split first, so a holding line
#: is judged alone and not with the rest of its document; "Rs. 500" is one sentence.
_SAID_SQL: Final = (
    "WITH said AS ("
    "SELECT text AS body FROM kb_facts WHERE removed_at IS NULL AND text ~* :pattern "
    "UNION ALL SELECT d.content FROM kb_documents d JOIN kb_sources s ON s.id = d.source_id "
    "WHERE s.is_active AND s.published_at IS NOT NULL AND d.content ~* :pattern "
    "UNION ALL SELECT pv.body FROM agents a JOIN prompt_versions pv "
    "ON pv.id = COALESCE(a.system_prompt_id, a.live_prompt_id) "
    "WHERE CAST(:scripts AS boolean) AND a.deleted_at IS NULL AND pv.body ~* :pattern) "
    "SELECT line FROM said, "
    r"regexp_split_to_table(said.body, '(?<![Rr][Ss])[.!?।]\s+|\n+') AS line "
    "WHERE line ~* :pattern LIMIT 200"
)


async def said_in_knowledge(session: AsyncSession, pattern: str, *, scripts: bool) -> bool:
    """Whether the business's facts, its live documents, or with `scripts` an agent's own
    instructions (A-20) say something matching the Postgres regex `pattern`, other than that
    somebody will explain it."""
    rows = await session.execute(text(_SAID_SQL), {"pattern": pattern, "scripts": scripts})
    return any(not holding_answer(str(line)) for line in rows.scalars())


__all__ = ["HOLDING_RULE", "holding_answer", "said_in_knowledge"]
