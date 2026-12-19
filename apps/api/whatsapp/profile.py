"""How customers see a client's number on WhatsApp: the business profile and its picture
(D-1148).

Meta holds the profile and we never keep a copy: the screen reads it from Meta each time, so
a change made in WhatsApp Manager shows here too. The one exception is what the owner types on
our screen BEFORE Meta's window opens. It waits on the account (`profile_pending`) until there
is a number to put it on, and stays there when Meta could not take it, so "Finish set-up" and
"Edit details" both start from the owner's own words.

Saving the profile is never part of whether the account is connected: a refusal is recorded in
`profile_error` and messages go out all the same. No profile text is logged (hard rule 6).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, StringConstraints, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.schemas import Strict
from apps.api.core.settings import get_settings
from apps.api.tenancy.business_profile import load_profile
from apps.api.whatsapp import graph, token_health

log = get_logger(__name__)

# Meta's limits: about, address, description, email and websites from
# developers.facebook.com/docs/graph-api/reference/whats-app-business-account-to-number-
# current-status/whatsapp_business_profile, the portfolio name from .../whatsapp/
# embedded-signup/pre-filled-data.md (VERIFIED-VENDOR-DOCS, read 19 Dec 2026).
ABOUT_MAX: Final = 139
ADDRESS_MAX: Final = 256
DESCRIPTION_MAX: Final = 512
EMAIL_MAX: Final = 128
WEBSITE_MAX: Final = 256
WEBSITES_MAX: Final = 2
PORTFOLIO_NAME_MAX: Final = 75

#: OURS, not Meta's: Meta's pages name the formats (JPEG and PNG, graph-api/guides/upload, read
#: 19 Dec 2026) and no size. The screen sends a 640-pixel square, far below this.
PICTURE_MAX_BYTES: Final = 1024 * 1024
_PICTURE_KINDS: Final[tuple[tuple[bytes, str], ...]] = (
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"\x89PNG\r\n\x1a\n", "image/png"),
)

#: Meta's `vertical` values and the words WhatsApp shows for them (the Graph reference above).
#: `MATRIMONY_SERVICE` is accepted there too but has no published words, so it is not offered.
CATEGORIES: Final[dict[str, str]] = {
    "ALCOHOL": "Alcoholic Beverages",
    "APPAREL": "Clothing and Apparel",
    "AUTO": "Automotive",
    "BEAUTY": "Beauty, Spa and Salon",
    "EDU": "Education",
    "ENTERTAIN": "Entertainment",
    "EVENT_PLAN": "Event Planning and Service",
    "FINANCE": "Finance and Banking",
    "GROCERY": "Food and Grocery",
    "HEALTH": "Medical and Health",
    "HOTEL": "Hotel and Lodging",
    "NONPROFIT": "Non-profit",
    "ONLINE_GAMBLING": "Online Gambling & Gaming",
    "OTC_DRUGS": "Over-the-Counter Drugs",
    "PHYSICAL_GAMBLING": "Non-Online Gambling & Gaming",
    "PROF_SERVICES": "Professional Services",
    "GOVT": "Public Service",
    "RESTAURANT": "Restaurant",
    "RETAIL": "Shopping and Retail",
    "TRAVEL": "Travel and Transportation",
    "OTHER": "Other",
}

PROFILE_REFUSED: Final = "whatsapp_profile_refused"
PROFILE_UNREACHABLE: Final = "whatsapp_profile_not_saved"
#: Graph error codes that are about what was sent, not about us or Meta being busy: 100
#: "Invalid parameter" and 131009 "Parameter value is not valid" (the same reference).
_BAD_VALUE_CODES: Final = frozenset({100, 131009})

_EMAIL_RE: Final = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
_WEBSITE_RE: Final = re.compile(r"https?://[^\s]+", re.IGNORECASE)


def _known_category(value: str) -> str:
    if value and value not in CATEGORIES:
        raise ValueError("Pick a category from the list.")
    return value


def _email(value: str) -> str:
    if value and not _EMAIL_RE.fullmatch(value):
        raise ValueError("Enter an email address, like name@example.com.")
    return value


def _website(value: str) -> str:
    if not _WEBSITE_RE.fullmatch(value):
        raise ValueError("Enter a web address that starts with https://.")
    return value


def _line(limit: int) -> StringConstraints:
    return StringConstraints(strip_whitespace=True, max_length=limit)


Website = Annotated[str, _line(WEBSITE_MAX), AfterValidator(_website)]


class ProfileFields(Strict):
    """A change to the profile. A field left out stays as it is; an empty one is cleared."""

    category: Annotated[str, _line(32), AfterValidator(_known_category)] | None = None
    about: Annotated[str, _line(ABOUT_MAX)] | None = None
    description: Annotated[str, _line(DESCRIPTION_MAX)] | None = None
    email: Annotated[str, _line(EMAIL_MAX), AfterValidator(_email)] | None = None
    address: Annotated[str, _line(ADDRESS_MAX)] | None = None
    websites: list[Website] | None = Field(default=None, max_length=WEBSITES_MAX)

    @field_validator("about")
    @classmethod
    def _about_not_empty(cls, value: str | None) -> str | None:
        # "String cannot be empty" (business-phone-numbers/business-profiles, read 19 Dec 2026).
        if value == "":
            raise ValueError("WhatsApp does not allow an empty About line. Write a few words.")
        return value


class ProfileDraft(ProfileFields):
    """What the owner types before Meta's window opens: the profile, and the business name
    Meta's window is filled in with (the display name itself is Meta's to review)."""

    business_name: Annotated[str, _line(PORTFOLIO_NAME_MAX)] | None = None

    def to_save(self) -> dict[str, Any] | None:
        """The part to save after connecting, or None when nothing was typed."""
        found = {
            key: value
            for key, value in self.model_dump(exclude={"business_name"}).items()
            if value not in (None, "", [])
        }
        return found or None


def wire_fields(change: ProfileFields) -> dict[str, Any]:
    """Our field names to Meta's, for the fields the change names."""
    given = change.model_dump(include=set(ProfileFields.model_fields), exclude_none=True)
    if "category" in given:
        given["vertical"] = given.pop("category")
    return given


