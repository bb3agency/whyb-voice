"""The documents Plivo is given to ring several people for one caller, and what it tells us of each
phone (`voice-runtime/carrier_routes`, D-1380)."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4
from xml.etree import ElementTree

import carrier_routes
import httpx
import pytest
from apps.api.core.settings import get_settings
from apps.api.reliability import call_claims
from apps.api.reliability.call_claims import also_claim, hand_over_address, read_claim
from apps.api.reliability.engine_intake_keys import sign_call_claim
from main import app as voice_app
from tests.own_loop_fakes import LOOP_SETTINGS, plivo_holds_the_test_token, sign_as_plivo

OURS = "+918040000001"
TEAM = [f"+9198765000{n:02d}" for n in range(1, 11)]
RAVI, SITA, ANIL = TEAM[:3]
REF = f"pipecat:{uuid4()}:{uuid4()}"


@pytest.fixture(autouse=True)
def _deployment(monkeypatch: pytest.MonkeyPatch) -> None:
    for name, value in LOOP_SETTINGS.items():
        monkeypatch.setattr(get_settings(), name, value)
    monkeypatch.setattr(carrier_routes, "plivo_tokens", plivo_holds_the_test_token)


@pytest.fixture
async def hooks() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=voice_app),
        base_url="http://hooks",
        event_hooks={"request": [sign_as_plivo]},
    ) as client:
        yield client


@pytest.fixture
def taken_in(monkeypatch: pytest.MonkeyPatch) -> list[Any]:
    """Every callback as it would be written to the inbox, which keeps one of each name."""
    seen: list[Any] = []

    async def settle(work: Any, *_: Any, **__: Any) -> dict[str, str]:
        seen.append(work)
        return {"status": "accepted"}

    monkeypatch.setattr(carrier_routes, "settle", settle)
    return seen


def _address(people: list[str], *, together: bool, number: int = 1) -> str:
    return hand_over_address(
        "http://hooks",
        "plivo",
        ref=REF,
        to=people[0],
        also=people[1:],
        together=together,
        caller_id=OURS,
        number=number,
    )


def _dial(document: str) -> ElementTree.Element:
    dial = ElementTree.fromstring(document).find("Dial")
    assert dial is not None, document
    return dial


def _rung(document: str) -> list[str]:
    return [f"+{number.text}" for number in _dial(document).findall("Number")]


def _next(document: str, attribute: str) -> str:
    return str(_dial(document).get(attribute)).split("example.test")[-1]


async def test_an_urgent_caller_rings_everybody_in_one_dial_with_no_key_and_no_words(
    hooks: httpx.AsyncClient, taken_in: list[Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "urgent_ring_seconds", 21)
    document = (await hooks.post(_address(TEAM, together=True))).text
    assert _rung(document) == TEAM
    dial = _dial(document)
    assert (dial.get("timeout"), dial.get("callerId")) == ("21", OURS[1:])
    assert not {"confirmKey", "confirmSound"} & set(dial.keys())
    back = await hooks.post(
        _next(document, "action"), data={"DialALegUUID": "c", "DialStatus": "no-answer"}
    )
    assert "<Stream" in back.text, "nobody is left to ring, so the agent has them again"
    assert all(number[1:] not in _next(document, "action") for number in TEAM)


async def test_people_are_rung_one_after_another_without_the_agent_between_them(
    hooks: httpx.AsyncClient, taken_in: list[Any]
) -> None:
    document = (await hooks.post(_address(TEAM, together=False, number=2))).text
    rung = []
    for turn in range(len(TEAM)):
        rung += _rung(document)
        assert _dial(document).get("timeout") == str(get_settings().hand_over_ring_seconds)
        document = (
            await hooks.post(
                _next(document, "action"), data={"DialALegUUID": "c", "DialStatus": "busy"}
            )
        ).text
        assert taken_in[-1].event_name == "person:busy:2" + (f":next-{turn}" if turn else "")
    assert rung == TEAM
    assert "<Stream" in document


@pytest.mark.parametrize("status", ["completed", "cancel"])
async def test_nobody_else_is_rung_once_they_talked_or_the_caller_has_gone(
    hooks: httpx.AsyncClient, taken_in: list[Any], status: str
) -> None:
    document = (await hooks.post(_address([RAVI, SITA], together=False))).text
    over = await hooks.post(
        _next(document, "action"), data={"DialALegUUID": "c", "DialStatus": status}
    )
    assert "<Dial" not in over.text and "<Hangup/>" in over.text


async def test_who_else_is_rung_must_be_in_our_own_hand_and_of_this_call(
    hooks: httpx.AsyncClient, taken_in: list[Any]
) -> None:
    address = _address([RAVI, SITA], together=True)
    other = also_claim(f"pipecat:{uuid4()}:{uuid4()}", to=[ANIL])
    for named in (
        {"also_signature": "0"},
        {"also": other, "also_signature": sign_call_claim(other)},
    ):
        forged = str(httpx.URL(address).copy_merge_params(named))
        assert _rung((await hooks.post(forged)).text) == [RAVI]


async def test_a_voice_runtime_that_does_not_know_of_the_others_rings_the_first() -> None:
    """The API may be newer than it for a few minutes. What the older one reads of the address is
    what it always held."""
    asked = parse_qs(urlsplit(_address([RAVI, SITA], together=True)).query)
    who = read_claim(asked["claim"][0], asked["signature"][0])
    assert who is not None and who.hands_over and (who.to_number, who.also) == (RAVI, ())
    assert len(asked["claim"][0]) <= 200 and len(asked["signature"][0]) <= 200


async def test_an_old_name_for_who_is_next_sends_the_caller_back_to_the_agent(
    hooks: httpx.AsyncClient, taken_in: list[Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    document = (await hooks.post(_address([RAVI, SITA], together=False))).text
    monkeypatch.setattr(call_claims, "CLAIM_FRESH_S", -10)
    late = await hooks.post(
        _next(document, "action"), data={"DialALegUUID": "c", "DialStatus": "busy"}
    )
    assert "<Dial" not in late.text and "<Stream" in late.text


async def test_each_phones_word_is_kept_apart_and_only_its_repeat_is_a_repeat(
    hooks: httpx.AsyncClient, taken_in: list[Any]
) -> None:
    document = (await hooks.post(_address([RAVI, SITA], together=True))).text
    tell = _next(document, "callbackUrl")
    for leg, seconds in (("leg-1", "0"), ("leg-2", "90"), ("leg-2", "90")):
        said = {"DialALegUUID": "c", "DialBLegUUID": leg, "DialAction": "hangup"}
        answer = await hooks.post(tell, data={**said, "DialBLegDuration": seconds})
        assert answer.status_code == 202, answer.text
    names = [work.event_name for work in taken_in]
    assert names == ["person:hangup:leg-1", "person:hangup:leg-2", "person:hangup:leg-2"]
