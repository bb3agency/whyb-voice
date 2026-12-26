"""Each voice as loud on the line as the next (D-1242): what the session says a voice needs is added
to its sound, whichever provider speaks and whichever voice stands in."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest
from voice_worker import providers
from voice_worker.providers import last_words
from whyb_shared import loudness
from whyb_shared.voice_session import VoiceSession

from voice_worker_tests.conftest import Stand, report_of, worker_settings
from voice_worker_tests.fake_carrier import FakePhone
from voice_worker_tests.voice_worker_delay_test import opening_sound

#: The doubles' voices all speak at one level, this many samples high at their loudest.
_COMES = 8000
#: Mu-law keeps a large sample to within a few hundred.
_NEAR = 0.05
STAND_IN = {"model": "bulbul:v3", "voice": "amit"}


def _peak(sound: bytes) -> int:
    return int(np.abs(np.frombuffer(bytes(sound), dtype=np.int16).astype(np.int32)).max())


async def _opening(stand: Stand, voice: str, **session: Any) -> tuple[FakePhone, Any]:
    key, call = stand.call(voice=voice, **session)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    return phone, call


@pytest.mark.parametrize("voice", ["sarvam", "cartesia", "gnani", "plivo"])
async def test_a_call_adds_what_the_voice_needs(stand: Stand, voice: str) -> None:
    phone, call = await _opening(stand, voice, speaking={"gain_db": 6.0})
    assert _peak(phone.received) == pytest.approx(_COMES * 1.995, rel=_NEAR)
    await phone.hang_up()
    assert (await report_of(call))["stand_in_why"] == ""


async def test_nothing_is_worked_out_while_the_caller_waits_for_a_sound(
    stand: Stand, monkeypatch: pytest.MonkeyPatch
) -> None:
    loudness._table.cache_clear()
    made_at: list[int] = []
    lift = providers.lifted

    def watched(sound: bytes, gain_db: float | None) -> bytes:
        made_at.append(loudness._table.cache_info().misses)
        return lift(sound, gain_db)

    monkeypatch.setattr(providers, "lifted", watched)
    phone, _ = await _opening(
        stand, "plivo", speaking={"gain_db": 7.0, "stand_in": {**STAND_IN, "gain_db": -3.0}}
    )
    await phone.hang_up()
    assert made_at and set(made_at) == {2} and loudness._table.cache_info().misses == 2


async def test_a_voice_nobody_has_measured_plays_as_it_comes(stand: Stand) -> None:
    phone, _ = await _opening(stand, "plivo")
    assert _peak(phone.received) == pytest.approx(_COMES, rel=_NEAR)
    await phone.hang_up()


@pytest.mark.parametrize("voice", ["cartesia", "plivo"])
async def test_a_stand_in_is_given_its_own_and_not_the_failed_voices(
    stand: Stand, voice: str
) -> None:
    key, call = stand.call(
        voice=voice, speaking={"gain_db": 12.0, "stand_in": {**STAND_IN, "gain_db": -6.0}}
    )
    call.refuse_studio = True
    call.koyal_refuses.extend([(500, "")] * 20)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    assert _peak(phone.received) == pytest.approx(_COMES * 0.501, rel=_NEAR)
    await phone.hang_up()
    assert (await report_of(call))["stand_in_why"] != ""


async def test_an_opening_made_ahead_is_levelled_already_and_played_as_it_is(
    stand: Stand,
) -> None:
    phone, _ = await _opening(stand, "plivo", speaking={"gain_db": 6.0}, opening=opening_sound(2.0))
    assert _peak(phone.received) == pytest.approx(_COMES, rel=_NEAR)
    await phone.hang_up()


async def test_the_last_line_over_http_is_as_loud(stand: Stand) -> None:
    _, call = stand.call(
        voice="plivo", speaking={"gain_db": 6.0, "stand_in": {**STAND_IN, "gain_db": -6.0}}
    )
    session = VoiceSession.model_validate(call.session)
    said = await last_words(worker_settings(stand.doubles), session, "Sorry, goodbye.")
    assert said is not None and said.stand_in
    assert _peak(said.sound) == pytest.approx(_COMES * 0.501, rel=0.01)
    dead = worker_settings(stand.doubles, sarvam_speech_http_url="http://127.0.0.1:9/none")
    own = await last_words(dead, session, "Sorry, goodbye.")
    assert own is not None and not own.stand_in
    assert _peak(own.sound) == pytest.approx(_COMES * 1.995, rel=0.01)
