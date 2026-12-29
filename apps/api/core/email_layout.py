"""The building blocks every HTML email is assembled from, in ONE place.

Two composers use them: `apps/workers/email_render` (every email a client, a teammate or an
operator receives as a person) and `apps/api/core/alert_email` (operator alarms). The alarm composer has
to live under `apps/api/core` because `apps/voice-runtime` raises alarms and may not import
`apps.workers` (`tests/voice_runtime_import_surface_test.py`), so the frame lives here
rather than in the workers package and both composers import it. Two copies of the frame
would be two looks for one brand.

THE LOOK (D-1312) is the site's: its pale ground, a white card in the shape of the logo's bubble,
round deep-green buttons, and over the card a strip (`LOOKS`). A strip stands on the light its page
has on the site; an email about trouble, about a person's sign-in having changed, or to our own team
stands on one quiet colour.

**THE HTML IS DELIBERATELY OLD-FASHIONED.** Tables, inline styles, no flexbox, no grid. Outlook
renders with Word's engine, and a client may drop a `<style>` block whole, so the one there is holds
only what makes a phone's column roomier (`_PHONE`): without it the mail is the same mail.

**DARK MODE IS TOLERATED, NOT DESIGNED.** The product is light-only (D-471), so the mail
declares `color-scheme: light`, which Apple Mail honours. Gmail's apps and Outlook ignore
that and invert on their own, so every coloured surface here carries BOTH the `bgcolor`
attribute and an inline `background-color` (Outlook inverts the attribute, Gmail the
style; one without the other inverts half a card), text always sits on a surface that
declares its own colour rather than on a transparent one, and no meaning is carried by
colour alone: a badge says its state in words, and a strip says nothing the words do not.

Every value interpolated into markup goes through `html.escape` inside these helpers, so
a caller passes plain strings and cannot forget.
"""

# ruff: noqa: E501 — THE LINE LIMIT IS OFF FOR THIS FILE, AND ONLY FOR THIS FILE.
#
# Every long line here is an HTML attribute list. An email `style=""` is unavoidably long
# because there is no stylesheet to move it into, and wrapping one puts newlines inside an
# attribute value, which Outlook's Word engine has been observed to render as whitespace.

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from html import escape
from types import MappingProxyType
from typing import Final, Literal

from apps.api.core import brand

Tone = Literal["brand", "danger", "warn", "neutral"]

#: (text, background) per tone, all from `brand`, so the badge and callout colours
#: are the console's own `--danger*` / `--warn*` tokens.
_TONES: dict[Tone, tuple[str, str]] = {
    "brand": (brand.SUCCESS, brand.BRAND_SOFT),
    "danger": (brand.DANGER, brand.DANGER_SOFT),
    "warn": (brand.WARN, brand.WARN_SOFT),
    "neutral": (brand.TEXT_MUTED, brand.WELL),
}

LookName = Literal[
    "sign_in",
    "invite",
    "security",
    "paid",
    "gift",
    "statement",
    "lead",
    "alerts",
    "verified",
    "back_on",
    "trial",
    "campaign",
    "report",
    "questions",
    "number",
    "stopped",
    "closed",
    "low",
    "soon",
    "check",
    "maintenance",
    "agreement",
    "complaint",
    "trouble",
    "campaign_off",
    "team_paid",
    "team_client",
    "team_ask",
    "team_gift",
    "team_dispute",
    "team_fine",
    "team_warn",
    "alarm",
    "alarm_over",
]


@dataclass(frozen=True, slots=True)
class Look:
    """The strip over one kind of email: a light by its name in the site's `LIGHTS`, or a quiet
    tone (`danger`, `warn`, `plain`, `good`), and a lucide icon."""

    ground: str
    icon: str


