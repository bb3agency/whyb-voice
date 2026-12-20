"""How often the caller's line is called bad when it is, and when it is not
(`whyb_shared.line_quality`).

    python -m voice_worker.measure_line <folder of speech>

The folder holds clean speech as 8 kHz, 16-bit, one-channel WAV files. They are joined into calls
with ordinary pauses, sent through a telephone line (mu-law and its noise), and then given known
faults of known size, or sounds that are no fault. Each row is one such condition: in how many of
the calls each state was said, and after how many seconds of the call, whose fault is there from the
start. Sends nothing anywhere.

`runbooks/voice-worker.md`, "Judge the caller's line", has the figures the console's defaults came
from, and the command that checks them against our own recorded calls.
"""

from __future__ import annotations

import argparse
import sys
import time
import wave
from collections.abc import Callable, Iterable, Sequence
from pathlib import Path
from typing import Final

import numpy as np
from numpy.typing import NDArray
from whyb_shared.line_quality import CallerLine, LineLimits, LineReport

from voice_worker.settings import SAMPLE_RATE

Sound = NDArray[np.float64]
Change = Callable[[Sound, np.random.Generator], Sound]

_FULL: Final = 32768.0
#: The level a telephone's speech is set to in ITU-T's own tests (P.56 active speech, -26 dBov).
_SPEECH_DB: Final = -26.0
_PIECE: Final = SAMPLE_RATE // 50
_CALLS: Final = 24
_CALL_S: Final = 60


def read(path: Path) -> Sound:
    with wave.open(str(path), "rb") as file:
        shape = (file.getframerate(), file.getsampwidth(), file.getnchannels())
        if shape != (SAMPLE_RATE, 2, 1):
            raise SystemExit(f"{path.name}: it must be 8 kHz, 16-bit, one channel")
        raw = file.readframes(file.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float64)


