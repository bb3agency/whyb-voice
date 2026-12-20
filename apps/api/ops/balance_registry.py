"""Every outside service we pay for (D-1168). `outside_services.json` beside this is the list, and
a new service is one entry in it; what reads or estimates one is looked up by its key
(`balance_reading`)."""

from __future__ import annotations

import json
from decimal import Decimal
from functools import cache
from importlib import resources
from typing import Final, Literal

from pydantic import BaseModel, ConfigDict, Field
from whyb_shared.config import Settings

Kind = Literal["money", "allowance", "date"]
#: `told`: the company sent us word of it (`service_told`).
KnownBy = Literal["read", "told", "estimate", "typed", "nothing"]
EntryKind = Literal["balance", "top_up", "allowance", "date"]


class _BySetting(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    setting: str


class Setup(BaseModel):
    """What the founder does once, so that we can know more than nothing."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    steps: tuple[str, ...]
    #: The credential the steps end in; None where they end in something typed here.
    credential: str | None = None
    #: The receiver whose address is given to the company (`webhook_status.HOOKS`).
    hook: str | None = None


class Service(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    key: str = Field(pattern=r"^[a-z_]+$")
    name: str
    kind: Kind
    #: In use once this setting is saved, always, or once somebody typed something about it.
    in_use: _BySetting | Literal["always", "once_typed"]
    #: The engines whose calls cannot go on without it.
    needed_by: tuple[str, ...] = ()
    #: What stops when it runs out, for an operator.
    stops: str
    #: How we can know without anybody typing; `typed` still works beside it.
    known_by: Literal["read", "estimate"] | None = None
    can_type: tuple[EntryKind, ...]
    #: What a date typed here is the date of.
    type_what: str | None = None
    unit: str | None = None
    #: Tax their prices leave out and their credit pays. Gemini's 18%: the balance of 20 Dec 2026
    #: is November's less December's spend times 1.18 (77.27 - 75.87 * 1.18 = -12.26).
    tax_pct: Decimal = Decimal(0)
    #: Its watch raises an alarm of its own already, so none is raised here.
    own_alarm: bool = False
    setup: Setup | None = None
    pay_url: str | None
    pay_label: str | None

    def set_up(self, cfg: Settings, *, typed: bool) -> bool:
        if self.in_use == "always":
            return True
        if self.in_use == "once_typed":
            return typed
        return bool(str(getattr(cfg, self.in_use.setting) or "").strip())


#: The two that carry the warnings themselves, for whoever sends them.
EMAIL_SERVICE: Final = "resend"
WHATSAPP_SERVICE: Final = "whatsapp"


@cache
def services() -> dict[str, Service]:
    raw = resources.files(__package__).joinpath("outside_services.json").read_text("utf-8")
    return {row["key"]: Service.model_validate(row) for row in json.loads(raw)}


def needed_for_calls(engine: str) -> frozenset[str]:
    """What a call on `engine` cannot go on without. A voice with a stand-in is not among them."""
    return frozenset(key for key, service in services().items() if engine in service.needed_by)


__all__ = [
    "EMAIL_SERVICE",
    "WHATSAPP_SERVICE",
    "EntryKind",
    "Kind",
    "KnownBy",
    "Service",
    "Setup",
    "needed_for_calls",
    "services",
]
