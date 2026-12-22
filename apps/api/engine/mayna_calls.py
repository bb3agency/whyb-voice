"""Which calls Plivo's Mayna hears (D-1173), on our own call loop only.

It has an account, a switch, accounts that may use it first, a limit of live streams and a price of
its own, as the voices of `clear_companies` have, and the account is the one Plivo's voices are on.
No call depends on it: Sarvam takes over inside the call (`voice_worker/mayna.py`), and hears it
from the start when Mayna is not to be asked.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from whyb_shared import koyal_speech, mayna_hearing

from apps.api.billing.cost_attestations import MAYNA_HEARING_SUBJECT
from apps.api.engine.clear_companies import SpeechCompany

MAYNA: Final = SpeechCompany(
    provider=mayna_hearing.PROVIDER,
    name="Mayna",
    does="hear",
    counted_as="mayna",
    keys=("plivo_speech_auth_id", "plivo_speech_auth_token"),
    enabled="mayna_hearing_enabled",
    disclosed="mayna_hearing_disclosed",
    test_accounts="mayna_hearing_test_tenant_ids",
    connection_limit="mayna_connection_limit",
    connections_spare="mayna_connections_spare",
    subject=MAYNA_HEARING_SUBJECT,
    short_code="mayna_places_short",
    stood_in_code="mayna_hearing_stood_in",
    account_prefix=koyal_speech.SUBACCOUNT_PREFIX,
)


def can_hear(spoken: Sequence[str]) -> bool:
    """Does it hear every language an agent speaks?"""
    return mayna_hearing.asked_languages(spoken) is not None


__all__ = ["MAYNA", "can_hear"]