#: `apps/web/scripts/email-pictures.mjs` reads these lines and draws each strip; run it after a
#: change. `tests/email_looks_test.py` holds the files to this list.
LOOKS: Final[Mapping[LookName, Look]] = MappingProxyType(
    {
        # A person and their sign-in: the light of the sign-in page.
        "sign_in": Look("sea", "key-round"),
        "invite": Look("sea", "user-round-plus"),
        "security": Look("plain", "lock-keyhole"),
        # Money that arrived.
        "paid": Look("green", "check"),
        "gift": Look("green", "gift"),
        "statement": Look("green", "file-text"),
        # Leads, campaigns, reports, agents and numbers, each on its page's own light.
        "lead": Look("festival", "user-round"),
        "alerts": Look("festival", "bell"),
        "verified": Look("garden", "shield-check"),
        "back_on": Look("garden", "phone-call"),
        "trial": Look("sunrise", "sparkles"),
        "campaign": Look("rose", "megaphone"),
        "report": Look("evening", "chart-no-axes-column"),
        "questions": Look("evening", "message-circle-question-mark"),
        "number": Look("sea", "phone"),
        # Something stopped, is about to, or waits for the reader: no light.
        "stopped": Look("danger", "phone-off"),
        "closed": Look("plain", "archive"),
        "low": Look("warn", "wallet"),
        "soon": Look("warn", "clock"),
        "check": Look("warn", "shield-alert"),
        "maintenance": Look("warn", "wrench"),
        "agreement": Look("plain", "file-pen-line"),
        "complaint": Look("warn", "message-square-warning"),
        "trouble": Look("warn", "triangle-alert"),
        "campaign_off": Look("plain", "megaphone-off"),
        # Our own team.
        "team_paid": Look("plain", "indian-rupee"),
        "team_client": Look("plain", "store"),
        "team_ask": Look("plain", "message-circle"),
        "team_gift": Look("plain", "gift"),
        "team_dispute": Look("plain", "scale"),
        "team_fine": Look("good", "check"),
        "team_warn": Look("warn", "server-crash"),
        "alarm": Look("danger", "triangle-alert"),
        "alarm_over": Look("good", "check"),
    }
)

#: What stands where a strip's picture is blocked or still loading. A light has its own middle colour.
_GROUNDS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "danger": brand.DANGER_SOFT,
        "warn": brand.WARN_SOFT,
        "plain": brand.WELL,
        "good": brand.BRAND_SOFT,
    }
)


def look_url(name: LookName) -> str:
    kind = "png" if LOOKS[name].ground in _GROUNDS else "jpg"
    return f"{brand.EMAIL_PICTURES_URL}/{name}.{kind}"


#: The card's four corners: the logo's bubble.
_CARD_CORNERS: Final = "28px 28px 8px 28px"

#: Room on a narrow phone. Every size has its ordinary value inline.
_PHONE: Final = (
    "@media (max-width:520px){"
    ".o{padding:18px 10px 28px!important}"
    ".c{padding:24px 20px 26px!important}"
    ".h{font-size:25px!important;line-height:31px!important}"
    ".b,.ba{width:100%!important}"
    ".ba{display:block!important;box-sizing:border-box!important}"
    ".k{width:104px!important}"
    ".t{padding:12px 8px!important}"
    ".n{font-size:21px!important;line-height:26px!important}"
    "}"
)


#: A word too long for a phone (an email address, a name typed as one word) breaks inside itself
#: rather than making the whole mail wider than the screen. Both spellings: a mail app may know one.
_BREAKS: Final = "word-break:break-word;overflow-wrap:anywhere;"


def _font(size: int, line: int, color: str, weight: int = 400) -> str:
    return f"font-family:{brand.FONT_STACK};font-size:{size}px;line-height:{line}px;font-weight:{weight};color:{color};"


def _table(rows: str, *, style: str = "") -> str:
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="{style}">{rows}</table>'


