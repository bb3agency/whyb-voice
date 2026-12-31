"""Which engine issued a handle we hold, read off the handle itself.

Our own loop's handles carry its name (`pipecat:<id>`). Bolna's carried its own (`bolna:<id>`,
D-1408) and the engine before it named nothing (D-1124): both are retired, so nothing can reach
what they issued. A handle with no name is the fake engine's in a deployment that runs the fake.

It lives in `whyb_shared` because voice-runtime matches a delivery against the handle its url
carries, and voice-runtime may not import the API's engine package (hard rule 3).
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Final, cast, get_args

from whyb_shared.config import OWN_KEY_ENGINES, SELECTABLE_ENGINES, EngineName

#: Engines whose handles carry no name of their own: the fake mints whatever a test needs.
UNNAMED_HANDLES: Final[frozenset[str]] = SELECTABLE_ENGINES - OWN_KEY_ENGINES
ENGINE_SEPARATOR: Final = ":"

#: Retired engines whose handles carry their name.
RETIRED_NAMED_ENGINES: Final[frozenset[str]] = frozenset({"bolna"})
_NAMED_ENGINES: Final = tuple(sorted(n for n in get_args(EngineName) if n not in UNNAMED_HANDLES))


def _not_begun_by(names: Iterable[str]) -> str:
    return "^(?!({}):)".format("|".join(sorted(names)))


#: The pattern (PostgreSQL's and Python's alike) of a handle no live engine's name begins: the
#: fake's where it runs, else a retired engine's (`is_retired_handle`).
UNNAMED_HANDLE_PATTERN: Final = _not_begun_by(_NAMED_ENGINES)

#: Each retired engine's own handles, by the name our records keep it under.
RETIRED_HANDLE_PATTERNS: Final[Mapping[str, str]] = {
    "thinnest": _not_begun_by({*_NAMED_ENGINES, *RETIRED_NAMED_ENGINES}),
    **{name: f"^{name}{ENGINE_SEPARATOR}" for name in RETIRED_NAMED_ENGINES},
}


def named_handle(engine: EngineName, raw: str) -> str:
    """A vendor id as we hold it on an engine whose handles say whose they are:
    `<engine>:<raw>`. The name is what tells it from a handle of a retired engine."""
    if not raw or raw.startswith(f"{engine}{ENGINE_SEPARATOR}"):
        raise ValueError("a handle is named once")
    return f"{engine}{ENGINE_SEPARATOR}{raw}"


def retired_engine_named(handle: str) -> str | None:
    """The retired engine whose name `handle` carries; None for one that names none."""
    head, separator, _rest = handle.partition(ENGINE_SEPARATOR)
    return head if separator and head in RETIRED_NAMED_ENGINES else None


def _named_engine(handle: str) -> EngineName | None:
    head, separator, _rest = handle.partition(ENGINE_SEPARATOR)
    if separator and head in get_args(EngineName) and head not in UNNAMED_HANDLES:
        return cast("EngineName", head)
    return None


def is_retired_handle(handle: str, *, selected: EngineName) -> bool:
    """True when `handle` was issued by a retired engine, which nothing can reach any more.

    THE one test of it; every other module calls this rather than reading the handle itself.

    Contract:
    * `handle` is any engine handle we stored (an agent, call, number, document or test copy).
    * `selected` is the deployment's selected engine (`Settings.engine`).
    * True when the handle carries a retired engine's name (`bolna:`), and when it carries no live
      engine's (`pipecat:`) while the selected engine is not `fake`. Under `fake` an unnamed
      handle is the fake's own, so tests keep minting bare ids.
    * A retired handle resolves to no adapter (`engine_of_handle` returns None). Whatever would
      ask a vendor about it (hang up, read the call, publish over it, release a number, delete a
      document) is skipped, and the record is left or closed in our records exactly as for an
      engine on `closed_engines`; nothing is raised at a user. Reading the row from our own
      database (calls, transcripts, copied recordings, bills, leads) is unaffected.
    """
    if retired_engine_named(handle) is not None:
        return True
    return selected != "fake" and _named_engine(handle) is None


def engine_of_handle(handle: str, *, selected: EngineName) -> EngineName | None:
    """The engine that issued `handle`, or None for a retired engine's
    (`is_retired_handle`). An unnamed handle is the fake's while the fake is selected."""
    named = _named_engine(handle)
    if named is not None:
        return named
    return None if is_retired_handle(handle, selected=selected) else "fake"


def vendor_id(handle: str) -> str:
    """The id as the vendor of a named handle spells it, a retired engine's too."""
    if _named_engine(handle) is None and retired_engine_named(handle) is None:
        return handle
    return handle.partition(ENGINE_SEPARATOR)[2]


__all__ = [
    "ENGINE_SEPARATOR",
    "RETIRED_HANDLE_PATTERNS",
    "RETIRED_NAMED_ENGINES",
    "UNNAMED_HANDLES",
    "UNNAMED_HANDLE_PATTERN",
    "engine_of_handle",
    "is_retired_handle",
    "named_handle",
    "retired_engine_named",
    "vendor_id",
]
