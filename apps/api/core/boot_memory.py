"""Keeping Python's garbage collector out of start-up, and its full runs out of live work.

Starting the api makes some 670,000 objects that live as long as the process: classes,
schemas, routes, compiled SQL. The collector walks all of them again and again while they
are being made (a sixth of the api's start, a fifth of the worker's), and once live, each
full collection walks them once more with every request standing still: 0.26 s of computing,
measured on 27 Dec 2026. `gc.freeze` moves them out of its sight (docs.python.org/3.12/
library/gc.html), so a full collection reads only what was made since.
"""

from __future__ import annotations

import gc


def imports_done() -> None:
    """The last line of a module that opened with rarer collections (`apps/api/main.py`,
    `apps/workers/settings.py`): Python 3.12's own thresholds again. Rarer rather than none,
    because with none the process kept 11 MB of what the imports threw away."""
    gc.set_threshold(700, 10, 10)


def settle_memory() -> None:
    """Once everything a process keeps is built: drop what start-up left behind and set the
    rest aside."""
    gc.collect()
    gc.freeze()


__all__ = ["imports_done", "settle_memory"]
