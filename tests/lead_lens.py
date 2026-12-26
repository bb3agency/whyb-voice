"""The Leads table's lens as a test writes it, one line of `name=value` pairs, in the shape the
three leads routes take it: `POST /v1/leads/search`, `/facets` and `/export.csv`."""

from __future__ import annotations

from urllib.parse import parse_qs


def lens(pairs: str) -> dict[str, object]:
    """`"status=hot&f=band:high&f=band:low"` as the request body. `f` repeats, the rest do not."""
    given = parse_qs(pairs.lstrip("?"), keep_blank_values=True, strict_parsing=bool(pairs))
    return {name: values if name == "f" else values[0] for name, values in given.items()}


__all__ = ["lens"]
