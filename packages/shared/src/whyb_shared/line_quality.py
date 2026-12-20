"""What is true of the caller's line right now, measured from their sound alone.

Read by our call loop as the sound comes in, and by `scripts.line_quality` over a recording, so
both judge alike. No word, number or sound is kept: only levels, lengths and times.

A false "your voice is cutting out" is worse than silence, so each state needs several moments of
proof, ends when the line is good again, and is never said of a line that cannot show it:

* `broken`: pieces of exact digital silence, or the same 20 ms twice over, inside loud speech. A
  voice fades and a room never falls to nothing, so neither comes from a person. A line whose own
  pauses are digital silence (a phone that cuts noise out) looks the same when its speaker closes
  their lips, so on it this is never said. Loss on the radio side of a mobile call is NOT seen: the
  network's decoder repeats and fades the voice (3GPP TS 26.091 v18 cl. 6.2.3), which sounds like
  the end of a word.
* `quiet`: a voice far under a telephone's usual level, with no words made of it, from a caller not
  heard louder in the last minute. Once they were, a soft voice is somebody beside them. A
  television across a silent room is a soft voice too and cannot be told from a caller, so this is
  reported and never to be spoken about.
* `nothing`: the carrier stopped sending, on a call where it had been sending through quiet.

Standard library only: the API's image has no numpy.
"""

from __future__ import annotations

import math
import time
from array import array
from collections import deque
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from operator import mul
from typing import Final, Literal

from pydantic import BaseModel, ConfigDict, Field

#: The states a line of the agent's may speak of.
SAYABLE: Final = frozenset({"broken", "nothing"})

LineState = Literal["unknown", "good", "broken", "quiet", "nothing"]
Fault = Literal["broken", "quiet", "nothing"]

_RATE: Final = 8000
_BLOCK: Final = 80
_BLOCK_MS: Final = 10
#: The piece a carrier's network carries, and so the piece that is lost or repeated.
_PIECE: Final = 320
#: Sound is judged in steps of this many bytes (100 ms).
_STEP: Final = 1600
#: Two mu-law steps around zero: a line at rest that carries nothing.
_FLAT: Final = 8
_FULL: Final = 32768.0**2

#: Under this a block is not a voice, whatever the noise (-60 dB of full scale).
_FAINTEST: Final = _FULL * 1e-6
#: A voice stands this far over the noise (15 dB), and each side of a drop-out is at most this far
#: under the voice around it (12 dB).
_OVER_NOISE: Final = 10**1.5
_MID_VOICE: Final = 10**-1.2
#: A drop-out is at least this long and at most this long. Longer may be somebody's mute button.
_GAP_BLOCKS: Final = range(2, 41)
#: The same piece this often in a row or less is a lost one covered up; more is a tone.
_REPEATS: Final = 3
_WINDOW_MS: Final = 6000
_NOISE_BLOCKS: Final = 500
#: This much pause with noise in it shows that silence on this line is not digital.
_PAUSE_BLOCKS: Final = 30
#: A carrier that has sent this much quiet sends through quiet, so its stopping means something.
_SENT_PAUSE_BLOCKS: Final = 100
#: What is known of a line nobody has spoken on for this long is no longer said of it.
_STALE_MS: Final = 15_000
_HEARD_LOUDER_MS: Final = 60_000
#: The agent's sound counts as speech from here up (-35 dB), and can come back this much later.
_AGENT_LOUD: Final = _FULL * 10**-3.5
_ECHO_MS: Final = 600
#: A voiced sound repeats itself at 60 to 400 Hz; noise does not.
_PITCH: Final = range(10, 67)
_VOICED: Final = 0.6
_MOST_SPELLS: Final = 50


