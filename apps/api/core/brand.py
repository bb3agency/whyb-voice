"""The brand, in the one form an email client can read.

`apps/web/src/app/look.css` is where these values live for every SCREEN, and no screen
hardcodes a hex. An email cannot read that file (it has no stylesheet, no cascade worth
relying on, and no build step), so the values are restated here, once, with the CSS
custom property each one mirrors named beside it. `tests/brand_tokens_test.py` reads both
files and fails if they drift, which is what keeps this from becoming the second palette.

**WHY NOT NILO.** The product's typeface is Nilo, a local font served by `next/font/local`.
Email clients do not load `@font-face` reliably (Gmail's web client strips it outright),
and fetching one would tell its host who opened the mail, so the mail uses a system stack
chosen to sit in the same place: a neutral grotesque that does not fight the wordmark.
"""

from __future__ import annotations

from typing import Final

from apps.api.core.console_links import DOMAIN as _DOMAIN

#: Mirrors `--brand` — the resting green.
BRAND: Final = "#17904f"
#: Mirrors `--brand-strong` — the primary button.
BRAND_STRONG: Final = "#00603b"
#: Mirrors `--brand-soft` — the tint behind a good word and what a caller said.
BRAND_SOFT: Final = "#def5e7"
#: Mirrors `--app` — the page behind the cards.
APP: Final = "#f3f7f4"
#: Mirrors `--surface` — the card itself.
SURFACE: Final = "#ffffff"
#: Mirrors `--surface-muted` — the grey a team email stands under.
WELL: Final = "#eaf1ec"
#: Mirrors `--line` — hairline borders.
LINE: Final = "#dfe8e2"
#: Mirrors `--success` — letters on `BRAND_SOFT`.
SUCCESS: Final = "#0b6b3f"
#: Mirrors `--text`, `--text-muted`, `--text-faint`. All three carry small text on the
#: web and are held to WCAG 1.4.3 AA against `--surface`; the same holds in mail, where
#: the card behind it is the same `SURFACE`.
TEXT: Final = "#10201a"
TEXT_MUTED: Final = "#4a5b53"
TEXT_FAINT: Final = "#5d6e66"
#: Mirror `--danger`, `--danger-soft`, `--danger-line`: the state that needs action now.
DANGER: Final = "#b3261e"
DANGER_SOFT: Final = "#ffe3e0"
DANGER_LINE: Final = "#f6bfb9"
#: Mirror `--warn`, `--warn-soft`, `--warn-line`: a caution worth reading, not an outage.
WARN: Final = "#8a5300"
WARN_SOFT: Final = "#fff0cf"
WARN_LINE: Final = "#f2d795"

#: The body stack. `-apple-system` and `BlinkMacSystemFont` resolve to SF/Segoe on the
#: two clients that render most of our mail; `Helvetica Neue` and `Arial` cover the rest
#: without reaching for a serif, which is what a bare `sans-serif` gets on some Windows
#: configurations.
FONT_STACK: Final = (
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, "
    "'Helvetica Neue', Helvetica, Arial, sans-serif"
)
#: For codes, tokens and anything a person retypes. Same reasoning as the console's
#: JetBrains Mono: the glyphs that collide (0/O, 1/l/I) must not.
FONT_MONO: Final = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"

# --- The name, the domain and the company, ONE place each (D-933, docs/REBRAND-MAP.md) ---
#
# Every email names the product and links to its hosts through these, never through a
# literal: `tests/email_brand_guard_test.py` refuses "WHYB Voice" or "whybvoice.com" written
# into an email module, so a rename is these lines and `console_links.DOMAIN`.

#: The product name, as every email prints it.
PRODUCT: Final = "WHYB Voice"
#: The name a machine matches on, such as a mailbox filter reading an alarm's subject.
SLUG: Final = "whyb"
#: The name as a voice must be given it. A text-to-speech model reads "WHYB" as one word;
#: the founder says it letter by letter (12 Dec 2026).
SPOKEN_PRODUCT: Final = "W H Y B Voice"
#: The one-line description under the name in an email footer.
TAGLINE: Final = "We Help Your Business."
#: The registrable domain, defined in `core/console_links` with the hosts under it.
DOMAIN: Final = _DOMAIN
#: What every email shows is served by the web app from `apps/web/public/brand/email/` and drawn by
#: `apps/web/scripts/email-pictures.mjs`. Absolute, because a mail client has no base URL.
EMAIL_PICTURES_URL: Final = f"https://app.{DOMAIN}/brand/email"
#: The logo, from its vector drawing (`docs/design/whyb-logo/`), on nothing: no rim and no ground of
#: its own. A PNG because Gmail shows no SVG. `email_layout.shell` keeps a light ground under it.
LOGO_URL: Final = f"{EMAIL_PICTURES_URL}/logo.png"

#: MIRROR `LEGAL_ENTITY_NAME` and `REGISTERED_ADDRESS` in
#: `apps/web/src/lib/legal/placeholders.ts`, the values the legal pages publish, so an email
#: footer and the Terms name the same supplier in the same words. `tests/brand_tokens_test.py`
#: reads both files and fails when they differ. City level only, never a street (4 Sep 2026).
LEGAL_ENTITY_NAME: Final = "WHYB Voice"
REGISTERED_ADDRESS: Final = "Guntur, Andhra Pradesh, India"

__all__ = [
    "APP",
    "BRAND",
    "BRAND_SOFT",
    "BRAND_STRONG",
    "DANGER",
    "DANGER_LINE",
    "DANGER_SOFT",
    "DOMAIN",
    "EMAIL_PICTURES_URL",
    "FONT_MONO",
    "FONT_STACK",
    "LEGAL_ENTITY_NAME",
    "LINE",
    "LOGO_URL",
    "PRODUCT",
    "REGISTERED_ADDRESS",
    "SLUG",
    "SPOKEN_PRODUCT",
    "SUCCESS",
    "SURFACE",
    "TAGLINE",
    "TEXT",
    "TEXT_FAINT",
    "TEXT_MUTED",
    "WARN",
    "WARN_LINE",
    "WARN_SOFT",
    "WELL",
]
