"""The hearing test (`voice_worker/measure_hearing.py`, `voice_worker/hearing_score.py`): its
scoring, and whole runs against local sockets that answer as each service documents."""

from __future__ import annotations

import asyncio
import base64
import json
import wave
from collections.abc import Awaitable, Callable
from contextlib import suppress
from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
import websockets
from voice_worker import hearing_score as hs
from voice_worker import measure_hearing as m
from voice_worker.settings import BYTES_PER_SECOND, SAMPLE_RATE
from whyb_shared.voice_session import HearingConfig

from voice_worker_tests.doubles import tone

KEY, AUTH_ID, TOKEN = "sarvam-key-of-ours", "SAFAKEACCOUNT", "plivo-token-of-ours"
HEARING = HearingConfig(
    model="saaras:v4", language="te-IN", silence_ms=250, threshold=0.3, min_speech_ms=250
)


def _scored(said: str, heard: str) -> hs.Score:
    return hs.score(hs.read_transcript(said), heard)


# -- the scoring ---------------------------------------------------------------------------------


def test_how_a_word_is_written_is_not_a_mistake() -> None:
    assert hs.words_of("Hello, ₹2,500/- don't!") == ["hello", "2500", "dont"]
    assert hs.words_of("98765 43210") == hs.words_of("౯౮౭౬౫౪౩౨౧౦") == ["9876543210"]
    # A non-joiner inside a Telugu word, and a figure with its suffix.
    assert hs.words_of("లేదు\u200cలేదు") == ["లేదులేదు"]
    assert hs.words_of("10కి") == hs.words_of("10 కి")


def test_mistakes_are_counted_by_what_went_wrong() -> None:
    got = _scored("నేను రేపు వస్తాను అండి", "నేను నిన్న వస్తాను అండి సరే")
    assert (got.words, got.missed, got.wrong, got.extra) == (4, 0, 1, 1)
    got = _scored("నేను రేపు వస్తాను", "నేను వస్తాను")
    assert (got.missed, got.wrong, got.extra) == (1, 0, 0)
    assert got.letter_mistakes == len("రేపు")


def test_a_word_cut_in_two_costs_words_and_no_letters() -> None:
    got = _scored("చేశానండి", "చేశా నండి")
    assert got.mistakes == 2
    assert got.letter_mistakes == 0


def test_any_way_of_writing_a_group_is_right() -> None:
    said = "నాకు {english: appointment|అపాయింట్మెంట్} {tomorrow evening|రేపు} కావాలి {|అండి}"
    for heard in (
        "నాకు appointment రేపు కావాలి",
        "నాకు అపాయింట్మెంట్ tomorrow evening కావాలి అండి",
    ):
        got = _scored(said, heard)
        assert (got.mistakes, got.letter_mistakes) == (0, 0)
        assert got.kinds["english"] == [2, 2]


def test_numbers_names_and_english_are_counted_apart() -> None:
    said = "నా పేరు {name: వర్ష|Varsha} నంబర్ 98765 43210 loan కావాలి"
    got = _scored(said, "నా పేరు హర్ష నంబర్ 9876543211 loan కావాలి")
    assert got.kinds == {"number": [0, 1], "name": [0, 1], "english": [1, 1]}
    assert ("name", "వర్ష | varsha", "హర్ష") in got.lost
    assert ("number", "9876543210", "9876543211") in got.lost


def test_a_made_up_word_beside_a_name_does_not_spoil_the_name() -> None:
    got = _scored("పేరు {name: వర్ష} అండి", "పేరు వర్ష గారు అండి")
    assert (got.extra, got.kinds["name"]) == (1, [1, 1])


def test_a_short_answer_is_right_heard_wrongly_or_not_heard() -> None:
    said = "ఆ\nచేశాను\nలేదు\nనేను రేపు సాయంత్రం వస్తాను"
    got = _scored(said, "చేశాను లేదా నేను రేపు సాయంత్రం వస్తాను")
    assert got.short == {"right": 1, "heard wrongly": 1, "not heard": 1}


def test_nothing_said_and_nothing_heard_are_both_scored() -> None:
    assert _scored("", "హలో").extra == 1
    got = _scored("ఆ", "")
    assert (got.missed, got.letter_mistakes, got.short["not heard"]) == (1, 1, 1)


@pytest.mark.parametrize("text", ["{వర్ష", "వర్ష}", "ఆ {}", "ఆ {name: | }"])
def test_a_transcript_that_cannot_be_read_is_refused(text: str) -> None:
    with pytest.raises(hs.TranscriptError, match="line 1"):
        hs.read_transcript(text)