def signup_prefill(draft: ProfileDraft | None) -> dict[str, Any]:
    """The `extras.setup` that fills Meta's window in (embedded-signup/pre-filled-data.md, read
    19 Dec 2026). `phone` is sent only whole, because that page marks all three of its fields
    Required; the owner can still change everything in Meta's window."""
    if draft is None:
        return {}
    business = {
        key: value
        for key, value in (
            ("name", draft.business_name),
            ("email", draft.email),
            ("website", draft.websites[0] if draft.websites else None),
        )
        if value
    }
    setup: dict[str, Any] = {}
    if business:
        setup["business"] = {
            **business,
            "address": {"country": "IN"},
            "timezone": "UTC+05:30",
        }
    if draft.business_name and draft.category and draft.description:
        setup["phone"] = {
            "displayName": draft.business_name,
            "category": draft.category,
            "description": draft.description,
        }
    return setup


@dataclass(frozen=True, slots=True)
class Profile:
    """The profile as Meta holds it. `state` says when it could not be read, so an empty
    profile is never shown for one we have not seen."""

    state: Literal["ok", "reconnect", "unavailable"]
    category: str | None = None
    about: str | None = None
    description: str | None = None
    email: str | None = None
    address: str | None = None
    websites: list[str] = field(default_factory=list)
    picture_url: str | None = None


def _words(body: dict[str, Any], key: str, limit: int) -> str | None:
    value = body.get(key)
    return value.strip()[:limit] or None if isinstance(value, str) else None


def _read(body: dict[str, Any]) -> Profile:
    sites = body.get("websites")
    picture = body.get("profile_picture_url")
    return Profile(
        state="ok",
        category=_words(body, "vertical", 32),
        about=_words(body, "about", ABOUT_MAX),
        description=_words(body, "description", DESCRIPTION_MAX),
        email=_words(body, "email", EMAIL_MAX),
        address=_words(body, "address", ADDRESS_MAX),
        websites=[s[:WEBSITE_MAX] for s in sites if isinstance(s, str) and s][:WEBSITES_MAX]
        if isinstance(sites, list)
        else [],
        picture_url=picture
        if isinstance(picture, str) and picture.startswith("https://") and len(picture) <= 2048
        else None,
    )


async def read(
    session: AsyncSession, *, account_id: UUID, phone_number_id: str, token: str
) -> Profile:
    try:
        return _read(await graph.business_profile(phone_number_id=phone_number_id, token=token))
    except graph.GraphError as exc:
        if exc.token_dead:
            await token_health.mark_token_invalid(session, account_id=account_id, cause=exc.step)
            return Profile(state="reconnect")
        return Profile(state="unavailable")


def refusal(exc: graph.GraphError) -> ProblemError:
    """Meta's refusal of a save, as the owner reads it: Meta's own sentence when the value is
    the problem, and "try again" when it is not."""
    if exc.token_dead:
        return ProblemError.business_rule(
            "whatsapp_reconnect_needed",
            "WHYB Voice can no longer reach this WhatsApp account.",
            remediation="Press Reconnect WhatsApp and pick the same number in Meta's window.",
        )
    if exc.meta_code in _BAD_VALUE_CODES or exc.meta_status == 422:
        said = f" Meta says: {exc.user_message}" if exc.user_message else ""
        return ProblemError.business_rule(
            PROFILE_REFUSED,
            f"Meta did not accept this.{said}",
            remediation="Change it and save again.",
        )
    return ProblemError(
        kind="dependency",
        code=PROFILE_UNREACHABLE,
        title="Your profile was not saved",
        detail="Meta did not save the change. Your WhatsApp still works.",
        remediation="Try again in a minute.",
    )


async def save(
    session: AsyncSession,
    *,
    account_id: UUID,
    phone_number_id: str,
    token: str,
    change: ProfileFields,
) -> None:
    """Change the fields given. What was waiting from before the connection is settled by it:
    the owner has now said what they want."""
    fields = wire_fields(change)
    if not fields:
        return
    try:
        await graph.update_business_profile(
            phone_number_id=phone_number_id, token=token, fields=fields
        )
    except graph.GraphError as exc:
        raise refusal(exc) from exc
    await _settle(session, account_id=account_id, error=None)