class LineLimits(BaseModel):
    """The console's thresholds (`own_loop_line_*`), as a call's session carries them."""

    model_config = ConfigDict(extra="ignore", frozen=True)

    #: May the agent say a line about what was measured? Measuring and reporting go on either way.
    speak: bool = False
    broken_gaps: int = Field(default=4, ge=2, le=50)
    broken_share_pct: int = Field(default=8, ge=1, le=90)
    #: Decibels under full scale.
    quiet_level_db: int = Field(default=45, ge=30, le=60)
    quiet_voice_ms: int = Field(default=2000, ge=500, le=20_000)
    nothing_ms: int = Field(default=3000, ge=1000, le=20_000)
    #: Good speech that ends `broken`.
    clear_ms: int = Field(default=3000, ge=500, le=20_000)


class LineSpell(BaseModel):
    """One time the line was bad, on the clock of the part of the call it happened in."""

    model_config = ConfigDict(extra="ignore", frozen=True)

    state: Fault
    began_ms: int = Field(ge=0)
    lasted_ms: int = Field(ge=0)


class LineReport(BaseModel):
    """The caller's line over a call, in numbers."""

    model_config = ConfigDict(extra="ignore", frozen=True)

    #: Speech that was measured, and its level; the noise under it. Decibels of full scale.
    voice_ms: int = Field(default=0, ge=0)
    voice_db: float | None = None
    noise_db: float | None = None
    #: Pieces missing or repeated inside speech.
    gaps: int = Field(default=0, ge=0)
    gap_ms: int = Field(default=0, ge=0)
    #: False when the line's own pauses are digital silence, so `gaps` proves nothing there.
    gaps_can_be_told: bool = False
    #: How much shorter the sound is than the carrier's own stamps say. None without stamps.
    missing_ms: int | None = None
    #: The longest wait between two pieces of sound.
    longest_wait_ms: int = Field(default=0, ge=0)
    spells: list[LineSpell] = Field(default_factory=list, max_length=_MOST_SPELLS)


@dataclass(frozen=True, slots=True)
class LineNow:
    """What is true of the caller's line at this moment."""

    #: `unknown` until a second of speech has been measured, and again once nobody has spoken for a
    #: while.
    state: LineState
    #: For how long, in seconds. 0 when unknown.
    for_s: float
    #: The state is one the agent may speak of (`SAYABLE`) and the console lets it.
    may_say: bool


def decibels(power: float) -> float:
    return round(10 * math.log10(max(power, 1.0) / _FULL), 1)