def test_speech_is_found_against_the_lines_own_noise() -> None:
    hiss = tone(1.0, hertz=1000, loud=150)
    spoken = hs.speech_in(hiss + tone(0.4) + hiss + tone(0.3) + hiss)
    assert [(round(a, 1), round(b, 1)) for a, b in spoken] == [(1.0, 1.4), (2.4, 2.7)]
    assert hs.speech_in(hiss) == []
    assert hs.speech_in(b"") == []
    # Cut close around one word, there is no quiet to judge it by.
    assert hs.speech_in(tone(0.3)) == [(0.0, pytest.approx(0.3))]


def test_a_pause_inside_a_sentence_is_one_stretch() -> None:
    quiet = bytes(int(BYTES_PER_SECOND * 0.3))
    long = bytes(BYTES_PER_SECOND)
    assert len(hs.speech_in(long + tone(0.4) + quiet + tone(0.4) + long)) == 1


def test_a_wait_runs_from_the_end_of_speech_to_the_first_final_after_it() -> None:
    spoken = [(1.0, 2.0), (4.0, 5.0), (7.0, 7.2)]
    assert hs.waits(spoken, [(1.5, "a"), (2.1, "."), (2.4, "b"), (8.0, "c")]) == [400, None, 800]


# -- the two services, on local sockets -----------------------------------------------------------


Serve = Callable[[Any], Awaitable[None]]


