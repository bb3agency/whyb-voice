"""The language an account's own screens are in (founder, 27 Dec 2026).

English until its owner chooses another on Settings (`organizations.app_language`), and only while
the `app_in_telugu` flag is on for the account: with it off there is no choice to offer and every
screen is English, whatever the row holds. The words themselves live with the screens
(`apps/web/src/lib/words`); what the server writes stays English on the wire and is said in the
account's language where it is drawn, so an email, Pip and our own support read one text.

NOT the language our notes on calls are in (`crm/note_language.py`), which is a choice of its own.
Notes that were in the screens' language move with them, because an owner who asks for Telugu
screens is who Telugu notes were for (D-1221).
"""

from __future__ import annotations

from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.crm import note_language
from apps.api.flags.registry import FlagName
from apps.api.flags.service import flag_enabled

AppLanguage = Literal["en-IN", "te-IN"]
APP_LANGUAGES: Final[tuple[AppLanguage, ...]] = ("en-IN", "te-IN")
ENGLISH: Final[AppLanguage] = "en-IN"
FLAG: Final[FlagName] = "app_in_telugu"


async def shown_language(
    session: AsyncSession, tenant_id: UUID, *, held: str
) -> AppLanguage | None:
    """The language the screens are in, or None while the account has no choice to make."""
    if not await flag_enabled(session, tenant_id=tenant_id, flag=FLAG):
        return None
    return next((language for language in APP_LANGUAGES if language == held), ENGLISH)


async def write_language(session: AsyncSession, tenant_id: UUID, *, language: AppLanguage) -> bool:
    """Put the account's screens in `language`; True when that changed something. Its notes go
    with them, except where the owner had put those in a third language of their own."""
    if not await flag_enabled(session, tenant_id=tenant_id, flag=FLAG):
        raise ProblemError(
            kind="validation",
            code="app_language_not_offered",
            title="This is not open yet",
            detail="The app is in English for now.",
            status=422,
        )
    held = await session.scalar(
        text("SELECT app_language FROM organizations WHERE id = :tid FOR UPDATE"),
        {"tid": tenant_id},
    )
    if held is None:
        raise ProblemError.not_found("Business")
    if held == language:
        return False
    await session.execute(
        text("UPDATE organizations SET app_language = :to, updated_at = now() WHERE id = :tid"),
        {"to": language, "tid": tenant_id},
    )
    notes = await note_language.read_language(session, tenant_id)
    if notes == held and language in note_language.offered(tenant_id, current=notes):
        await note_language.write_language(session, tenant_id, language=language)
    return True


__all__ = ["APP_LANGUAGES", "ENGLISH", "FLAG", "AppLanguage", "shown_language", "write_language"]
