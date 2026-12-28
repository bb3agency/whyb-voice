"""Read a file somebody sent us in a process of its own, with a time and a memory limit.

A Word, Excel, CSV or PDF file decides how much work reading it takes: 27 KB of spreadsheet
can hold 80 million empty cells, 100 KB of PDF one page that takes minutes, and a zip entry
can hold a thousand times what it declares. Limits checked inside a parser are checked only
where somebody thought to put them, and a thread cannot be stopped. A process can, and what it
took goes with it, so the worker and the api serve everybody else meanwhile.

The child is this module run with `-m` rather than `multiprocessing`: that would import the
parent's main module (arq, uvicorn) again in every child.
"""

from __future__ import annotations

import asyncio
import contextlib
import importlib
import os
import pickle
import resource
import sys
from collections.abc import AsyncIterator
from typing import Any, Final, Literal

from apps.api.core.logging import configure_logging, get_logger

log = get_logger(__name__)

Reader = Literal["document", "pdf", "contact_sheet", "people_list"]

#: What may be run apart, by name: the child imports only the one it was asked for.
READERS: Final[dict[Reader, tuple[str, str]]] = {
    "document": ("apps.workers.document_text", "read_document"),
    "pdf": ("apps.workers.kb_read", "read_pdf"),
    "contact_sheet": ("apps.api.campaigns.contact_sheet", "sheet_as_csv"),
    "people_list": ("apps.workers.contact_lists", "read_people"),
}

#: The address space of one child, its libraries (about 400 MB of it) included. The largest
#: files we take, 32 MB of XML or a 64-megapixel picture, are read inside it, and the workers'
#: own containers hold 1 to 1.5 GB (`compose.prod.yml`).
READ_MEMORY_BYTES: Final = 1536 * 1024 * 1024

#: Starting Python and importing the reader, which a file is not to blame for.
START_ALLOWANCE_S: Final = 15.0

#: Children at once in one process. More would add their memory up past the container's.
MAX_AT_ONCE: Final = 2

_places: dict[asyncio.AbstractEventLoop, asyncio.Semaphore] = {}


class ReadStoppedError(Exception):
    """The file took more time or memory than a file may, or the reader died on it."""

    def __init__(self, why: Literal["time", "memory", "died"]) -> None:
        self.why = why
        super().__init__(why)


class NoPlaceError(Exception):
    """Every place was still taken by other files when the wait was over. Nothing was read."""


def _place() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    if loop not in _places:
        for ended in [known for known in _places if known.is_closed()]:
            del _places[ended]
        _places[loop] = asyncio.Semaphore(MAX_AT_ONCE)
    return _places[loop]


@contextlib.asynccontextmanager
async def _a_place(wait_s: float | None) -> AsyncIterator[None]:
    place = _place()
    try:
        await asyncio.wait_for(place.acquire(), wait_s)
    except TimeoutError:
        raise NoPlaceError from None
    try:
        yield
    finally:
        place.release()


async def read_apart(
    reader: Reader, *args: Any, seconds: float, wait_s: float | None = None
) -> Any:
    """`READERS[reader](*args)`, run in a child that is stopped after `seconds`.

    What the reader raises is raised here, as if it had been called. `ReadStoppedError` when
    it was stopped: the caller says it in the words its person needs. `wait_s`: the longest to
    wait for a place, for a caller a person waits on (`NoPlaceError`); a job waits its turn.
    """
    async with _a_place(wait_s):
        child = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "apps.workers.read_apart",
            reader,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            # The child finds our packages where this process did, whatever folder it runs in.
            env={**os.environ, "PYTHONPATH": os.pathsep.join(p for p in sys.path if p)},
        )
        try:
            async with asyncio.timeout(seconds + START_ALLOWANCE_S):
                answered, _ = await child.communicate(pickle.dumps(args))
        except TimeoutError:
            log.warning("file_read_stopped", extra={"reader": reader, "why": "time"})
            raise ReadStoppedError("time") from None
        finally:
            if child.returncode is None:
                with contextlib.suppress(ProcessLookupError):
                    child.kill()
                await child.wait()
    if child.returncode != 0 or not answered:
        log.warning(
            "file_read_stopped",
            extra={"reader": reader, "why": "died", "status": child.returncode},
        )
        raise ReadStoppedError("died")
    kind, value = pickle.loads(answered)
    if kind == "read":
        return value
    if kind == "memory":
        log.warning("file_read_stopped", extra={"reader": reader, "why": "memory"})
        raise ReadStoppedError("memory")
    raise _raised(*value)


def _described(exc: Exception) -> tuple[str, str, tuple[Any, ...], dict[str, Any]]:
    """An exception as its parts. Pickled whole, one whose `__init__` takes keywords (every
    refusal of ours) cannot be put together again on the other side."""
    cls = type(exc)
    return cls.__module__, cls.__qualname__, exc.args, dict(exc.__dict__)


def _raised(module: str, name: str, args: tuple[Any, ...], state: dict[str, Any]) -> Exception:
    cls = getattr(importlib.import_module(module), name)
    exc: Exception = cls.__new__(cls)
    exc.args = args
    exc.__dict__.update(state)
    return exc


def main(reader: Reader) -> None:
    """The child: one reading, its answer pickled to the pipe the parent holds."""
    resource.setrlimit(resource.RLIMIT_AS, (READ_MEMORY_BYTES, READ_MEMORY_BYTES))
    os.nice(5)
    # The limit above is more than a small container has left. If it runs out, the kernel then
    # ends this process and not the worker or the api that started it.
    with contextlib.suppress(OSError), open("/proc/self/oom_score_adj", "w") as score:
        score.write("1000")
    # The answer has the real standard output to itself; whatever else is printed, the log
    # included, goes where the parent's log does.
    pipe = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    configure_logging("INFO")
    module, name = READERS[reader]
    read = getattr(importlib.import_module(module), name)
    args = pickle.loads(sys.stdin.buffer.read())
    try:
        answer = pickle.dumps(("read", read(*args)))
    except MemoryError:
        answer = pickle.dumps(("memory", None))
    except Exception as exc:
        answer = pickle.dumps(("raised", _described(exc)))
    with pipe:
        pipe.write(answer)


__all__ = ["READERS", "READ_MEMORY_BYTES", "NoPlaceError", "ReadStoppedError", "read_apart"]


if __name__ == "__main__":
    main(sys.argv[1])  # type: ignore[arg-type]
