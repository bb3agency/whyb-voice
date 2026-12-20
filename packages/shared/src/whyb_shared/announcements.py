"""Is this the phone company's or a mailbox's recording, and not a person?

Asked of the first words heard on a call we placed (D-1170). The phrases are data
(`call_words.json`, `mailbox.announcements`) and every language's are asked whatever the agent
speaks: the recording is in the phone company's language, and the recogniser writes an English one
in the letters of the call's.
"""

from __future__ import annotations

import unicodedata

from whyb_shared import call_words

ANNOUNCEMENTS_KEY = "mailbox.announcements"


def _plain(text: str) -> str:
    """Casefolded words, one space between, with no punctuation but the apostrophe inside one."""
    kept = "".join(
        " " if unicodedata.category(ch)[0] in "PSZ" and ch != "'" else ch
        for ch in text.replace("\N{RIGHT SINGLE QUOTATION MARK}", "'").casefold()
    )
    return f" {' '.join(kept.split())} "


def is_announcement(text: str) -> bool:
    said = _plain(text)
    return any(
        _plain(phrase) in said
        for phrases in call_words.table(ANNOUNCEMENTS_KEY).values()
        for phrase in phrases
        if phrase.strip()
    )


__all__ = ["ANNOUNCEMENTS_KEY", "is_announcement"]
