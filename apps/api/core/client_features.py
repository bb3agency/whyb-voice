"""What a client meets when WHYB Voice has a feature off for every client (D-1403).

The switches are settings (`client_*` and those named in `ops/client_features`), each read where its
feature acts. Their consoles hide what is off, so this is read only by somebody whose page was open
when it was switched off, or who calls the API.
"""

from __future__ import annotations

from typing import Final

from apps.api.core.errors import ProblemError

SWITCHED_OFF: Final = "feature_switched_off"


def refuse_switched_off() -> ProblemError:
    return ProblemError.business_rule(
        SWITCHED_OFF,
        "This is switched off for now.",
        remediation="Nothing was changed. Load the page again.",
    )


__all__ = ["SWITCHED_OFF", "refuse_switched_off"]