def _level(sound: Sound) -> float:
    """Power of the loud half of its 10 ms blocks, which is its speech."""
    blocks = sound[: len(sound) // 80 * 80].reshape(-1, 80)
    powers = np.sort((blocks**2).mean(axis=1))
    return float(powers[len(powers) // 2 :].mean())


def at_level(sound: Sound, decibels: float) -> Sound:
    out: Sound = sound * np.sqrt(_FULL**2 * 10 ** (decibels / 10) / max(_level(sound), 1e-9))
    return out


def mu_law(sound: Sound) -> Sound:
    """There and back through G.711 mu-law."""
    clipped = np.clip(np.round(sound), -32635, 32635)
    size = np.abs(clipped) + 132
    step = 2.0 ** (np.floor(np.log2(size)) - 4)
    out: Sound = np.sign(clipped) * ((np.floor(size / step) + 0.5) * step - 132)
    return np.where(np.abs(clipped) < 4, 0.0, out)


def noise(size: int, decibels: float, rng: np.random.Generator, *, low: bool = False) -> Sound:
    """Hiss, or with `low` a road's: the more of it the lower, swelling as cars pass."""
    white = rng.normal(0, 1, size)
    if low:
        spectrum = np.fft.rfft(white)
        hertz = np.fft.rfftfreq(size, 1 / SAMPLE_RATE)
        spectrum *= np.where(
            (hertz > 200) & (hertz < 3400), (np.maximum(hertz, 1) / 200) ** -0.8, 0
        )
        white = np.fft.irfft(spectrum, size)
        slow = np.sin(2 * np.pi * np.arange(size) / SAMPLE_RATE / rng.uniform(4, 9))
        white *= 10 ** (slow * 6 / 20)
    out: Sound = white / np.sqrt(np.mean(white**2)) * _FULL * 10 ** (decibels / 20)
    return out


def a_call(clips: Sequence[Sound], rng: np.random.Generator) -> Sound:
    """One person talking for a minute with pauses between what they say."""
    parts = [np.zeros(int(1.5 * SAMPLE_RATE))]
    while sum(map(len, parts)) < _CALL_S * SAMPLE_RATE:
        parts.append(at_level(clips[int(rng.integers(len(clips)))], _SPEECH_DB))
        parts.append(np.zeros(int(rng.uniform(0.3, 2.5) * SAMPLE_RATE)))
    return np.concatenate(parts)


def heard(sound: Sound, limits: LineLimits) -> tuple[LineReport, float | None]:
    """The sound as a carrier sends it, through the same code a call runs, and how many seconds in
    the line was first called bad."""
    clock = [0.0]
    line = CallerLine(limits, now=lambda: clock[0])
    said: float | None = None
    pcm = np.clip(sound, -32768, 32767).astype(np.int16).tobytes()
    for at in range(0, len(pcm), _PIECE * 2):
        clock[0] = at / 2 / SAMPLE_RATE
        line.caller(pcm[at : at + _PIECE * 2])
        if said is None and line.line_now().state in ("broken", "quiet"):
            said = clock[0]
    return line.report(), said


# -- what is done to a call -----------------------------------------------------------------------


def _lost(sound: Sound, ms: int, pct: float, rng: np.random.Generator) -> Iterable[int]:
    size = ms * SAMPLE_RATE // 1000
    many = int(len(sound) * pct / 100 / size)
    starts = rng.choice(len(sound) // _PIECE - ms // 20 - 1, size=many, replace=False)
    return (int(start) * _PIECE for start in np.sort(starts) if start)


def dropped(ms: int, pct: float) -> Change:
    def change(sound: Sound, rng: np.random.Generator) -> Sound:
        out = sound.copy()
        for at in _lost(sound, ms, pct, rng):
            out[at : at + ms * SAMPLE_RATE // 1000] = 0
        return out

    return change


def repeated(pct: float) -> Change:
    def change(sound: Sound, rng: np.random.Generator) -> Sound:
        out = sound.copy()
        for at in _lost(sound, 20, pct, rng):
            out[at : at + _PIECE] = out[at - _PIECE : at]
        return out

    return change


def faded(ms: int, pct: float) -> Change:
    """Frames lost on the radio side: the voice repeated and faded (3GPP TS 26.091, 6.2.3)."""
    fall = np.repeat([0.98, 0.96, 0.77, 0.23, 0.05, 0.01], _PIECE)

    def change(sound: Sound, rng: np.random.Generator) -> Sound:
        out = sound.copy()
        size = ms * SAMPLE_RATE // 1000
        for at in _lost(sound, ms, pct, rng):
            last = np.resize(out[at - _PIECE : at], size)
            gain = np.concatenate([fall, np.zeros(max(0, size - len(fall)))])[:size]
            out[at : at + size] = last * gain + noise(size, -62, rng)
        return out

    return change


def same(sound: Sound, _rng: np.random.Generator) -> Sound:
    return sound


def closures(sound: Sound, rng: np.random.Generator) -> Sound:
    """A stop held long in the middle of a word, as in Telugu's double consonants."""
    parts, at = [], 0
    while at < len(sound):
        size = int(rng.uniform(0.25, 1.2) * SAMPLE_RATE)
        parts += [sound[at : at + size], np.zeros(int(rng.uniform(0.06, 0.3) * SAMPLE_RATE))]
        at += size
    return np.concatenate(parts)


def gated(sound: Sound, _rng: np.random.Generator) -> Sound:
    """A phone that cuts its microphone to nothing wherever nobody speaks."""
    blocks = sound[: len(sound) // 80 * 80].reshape(-1, 80).copy()
    level = np.sqrt((blocks**2).mean(axis=1))
    blocks[level < _FULL * 10 ** (-42 / 20)] = 0
    return blocks.reshape(-1)


def muted(sound: Sound, rng: np.random.Generator) -> Sound:
    out = sound.copy()
    for _ in range(6):
        at = int(rng.uniform(0, len(out) - 4 * SAMPLE_RATE))
        out[at : at + int(rng.uniform(0.6, 4) * SAMPLE_RATE)] = 0
    return out


def condition(
    clips: Sequence[Sequence[Sound]],
    rng: np.random.Generator,
    *,
    line_db: float = -62,
    level_db: float = 0,
    first: Change = same,
    last: Change = same,
    road_db: float | None = None,
    other_db: float | None = None,
    alone: bool = False,
    before_s: float = 0,
) -> Sound:
    """`first` happens before the line's noise is added, `last` on the line itself. `other_db`:
    another voice over the whole call, or the only one when `alone`. `before_s`: so much of the
    call at the ordinary level before `level_db` takes hold."""
    who = int(rng.integers(len(clips)))
    sound = first(a_call(clips[who], rng), rng)
    start = int(before_s * SAMPLE_RATE)
    sound = np.concatenate([sound[:start], sound[start:] * 10 ** (level_db / 20)])
    if other_db is not None:
        other = a_call(clips[(who + 1) % len(clips)], rng) * 10 ** ((other_db - _SPEECH_DB) / 20)
        sound = np.resize(other, len(sound)) + (0 if alone else sound)
    sound = sound + noise(len(sound), line_db, rng) if line_db > -90 else sound
    if road_db is not None:
        sound = sound + noise(len(sound), road_db, rng, low=True)
    return last(mu_law(sound), rng)


#: (what it is, the state that is true of it or None, how it is made)
CONDITIONS: Final[list[tuple[str, str | None, dict[str, object]]]] = [
    ("clean", None, {}),
    ("clean, noisier line (-50 dB)", None, {"line_db": -50.0}),
    ("long stops inside words", None, {"first": closures}),
    ("phone that cuts pauses to nothing", None, {"last": gated}),
    ("the same, long stops inside words", None, {"first": closures, "last": gated}),
    ("mute button, 0.6 to 4 s", None, {"last": muted}),
    ("road noise, 15 dB under the voice", None, {"road_db": -41.0}),
    ("road noise, 5 dB under", None, {"road_db": -31.0}),
    ("television, 15 dB under", None, {"other_db": -41.0}),
    ("two people as loud as each other", None, {"other_db": -26.0}),
    ("caller, then somebody soft beside them", None, {"level_db": -25.0, "before_s": 15.0}),
    ("faded out by the mobile network, 100 ms, 10%", None, {"last": faded(100, 10)}),
    ("dropped 20 ms, 1%", None, {"last": dropped(20, 1)}),
    ("dropped 20 ms, 5%", "broken", {"last": dropped(20, 5)}),
    ("dropped 20 ms, 10%", "broken", {"last": dropped(20, 10)}),
    ("dropped 40 ms, 10%", "broken", {"last": dropped(40, 10)}),
    ("dropped 60 ms, 10%", "broken", {"last": dropped(60, 10)}),
    ("dropped 60 ms, 20%", "broken", {"last": dropped(60, 20)}),
    ("dropped 100 ms, 10%", "broken", {"last": dropped(100, 10)}),
    ("dropped 100 ms, 20%", "broken", {"last": dropped(100, 20)}),
    ("dropped 200 ms, 20%", "broken", {"last": dropped(200, 20)}),
    ("dropped 100 ms, 20%, road noise", "broken", {"last": dropped(100, 20), "road_db": -36.0}),
    ("repeated 20 ms, 10%", "broken", {"last": repeated(10)}),
    ("repeated 20 ms, 20%", "broken", {"last": repeated(20)}),
    ("voice 6 dB softer", None, {"level_db": -6.0}),
    ("voice 12 dB softer", None, {"level_db": -12.0}),
    ("voice 18 dB softer", None, {"level_db": -18.0}),
    ("voice 24 dB softer", "quiet", {"level_db": -24.0}),
    ("voice 30 dB softer", "quiet", {"level_db": -30.0}),
    ("voice 24 dB softer, noisier line (-58 dB)", "quiet", {"level_db": -24.0, "line_db": -58.0}),
    ("nobody but a distant television (-50 dB)", None, {"other_db": -50.0, "alone": True}),
    ("nobody but road noise (-50 dB)", None, {"road_db": -50.0, "level_db": -90.0}),
]


def table(clips: Sequence[Sequence[Sound]], limits: LineLimits, calls: int) -> list[str]:
    rows = [f"{'condition':<46}{'true':<8}{'broken':>7}{'quiet':>7}{'after s':>9}{'gaps':>7}"]
    for number, (name, truth, made) in enumerate(CONDITIONS):
        said = {"broken": 0, "quiet": 0}
        first: list[float] = []
        gaps = 0
        for call in range(calls):
            rng = np.random.default_rng([number, call])
            report, after = heard(condition(clips, rng, **made), limits)  # type: ignore[arg-type]
            gaps += report.gaps
            for state in said:
                said[state] += any(spell.state == state for spell in report.spells)
            first += [] if after is None else [after]
        shown = f"{np.median(first):9.1f}" if first else f"{'-':>9}"
        rows.append(
            f"{name:<46}{truth or 'good':<8}{said['broken']:>4}/{calls}{said['quiet']:>4}/{calls}"
            f"{shown}{gaps / calls:7.1f}"
        )
    return rows


def cost(sound: Sound) -> float:
    """Processor time for a second of the caller's sound, as a share of that second."""
    began = time.process_time()
    heard(sound, LineLimits())
    return (time.process_time() - began) / (len(sound) / SAMPLE_RATE)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("folder", type=Path)
    parser.add_argument("--calls", type=int, default=_CALLS)
    for name, field in LineLimits.model_fields.items():
        if name != "speak":
            parser.add_argument(f"--{name.replace('_', '-')}", type=int, default=field.default)
    asked = parser.parse_args(argv)
    people: dict[str, list[Sound]] = {}
    for path in sorted(asked.folder.glob("*.wav")):
        people.setdefault(path.stem.rsplit("-", 1)[0], []).append(read(path))
    if len(people) < 2:
        raise SystemExit("speech of two people at the least, as <person>-<number>.wav")
    clips = list(people.values())
    limits = LineLimits(**{n: getattr(asked, n) for n in LineLimits.model_fields if n != "speak"})
    print("\n".join(table(clips, limits, asked.calls)))
    loud = condition(clips, np.random.default_rng(1))
    soft = condition(clips, np.random.default_rng(1), level_db=-24)
    print(f"processor: {cost(loud):.2%} of one core a call, {cost(soft):.2%} on a soft voice")
    return 0


if __name__ == "__main__":
    sys.exit(main())