class CallerLine:
    """Fed every piece of the caller's sound in order (16-bit, 8 kHz, one channel)."""

    def __init__(
        self, limits: LineLimits | None = None, *, now: Callable[[], float] = time.monotonic
    ) -> None:
        self.limits = limits or LineLimits()
        self._now = now
        self._began = now()
        self._held = bytearray()
        self._came_at: float | None = None
        self._longest_wait = 0.0
        self._agent_until = float("-inf")
        self._at_ms = 0

        self._noises: deque[float] = deque(maxlen=_NOISE_BLOCKS)
        self._noise = 0.0
        self._voice = 0.0
        #: The last sounding blocks, then how many silent ones have come after them.
        self._before: deque[float] = deque(maxlen=2)
        self._silent = 0
        self._edge_ok = False
        self._last_piece = b""
        self._repeated = 0
        #: Pauses with noise in them, and pauses of digital silence, fading with time.
        self._rough = self._dead = 0.0

        self._gaps: deque[tuple[int, int]] = deque()
        self._spoken: deque[int] = deque()
        self._clean_blocks = 0
        self._voice_at = float("-inf")
        self._voice_blocks = 0
        self._voice_sum = 0.0
        self._gap_count = self._gap_blocks = 0

        #: Half a second of blocks, and the loudest step among them.
        self._half: list[float] = []
        self._loudest: tuple[float, array[int]] = (0.0, array("h"))
        self._quiet_blocks = 0
        self._quiet_from = 0
        self._loud_at = float("-inf")

        self._first_stamp: int | None = None
        self._missing: int | None = None
        self._stamped_ms = 0.0
        self._pause_blocks = 0

        self._fault: Fault | None = None
        self._since = 0
        self._good_from = 0
        self._spells: list[LineSpell] = []

    # -- what comes in -----------------------------------------------------------------------------

    def agent(self, pcm: bytes) -> None:
        """Sound of the agent's has just gone out. Until it has had time to come back as an echo
        the caller's side is not measured. An office behind the agent is too soft to count."""
        samples = array("h", pcm[: len(pcm) & ~1])
        if samples and sum(map(mul, samples, samples)) / len(samples) >= _AGENT_LOUD:
            self._agent_until = max(
                self._agent_until, self._now() + (len(samples) / _RATE) + _ECHO_MS / 1000
            )

    def words(self) -> None:
        """The recogniser made words of what the caller said, so they can be made out."""
        self._quiet_blocks = 0
        if self._fault == "quiet":
            self._end()

    def caller(self, pcm: bytes, stamp: object = None) -> None:
        now = self._now()
        if self._came_at is not None:
            wait = now - self._came_at
            self._longest_wait = max(self._longest_wait, wait)
            if wait >= 1:
                self._came_back(wait)
        self._came_at = now
        self._stamp(stamp, len(pcm) / 2 * 1000 / _RATE)
        if now < self._agent_until:
            self._skip(pcm)
            return
        self._held += pcm
        while len(self._held) >= _STEP:
            step = bytes(self._held[:_STEP])
            del self._held[:_STEP]
            self._measure(step)

    def _came_back(self, wait: float) -> None:
        self._skip(b"")
        since = self._at_ms
        if self._nothing_for(wait):
            self._end()
            self._start("nothing", since)
        # The sound's own clock stood still meanwhile.
        self._at_ms += round(wait * 1000)
        if self._fault == "nothing":
            self._end()

    def _nothing_for(self, wait: float) -> bool:
        return wait * 1000 >= self.limits.nothing_ms and self._pause_blocks >= _SENT_PAUSE_BLOCKS

    def _stamp(self, stamp: object, length_ms: float) -> None:
        try:
            at = int(str(stamp))
        except ValueError:
            return
        if self._first_stamp is None:
            self._first_stamp = at
        self._missing = max(0, round(at - self._first_stamp - self._stamped_ms))
        self._stamped_ms += length_ms

    def _skip(self, pcm: bytes) -> None:
        """Sound that may be the agent's own. Nothing on either side of it is joined up."""
        self._at_ms += round((len(self._held) + len(pcm)) / 2 * 1000 / _RATE)
        self._held.clear()
        self._half.clear()
        self._loudest = (0.0, array("h"))
        self._before.clear()
        self._silent = self._repeated = 0
        self._last_piece = b""

    # -- what it shows -----------------------------------------------------------------------------

    def _measure(self, step: bytes) -> None:
        repeats = self._repeats(step)
        samples = array("h", step)
        loudest = 0.0
        for index in range(0, len(samples), _BLOCK):
            block = samples[index : index + _BLOCK]
            self._at_ms += _BLOCK_MS
            if max(block) - min(block) <= _FLAT:
                self._silence()
                power = 0.0
            else:
                middle = sum(block) / _BLOCK
                power = max(1.0, sum(map(mul, block, block)) / _BLOCK - middle * middle)
                self._sound(power)
            self._half.append(power)
            loudest += power
        if loudest > self._loudest[0]:
            self._loudest = (loudest, samples)
        if repeats and self._voice and self._before and self._mid_voice(max(self._before)):
            self._gap(repeats * (_PIECE // 2 // _BLOCK))
        self._judge()

    def _repeats(self, step: bytes) -> int:
        """Pieces that are the one before over again, once it is known they were not a tone."""
        over = 0
        for index in range(0, _STEP, _PIECE):
            piece = step[index : index + _PIECE]
            if piece == self._last_piece and any(piece):
                self._repeated += 1
            else:
                if 0 < self._repeated <= _REPEATS:
                    over += self._repeated
                self._repeated = 0
            self._last_piece = piece
        return over

    def _mid_voice(self, power: float) -> bool:
        return power >= self._voice * _MID_VOICE and power >= self._noise * _OVER_NOISE

    def _silence(self) -> None:
        if not self._silent:
            self._edge_ok = bool(self._before) and self._mid_voice(max(self._before))
        self._silent += 1
        self._pause_blocks += 1
        if self._silent == _GAP_BLOCKS.stop:
            self._dead += self._silent
        elif self._silent > _GAP_BLOCKS.stop:
            self._dead += 1

    def _sound(self, power: float) -> None:
        silent, self._silent = self._silent, 0
        if silent and silent < _GAP_BLOCKS.stop:
            if self._edge_ok and self._mid_voice(power) and silent in _GAP_BLOCKS:
                self._gap(silent)
            else:
                self._dead += silent
        self._before.append(power)
        self._noises.append(power)
        if not self._noise:
            return
        if power >= max(self._noise * _OVER_NOISE, _FAINTEST):
            # The level of the last second or so of speech.
            self._voice += (power - self._voice) * (0.01 if self._voice else 1.0)
            self._voice_blocks += 1
            self._voice_sum += power
            self._clean_blocks += 1
            self._spoken.append(self._at_ms)
        elif power <= self._noise * 4:
            self._rough += 1
            self._pause_blocks += 1

    def _gap(self, blocks: int) -> None:
        self._gaps.append((self._at_ms, blocks))
        self._gap_count += 1
        self._gap_blocks += blocks
        self._clean_blocks = 0

    @property
    def _tells_gaps(self) -> bool:
        return self._rough >= _PAUSE_BLOCKS and self._dead < self._rough

    def _judge(self) -> None:
        if self._at_ms % 500 == 0 and len(self._noises) >= 20:
            self._noise = sorted(self._noises)[len(self._noises) // 10]
        self._rough *= 0.998
        self._dead *= 0.998
        since = self._at_ms - _WINDOW_MS
        while self._gaps and self._gaps[0][0] < since:
            self._gaps.popleft()
        while self._spoken and self._spoken[0] < since:
            self._spoken.popleft()
        if self._spoken:
            self._voice_at = self._spoken[-1]
        self._judge_broken()
        if len(self._half) >= 50:
            self._judge_level()
            self._half.clear()
            self._loudest = (0.0, array("h"))

    def _judge_broken(self) -> None:
        if self._fault == "broken":
            if self._clean_blocks * _BLOCK_MS >= self.limits.clear_ms or self._stale():
                self._end()
                self._gaps.clear()
            return
        lost = sum(blocks for _, blocks in self._gaps)
        whole = lost + len(self._spoken)
        if (
            len(self._gaps) >= self.limits.broken_gaps
            and whole >= 100
            and lost * 100 >= whole * self.limits.broken_share_pct
            and self._tells_gaps
        ):
            self._start("broken", self._gaps[0][0])

    def _judge_level(self) -> None:
        """Half a second at a time: is there a voice, and how loud?"""
        floor = max(self._noise * 8, _FULL * 1e-7)
        sounding = [power for power in self._half if power >= floor]
        if len(sounding) < 10:
            return
        level = sum(sounding) / len(sounding)
        if level >= _FULL * 10 ** (-self.limits.quiet_level_db / 10):
            self._loud_at = self._at_ms
            self._quiet_blocks = 0
            if self._fault == "quiet":
                self._end()
            return
        if not _voiced(self._loudest[1]):
            return
        if not self._quiet_blocks:
            self._quiet_from = self._at_ms - len(self._half) * _BLOCK_MS
        self._quiet_blocks += len(sounding)
        self._voice_at = self._at_ms
        if (
            self._fault is None
            and self._quiet_blocks * _BLOCK_MS >= self.limits.quiet_voice_ms
            and self._at_ms - self._loud_at > _HEARD_LOUDER_MS
        ):
            self._start("quiet", self._quiet_from)

    def _stale(self) -> bool:
        return self._at_ms - self._voice_at > _STALE_MS

    def line_now(self) -> LineNow:
        """What is true of the caller's line right now, and for how long it has been."""
        wait = 0.0 if self._came_at is None else self._now() - self._came_at
        state: LineState
        if self._nothing_for(wait):
            state, for_s = "nothing", wait
        elif self._fault is not None:
            state, for_s = self._fault, (self._at_ms - self._since) / 1000
        elif self._voice_blocks < 100 or self._stale():
            return LineNow("unknown", 0.0, may_say=False)
        else:
            state, for_s = "good", (self._at_ms - self._good_from) / 1000
        return LineNow(state, for_s, may_say=self.limits.speak and state in SAYABLE)

    def report(self) -> LineReport:
        spells = list(self._spells)
        wait = 0.0 if self._came_at is None else self._now() - self._came_at
        if self._fault is not None and len(spells) < _MOST_SPELLS:
            spells.append(self._spell())
        if self._nothing_for(wait) and len(spells) < _MOST_SPELLS:
            spells.append(
                LineSpell(state="nothing", began_ms=self._at_ms, lasted_ms=round(wait * 1000))
            )
        voice = self._voice_sum / self._voice_blocks if self._voice_blocks else 0.0
        return LineReport(
            voice_ms=self._voice_blocks * _BLOCK_MS,
            voice_db=decibels(voice) if voice else None,
            noise_db=decibels(self._noise) if self._noise else None,
            gaps=self._gap_count,
            gap_ms=self._gap_blocks * _BLOCK_MS,
            gaps_can_be_told=self._tells_gaps,
            missing_ms=self._missing,
            longest_wait_ms=round(max(self._longest_wait, wait) * 1000),
            spells=spells,
        )

    def _start(self, fault: Fault, since_ms: int) -> None:
        self._fault, self._since = fault, max(0, since_ms)

    def _end(self) -> None:
        if self._fault is not None and len(self._spells) < _MOST_SPELLS:
            self._spells.append(self._spell())
        self._fault, self._good_from = None, self._at_ms

    def _spell(self) -> LineSpell:
        assert self._fault is not None
        return LineSpell(
            state=self._fault,
            began_ms=self._since,
            lasted_ms=max(0, self._at_ms - self._since),
        )


def one_line(reports: Sequence[tuple[int, LineReport]]) -> LineReport | None:
    """The parts of one call as one, each with when it began on the call's clock. Levels are
    weighted by the speech behind them."""
    if not reports:
        return None
    lines = [line for _, line in reports]

    def level(of: Callable[[LineReport], float | None]) -> float | None:
        known = [(of(line), line.voice_ms) for line in lines]
        whole = sum(ms for db, ms in known if db is not None)
        if not whole:
            return next((db for db, _ in known if db is not None), None)
        return round(sum(db * ms for db, ms in known if db is not None) / whole, 1)

    missing = [line.missing_ms for line in lines if line.missing_ms is not None]
    return LineReport(
        voice_ms=sum(line.voice_ms for line in lines),
        voice_db=level(lambda line: line.voice_db),
        noise_db=level(lambda line: line.noise_db),
        gaps=sum(line.gaps for line in lines),
        gap_ms=sum(line.gap_ms for line in lines),
        gaps_can_be_told=any(line.gaps_can_be_told for line in lines),
        missing_ms=sum(missing) if missing else None,
        longest_wait_ms=max(line.longest_wait_ms for line in lines),
        spells=[
            spell.model_copy(update={"began_ms": spell.began_ms + began_ms})
            for began_ms, line in reports
            for spell in line.spells
        ][:_MOST_SPELLS],
    )


def _voiced(samples: array[int]) -> bool:
    """Does this tenth of a second repeat itself at the pace of a voice? Every other sample is
    enough, and a quarter of the work."""
    few = samples[::2]
    middle = sum(few) / len(few)
    wave = [sample - middle for sample in few]
    size = len(wave) - _PITCH.stop
    head = wave[:size]
    own = sum(map(mul, head, head))
    if own <= 0:
        return False
    for lag in _PITCH:
        other = wave[lag : lag + size]
        both = sum(map(mul, head, other))
        if both > 0 and both * both >= _VOICED**2 * own * sum(map(mul, other, other)):
            return True
    return False


__all__ = [
    "SAYABLE",
    "CallerLine",
    "Fault",
    "LineLimits",
    "LineNow",
    "LineReport",
    "LineSpell",
    "LineState",
    "decibels",
    "one_line",
]
