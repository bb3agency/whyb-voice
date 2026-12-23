"""How a client turns forwarding on and off, per carrier and mode: the catalogue (D-746).

Data, not screen copy: the guide, the settings screen and the admin card all read it through
`GET /v1/forwarding/codes`, and every code carries its evidence class and source (hard rule
11). Codes are templates: `{number}` is the client's WHYB Voice number in the form a phone in
India dials it (`dialled_form`), `{seconds}` the ring time.

WHAT THE STANDARD SAYS, which is why the "set it once" mode works (3GPP TS 22.082, read 11 Oct
2026 through whatthespec.net's rendering of v19.0.0, standards-body text via an unofficial
mirror; the ETSI PDF is ts_122082v180001p.pdf):

* §3.3.3: the no-reply timer is "between 5 and 30 seconds, in steps of 5 seconds"; without
  one the network's own default applies, and the standard gives no number.
* §1.6.82.2-4: while all-calls forwarding is on, the conditional forwards are quiescent;
  when it is switched off they become operative again. So a client who registers the three
  conditional forwards once never has to dial them again.
* §2.3.8 (and TS 24.628 §4.1 for VoLTE): a call the person declines is forwarded under
  "busy". No Indian carrier page confirms it, so the guide says to check it with the test.

Not verified anywhere, and therefore left to the self-test rather than stated: that a
switched-off or flight-mode phone forwards at once on Indian networks, that Wi-Fi calling
keeps a flight-mode phone reachable, and whether each carrier honours the ring time.

WHAT AIRTEL PRINTS (its own pages, read 23 Dec 2026). The four stop codes and `##002#` are
printed exactly as ours. The switch-on codes are not: one page has "21*SecondaryNumber#", with
67, 61 and 62 alike, another "Dial *21 followed by the number", so the leading `**` still rests on
the secondary guides. The no-answer code is printed with no ring time. Both the Airtel Thanks app
and the phone's own settings are given as other ways to set it, for every condition.

REPORTED ONLY: search summaries of pages that could not be opened on 23 Dec 2026, so no code's
class rests on them.

* BSNL's own page, bsnl.co.in/opencms/bsnl/BSNL/services/mobile/mobile_cf.html (it resets the
  connection), gives the same codes, with +91 before a mobile number.
* The government's release of 11 Jan 2024 (PIB 1995304) warns of callers who ask people to dial
  *401# and a number, which sends every call to them; the press says operators were told to stop
  USSD call forwarding from 15 Apr 2024. Nothing found says the standard codes are covered.

tel: links are not offered: iOS does not dial a link containing `*` or `#` ("the Phone app
does not attempt to dial", developer.apple.com PhoneLinks reference, read 11 Oct 2026), so
every code has a copy button instead.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal

EvidenceClass = Literal["carrier_own", "standards_body", "web_secondary"]

_TS_22082: Final = "https://whatthespec.net/friendlyspec/spec/22.082/19.0.0"
_TS_22030_DRAFT: Final = "https://3gpp.org/FTP/tsg_sa/WG1_Serv/TSGS1_08_Beijing/Docs/S1-000154.doc"
_VI: Final = "https://www.myvi.in/blog/how-to-activate-and-deactivate-call-forwarding-code-on-vi"
_AIRTEL: Final = "https://www.airtel.in/blog/airtel-app/call-forwarding-in-airtel/"
_AIRTEL_ROAMING: Final = "https://www.airtel.in/ir-terms/"
_JIO: Final = "https://www.jio.com/help/faq/mobile/services/hd-voice/how-can-i-activate-call-forwarding-service"
_TELECOMTALK: Final = "https://telecomtalk.info/how-to-start-and-stop-call-forwarding/493353/"
#: The oldest reading a code here rests on. Airtel's pages were read later, on 23 Dec 2026.
READ_ON: Final = "2026-10-11"


@dataclass(frozen=True, slots=True)
class Code:
    """What one page gives for one condition: the code that switches it on, the one that
    switches it off, or both. A carrier may print one of the two, and each has its own source."""

    #: `no_answer`, `busy`, `unreachable`, `all_calls`, `all_conditional`, `everything`, or
    #: `disputed` for a code whose meaning the sources disagree on.
    condition: str
    activate: str | None
    #: None when this source gives no stop code for this condition alone.
    deactivate: str | None
    evidence: EvidenceClass
    source: str


@dataclass(frozen=True, slots=True)
class CarrierGuide:
    carrier: str
    #: `codes`: dial them; `app`: the carrier publishes no codes and points to its app or the
    #: phone's settings; `ask_provider`: the line is set by its provider.
    method: Literal["codes", "app", "ask_provider"]
    codes: tuple[Code, ...]
    #: Codes other sites give that the carrier itself does not publish (shown as such).
    unconfirmed: tuple[tuple[str, tuple[Code, ...]], ...] = ()
    #: Where to set it when the carrier points to an app or settings screen.
    app_path: str | None = None
    #: One sentence for the owner, shown beside the codes: what to do when one does not work.
    note: str | None = None


#: The evidence class of a code and the page it was read on.
_Read = tuple[EvidenceClass, str]


def _gsm(
    stars: str, on: _Read, *, off: _Read | None = None, everything: _Read | None = None
) -> tuple[Code, ...]:
    """The standard GSM set. `stars` is `**` (register and activate) or the single `*` Vi
    prints on its own page. `off` and `everything` are where the stop codes were read, when
    that is not where the switch-on codes were."""
    off = off or on
    return (
        Code("no_answer", f"{stars}61*{{number}}**{{seconds}}#", None, *on),
        Code("busy", f"{stars}67*{{number}}#", None, *on),
        Code("unreachable", f"{stars}62*{{number}}#", None, *on),
        Code("all_calls", f"{stars}21*{{number}}#", None, *on),
        Code("no_answer", None, "##61#", *off),
        Code("busy", None, "##67#", *off),
        Code("unreachable", None, "##62#", *off),
        Code("all_calls", None, "##21#", *off),
        # TS 22.030 Annex B: 004 = all conditional forwards, 002 = every forward. Read in a
        # 2000 SA1 draft of that table, not the current text: standards body, draft.
        Code("all_conditional", None, "##004#", "standards_body", _TS_22030_DRAFT),
        Code("everything", None, "##002#", *(everything or off)),
    )


_GUIDES_SAY: Final[_Read] = ("web_secondary", _TELECOMTALK)


#: The ring-time clause of the no-answer code is the standard's, whatever the carrier.
RING_TIME_SOURCE: Final = (_TS_22082, "standards_body")

GUIDES: Final[dict[str, CarrierGuide]] = {
    "airtel": CarrierGuide(
        carrier="airtel",
        method="codes",
        codes=_gsm(
            "**",
            _GUIDES_SAY,
            off=("carrier_own", _AIRTEL),
            everything=("carrier_own", _AIRTEL_ROAMING),
        ),
        app_path="Airtel Thanks app, or your phone's Settings > Phone > Call forwarding",
        note=(
            "If a code does not work, change call forwarding in the Airtel Thanks app or your "
            "phone's call settings."
        ),
    ),
    "vi": CarrierGuide(
        carrier="vi",
        method="codes",
        codes=_gsm("*", ("carrier_own", _VI)),
        note=(
            "If a code does not work, change call forwarding in your phone's call settings, or ask "
            "Vi to do it."
        ),
    ),
    "bsnl": CarrierGuide(
        carrier="bsnl",
        method="codes",
        codes=_gsm("**", _GUIDES_SAY),
        note=(
            "If a code does not work, change call forwarding in your phone's call settings, or ask "
            "BSNL to do it."
        ),
    ),
    "jio": CarrierGuide(
        carrier="jio",
        method="app",
        codes=(),
        app_path=(
            "In the MyJio app: Profile > Mobile Settings > Service Settings > Call Forwarding. "
            "Or on your phone: Settings > Call > Advanced settings > Call forwarding."
        ),
        unconfirmed=(
            ("Standard codes", _gsm("**", _GUIDES_SAY)),
            (
                "Jio-style codes",
                # Sites disagree on whether *403 and *409 are no-answer or unreachable; no
                # source gives a per-condition stop code. The all-calls code they give, *401, is
                # left out: it is the one fraudsters talk people into dialling (module
                # docstring), and no Jio page read for this gives it for a mobile number.
                (
                    Code("busy", "*405*{number}", None, "web_secondary", _TELECOMTALK),
                    Code("disputed", "*403*{number}", None, "web_secondary", _TELECOMTALK),
                    Code("disputed", "*409*{number}", None, "web_secondary", _TELECOMTALK),
                    Code("everything", None, "*413", "web_secondary", _TELECOMTALK),
                ),
            ),
        ),
        note=("If you cannot find it in either place, ask Jio to set call forwarding for you."),
    ),
    "other": CarrierGuide(carrier="other", method="ask_provider", codes=()),
}

#: Landlines and office phone systems are set by whoever runs them.
PROVIDER_GUIDE: Final = CarrierGuide(
    carrier="provider",
    method="ask_provider",
    codes=(),
    note="Ask your provider to enable call divert to your WHYB Voice number.",
)

JIO_SOURCE: Final = (_JIO, "carrier_own")
AIRTEL_SOURCE: Final = (_AIRTEL, "carrier_own")


def dialled_form(e164: str) -> str:
    """The WHYB Voice number as a phone in India dials it inside a code: 0 and the ten digits.
    A mobile-series and a landline number cannot be told apart by their first digit (80 is
    both a Bengaluru area code and a mobile series), and the 0 prefix reaches both. Whether
    every network takes it inside a forwarding code is confirmed by the test (gate F-3)."""
    return f"0{e164.removeprefix('+91')}"


def render(template: str | None, *, number_e164: str, seconds: int) -> str | None:
    if template is None:
        return None
    return template.replace("{number}", dialled_form(number_e164)).replace(
        "{seconds}", str(seconds)
    )


__all__ = [
    "GUIDES",
    "PROVIDER_GUIDE",
    "READ_ON",
    "RING_TIME_SOURCE",
    "CarrierGuide",
    "Code",
    "EvidenceClass",
    "dialled_form",
    "render",
]