async def _settle(session: AsyncSession, *, account_id: UUID, error: str | None) -> None:
    await session.execute(
        text(
            "UPDATE whatsapp_accounts SET profile_error = CAST(:err AS text), "
            "profile_pending = CASE WHEN CAST(:err AS text) IS NULL THEN NULL "
            "ELSE profile_pending END, updated_at = now() WHERE id = :id"
        ),
        {"id": account_id, "err": error},
    )


async def keep_pending(session: AsyncSession, *, account_id: UUID, draft: ProfileDraft) -> None:
    typed = draft.to_save()
    if typed is None:
        return
    await session.execute(
        text(
            "UPDATE whatsapp_accounts SET profile_pending = CAST(:p AS jsonb), "
            "profile_error = NULL WHERE id = :id"
        ),
        {"id": account_id, "p": json.dumps(typed, ensure_ascii=False)},
    )


async def pending(session: AsyncSession, *, account_id: UUID) -> ProfileFields | None:
    found = (
        await session.execute(
            text("SELECT profile_pending FROM whatsapp_accounts WHERE id = :id"),
            {"id": account_id},
        )
    ).scalar_one_or_none()
    return None if found is None else ProfileFields.model_validate(found)


async def apply_pending(session: AsyncSession, *, account_id: UUID, token: str) -> None:
    """The last set-up step: put what the owner typed on the number's profile. It never fails
    the set-up; `profile_error` says it is still to do."""
    row = (
        await session.execute(
            text("SELECT profile_pending, phone_number_id FROM whatsapp_accounts WHERE id = :id"),
            {"id": account_id},
        )
    ).first()
    if row is None or row[0] is None or row[1] is None:
        return
    try:
        await graph.update_business_profile(
            phone_number_id=str(row[1]),
            token=token,
            fields=wire_fields(ProfileFields.model_validate(row[0])),
        )
    except graph.GraphError as exc:
        if exc.token_dead:
            await token_health.mark_token_invalid(session, account_id=account_id, cause=exc.step)
        await _settle(session, account_id=account_id, error=refusal(exc).code)
        log.warning(
            "whatsapp_profile_not_applied",
            extra={"account_id": str(account_id), "meta_code": exc.meta_code},
        )
        return
    await _settle(session, account_id=account_id, error=None)


def picture_type(data: bytes) -> str:
    """The image's type from its own first bytes, never from what the upload calls itself."""
    found = next((kind for magic, kind in _PICTURE_KINDS if data.startswith(magic)), None)
    if found is None:
        raise ProblemError(
            kind="validation",
            code="whatsapp_picture_format",
            title="Use a JPG or PNG picture",
            detail="WhatsApp takes a JPG or PNG picture, and this file is neither.",
            remediation="Choose another picture.",
        )
    return found


async def save_picture(*, phone_number_id: str, token: str, data: bytes) -> None:
    content_type = picture_type(data)
    try:
        handle = await graph.upload_picture(
            app_id=str(get_settings().meta_app_id),
            token=token,
            data=data,
            content_type=content_type,
        )
        await graph.update_business_profile(
            phone_number_id=phone_number_id,
            token=token,
            fields={"profile_picture_handle": handle},
        )
    except graph.GraphError as exc:
        raise refusal(exc) from exc


async def suggested(session: AsyncSession, *, tenant_id: UUID, with_email: bool) -> ProfileDraft:
    """What the account already holds, as the form's starting point. A value Meta would refuse
    for its length is cut here or left out; nothing is saved by reading it."""
    org = (
        await session.execute(
            text("SELECT name, billing_email FROM organizations WHERE id = :tid"),
            {"tid": tenant_id},
        )
    ).first()
    facts = await load_profile(session, tenant_id=tenant_id)
    address = facts.branches[0].address if facts.branches else None
    email = str(org[1]) if org is not None and org[1] and with_email else None
    return ProfileDraft(
        business_name=str(org[0]).strip()[:PORTFOLIO_NAME_MAX] if org is not None else None,
        email=email if email and len(email) <= EMAIL_MAX and _EMAIL_RE.fullmatch(email) else None,
        address=address if address and len(address) <= ADDRESS_MAX else None,
    )


__all__ = [
    "ABOUT_MAX",
    "ADDRESS_MAX",
    "CATEGORIES",
    "DESCRIPTION_MAX",
    "EMAIL_MAX",
    "PICTURE_MAX_BYTES",
    "PORTFOLIO_NAME_MAX",
    "PROFILE_REFUSED",
    "PROFILE_UNREACHABLE",
    "WEBSITES_MAX",
    "WEBSITE_MAX",
    "Profile",
    "ProfileDraft",
    "ProfileFields",
    "apply_pending",
    "keep_pending",
    "pending",
    "picture_type",
    "read",
    "refusal",
    "save",
    "save_picture",
    "signup_prefill",
    "suggested",
    "wire_fields",
]