def shell(
    *,
    look: LookName,
    preheader: str,
    body: str,
    footer: Sequence[str] = (),
    footer_html: str | None = None,
) -> str:
    """The frame every HTML mail sits in: the logo, one card under its strip, a footer.

    The PREHEADER is the hidden line an inbox shows beside the subject. Left out, clients
    scrape the first visible text. It is hidden with the four properties that work
    together across clients; any one of them alone is defeated somewhere.

    `footer` is plain text, one paragraph per entry; `footer_html` is the product footer
    (`product_footer`) in its place.
    """
    footer_html = footer_html or "".join(_footer_line(escape(line)) for line in footer)
    strip = LOOKS[look]
    height = 96 if strip.ground in _GROUNDS else 112
    ground = _GROUNDS.get(strip.ground, brand.BRAND_SOFT)
    # Width and height attributes as well as style: Outlook's Word engine ignores CSS sizing on
    # images, and an unsized one renders at its file's full pixel width. The alt text is the
    # product name, so a client that blocks images still says who wrote.
    logo = f'<img src="{escape(brand.LOGO_URL, quote=True)}" width="150" height="28" alt="{escape(brand.PRODUCT, quote=True)}" style="display:block;border:0;outline:none;text-decoration:none;width:150px;height:28px;{_font(19, 28, brand.TEXT, 600)}">'
    # The gradient of one colour is for an app that darkens the mail: it is reported to leave a
    # background picture alone where it repaints a background colour, and the logo's letters are
    # black. A rim round the letters would do the same and is refused: it shows (founder, 28 Dec 2026).
    masthead = f'<td bgcolor="{brand.APP}" style="background-color:{brand.APP};background-image:linear-gradient({brand.APP},{brand.APP});border-radius:12px;padding:8px 8px 14px 6px;">{logo}</td>'
    picture = f'<img src="{escape(look_url(look), quote=True)}" width="600" height="{height}" alt="" style="display:block;border:0;width:100%;height:auto;border-radius:27px 27px 0 0;">'
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>{escape(brand.PRODUCT)}</title>
<style>{_PHONE}</style>
</head>
<body style="margin:0;padding:0;background-color:{brand.APP};">
<div style="display:none;font-size:1px;color:{brand.APP};line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">{escape(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{brand.APP}" style="background-color:{brand.APP};">
<tr><td align="center" class="o" style="padding:20px 16px 40px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">

<tr>{masthead}</tr>

<tr><td bgcolor="{brand.SURFACE}" style="background-color:{brand.SURFACE};border:1px solid {brand.LINE};border-radius:{_CARD_CORNERS};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td bgcolor="{ground}" style="background-color:{ground};border-radius:27px 27px 0 0;font-size:0;line-height:0;">{picture}</td></tr>
<tr><td class="c" style="padding:28px 34px 34px;{_BREAKS}">
{body}
</td></tr>
</table>
</td></tr>

<tr><td style="padding:20px 8px 0;{_BREAKS}">
{footer_html}
</td></tr>

</table>
</td></tr>
</table>
</body>
</html>"""


def _footer_line(markup: str) -> str:
    return f'<p style="margin:0 0 4px 0;{_font(13, 19, brand.TEXT_FAINT)}">{markup}</p>'


def product_footer(*, reason: str, links: Sequence[tuple[str, str]] = ()) -> str:
    """The quiet footer: the ways on, why the mail came, and who sent it.

    The company is named exactly as the legal pages name it (`brand.LEGAL_ENTITY_NAME`,
    `brand.REGISTERED_ADDRESS`).
    """
    ways = " &nbsp;·&nbsp; ".join(
        f'<a href="{escape(url, quote=True)}" style="color:{brand.BRAND_STRONG};font-weight:600;text-decoration:none;">{escape(label)}</a>'
        for label, url in links
    )
    return (
        (
            f'<p style="margin:0 0 10px 0;{_font(14, 20, brand.TEXT_FAINT)}">{ways}</p>'
            if ways
            else ""
        )
        + _footer_line(escape(reason))
        + _footer_line(f"{escape(brand.LEGAL_ENTITY_NAME)} · {escape(brand.REGISTERED_ADDRESS)}")
    )


def heading(text: str) -> str:
    return f'<h1 class="h" style="margin:0 0 10px 0;{_font(28, 34, brand.TEXT, 600)}letter-spacing:-0.6px;">{escape(text)}</h1>'


def section_label(text: str) -> str:
    """A small heading above a group: the second level of the hierarchy, under the h1."""
    return f'<h2 style="margin:24px 0 6px 0;{_font(15, 21, brand.TEXT, 600)}">{escape(text)}</h2>'


#: A line may break after a hyphen, and would leave a debt's minus sign behind.
_DEBT: Final = re.compile(r"-₹[\d,.]*\d")


def paragraph(text: str, *, color: str | None = None, size: int = 16, margin: int = 12) -> str:
    said = _DEBT.sub(
        lambda m: f'<span style="white-space:nowrap;">{m.group()}</span>', escape(text)
    )
    return paragraph_html(said, color=color, size=size, margin=margin)


def paragraph_html(
    markup: str, *, color: str | None = None, size: int = 16, margin: int = 12
) -> str:
    """`paragraph` for markup the caller has ALREADY escaped (see `inline_markdown`)."""
    return f'<p style="margin:0 0 {margin}px 0;{_font(size, size + 9 if size > 14 else size + 7, color or brand.TEXT_MUTED)}">{markup}</p>'


def badge(text: str, *, tone: Tone) -> str:
    """A state pill. Inline-block inside a table cell so Outlook keeps its padding."""
    fg, bg = _TONES[tone]
    return (
        f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-table;margin:0 6px 12px 0;">'
        f'<tr><td bgcolor="{bg}" style="background-color:{bg};border-radius:999px;padding:4px 12px;{_font(13, 18, fg, 600)}">{escape(text)}</td></tr></table>'
    )


#: The longest amount that leaves room for its word beside it on a 320px phone, "₹18,000".
_FIGURE_WITH_WORD: Final = 8


def figure(value: str, *, word: str | None = None) -> str:
    """The one number the email is about, large, with a word for what became of it. A long amount is
    set smaller with its word under it, or it would be wider than a phone."""
    fg, bg = _TONES["brand"]
    long = len(value) > _FIGURE_WITH_WORD
    room = "4px 0 6px 0" if long else "0 0 0 14px"
    said = (
        f'<td valign="middle" style="padding:{room};"><span style="display:inline-block;background-color:{bg};border-radius:999px;padding:4px 12px;{_font(13, 18, fg, 600)}">{escape(word)}</span></td>'
        if word
        else ""
    )
    if said and long:
        said = f"</tr><tr>{said}"
    size = _font(34, 42, brand.TEXT, 600) if long else _font(46, 54, brand.TEXT, 600)
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:2px 0 8px 0;"><tr>'
        f'<td valign="middle" style="{size}letter-spacing:-1.4px;white-space:nowrap;">{escape(value)}</td>{said}</tr></table>'
    )


def tiles(items: Sequence[tuple[str, str]]) -> str:
    """Up to three numbers side by side, each over its own word."""
    # Cells of one row, not a table each: a row's cells share a height, so a word that takes two
    # lines does not leave its neighbours shorter.
    # The gaps take their share first: widths adding up to 100% would squeeze them shut.
    width = (100 - 3 * (len(items) - 1)) // len(items)
    gap = '<td width="3%" style="font-size:0;line-height:0;">&nbsp;</td>'
    cells = gap.join(
        f'<td valign="top" class="t" width="{width}%" bgcolor="{brand.APP}" style="background-color:{brand.APP};border-radius:18px;padding:14px;">'
        f'<div class="n" style="{_font(28, 32, brand.TEXT, 600)}letter-spacing:-0.6px;white-space:nowrap;">{escape(number)}</div>'
        f'<div style="{_font(13, 18, brand.TEXT_MUTED)}">{escape(word)}</div></td>'
        for number, word in items
    )
    return _table(f"<tr>{cells}</tr>", style="margin:18px 0 0 0;")


#: Stands where a caller's name goes when the call did not give one.
NO_NAME: Final = "Name not captured"


_MASKED_TAIL: Final = re.compile(r"••(\d{2})\]")


def hidden_number(masked: str) -> str:
    """A number `redact` has already hidden, in a reader's words: "number ending 21"."""
    tail = _MASKED_TAIL.search(masked)
    return f"number ending {tail[1]}" if tail else "number hidden"


def person(name: str, under: str) -> str:
    """Who the email is about: their first letters, their name, and one line."""
    letters = (
        "?"
        if name == NO_NAME
        else "".join(word[0] for word in name.split()[:2] if word[0].isalpha()).upper()
    )
    return _table(
        f'<tr><td width="54" valign="middle"><div style="width:44px;height:44px;border-radius:22px;background-color:{brand.BRAND_SOFT};text-align:center;{_font(16, 44, brand.SUCCESS, 600)}">{escape(letters) or "&nbsp;"}</div></td>'
        f'<td valign="middle"><div style="{_font(18, 24, brand.TEXT, 600)}">{escape(name)}</div><div style="{_font(14, 20, brand.TEXT_MUTED)}">{escape(under)}</div></td></tr>',
        style="margin:12px 0 14px 0;",
    )


def quote(label: str, markup: str) -> str:
    """Longer words that are not ours, already escaped: a call's summary, a week's questions. A
    bubble, as what a caller said is on the site."""
    return _table(
        f'<tr><td bgcolor="{brand.BRAND_SOFT}" style="background-color:{brand.BRAND_SOFT};border-radius:20px 20px 20px 6px;padding:14px 18px;">'
        f'<h2 style="margin:0 0 2px 0;{_font(13, 19, brand.SUCCESS, 600)}">{escape(label)}</h2>'
        f'<div style="{_font(15, 23, brand.TEXT)}">{markup}</div></td></tr>',
        style="margin:18px 0 0 0;",
    )


def button(label: str, url: str) -> str:
    """A padded anchor rather than a VML "bulletproof" button.

    The VML variant renders a true rectangle in Outlook's Word engine and costs twelve
    lines of conditional comments that no test in this repository can exercise. A padded
    anchor degrades in Outlook to a slightly smaller, square button on the same green.
    """
    return f"""<table role="presentation" class="b" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 0 0;">
<tr><td align="center" bgcolor="{brand.BRAND_STRONG}" style="background-color:{brand.BRAND_STRONG};border-radius:999px;mso-padding-alt:15px 30px;">
<a href="{escape(url, quote=True)}" class="ba" style="display:inline-block;padding:15px 30px;{_font(16, 20, "#ffffff", 600)}text-decoration:none;border-radius:999px;">{escape(label)}</a>
</td></tr></table>"""


def fallback_link(url: str) -> str:
    """The URL in full, for a link that is the only way in: a person who does not trust a green
    button is right not to.

    `word-break` matters: a 200-character token URL overflows the card in several clients,
    and an overflowing link is one a person cannot read to check.
    """
    return (
        f'<p style="margin:20px 0 2px 0;{_font(14, 21, brand.TEXT_FAINT)}">Button not working? Copy this link:</p>'
        f'<p style="margin:0;{_font(13, 19, brand.TEXT_MUTED)}word-break:break-all;">{escape(url)}</p>'
    )


def callout(
    text: str | None = None,
    *,
    tone: Tone | None = None,
    markup: str | None = None,
    margin_top: int = 24,
) -> str:
    """The last words of a card: under a hairline, or on a tint for the one sentence a reader must
    not skim past (`tone`).

    Pass `text` (escaped here) or `markup` (already escaped by the caller), not both.
    """
    inner = markup if markup is not None else escape(text or "")
    if tone is None:
        cell = f'<td style="border-top:1px solid {brand.LINE};padding:16px 0 0 0;{_font(14, 21, brand.TEXT_FAINT)}">'
    else:
        bg = _TONES[tone][1]
        cell = f'<td bgcolor="{bg}" style="background-color:{bg};border-radius:18px;padding:14px 18px;{_font(14, 21, brand.TEXT)}">'
    return _table(f"<tr>{cell}{inner}</td></tr>", style=f"margin:{margin_top}px 0 0 0;")


def code_panel(code: str, *, caption: str) -> str:
    """A one-time code, large and monospaced, with its expiry directly underneath.

    `user-select:all` makes one tap select the whole code where the client honours it; the
    digits are never split by spaces or separate cells, because a pasted code with a space
    in it is refused by the input that receives it.
    """
    return _table(
        f'<tr><td align="center" bgcolor="{brand.APP}" style="background-color:{brand.APP};border-radius:20px;padding:22px 12px 18px 12px;">'
        f'<div style="font-family:{brand.FONT_MONO};font-size:38px;line-height:44px;font-weight:600;letter-spacing:9px;padding-left:9px;color:{brand.TEXT};-webkit-user-select:all;user-select:all;">{escape(code)}</div>'
        f'<div style="margin-top:6px;{_font(14, 20, brand.TEXT_MUTED)}">{escape(caption)}</div>'
        f"</td></tr>",
        style="margin:8px 0 0 0;",
    )


def divider(*, margin: int = 22) -> str:
    return _table(
        f'<tr><td style="border-top:1px solid {brand.LINE};font-size:0;line-height:0;">&nbsp;</td></tr>',
        style=f"margin:{margin}px 0;",
    )


def steps(items: Sequence[str]) -> str:
    """A numbered list of already-escaped markup, as table rows.

    Not `<ol>`: Outlook's Word engine indents list markers unpredictably and some clients
    drop the numbers, and in a list of steps the number is the content.
    """
    rows = "".join(
        f'<tr><td width="36" valign="top" style="padding:7px 0;"><div style="width:24px;height:24px;border-radius:12px;background-color:{brand.BRAND_SOFT};text-align:center;{_font(13, 24, brand.SUCCESS, 600)}">{index}.</div></td>'
        f'<td valign="top" style="padding:7px 0;{_font(15, 24, brand.TEXT)}">{item}</td></tr>'
        for index, item in enumerate(items, start=1)
    )
    return _table(rows, style="margin:8px 0 0 0;")


def facts(rows: Iterable[tuple[str, str]], *, mono_values: bool = False) -> str:
    """Label/value rows. Labels in a fixed column so the values align and can be scanned."""
    value = (
        f"font-family:{brand.FONT_MONO};font-size:13px;line-height:21px;color:{brand.TEXT};word-break:break-all;"
        if mono_values
        # An id breaks anywhere; words break between words.
        else f"{_font(15, 21, brand.TEXT, 600)}overflow-wrap:break-word;"
    )
    body = "".join(
        f'<tr><td valign="top" class="k" style="width:132px;padding:11px 12px 11px 0;{line}{_font(14, 21, brand.TEXT_FAINT)}">{escape(label)}</td>'
        f'<td valign="top" style="padding:11px 0;{line}{value}">{escape(said)}</td></tr>'
        for at, (label, said) in enumerate(rows)
        for line in ("" if at == 0 else f"border-top:1px solid {brand.LINE};",)
    )
    return _table(
        f'<tr><td bgcolor="{brand.APP}" style="background-color:{brand.APP};border-radius:18px;padding:5px 18px;">{_table(body)}</td></tr>',
        style="margin:18px 0 0 0;",
    )


def mono_block(text: str) -> str:
    """Free text an operator may need verbatim (a redacted error detail)."""
    return (
        f'<div style="margin:0 0 4px 0;padding:12px 14px;background-color:{brand.APP};'
        f"border-radius:14px;font-family:{brand.FONT_MONO};font-size:12px;line-height:18px;color:{brand.TEXT_MUTED};"
        f'white-space:pre-wrap;word-break:break-word;">{escape(text)}</div>'
    )


def inline_code(markup: str) -> str:
    """Wrap already-escaped text as inline code."""
    return (
        f'<code style="font-family:{brand.FONT_MONO};font-size:0.92em;background-color:{brand.APP};'
        f'border-radius:4px;padding:0 3px;color:{brand.TEXT};">{markup}</code>'
    )


__all__ = [
    "LOOKS",
    "Look",
    "LookName",
    "Tone",
    "badge",
    "button",
    "callout",
    "code_panel",
    "divider",
    "facts",
    "fallback_link",
    "figure",
    "heading",
    "inline_code",
    "look_url",
    "mono_block",
    "paragraph",
    "paragraph_html",
    "person",
    "product_footer",
    "quote",
    "section_label",
    "shell",
    "steps",
    "tiles",
]