@pytest.fixture(autouse=True)
def _quick(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(m, "_BEFORE_S", 0.1)
    monkeypatch.setattr(m, "_AFTER_S", 0.2)
    monkeypatch.setattr(m, "_LAST_WORDS_S", 0.3)
    monkeypatch.setattr(m, "RESULTS", tmp_path / "hearing-test")


class _Far:
    """Both services at once; `sound` is what each was sent."""

    def __init__(self) -> None:
        self.sound = {"sarvam": b"", "mayna": b""}
        self.requests: dict[str, Any] = {}
        self.words = {"sarvam": "నేను వస్తాను", "mayna": "నేను వస్తాను."}

    async def serve(self, socket: Any) -> None:
        with suppress(websockets.ConnectionClosed):
            if "/STT/Realtime/" in socket.request.path:
                await self._mayna(socket)
            else:
                await self._sarvam(socket)

    async def _sarvam(self, socket: Any) -> None:
        self.requests["sarvam"] = socket.request
        await socket.send(json.dumps({"event": "session.begin", "request_id": "r"}))
        async for message in socket:
            told = json.loads(message)
            if told["event"] == "audio_input":
                self.sound["sarvam"] += base64.b64decode(told["audio"])
            elif told["event"] == "end":
                await socket.send(json.dumps({"event": "transcript.partial", "text": "నే"}))
                await socket.send(
                    json.dumps({"event": "transcript.final", "text": self.words["sarvam"]})
                )
                await socket.send(json.dumps({"event": "session.end"}))

    async def _mayna(self, socket: Any) -> None:
        self.requests["mayna"] = socket.request
        async for message in socket:
            if isinstance(message, bytes):
                self.sound["mayna"] += message
            elif json.loads(message) == {"type": "CloseStream"}:
                for final, text in ((False, "నే"), (True, self.words["mayna"])):
                    result = {
                        "type": "Results",
                        "is_final": final,
                        "channel": {"alternatives": [{"transcript": text}]},
                    }
                    await socket.send(json.dumps(result))
                await socket.send(json.dumps({"type": "Metadata", "duration": 1.0}))
                return


async def _run(serve: Serve, what: Callable[[str], Awaitable[Any]], **server: Any) -> Any:
    async with websockets.serve(serve, "127.0.0.1", 0, **server) as far:
        port = next(iter(far.sockets)).getsockname()[1]
        return await what(f"ws://127.0.0.1:{port}")


def _services(url: str) -> list[m.Service]:
    return [
        m.sarvam(KEY, HEARING, url + "/ws"),
        m.mayna(AUTH_ID, TOKEN, ["te", "en"], url + "/v1/Account/{auth_id}/STT/Realtime/"),
    ]


async def test_both_services_hear_the_same_sound_as_each_documents() -> None:
    far = _Far()
    clip = m.Clip("one", tone(0.3), hs.read_transcript("నేను వస్తాను"))
    began = asyncio.get_running_loop().time()
    found = await _run(far.serve, lambda url: m.compare([clip], _services(url)))
    # At the speed of a call, never faster: Mayna takes 1.25 times that at the most.
    assert asyncio.get_running_loop().time() - began >= 0.55
    assert far.sound["sarvam"] == far.sound["mayna"]
    assert clip.pcm in far.sound["mayna"]
    for name in ("Sarvam", "Mayna"):
        mine = found[0]["heard"][name]
        assert (mine["failed"], mine["score"].mistakes) == ("", 0)
        assert mine["waits_ms"][0] >= 100

    asked = {k: v[0] for k, v in parse_qs(urlsplit(far.requests["mayna"].path).query).items()}
    assert asked == {
        "model": "mayna-v1",
        "encoding": "linear16",
        "sample_rate": "8000",
        "endpointing": "192",
        "mayna_punct_hold": "0",
        "language": "multi",
        "mayna_languages": "te,en",
        "interim_results": "true",
        "vad_events": "true",
    }
    login = base64.b64encode(f"{AUTH_ID}:{TOKEN}".encode()).decode()
    assert far.requests["mayna"].headers["Authorization"] == f"Basic {login}"
    assert far.requests["sarvam"].headers["API-SUBSCRIPTION-KEY"] == KEY
    asked = {k: v[0] for k, v in parse_qs(urlsplit(far.requests["sarvam"].path).query).items()}
    assert (asked["model"], asked["language_code"]) == ("saaras:v4", "te-IN")
    assert (asked["sample_rate"], asked["stream_type"]) == ("8000", "fast")


async def _fails(serve: Serve, which: int = 1, **server: Any) -> str:
    heard = await _run(
        serve, lambda url: m.hear(_services(url)[which], bytes(BYTES_PER_SECOND // 5)), **server
    )
    failed: str = heard.failed
    return failed


async def test_a_service_that_fails_says_which_way_and_nothing_secret() -> None:
    async def out_of_money(socket: Any) -> None:
        error = {"type": "error", "code": "insufficient_balance", "message": f"{AUTH_ID} {TOKEN}"}
        await socket.send(json.dumps(error))
        await socket.close(1008)

    async def cut(socket: Any) -> None:
        await socket.close(1013)

    async def done_early(socket: Any) -> None:
        await socket.send(json.dumps({"type": "Metadata"}))
        await socket.wait_closed()

    async def nonsense(socket: Any) -> None:
        await socket.send(json.dumps({"type": "Results", "is_final": True}))
        await socket.wait_closed()

    assert await _fails(out_of_money) == "insufficient_balance"
    assert await _fails(cut) == "closed, 1013"
    assert await _fails(done_early) == "stopped too early"
    assert await _fails(nonsense) == "unreadable message"

    def refuse(connection: Any, request: Any) -> Any:
        body = json.dumps({"code": "unauthorized", "error": f"{AUTH_ID} {TOKEN}"})
        return connection.respond(HTTPStatus.UNAUTHORIZED, body)

    assert await _fails(cut, process_request=refuse) == "HTTP 401, unauthorized"


async def test_sarvams_fatal_error_fails_the_clip_and_a_small_one_does_not() -> None:
    def serve(fatal: bool) -> Serve:
        async def run(socket: Any) -> None:
            await socket.send(json.dumps({"event": "session.begin"}))
            error = {"event": "error", "code": "rate_limited", "is_fatal": fatal}
            await socket.send(json.dumps(error))
            await socket.wait_closed()

        return run

    assert await _fails(serve(True), 0) == "rate_limited"
    # It never says goodbye either, which loses nothing it heard.
    assert await _fails(serve(False), 0) == ""


async def test_nobody_there_is_a_failure_and_not_a_crash() -> None:
    heard = await m.hear(_services("ws://127.0.0.1:1")[1], b"")
    assert heard.failed and TOKEN not in heard.failed and AUTH_ID not in heard.failed


# -- the command ---------------------------------------------------------------------------------


def _wav(path: Path, pcm: bytes, *, channels: int = 1, rate: int = SAMPLE_RATE) -> None:
    with wave.open(str(path), "wb") as out:
        out.setnchannels(channels)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(pcm)


def test_the_callers_side_of_our_own_recording_is_the_left(tmp_path: Path) -> None:
    _wav(tmp_path / "call.wav", b"\x01\x00\x02\x00" * 50, channels=2)
    (tmp_path / "call.txt").write_text("\ufeffఆ", encoding="utf-8")
    (clip,) = m.read_clips(tmp_path)
    assert clip.pcm == b"\x01\x00" * 50
    assert clip.said[0].ways == (("ఆ",),)


def test_a_folder_that_cannot_be_used_is_refused_in_words(tmp_path: Path) -> None:
    with pytest.raises(m.HearingTestError, match=r"no \.wav file"):
        m.read_clips(tmp_path)
    _wav(tmp_path / "a.wav", bytes(100), rate=16000)
    with pytest.raises(m.HearingTestError, match=r"no a\.txt beside it"):
        m.read_clips(tmp_path)
    (tmp_path / "a.txt").write_text("ఆ", encoding="utf-8")
    with pytest.raises(m.HearingTestError, match="16000 Hz"):
        m.read_clips(tmp_path)
    (tmp_path / "a.wav").write_bytes(b"ID3 an MP3")
    with pytest.raises(m.HearingTestError, match="not a plain WAV"):
        m.read_clips(tmp_path)
    _wav(tmp_path / "a.wav", bytes(100))
    (tmp_path / "a.txt").write_text("ఆ", encoding="utf-16")
    with pytest.raises(m.HearingTestError, match="UTF-8"):
        m.read_clips(tmp_path)


def _folder(tmp_path: Path) -> Path:
    folder = tmp_path / "clips"
    folder.mkdir()
    _wav(folder / "one.wav", tone(0.3))
    (folder / "one.txt").write_text("నేను {name: వర్ష}", encoding="utf-8")
    return folder


async def test_without_yes_and_without_keys_nothing_is_sent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def never(*_: Any) -> None:
        raise AssertionError("something was sent")

    monkeypatch.setattr(m, "compare", never)
    for name in m.KEYS:
        monkeypatch.delenv(name, raising=False)
    folder = str(_folder(tmp_path))
    assert await m._main([folder]) == 0
    assert "Nothing was sent" in capsys.readouterr().err
    with pytest.raises(m.HearingTestError, match="SARVAM_VOICE_API_KEY, PLIVO_AUTH_ID"):
        await m._main([folder, "--yes"])


async def test_the_screen_holds_no_words_and_no_file_holds_a_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    far = _Far()
    far.words["mayna"] = "నేను హర్ష"
    for name, value in zip(m.KEYS, (KEY, AUTH_ID, TOKEN), strict=True):
        monkeypatch.setenv(name, value)
    folder = _folder(tmp_path)

    async def run(url: str) -> int:
        services = dict(zip(("sarvam", "mayna"), _services(url), strict=True))
        for name, service in services.items():
            monkeypatch.setattr(m, name, lambda *_, service=service: service)
        return await m._main([str(folder), "--yes"])

    assert await _run(far.serve, run) == 0
    shown = capsys.readouterr()
    (kept,) = (tmp_path / "hearing-test").glob("results-*.json")
    written = kept.read_text(encoding="utf-8")
    assert "హర్ష" in written and "వర్ష" in written
    for text in (shown.out, shown.err):
        assert not any("\u0c00" <= ch <= "\u0c7f" for ch in text)
    for secret in (KEY, AUTH_ID, TOKEN):
        assert secret not in shown.out + shown.err + written
    table = {line[:44].strip(): line[44:].split() for line in shown.out.splitlines()}
    assert table["names right"] == ["0", "of", "1", "0", "of", "1"]
    assert table["word mistakes"] == ["50.0%", "50.0%"]


def test_a_clip_one_service_failed_is_left_out_for_both() -> None:
    def clip(name: str, sarvam: str | None, mayna: str | None) -> dict[str, Any]:
        said = hs.read_transcript("ఆ")
        return {
            "name": name,
            "heard": {
                service: {
                    "failed": "" if text is not None else "at_capacity",
                    "score": None if text is None else hs.score(said, text),
                    "waits_ms": [300] if text else [None],
                }
                for service, text in (("Sarvam", sarvam), ("Mayna", mayna))
            },
        }

    clips = [clip("a", "ఆ", "ఆ"), clip("b", "", None), clip("c", "ఆ", "")]
    table = hs.report(clips, ["Sarvam", "Mayna"])
    rows = {line[:44].strip(): line[44:].split() for line in table.splitlines()}
    assert "failed: at_capacity" in table
    assert rows["OVERALL, 2 of 3 clips, finished by all"] == ["Sarvam", "Mayna"]
    assert rows["words said"] == ["2", "2"]
    assert rows["short answers not heard"] == ["0", "1"]
    assert rows["speech that got no final words"] == ["0", "1"]
    assert rows["end of speech to final words, median ms"] == ["300", "300"]
    assert "(1 stretches" in table


def test_git_and_the_images_leave_the_recordings_out() -> None:
    root = Path(m.__file__).resolve().parents[3]
    for name in (".gitignore", ".dockerignore"):
        lines = (root / name).read_text(encoding="utf-8").splitlines()
        assert "apps/voice-worker/hearing-test" in [line.rstrip("/") for line in lines], name
