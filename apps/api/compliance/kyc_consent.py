"""What an owner agrees to before we ask DigiLocker who they are (D-1213).

The government's Terms of Use for requesters (2 June 2025) ask for "explicit and informed user
consent prior to accessing any document" (s.4(c)), for the purpose to be told (s.4(d)) and for
nothing to be kept beyond the transaction (s.6(b)). The words are served from here and the run
records their version, so what somebody agreed to can be read back later.

CHANGING A WORD IS A NEW VERSION. `tests/kyc_digilocker_test.py` pins each version's digest:
raise `CONSENT_VERSION` and add the new digest, never edit the old one.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    # Imported for its name only: the DigiLocker adapter in that package reads these words.
    from apps.api.compliance.kyc_providers.base import IdDocument

CONSENT_VERSION: Final = 1

#: Also what DigiLocker shows on its own consent page, which takes letters, digits, spaces and
#: underscores only (Meri Pehchaan API Specification v2.4, p.5).
CONSENT_PURPOSE: Final = "Check who is behind a business account"


@dataclass(frozen=True, slots=True)
class ConsentWords:
    id_document: IdDocument
    #: What DigiLocker sends us.
    sees: str
    #: What stays with us afterwards.
    keeps: str
    #: The sentence beside the box the owner ticks.
    agree: str


CONSENT_WORDS: Final[tuple[ConsentWords, ...]] = (
    ConsentWords(
        id_document="aadhaar",
        sees="Your name and the last 4 digits of your Aadhaar. DigiLocker may send more with "
        "them, like your date of birth, mobile number and email.",
        keeps="The result and its reference, your name, the last 4 digits and this consent. "
        "Nothing else.",
        agree="I am the owner or authorised signatory. WHYB Voice may get my name and the last "
        "4 digits of my Aadhaar from DigiLocker, only to check who is behind this account.",
    ),
    ConsentWords(
        id_document="pan",
        sees="Your name and your PAN. DigiLocker may send more with them, like your date of "
        "birth, mobile number and email.",
        keeps="The result and its reference, your name, a masked PAN like XXXXX1234X and this "
        "consent. Nothing else.",
        agree="I am the owner or authorised signatory. WHYB Voice may get my name and PAN from "
        "DigiLocker, only to check who is behind this account.",
    ),
)


def consent_digest() -> str:
    """The digest of everything the owner is shown and the purpose, for the version pin."""
    body = [CONSENT_PURPOSE, [asdict(words) for words in CONSENT_WORDS]]
    return hashlib.sha256(json.dumps(body, ensure_ascii=False).encode()).hexdigest()


__all__ = [
    "CONSENT_PURPOSE",
    "CONSENT_VERSION",
    "CONSENT_WORDS",
    "ConsentWords",
    "consent_digest",
]
