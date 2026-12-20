"""How the caller's line was on calls of our own, second by second, in numbers only.

Run in the workers container, on OUR OWN test calls and never a client's:

    python -m scripts.line_quality --client <web address name> --last 10

It reads each call's recording (the caller on the left, the agent on the right) and puts it through
the code a call runs (`whyb_shared.line_quality`), with the console's thresholds. For each second:
the caller's level and the line's noise in decibels of full scale, pieces missing so far, the
longest stretch of digital silence, and the state. It prints no word, no number and no sound, and
changes nothing. How to read it: `runbooks/voice-worker.md`, "Judge the caller's line".

A recording cannot show everything: whether the recogniser made words of a soft voice is not in it,
so `quiet` here means only soft, and a wait under 0.3 s in what the phone company sent is closed up.
"""

from __future__ import annotations

import argparse
import asyncio
import io
import wave
from array import array
from collections.abc import Iterator
from dataclasses import dataclass
from operator import mul
from typing import Final
from uuid import UUID

from apps.api.core.platform_config import refresh as refresh_platform_config
from apps.api.db.session import admin_session, tenant_session
from apps.api.engine.voice_sessions import line_limits
from apps.workers.storage import read_kb_object
from sqlalchemy import text
from whyb_shared.line_quality import CallerLine, LineLimits, LineReport, decibels

_RATE: Final = 8000
_PIECE: Final = _RATE // 50
_BLOCK: Final = 80

_CALLS_SQL: Final = (
    "SELECT c.id, c.recording_url FROM calls c WHERE c.tenant_id = :tid "
    "AND c.recording_url IS NOT NULL AND (CAST(:call AS uuid) IS NULL OR c.id = :call) "
    "ORDER BY c.created_at DESC LIMIT :last"
)


@dataclass(frozen=True, slots=True)
class Second:
    at: int
    voice_db: float
    noise_db: float | None
    gaps: int
    #: The longest run of digital silence in it.
    flat_ms: int
    state: str
    agent: bool


def _two_sides(raw: bytes) -> tuple[array[int], array[int]]:
    with wave.open(io.BytesIO(raw), "rb") as file:
        shape = (file.getframerate(), file.getsampwidth(), file.getnchannels())
        if shape != (_RATE, 2, 2):
            raise ValueError("not a recording of our own call loop")
        both = array("h", file.readframes(file.getnframes()))
    return both[0::2], both[1::2]


def _flat_ms(samples: array[int]) -> int:
    longest = run = 0
    for at in range(0, len(samples), _BLOCK):
        block = samples[at : at + _BLOCK]
        run = run + 10 if max(block) - min(block) <= 8 else 0
        longest = max(longest, run)
    return longest


def judge(raw: bytes, limits: LineLimits) -> tuple[list[Second], LineReport]:
    caller, agent = _two_sides(raw)
    clock = [0.0]
    line = CallerLine(limits, now=lambda: clock[0])
    seconds: list[Second] = []
    for start in range(0, len(caller), _RATE):
        spoke = False
        for at in range(start, min(start + _RATE, len(caller)), _PIECE):
            clock[0] = at / _RATE
            ours = agent[at : at + _PIECE]
            line.agent(ours.tobytes())
            spoke = spoke or any(abs(sample) > 1000 for sample in ours)
            line.caller(caller[at : at + _PIECE].tobytes())
        part, so_far = caller[start : start + _RATE], line.report()
        seconds.append(
            Second(
                at=start // _RATE,
                voice_db=decibels(sum(map(mul, part, part)) / len(part)),
                noise_db=so_far.noise_db,
                gaps=so_far.gaps,
                flat_ms=_flat_ms(part),
                state=line.line_now().state,
                agent=spoke,
            )
        )
    return seconds, line.report()


def shown(seconds: list[Second], line: LineReport, *, every: bool) -> Iterator[str]:
    if every:
        yield "  second  level  noise  gaps  flat ms  state    agent speaking"
        for s in seconds:
            noise = "-" if s.noise_db is None else f"{s.noise_db:.0f}"
            yield (
                f"  {s.at:>6}{s.voice_db:>7.0f}{noise:>7}{s.gaps:>6}{s.flat_ms:>9}"
                f"  {s.state:<9}{'yes' if s.agent else ''}"
            )
    yield (
        f"  whole call: speech {line.voice_ms / 1000:.0f} s at {line.voice_db} dB over noise "
        f"{line.noise_db} dB; {line.gaps} gaps, {line.gap_ms} ms"
        + ("" if line.gaps_can_be_told else " (cannot be told on this line)")
    )
    for spell in line.spells:
        yield (
            f"  {spell.state} from {spell.began_ms / 1000:.1f} s for {spell.lasted_ms / 1000:.1f} s"
        )


async def run(client: str, *, last: int, call: UUID | None, every: bool) -> int:
    """How many calls were read."""
    async with admin_session() as session:
        tenant_id = await session.scalar(
            text("SELECT id FROM organizations WHERE slug = :slug AND deleted_at IS NULL"),
            {"slug": client},
        )
    if tenant_id is None:
        print("There is no client with that web address name.")
        return 0
    async with tenant_session(UUID(str(tenant_id))) as session:
        calls = (
            await session.execute(text(_CALLS_SQL), {"tid": tenant_id, "call": call, "last": last})
        ).all()
    limits, read = line_limits(), 0
    for call_id, key in calls:
        raw = await read_kb_object(str(key))
        print(f"call {call_id}")
        if raw is None:
            print("  its recording is gone")
            continue
        try:
            seconds, line = await asyncio.to_thread(judge, raw, limits)
        except (ValueError, EOFError, wave.Error):
            print("  not a recording of our own call loop")
            continue
        for row in shown(seconds, line, every=every):
            print(row)
        read += 1
    print(f"{read} calls read")
    return read


async def _main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--client", required=True, help="our own business's web address name")
    parser.add_argument("--last", type=int, default=10, help="how many of its calls (default 10)")
    parser.add_argument("--call", type=UUID, default=None, help="only this call")
    parser.add_argument("--summary", action="store_true", help="leave the seconds out")
    asked = parser.parse_args()
    await refresh_platform_config(force=True)
    await run(asked.client, last=asked.last, call=asked.call, every=not asked.summary)


if __name__ == "__main__":
    asyncio.run(_main())
