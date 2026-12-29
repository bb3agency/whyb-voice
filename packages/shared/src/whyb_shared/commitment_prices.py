"""The list of prices suggested for a committed monthly amount (D-1326), as an operator types it:
"100000 = 3.75 / 5.25, 200000 = 3.50 / 5.00". Read here so that the setting is checked as it is
saved and the offer form reads the same thing."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation

#: (from this amount a month, a Clear minute, a Studio minute).
PriceStep = tuple[Decimal, Decimal, Decimal]


def parse(value: str) -> tuple[PriceStep, ...]:
    """Smallest amount first. Raises `ValueError`, in words an operator can act on."""
    steps: list[PriceStep] = []
    for part in filter(None, (each.strip() for each in value.split(","))):
        amount, _, prices = part.partition("=")
        clear, _, studio = prices.partition("/")
        try:
            step = (Decimal(amount.strip()), Decimal(clear.strip()), Decimal(studio.strip()))
        except InvalidOperation:
            raise ValueError(f"write {part!r} as amount = Clear / Studio") from None
        if not (step[0] > 0 and 0 < step[1] <= step[2]):
            raise ValueError(f"{part!r}: each figure is above zero, and Studio is not below Clear")
        steps.append(step)
    return tuple(sorted(steps))


__all__ = ["PriceStep", "parse"]
