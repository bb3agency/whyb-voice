"""Numbers an engine's account could buy, in our terms, and how two spellings of one number are
compared."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Final

from whyb_shared.engine_scope import ENGINE_SEPARATOR, vendor_id
from whyb_shared.extraction import ascii_digits


@dataclass(frozen=True, slots=True)
class AvailableEngineNumber:
    """One number the account could buy. `vendor_monthly_inr` is OUR cost, never shown to a
    client as their price."""

    number: str
    e164: str
    city: str | None
    vendor_monthly_inr: Decimal | None


@dataclass(frozen=True, slots=True)
class AvailablePage:
    numbers: list[AvailableEngineNumber]
    next_cursor: str | None


@dataclass(frozen=True, slots=True)
class AvailableCity:
    name: str
    available: int


def digits(number: str) -> str:
    """The digits of a number, which is how two spellings of it are compared."""
    return ascii_digits(number)


# --- who rents a number, told by its handle ---------------------------------------------------
#
# A number on a carrier account of ours names the carrier in its handle: `pipecat:plivo:<number>`,
# and `bolna:plivo:<id>` on a row the engine D-1408 removed left. So what it costs, who gives it
# back and what a release must do can be read from the row, without asking anybody.

#: Carriers a stored handle can name and nothing speaks to any more (D-1409).
REMOVED_CARRIERS: Final[frozenset[str]] = frozenset({"exotel"})
HANDLE_CARRIERS: Final[frozenset[str]] = frozenset({"plivo"}) | REMOVED_CARRIERS


def renting_carrier(handle: str | None) -> str | None:
    """The carrier account of ours that rents this number, or None for a client's own."""
    head, separator, _rest = vendor_id(handle or "").partition(ENGINE_SEPARATOR)
    return head if separator and head in HANDLE_CARRIERS else None


__all__ = [
    "HANDLE_CARRIERS",
    "REMOVED_CARRIERS",
    "AvailableCity",
    "AvailableEngineNumber",
    "AvailablePage",
    "digits",
    "renting_carrier",
]
