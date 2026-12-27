"""Where to go on in Plivo's list of calls or of recordings.

Plivo is moving `GET /Call/` and `GET /Recording/` from `offset` to a cursor, account by account:
in the last of its three forms a sent `offset` is IGNORED and the first page comes back under a 200,
so a walk that counts for itself reads the newest 20 rows over and over and never the rest.
`meta.next` names the next page in all three, which is why it is followed, and `meta.total_count` is
no longer in these answers (plivo-python 4.63.0, 23 Sep 2026: `plivo/base.py::_next_page_params` and
`tests/resources/test_pagination.py`, read at 3a60d67 on 27 Dec 2026). Plivo's other lists keep
`offset`.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final
from urllib.parse import parse_qs, urlsplit

from apps.api.engine.vendor_http import unreadable_answer

#: Plivo answers at most 20 rows a page ("limit ... Max: 20").
PAGE: Final = 20


@dataclass(frozen=True, slots=True)
class ListPlace:
    """The page to ask for. `read` counts the rows before it; `cursor` is Plivo's own mark."""

    read: int = 0
    cursor: str | None = None

    def params(self) -> dict[str, Any]:
        """Never both: an `offset` sent beside a cursor wins, and pins the walk to one page."""
        if self.cursor is not None:
            return {"limit": PAGE, "cursor": self.cursor}
        return {"limit": PAGE, "offset": self.read}

    def after(self, answered: Mapping[str, Any], rows: int) -> ListPlace | None:
        """The page after this one, which held `rows`; None when this was the last."""
        if not rows:
            return None
        read = self.read + rows
        meta = answered.get("meta")
        meta = meta if isinstance(meta, Mapping) else {}
        if "next" in meta:
            if not meta["next"]:
                return None
            marked = parse_qs(urlsplit(str(meta["next"])).query).get("cursor")
            if marked and marked[0] != self.cursor:
                return ListPlace(read, marked[0])
        if self.cursor is not None:
            # "No more calls" ends a comparison and lets a lost dial be rung again, so it is only
            # ever Plivo's own empty `next`.
            raise unreadable_answer("a page that does not say what follows it")
        total = meta.get("total_count")
        if rows < PAGE or (isinstance(total, int) and read >= total):
            return None
        return ListPlace(read)


__all__ = ["PAGE", "ListPlace"]
