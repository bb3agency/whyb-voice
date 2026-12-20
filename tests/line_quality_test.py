"""The caller's line, judged from its sound: each state found, ended, and not mistaken for what a
good line also carries. The voice is made here from harmonics, syllables and pauses; the false and
true alarm rates on spoken sentences are `voice_worker.measure_line`'s."""

from __future__ import annotations

import io
import math
import random
import wave
from array import array
from functools import cache

import pytest
from apps.api.db.session import tenant_session
from scripts import line_quality
from scripts.line_quality import judge, shown
from sqlalchemy import text
from tests.call_timeline_test import _call_row, _tenant
from whyb_shared.line_quality import CallerLine, LineLimits, LineReport, LineSpell, one_line

RATE = 8000
PIECE = RATE // 50


@cache
def voice(seconds: int, db: float = -26, seed: int = 1) -> tuple[float, ...]:
    """Syllables of a fifth of a second, a held stop in some, and a pause every few words."""
    rng = random.Random(seed)
    top = 32768 * 10 ** (db / 20) * 1.6
    out: list[float] = [0.0] * (RATE // 2)
    while len(out) < seconds * RATE:
        for _ in range(rng.randint(4, 12)):
            size, pitch = int(rng.uniform(0.12, 0.28) * RATE), rng.uniform(110, 220)
            for n in range(size):
                swell = min(1.0, n / 60, (size - n) / 400)
                turn = 2 * math.pi * pitch * n / RATE
                out.append(
                    top * swell * (math.sin(turn) + math.sin(3 * turn) / 2 + math.sin(9 * turn) / 4)
                )
            out += [0.0] * int(rng.choice((0, 0.05, 0.12, 0.2)) * RATE)
        out += [0.0] * int(rng.uniform(0.4, 1.5) * RATE)
    return tuple(out[: seconds * RATE])


def on_line(sound: tuple[float, ...], noise_db: float | None = -60, seed: int = 2) -> list[int]:
    rng = random.Random(seed)
    level = 0.0 if noise_db is None else 32768 * 10 ** (noise_db / 20)
    return [int(sample + rng.gauss(0, level) if level else sample) for sample in sound]


def dropped(sound: list[int], *, ms: int = 60, share: float = 0.2) -> list[int]:
    rng, out, size = random.Random(3), list(sound), ms * RATE // 1000
    for at in range(PIECE, len(out) - size, size):
        if rng.random() < share:
            out[at : at + size] = [0] * size
    return out


class Phone:
    """A line on a clock of its own."""

    def __init__(self, limits: LineLimits | None = None) -> None:
        self.at = 0.0
        self.line = CallerLine(limits or LineLimits(speak=True), now=lambda: self.at)

    def hears(
        self, sound: list[int], *, agent: list[int] | None = None, stamps: bool = False
    ) -> None:
        for start in range(0, len(sound), PIECE):
            if agent is not None:
                self.line.agent(array("h", agent[start : start + PIECE]).tobytes())
            stamp = str(round(self.at * 1000) + 1_700_000_000_000) if stamps else None
            self.line.caller(array("h", sound[start : start + PIECE]).tobytes(), stamp)
            self.at += 0.02

    @property
    def faults(self) -> list[str]:
        return [spell.state for spell in self.line.report().spells]


def test_a_breaking_voice_is_found_and_ends_when_the_line_is_good_again() -> None:
    phone = Phone()
    good = on_line(voice(20))
    phone.hears(good)
    assert phone.line.line_now().state == "good"
    assert phone.line.line_now().may_say is False
    phone.hears(dropped(on_line(voice(15, seed=4))))
    broken = phone.line.line_now()
    assert (broken.state, broken.may_say) == ("broken", True)
    assert 5 < broken.for_s <= 15
    phone.hears(good)
    assert phone.line.line_now().state == "good"
    assert phone.faults == ["broken"]


def test_one_bad_moment_is_not_a_breaking_voice() -> None:
    phone, sound = Phone(), on_line(voice(20))
    for at in (6, 14):
        sound[at * RATE : at * RATE + 800] = [0] * 800
    phone.hears(sound)
    assert phone.faults == []


@pytest.mark.parametrize("noise_db", [-60, -45, -38])
def test_pauses_held_stops_and_noise_are_not_a_breaking_voice(noise_db: float) -> None:
    phone = Phone()
    phone.hears(on_line(voice(40), noise_db))
    assert phone.faults == []
    assert phone.line.report().gaps == 0


def test_a_phone_that_silences_its_pauses_is_never_called_broken() -> None:
    """Its held stops are the same digital silence as a lost piece, so nothing is said of them."""
    phone = Phone()
    phone.hears(dropped(on_line(voice(40), None)))
    assert phone.faults == []
    assert phone.line.report().gaps_can_be_told is False


def test_the_same_piece_twice_is_a_lost_one_and_a_tone_is_not() -> None:
    sound, rng = on_line(voice(30)), random.Random(5)
    for at in range(PIECE, len(sound) - PIECE, PIECE):
        if rng.random() < 0.2:
            sound[at : at + PIECE] = sound[at - PIECE : at]
    phone = Phone()
    phone.hears(sound)
    assert "broken" in phone.faults
    tone = Phone()
    ring = [int(6000 * math.sin(2 * math.pi * 400 * n / RATE)) for n in range(8 * RATE)]
    tone.hears(on_line(voice(5)) + ring)
    assert tone.faults == []


def test_a_soft_voice_is_found_until_words_are_made_of_it_and_is_never_spoken_about() -> None:
    phone = Phone()
    phone.hears(on_line(voice(20, -52), -72))
    soft = phone.line.line_now()
    assert (soft.state, soft.may_say) == ("quiet", False)
    phone.line.words()
    assert phone.line.line_now().state != "quiet"
    assert phone.faults == ["quiet"]


def test_somebody_soft_beside_a_caller_already_heard_is_not_a_soft_caller() -> None:
    phone = Phone()
    phone.hears(on_line(voice(10), -72) + on_line(voice(30, -52, 6), -72))
    assert phone.faults == []


def test_noise_alone_is_not_a_soft_voice() -> None:
    phone = Phone()
    phone.hears(on_line((0.0,) * 30 * RATE, -50))
    assert phone.faults == []
    assert phone.line.line_now().state == "unknown"


def test_nothing_arriving_is_told_only_where_the_line_had_sent_its_quiet() -> None:
    phone = Phone()
    phone.hears(on_line(voice(10)))
    phone.at += 2
    assert phone.line.line_now().state == "good"
    phone.at += 2
    gone = phone.line.line_now()
    assert (gone.state, gone.may_say, round(gone.for_s)) == ("nothing", True, 4)
    assert phone.line.report().spells[-1].state == "nothing"
    phone.hears(on_line(voice(5)))
    assert phone.line.line_now().state == "good"
    (spell,) = phone.line.report().spells
    assert spell.lasted_ms == pytest.approx(4000, abs=50)

    silent = Phone()
    silent.hears(on_line(tuple(s for s in voice(5) if s), None))
    silent.at += 10
    assert silent.line.line_now().state != "nothing", "it may send nothing through a pause"


def test_the_agents_own_echo_is_not_the_caller() -> None:
    agent = on_line(voice(20), None)
    echo = dropped([int(sample / 20) for sample in agent])
    phone = Phone()
    phone.hears(echo, agent=agent)
    report = phone.line.report()
    assert (report.voice_ms, report.spells) == (0, [])


def test_an_office_behind_the_agent_does_not_stop_the_measuring() -> None:
    phone = Phone()
    phone.hears(on_line(voice(20)), agent=on_line((0.0,) * 20 * RATE, -40))
    assert phone.line.report().voice_ms > 5000


def test_what_was_true_of_a_line_is_not_said_long_after_anybody_spoke() -> None:
    phone = Phone()
    phone.hears(on_line(voice(10)) + dropped(on_line(voice(15, seed=4))))
    assert phone.line.line_now().state == "broken"
    phone.hears(on_line((0.0,) * 20 * RATE))
    assert phone.line.line_now().state == "unknown"


def test_nothing_is_said_while_the_console_has_not_allowed_it() -> None:
    phone = Phone(LineLimits())
    phone.hears(on_line(voice(10)) + dropped(on_line(voice(15, seed=4))))
    assert phone.line.line_now().state == "broken"
    assert phone.line.line_now().may_say is False


def test_sound_missing_by_the_carriers_own_stamps_is_counted() -> None:
    phone = Phone()
    phone.hears(on_line(voice(5)), stamps=True)
    assert phone.line.report().missing_ms == 0
    phone.at += 0.5
    phone.hears(on_line(voice(2)), stamps=True)
    assert phone.line.report().missing_ms == 500


def test_two_parts_of_a_call_are_one_line() -> None:
    spell = LineSpell(state="broken", began_ms=1000, lasted_ms=500)
    one = LineReport(voice_ms=1000, voice_db=-20, gaps=2, missing_ms=40, spells=[spell])
    two = LineReport(voice_ms=3000, voice_db=-40, gaps=3, gaps_can_be_told=True, spells=[spell])
    whole = one_line([(0, one), (60_000, two)])
    assert whole is not None
    assert (whole.voice_ms, whole.voice_db, whole.gaps, whole.missing_ms) == (4000, -35, 5, 40)
    assert [spell.began_ms for spell in whole.spells] == [1000, 61_000]
    assert one_line([]) is None


def _recording(caller: list[int], agent: list[int]) -> bytes:
    both = array("h", (sample for pair in zip(caller, agent, strict=True) for sample in pair))
    held = io.BytesIO()
    with wave.open(held, "wb") as file:
        file.setnchannels(2)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes(both.tobytes())
    return held.getvalue()


def test_a_recording_is_read_second_by_second_in_numbers() -> None:
    caller = on_line(voice(10)) + dropped(on_line(voice(15, seed=4)))
    seconds, line = judge(_recording(caller, [0] * len(caller)), LineLimits())
    assert len(seconds) == 25
    assert seconds[9].state == "good" and seconds[-1].state == "broken"
    assert [spell.state for spell in line.spells] == ["broken"]
    rows = list(shown(seconds, line, every=True))
    assert len(rows) == 1 + 25 + 2 and rows[-1].startswith("  broken from ")
    assert len(list(shown(seconds, line, every=False))) == 2


def test_a_recording_that_is_not_ours_is_refused() -> None:
    held = io.BytesIO()
    with wave.open(held, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes(bytes(320))
    with pytest.raises(ValueError, match="our own call loop"):
        judge(held.getvalue(), LineLimits())


async def test_the_command_reads_only_the_named_clients_recordings_and_prints_no_words(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    tenant = await _tenant()
    call_id, _ = await _call_row(tenant)
    key = f"recordings/{tenant.tenant_id}/{call_id}.wav"
    async with tenant_session(tenant.tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET recording_url = :key WHERE id = :cid"),
            {"key": key, "cid": call_id},
        )
        slug = await session.scalar(
            text("SELECT slug FROM organizations WHERE id = :tid"), {"tid": tenant.tenant_id}
        )
    asked: list[str] = []
    held: dict[str, bytes | None] = {key: _recording(on_line(voice(3)), [0] * 3 * RATE)}

    async def stored(name: str) -> bytes | None:
        asked.append(name)
        return held[name]

    monkeypatch.setattr(line_quality, "read_kb_object", stored)
    assert await line_quality.run(str(slug), last=10, call=None, every=True) == 1
    assert asked == [key]
    said = capsys.readouterr().out
    assert f"call {call_id}" in said and "whole call: speech" in said
    held[key] = b"RIFF"
    assert await line_quality.run(str(slug), last=10, call=call_id, every=True) == 0
    held[key] = None
    assert await line_quality.run(str(slug), last=10, call=call_id, every=False) == 0
    assert "its recording is gone" in capsys.readouterr().out
    assert await line_quality.run("nobody-of-ours", last=10, call=None, every=True) == 0
