"""Every email a person receives from the product, composed in ONE frame (D-933).

`product_email` is the frame: logo, one heading, up to three short lines, one button, and a
footer saying who sent it and why. The job that sends an email owns its words and passes them
here; the sign-in and account mails have no job of their own that knows them, so their words
are in `render` below. `docs/EMAILS.md` lists every email and its wording. Operator alarms
keep their own frame (`apps/api/core/alert_email`).

Every message has a TEXT part and an HTML part built from the same arguments, so the two
cannot say different things. The text part is what a screen reader, a terminal client and an
inbox preview read. Content guards run on the values before they arrive here (`redact()` for
the hot-lead summary, `assert_text_carries_no_call_content` for the weekly digest), and
nothing here adds a value of its own.

A one-time code's expiry is read from `authn/otp.OTP_LIFETIME`, a sign-in link's from
`authn/tokens.TOKEN_LIFETIMES` and an invitation's from `admin/service.INVITE_TTL`, so the
mail cannot promise a window the verifier does not keep. The HTML's Outlook and Gmail
constraints are in `apps/api/core/email_layout`.

Client-facing text names no provider (D-679).
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import timedelta
from html import escape
from typing import Final

from apps.api.admin.service import INVITE_TTL
from apps.api.authn.otp import OTP_LIFETIME
from apps.api.authn.tokens import TOKEN_LIFETIMES
from apps.api.core import brand, console_links
from apps.api.core import email_layout as layout
from apps.api.core.brand import PRODUCT


@dataclass(frozen=True, slots=True)
class Email:
    """One message, in both the forms a client can render."""

    subject: str
    text: str
    html: str


# --- the frame ---------------------------------------------------------------------------

#: The most lines a product email's body carries (D-933): what happened and what to do,
#: with anything longer behind the button, in the facts, or in the note.
PRODUCT_EMAIL_MAX_LINES: Final = 3


def product_email(
    *,
    subject: str,
    preheader: str,
    heading: str,
    lines: Sequence[str],
    reason: str,
    cta: str | None = None,
    url: str | None = None,
    facts: Sequence[tuple[str, str]] = (),
    note: str | None = None,
    settings_url: str | None = None,
    code: tuple[str, str] | None = None,
    detail: tuple[str, str] | None = None,
) -> Email:
    """One email in the product frame.

    `reason` is the footer's "why you got this" sentence. `settings_url` is for mail a person
    can switch off; leave it out for security and billing mail. `code` is a one-time code and
    its caption. `detail` is a label over longer text (a call's summary, a week's counts).
    `note` is the tinted block under the button. A blank line in `detail` or `note` starts a
    paragraph and nothing else in any value is read as structure, so text a caller or a lead
    form supplied can never become the button.
    """
    if not 1 <= len(lines) <= PRODUCT_EMAIL_MAX_LINES:
        raise ValueError(f"a product email carries 1 to {PRODUCT_EMAIL_MAX_LINES} lines")
    if (cta is None) != (url is None):
        raise ValueError("a button needs both its label and its link")

    text_parts = [heading, *lines]
    if code:
        text_parts += [f"    {code[0]}", code[1]]
    if facts:
        text_parts.append("\n".join(f"{label}: {value}" for label, value in facts))
    if detail:
        text_parts.append(f"{detail[0]}:\n{detail[1]}")
    if cta and url:
        text_parts.append(f"{cta}:\n{url}")
    if note:
        text_parts.append(note)
    footer = [reason, f"{brand.LEGAL_ENTITY_NAME} · {brand.REGISTERED_ADDRESS}"]
    if settings_url:
        footer.append(f"Notification settings: {settings_url}")
    text = "\n\n".join(text_parts) + "\n\n— " + PRODUCT + "\n" + "\n".join(footer) + "\n"

    body = layout.heading(heading) + "".join(layout.paragraph(line) for line in lines)
    if code:
        body += layout.code_panel(code[0], caption=code[1])
    if facts:
        body += layout.facts(facts)
    if detail:
        body += layout.section_label(detail[0]) + "".join(
            layout.paragraph_html(block, size=14) for block in _blocks(detail[1])
        )
    if cta and url:
        body += layout.button(cta, url) + layout.fallback_link(url)
    if note:
        body += layout.callout(markup="<br><br>".join(_blocks(note)))
    html = layout.shell(
        preheader=preheader,
        body=body,
        footer=(),
        logo_url=brand.LOGO_URL,
        footer_html=layout.product_footer(reason=reason, settings_url=settings_url),
    )
    return Email(subject=subject, text=text, html=html)


def _blocks(text: str) -> list[str]:
    """Each paragraph of `text` as escaped markup, its line breaks kept."""
    return [
        "<br>".join(escape(line) for line in block.splitlines() if line.strip())
        for block in text.split("\n\n")
        if block.strip()
    ]


# --- the footer's reason, one sentence per kind of email (`docs/EMAILS.md`) ----------------

SECURITY_REASON: Final = f"You got this because someone used this email address on {PRODUCT}."
OPERATOR_REASON: Final = f"You got this because you are an administrator of {PRODUCT}."


def account_reason(business: str) -> str:
    """Account notices go to the owners and the billing address, so the sentence is true of
    both."""
    return f"You got this because you own {business} on {PRODUCT} or handle its billing."


def billing_reason(business: str) -> str:
    return f"You got this because you are the billing contact for {business} on {PRODUCT}."


def alerts_reason(business: str) -> str:
    return f"You got this because this address receives alerts for {business}."


# --- sign-in and account mail --------------------------------------------------------------

_OTP_MINUTES: Final = int(OTP_LIFETIME.total_seconds() // 60)
_OTP_EXPIRY: Final = f"It expires in {_OTP_MINUTES} minutes and works once."


@dataclass(frozen=True, slots=True)
class _CodeCopy:
    heading: str
    #: What to do with the code, one sentence.
    lead: str
    #: What an unexpected code means for this purpose, and what to do about it.
    unexpected: str


_CODE_COPY: Final[dict[str, _CodeCopy]] = {
    "otp_login_challenge": _CodeCopy(
        heading="Your sign-in code",
        lead="Enter this code to finish signing in.",
        # This code is only sent after a correct password (`authn/models.OTP_PURPOSES`).
        unexpected=(
            "Didn't ask for this? It is sent only after your password was entered correctly, "
            "so someone may know your password. Do not share this code, and change your "
            "password."
        ),
    ),
    "otp_step_up": _CodeCopy(
        heading="Confirm it's you",
        lead="Enter this code to confirm the change you asked for.",
        unexpected=(
            "Didn't ask for this? It is sent only from a signed-in session, so someone may be "
            "using your account. Do not share this code, and change your password."
        ),
    ),
    "otp_email_verify": _CodeCopy(
        heading="Confirm your email address",
        lead=f"Enter this code in {PRODUCT} to confirm this address is yours.",
        unexpected=(
            "Didn't ask for this? You can ignore this email. Nothing changes without the code."
        ),
    ),
    "otp_signup": _CodeCopy(
        heading="Finish creating your account",
        lead=f"Enter this code to finish creating your {PRODUCT} account.",
        unexpected=(
            "Didn't ask for this? You can ignore this email. No account is created without "
            "the code."
        ),
    ),
    "otp_email_change": _CodeCopy(
        heading="Confirm your new email address",
        lead=f"Enter this code in {PRODUCT} to sign in with this address from now on.",
        unexpected=(
            "Didn't ask for this? You can ignore this email. Nothing changes without the code."
        ),
    ),
}

#: Subject lines, keyed by the `kind` `authn/service._enqueue_auth_email` sends. A closed
#: mapping rather than a formatted string, so an unknown kind is a loud failure rather
#: than an email with a blank subject. An invitation that knows its business names it
#: (`_invitation`); this is the subject of one that does not.
SUBJECTS: dict[str, str] = {
    "password_reset": f"Reset your {PRODUCT} password",
    "otp_email_verify": "Confirm your email address",
    "otp_login_challenge": f"Your {PRODUCT} sign-in code",
    "otp_step_up": "Confirm it's you",
    "invite_password": f"You have been invited to {PRODUCT}",
    "admin_bootstrap": f"Set up your {PRODUCT} administrator account",
    "otp_signup": f"Your {PRODUCT} sign-up code",
    "signup_existing_account": f"You already have a {PRODUCT} account",
    "password_changed": f"Your {PRODUCT} password was changed",
    "google_linked": f"Google sign-in was added to your {PRODUCT} account",
    "otp_email_change": "Confirm your new email address",
    "email_change_taken": f"You already have a {PRODUCT} account",
    "email_change_asked": f"Someone asked to change the email of your {PRODUCT} account",
    "email_changed": f"The email of your {PRODUCT} account was changed",
}

#: The kinds that carry neither a code nor a link that signs anybody in.
WITHOUT_SECRET: Final = frozenset(
    {
        "password_changed",
        "google_linked",
        "email_change_taken",
        "email_change_asked",
        "email_changed",
    }
)

#: The longest name an invitation prints. Both names are typed by people we have not
#: checked, and the mail goes to an address they chose.
_NAME_MAX: Final = 60


#: A mail client turns these into a link wherever they stand.
_LINKABLE: Final = re.compile(r"://|@|\b[\w-]+\.[a-z]{2,}", re.ASCII)
#: "SHOP.COM" and an address in Indian letters become links too, and look like "Dr.Rao" and
#: "K.Ramesh", so a name is given the space that keeps it a name.
_DOTTED: Final = re.compile(r"(?<=\S)\.(?=[^\W\d_][^\s.])")


def _name(value: str | None) -> str:
    """A name as the mail may print it. One that reads as an address is left out, and the mail
    falls back to its general wording: an invitation is sent from our domain to anybody the
    inviter chooses, so a link in a name would be theirs under our signature."""
    line = " ".join((value or "").split())
    if _LINKABLE.search(line):
        return ""
    line = _DOTTED.sub(". ", line)
    return line if len(line) <= _NAME_MAX else line[: _NAME_MAX - 1].rstrip() + "…"


def _in_words(life: timedelta) -> str:
    """How long a mailed link works, as a sentence says it: "one hour"."""
    hours = int(life.total_seconds() // 3600)
    return "one hour" if hours == 1 else f"{hours} hours"


_RESET_LIFE: Final = _in_words(TOKEN_LIFETIMES["password_reset"])
_SETUP_LIFE: Final = _in_words(TOKEN_LIFETIMES["admin_bootstrap"])


def _invitation(*, url: str, business: str, inviter: str) -> Email:
    if business and inviter:
        subject = f"{inviter} invited you to {business} on {PRODUCT}"
        lead = f"{inviter} invited you to their team. Set a password to get started."
    elif business:
        subject = f"You have been invited to {business} on {PRODUCT}"
        lead = f"You have been invited to the {business} account. Set a password to get started."
    else:
        subject = SUBJECTS["invite_password"]
        lead = "You have been invited to join a team. Set a password to get started."
    life = _in_words(INVITE_TTL)
    return product_email(
        subject=subject,
        preheader=f"Set your password to join. The link expires in {life}.",
        heading=f"Join {business or 'your team'} on {PRODUCT}",
        lines=[lead],
        cta="Accept the invitation",
        url=url,
        note=(
            f"The link works once and expires in {life}. If you were not expecting this, you "
            "can ignore this email. Nothing happens until the link is opened."
        ),
        reason=f"You got this because someone invited this email address to {PRODUCT}.",
    )


def render(
    kind: str, realm: str, secret: str, *, business: str | None = None, inviter: str | None = None
) -> Email:
    """A sign-in or account mail. `secret` is a token for the link kinds and a code for the
    rest; `business` and `inviter` are the names an invitation carries."""
    subject = SUBJECTS.get(kind)
    if subject is None:
        raise ValueError(f"no subject line for auth email kind {kind!r}")

    if kind == "password_reset":
        return product_email(
            subject=subject,
            preheader=f"Choose a new password. The link expires in {_RESET_LIFE}.",
            heading="Reset your password",
            lines=["Choose a new password with the button below."],
            cta="Choose a new password",
            url=console_links.password_reset_link(realm, secret),
            note=(
                f"The link works once and expires in {_RESET_LIFE}. If you "
                "didn't ask for this, you can ignore this email. Your password has not changed."
            ),
            reason=SECURITY_REASON,
        )

    if kind == "invite_password":
        return _invitation(
            url=console_links.accept_invitation_link(secret),
            business=_name(business),
            inviter=_name(inviter),
        )

    if kind == "signup_existing_account":
        return product_email(
            subject=subject,
            preheader="Someone tried to create an account with this address.",
            heading="You already have an account",
            lines=[
                "Someone tried to sign up with this address. Nothing new was created.",
                "Sign in as usual, or choose a new password if you have forgotten it.",
            ],
            cta="Choose a new password",
            url=console_links.password_reset_link(realm, secret),
            note=(
                f"The link works once and expires in {_RESET_LIFE}. If this "
                "wasn't you, you can ignore this email. Your account and password have not changed."
            ),
            reason=SECURITY_REASON,
        )

    if kind == "password_changed":
        return product_email(
            subject=subject,
            preheader="If this was you, there is nothing to do.",
            heading="Your password was changed",
            lines=[
                f"The password for your {PRODUCT} account was changed. Every other device was "
                "signed out.",
                "If this was you, there is nothing to do.",
            ],
            cta="Choose a new password",
            url=console_links.forgot_password_link(realm),
            note=(
                "If this wasn't you, choose a new password straight away and reply to this email."
            ),
            reason=SECURITY_REASON,
        )

    if kind == "google_linked":
        return product_email(
            subject=subject,
            preheader="If this was you, there is nothing to do.",
            heading="Google can now sign you in",
            lines=[
                f"Someone opened your {PRODUCT} account with the Google account for this email "
                "address. That Google account can sign in to it from now on.",
                "If this was you, there is nothing to do.",
            ],
            note=(
                "If this wasn't you, change the password of that Google account first, then reply "
                "to this email."
            ),
            reason=SECURITY_REASON,
        )

    if kind == "email_change_asked":
        return product_email(
            subject=subject,
            preheader="If this was you, there is nothing to do.",
            heading="Your sign-in email is about to change",
            lines=[
                f"Someone who knows your {PRODUCT} password asked to move your login from this "
                "address to another one.",
                "If this was you, there is nothing to do.",
            ],
            cta="Choose a new password",
            url=console_links.forgot_password_link(realm),
            note=(
                "If this wasn't you, choose a new password now. That signs everybody out, and "
                "your email stays as it is."
            ),
            reason=SECURITY_REASON,
        )

    if kind == "email_changed":
        return product_email(
            subject=subject,
            preheader="If this was you, there is nothing to do.",
            heading="Your sign-in email was changed",
            lines=[
                f"Your {PRODUCT} account now uses another email address. This one no longer signs "
                "in to it, and every other device was signed out.",
                "If this was you, there is nothing to do.",
            ],
            note="If this wasn't you, reply to this email straight away.",
            reason=SECURITY_REASON,
        )

    if kind == "email_change_taken":
        return product_email(
            subject=subject,
            preheader="Someone wanted to use this address for another login.",
            heading="You already have an account",
            lines=[
                "Someone asked to use this address for another login. Nothing was changed, "
                "because this address has an account already.",
                "If this was you, sign in with this address, or use a different one.",
            ],
            note="If this wasn't you, you can ignore this email.",
            reason=SECURITY_REASON,
        )

    if kind == "admin_bootstrap":
        return product_email(
            subject=subject,
            preheader="Set your password to finish setting up your administrator account.",
            heading="Set up your administrator account",
            lines=[f"You have an administrator account on {PRODUCT}. Set a password to finish."],
            cta="Set your password",
            url=console_links.admin_bootstrap_link(secret),
            note=(
                f"The link works once and expires in {_SETUP_LIFE}. If it "
                "expires, ask whoever gave you the account to send another."
            ),
            reason=(
                "You got this because an administrator account was created for this email address."
            ),
        )

    copy = _CODE_COPY[kind]
    return product_email(
        subject=subject,
        preheader=f"{secret} is your code. {_OTP_EXPIRY}",
        heading=copy.heading,
        lines=[copy.lead],
        code=(secret, _OTP_EXPIRY),
        note=copy.unexpected,
        reason=SECURITY_REASON,
    )


__all__ = [
    "OPERATOR_REASON",
    "PRODUCT_EMAIL_MAX_LINES",
    "SECURITY_REASON",
    "SUBJECTS",
    "WITHOUT_SECRET",
    "Email",
    "account_reason",
    "alerts_reason",
    "billing_reason",
    "product_email",
    "render",
]
