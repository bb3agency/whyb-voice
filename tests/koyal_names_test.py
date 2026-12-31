"""How a client's names reach a Koyal voice as Plivo's pronunciation dictionary: which rules are
made, keeping Plivo and our books together, and that no call ever depends on it."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator, Iterator
from typing import Any

import httpx
import pytest
from apps.api.core.alerting import alert_scope
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import koyal_dictionaries as dictionaries
from apps.api.engine import koyal_voices, opening_promises, opening_sound, voice_sessions
from apps.api.engine.pipecat import PipecatEngine
from apps.api.engine.voice_records import read_agent
from apps.workers import koyal_upkeep, retention
from arq import Retry
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from tests.company_voice_support import opened
from tests.koyal_voices_test import ACCOUNT, EVERY_VOICE, MAN, TOKEN, _wav
from tests.own_call_loop_test import Place, carrier, config, loop, make_place
from tests.own_loop_fakes import FakeCarrier
from whyb_shared.call_script import PRONOUNCE_LEAD, business_names_section
from whyb_shared.engine import AgentConfig
from whyb_shared.voice_session import SpeakingConfig

#: Fixtures of another file, used here by name.
__all__ = ["carrier", "loop"]

pytestmark = pytest.mark.rls

BASE = f"/v1/Account/{ACCOUNT}/TTS/"


class FakeAccount:
    """The parts of Plivo's speech API that are not voices, as its pages give them."""

    def __init__(self) -> None:
        self.held: dict[str, dict[str, Any]] = {}
        self.models = ["koyal-v1"]
        self.refuses_marks = False
        self.down = 0
        self.asked: list[httpx.Request] = []

    def told(self, method: str) -> list[dict[str, Any]]:
        return [json.loads(r.content or b"{}") for r in self.asked if r.method == method]

    def _refused(self, param: str) -> httpx.Response:
        body = {"error": "no", "code": "invalid_request", "number": 8100, "param": param}
        return httpx.Response(400, json=body)

    def _absent(self, **more: str) -> httpx.Response:
        return httpx.Response(404, json={"code": "not_found", "number": 7040, **more})

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request)
        if self.down:
            return httpx.Response(self.down, json={"code": "backend_error", "number": 5040})
        path = request.url.path.removeprefix(BASE)
        body = json.loads(request.content) if request.content else {}
        if path == "":
            named = body.get("pronunciation_dictionary_id")
            if named is not None and named not in self.held:
                return self._absent(param="pronunciation_dictionary_id")
            sound = _wav(bytes(range(256)) * 80, 0)
            return httpx.Response(200, content=sound, headers={"content-type": "audio/wav"})
        if path == "Models/":
            return self._page([{"model_id": m, "languages": ["te"]} for m in self.models])
        kind, _, vendor_id = path.strip("/").partition("/")
        assert kind == "PronunciationDictionaries", path
        if request.method == "GET":
            return self._page(list(self.held.values()))
        for at, rule in enumerate(body.get("rules", [])):
            assert set(rule) == {"word", "kind", "value"} and rule["kind"] == "respell"
            if self.refuses_marks and any("\u0c3e" <= c <= "\u0c4d" for c in rule["value"]):
                return self._refused(f"rules.{at}")
            if rule["value"] == "refused":
                return self._refused(f"rules.{at}")
        if request.method == "POST":
            if len(self.held) >= 100:
                return self._refused("name")
            vendor_id = f"pd_{uuid.uuid4().hex}"
            self.held[vendor_id] = {
                "pronunciation_dictionary_id": vendor_id,
                "description": "",
                "version": 1,
                **body,
            }
            return httpx.Response(200, json={**self.held[vendor_id], "message": "created"})
        if vendor_id not in self.held:
            return self._absent()
        if request.method == "DELETE":
            del self.held[vendor_id]
            return httpx.Response(200, json={"message": "deleted"})
        held = self.held[vendor_id]
        held.update(body, version=held["version"] + 1)
        return httpx.Response(200, json=held)

    def _page(self, objects: list[Any]) -> httpx.Response:
        return httpx.Response(200, json={"meta": {"next": None}, "objects": objects})


@pytest.fixture
def plivo() -> Iterator[FakeAccount]:
    fake = FakeAccount()
    koyal_voices.set_koyal_client(
        httpx.AsyncClient(transport=httpx.MockTransport(fake), base_url="https://vendor.test")
    )
    yield fake
    koyal_voices.set_koyal_client(None)


@pytest.fixture
def account(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", ACCOUNT)
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", TOKEN)


@pytest.fixture
def switched_on(account: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", True)


@pytest.fixture(autouse=True)
async def _nothing_left() -> AsyncIterator[None]:
    async def clear() -> None:
        for key in await get_redis().keys("whyb:koyal:*"):
            await get_redis().delete(key)
        await get_redis().delete("whyb:fleet-walk:koyal_upkeep")

    await clear()
    yield
    await clear()


def script(own: str = "", business: list[tuple[str, str]] | None = None) -> str:
    body = "Answer questions about the shop."
    if own:
        body += f"\n{PRONOUNCE_LEAD}{own}"
    return body + ("\n\n" + business_names_section(business, body) if business else "")


def on_koyal(place: Place, prompt: str, **more: Any) -> AgentConfig:
    more = {"system_prompt": prompt, "engine_voice_id": MAN, **more}
    return config(place.tenant, place.agent, **more)


async def koyal_place(prompt: str, **more: Any) -> Place:
    return await make_place(engine_voice_id=MAN, system_prompt=prompt, **more)


async def book(place: Place) -> tuple[Any, ...] | None:
    async with tenant_session(place.tenant) as session:
        row = (
            await session.execute(
                text(
                    "SELECT vendor_id, version, rules, held_digest = wanted_digest "
                    "FROM voice_dictionaries"
                )
            )
        ).first()
    return tuple(row) if row is not None else None


async def promised(place: Place, job: str) -> int:
    async with untenanted_session() as session:
        rows = await session.scalars(
            text("SELECT payload FROM outbox_messages WHERE job = :job"), {"job": job}
        )
        return sum(str(place.tenant) in json.dumps(payload) for payload in rows)


async def sync(place: Place, attempt: int = 1) -> str:
    return await koyal_upkeep.sync_koyal_dictionary(
        {"job_try": attempt}, {"tenant_id": str(place.tenant)}
    )


async def speaking_of(place: Place, *, own_voice: bool = True) -> SpeakingConfig:
    async with tenant_session(place.tenant) as session:
        agent = await read_agent(place.ref, session)
    return voice_sessions.build_session(
        agent,
        voice_sessions.SessionCall(
            ref="", direction="inbound", time_limit_s=60, values={}, own_voice=own_voice
        ),
    ).speaking


# --- the rules ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("said", "form"),
    [
        ("Shree Estates", "Shree Estates"),
        ("  plee \u2011 voh ", "plee voh"),
        ("plee\u2011voh", "plee-voh"),
        ("D\u2019Souza", "D'Souza"),
        ("S.B.I.", "S B I"),
        ("koh-", "koh"),
        ("a--b", "a-b"),
        ("వర్ష\u200c గారు", "వర్ష గారు"),
        ("koh 4", None),
        ("కొత్త ౪", None),
        ("...", None),
        ("a" * 121, None),
    ],
)
def test_a_way_of_saying_a_name_is_put_in_the_form_plivo_takes(said: str, form: str | None) -> None:
    assert dictionaries.respelled(said) == form


def _rules(*agents: AgentConfig) -> dict[str, str]:
    return {rule.word: rule.value for rule in dictionaries.rules_for(agents)}


def _agent(prompt: str, **more: Any) -> AgentConfig:
    return config(uuid.uuid4(), uuid.uuid4(), system_prompt=prompt, **more)


def test_the_businesss_names_come_first_and_win_over_an_agents_own() -> None:
    one = _agent(script('Varsha as "Varshaa"; Teja as "Thayja"', [("Kiran  Rao", "Kirun Rao")]))
    two = _agent(script("", [("Kiran Rao", "Kirun Rao"), ("Teja", "Tejaa")]))
    assert list(_rules(one, two).items()) == [
        ("Kiran Rao", "Kirun Rao"),
        ("Teja", "Tejaa"),
        ("Varsha", "Varshaa"),
    ]


def test_a_name_two_agents_say_two_ways_has_no_rule() -> None:
    one, two = _agent(script('Teja as "Thayja"')), _agent(script('Teja as "Tejaa"'))
    assert _rules(one) == {"Teja": "Thayja"} and _rules(one, two) == {}


def test_a_rule_never_changes_what_is_said_as_taught_or_as_it_is_written() -> None:
    names = 'Sri Estates as "Shree Estates"; Estates as "Es tates"; Rao as "Raavu"'
    assert _rules(_agent(script(names))) == {"Sri Estates": "Shree Estates", "Rao": "Raavu"}
    assert _rules(_agent(script(names), business="Rao Motors")) == {"Sri Estates": "Shree Estates"}
    whole = _agent(script('Rao Motors as "Raavu Motors"'), business="Rao Motors")
    assert _rules(whole) == {"Rao Motors": "Raavu Motors"}, "the name itself is taught"


@pytest.mark.parametrize(
    ("names", "opening"),
    [
        ('AI as "yay eye"', "Hello."),
        ('recorded as "ree corded"', "Hello."),
        ('assistant as "sahayak"', "Hello, this is an AI assistant."),
        ('call as "kaal"', "Hello. This call is recorded."),
    ],
)
def test_a_notice_still_says_what_it_says(names: str, opening: str) -> None:
    from whyb_shared.opening_notices import says_ai, says_recorded

    for word, value in _rules(_agent(script(names), opening_line=opening)).items():
        said = opening.replace(word, value)
        assert says_ai(said) == says_ai(opening)
        assert says_recorded(said) == says_recorded(opening)
    assert not {"AI", "recorded"} & set(_rules(_agent(script(names), opening_line=opening)))


def test_a_rule_that_would_take_a_notice_away_is_left_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(dictionaries, "says_ai", lambda line: "robot helper" in line)
    monkeypatch.setattr(dictionaries, "says_recorded", lambda line: "kept on tape" in line)
    opening = "Hi, a robot helper here. This is kept on tape. Bye."
    names = 'helper as "hel par"; tape as "taip"; Bye as "Bai"'
    assert _rules(_agent(script(names), opening_line=opening)) == {"Bye": "Bai"}


def test_what_plivo_cannot_hold_is_left_out_and_a_hundred_rules_is_the_most() -> None:
    long = "x" * 101
    assert _rules(_agent(script(f'{long} as "short"; Flat 4 as "Flat 4"; Sri as "Shree"'))) == {
        "Sri": "Shree"
    }
    letters = [f"Na{chr(97 + n // 26)}{chr(97 + n % 26)}" for n in range(120)]
    many = "; ".join(f'{name} as "{name}ooo"' for name in letters)
    assert len(dictionaries.rules_for([_agent(script(many))])) == 100


# --- while the voices are off ---------------------------------------------------------------------


async def test_while_they_are_off_nothing_is_sent_kept_or_promised(
    carrier: FakeCarrier, account: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    assert await book(place) is None and await promised(place, "sync_koyal_dictionary") == 0
    assert await sync(place) == "none" and not plivo.asked
    assert not await dictionaries.behind(place.tenant, [])
    speaking = await speaking_of(place, own_voice=False)
    assert speaking.dictionary_id is None and speaking.dictionary_version is None


async def test_with_no_account_the_jobs_do_nothing(
    carrier: FakeCarrier, plivo: FakeAccount, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", None)
    assert await koyal_upkeep.koyal_upkeep({}) == "off"
    assert await koyal_upkeep.compare_koyal_usage({}) == "off"
    assert await dictionaries.bring_up(uuid.uuid4()) == "off" and not plivo.asked


def test_openings_kept_before_there_were_dictionaries_are_still_the_same_sound() -> None:
    speaking = SpeakingConfig(provider="plivo", model="koyal-v1", voice="v", language="te-IN")
    first = speaking.model_copy(update={"dictionary_id": "pd_1", "dictionary_version": 1})
    second = first.model_copy(update={"dictionary_version": 2})
    keys = {opening_sound.key_of("Hello", s) for s in (speaking, first, second)}
    assert len(keys) == 3, "a changed dictionary makes the opening again"


# --- keeping the two together ---------------------------------------------------------------------


async def test_saving_an_agent_teaches_its_names_and_the_opening_waits_for_them(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    assert await promised(place, "sync_koyal_dictionary") == 1
    assert await promised(place, "make_opening_sound") == 0, "not bought twice"
    assert (await speaking_of(place)).dictionary_id is None, "no call waits for it"

    assert await sync(place) == "made"
    [held] = plivo.held.values()
    assert held["name"] == f"whyb-{get_settings().app_env}-{place.tenant}"
    assert held["rules"] == [{"word": "Varsha", "kind": "respell", "value": "Varshaa"}]
    vendor_id = held["pronunciation_dictionary_id"]
    assert await book(place) == (vendor_id, 1, 1, True)
    speaking = await speaking_of(place)
    assert (speaking.dictionary_id, speaking.dictionary_version) == (vendor_id, 1)
    assert (await speaking_of(place, own_voice=False)).dictionary_id is None, "Sarvam has none"
    assert await promised(place, "make_opening_sound") == 1

    assert await opening_sound.make(place.ref) == "made"
    spoken = plivo.told("POST")[-1]
    assert spoken["pronunciation_dictionary_id"] == vendor_id
    assert await koyal_voices.spoken_here() == len(spoken["text"])
    await opening_promises.have_opening_made(place.ref)
    assert await opening_promises.have_koyal_openings_made(place.tenant) == 0
    assert await promised(place, "sync_koyal_dictionary") == 1, "nothing changed"


async def test_a_changed_name_takes_the_dictionary_out_of_use_until_plivo_has_it(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await sync(place)
    await PipecatEngine().update_agent(place.ref, on_koyal(place, script('Varsha as "Vursha"')))
    assert (await speaking_of(place)).dictionary_id is None
    assert await sync(place) == "made"
    speaking = await speaking_of(place)
    assert speaking.dictionary_version == 2 and speaking.dictionary_id in plivo.held
    assert plivo.told("PATCH") == [
        {"rules": [{"word": "Varsha", "kind": "respell", "value": "Vursha"}]}
    ]
    assert await sync(place) == "kept" and len(plivo.told("PATCH")) == 1


async def test_a_call_is_given_it(
    carrier: FakeCarrier, loop: httpx.AsyncClient, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await sync(place)
    session = await opened(loop, place, voices=EVERY_VOICE)
    assert session["speaking"]["dictionary_id"] in plivo.held
    assert ["Varsha", "Varshaa"] in [list(name) for name in session["said_names"]]


async def test_an_agent_that_leaves_koyal_or_teaches_nothing_takes_its_dictionary_away(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await sync(place)
    await PipecatEngine().update_agent(
        place.ref, on_koyal(place, script('Varsha as "Varshaa"'), engine_voice_id="sarvam-v3-priya")
    )
    assert await promised(place, "make_opening_sound") == 2, "a Sarvam opening does not wait"
    assert await sync(place) == "removed" and not plivo.held and await book(place) is None
    assert await sync(place) == "none"


async def test_a_deleted_agents_names_are_taken_from_the_dictionary_of_the_others(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    other = config(
        place.tenant, uuid.uuid4(), engine_voice_id=MAN, system_prompt=script('Teja as "Thayja"')
    )
    gone = await PipecatEngine().create_agent(other)
    await sync(place)
    asked = await promised(place, "sync_koyal_dictionary")
    await PipecatEngine().delete_agent(gone)
    assert await promised(place, "sync_koyal_dictionary") == asked + 1
    assert (await speaking_of(place)).dictionary_id is None, "it still teaches the gone agent's"
    assert await sync(place) == "made"
    [held] = plivo.held.values()
    assert [rule["word"] for rule in held["rules"]] == ["Varsha"]


async def test_an_archived_agent_no_longer_decides_how_a_name_is_said(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    from apps.api.agents.lifecycle import archive_agent, create_agent

    place = await koyal_place(script('Teja as "Tejaa"'))
    async with tenant_session(place.tenant) as session:
        archived = await create_agent(
            session,
            tenant_id=place.tenant,
            name="Meera",
            direction="inbound",
            language_primary="te-IN",
        )
    old = config(
        place.tenant, archived, engine_voice_id=MAN, system_prompt=script('Teja as "Thayja"')
    )
    ref = await PipecatEngine().create_agent(old)
    assert await sync(place) == "removed", "taught two ways, so in no dictionary"
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE agents SET engine_agent_ref = :r WHERE id = :a"),
            {"r": ref, "a": archived},
        )
        asked = await promised(place, "sync_koyal_dictionary")
        await archive_agent(session, tenant_id=place.tenant, agent_id=archived)
    assert await promised(place, "sync_koyal_dictionary") == asked + 1
    assert await sync(place) == "made"
    [held] = plivo.held.values()
    assert held["rules"] == [{"word": "Teja", "kind": "respell", "value": "Tejaa"}]


async def test_a_voice_put_back_by_the_settings_check_brings_its_names_and_its_opening(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await make_place(system_prompt=script('Varsha as "Varshaa"'))
    assert await promised(place, "sync_koyal_dictionary") == 0
    engine, wanted = PipecatEngine(), on_koyal(place, script('Varsha as "Varshaa"'))
    await engine.repair_settings(place.ref, wanted, await engine.settings_drift(place.ref, wanted))
    assert await promised(place, "sync_koyal_dictionary") == 1
    assert await sync(place) == "made"
    before = await promised(place, "make_opening_sound")
    assert await opening_sound.make(place.ref) == "made"
    sarvam = on_koyal(place, script('Varsha as "Varshaa"'), engine_voice_id="sarvam-v3-priya")
    await engine.repair_settings(place.ref, sarvam, await engine.settings_drift(place.ref, sarvam))
    assert await promised(place, "make_opening_sound") == before + 1, "the kept one is Koyal's"


async def test_an_agents_own_cartesia_dictionary_is_never_named_to_plivo(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    from whyb_shared.engine import ByokVoiceTuning

    tuning = ByokVoiceTuning(dictionary_id="cartesia-dictionary")
    place = await koyal_place(script(), engine_byok_voice_tuning=tuning)
    assert (await speaking_of(place)).dictionary_id is None


async def test_one_made_whose_answer_was_lost_is_found_again_by_its_name(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    plivo.held["pd_lost"] = {
        "pronunciation_dictionary_id": "pd_lost",
        "name": dictionaries.name_of(place.tenant),
        "rules": [],
        "version": 1,
    }
    await sync(place)
    assert list(plivo.held) == ["pd_lost"] and await book(place) == ("pd_lost", 2, 1, True)


async def test_one_deleted_in_plivos_console_is_made_again(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await sync(place)
    plivo.held.clear()
    await PipecatEngine().update_agent(place.ref, on_koyal(place, script('Varsha as "Vursha"')))
    assert await sync(place) == "made" and len(plivo.held) == 1


async def test_a_refused_name_is_left_out_and_the_rest_are_kept(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    names = 'Sri as "Shree"; Teja as "refused"; Rao as "Raavu"'
    place = await koyal_place(script(names))
    assert await sync(place) == "made"
    [held] = plivo.held.values()
    assert [rule["word"] for rule in held["rules"]] == ["Sri", "Rao"]
    assert (await book(place) or ())[2:] == (2, True), "and it is not asked for again"


async def test_where_plivo_takes_no_vowel_signs_one_refusal_drops_them_all(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    plivo.refuses_marks = True
    names = "; ".join(f'Na{chr(97 + n)} as "తేజా {chr(0xC15 + n)}"' for n in range(20))
    place = await koyal_place(script(f'{names}; Sri as "Shree"'))
    assert await sync(place) == "made" and len(plivo.told("POST")) == 2
    [held] = plivo.held.values()
    assert [rule["word"] for rule in held["rules"]] == ["Sri"]


async def test_when_every_name_is_refused_the_voice_speaks_without_and_an_operator_is_told(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Teja as "refused"'))
    with pytest.raises(Retry):
        await sync(place)
    assert await promised(place, "make_opening_sound") == 1, "the opening waits no longer"
    with alert_scope() as raised:
        assert await sync(place, attempt=99) == "failed"
    assert raised == ["koyal_dictionary_failed"]
    assert (await speaking_of(place)).dictionary_id is None


async def test_with_plivo_down_a_dictionary_in_use_is_not_trusted_and_comes_back(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await sync(place)
    await PipecatEngine().update_agent(place.ref, on_koyal(place, script('Varsha as "Vursha"')))
    plivo.down = 502
    with pytest.raises(Retry):
        await sync(place)
    # Back to the first way of saying it: nobody knows whether Plivo took the second.
    await PipecatEngine().update_agent(place.ref, on_koyal(place, script('Varsha as "Varshaa"')))
    assert (await speaking_of(place)).dictionary_id is None
    plivo.down = 0
    assert await sync(place) == "made" and (await speaking_of(place)).dictionary_id is not None


async def test_the_hundred_and_first_client_is_told_of_once_and_speaks_without(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    for n in range(100):
        plivo.held[f"pd_{n}"] = {"pronunciation_dictionary_id": f"pd_{n}", "name": "other"}
    place = await koyal_place(script('Varsha as "Varshaa"'))
    with alert_scope() as raised:
        assert await sync(place) == "full"
    assert raised == ["koyal_dictionaries_full"] and not plivo.told("POST")


async def test_two_jobs_for_one_client_do_not_save_at_once(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await get_redis().set(dictionaries._lock_key(place.tenant), "1", ex=60)
    assert await sync(place) == "busy" and not plivo.asked


async def test_a_name_changed_while_plivo_was_asked_is_sent_by_the_same_job(
    carrier: FakeCarrier,
    switched_on: None,
    plivo: FakeAccount,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    real, changed = dictionaries._saved, []

    async def saved(*args: Any) -> Any:
        answer = await real(*args)
        if not changed:
            changed.append(True)
            await PipecatEngine().update_agent(
                place.ref, on_koyal(place, script('Varsha as "Vursha"'))
            )
        return answer

    monkeypatch.setattr(dictionaries, "_saved", saved)
    assert await sync(place) == "made"
    [held] = plivo.held.values()
    assert held["rules"][0]["value"] == "Vursha" and (await book(place) or ())[3] is True


async def test_names_that_keep_changing_are_left_to_the_next_hour(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount, monkeypatch: pytest.MonkeyPatch
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    real, times = dictionaries._saved, []

    async def saved(*args: Any) -> Any:
        answer = await real(*args)
        times.append(1)
        names = script(f'Varsha as "Varsh{"a" * (len(times) + 2)}"')
        await PipecatEngine().update_agent(place.ref, on_koyal(place, names))
        return answer

    monkeypatch.setattr(dictionaries, "_saved", saved)
    assert await sync(place) == "made" and len(times) == dictionaries._ROUNDS
    assert (await speaking_of(place)).dictionary_id is None
    assert await _upkeep(monkeypatch, place) == "asked:1,dropped:0"


async def test_names_taken_out_before_plivo_had_them_leave_nothing(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await PipecatEngine().update_agent(place.ref, on_koyal(place, script()))
    assert await sync(place) == "removed" and not plivo.asked and await book(place) is None


async def test_a_handle_that_is_not_our_loops_has_no_opening_to_promise() -> None:
    await opening_promises.have_opening_made("bolna:elsewhere")


@pytest.mark.parametrize(
    "answer",
    [
        {},
        {"pronunciation_dictionary_id": "", "version": 1},
        {"pronunciation_dictionary_id": "pd"},
    ],
)
async def test_an_answer_without_its_id_or_version_is_not_believed(
    monkeypatch: pytest.MonkeyPatch, answer: dict[str, Any]
) -> None:
    async def ask(method: str, route: str, **_: Any) -> dict[str, Any]:
        return answer

    monkeypatch.setattr(dictionaries, "ask", ask)
    with pytest.raises(ProblemError):
        await dictionaries._saved(uuid.uuid4(), "pd_1", [dictionaries.Rule("a", "b")])


async def test_a_refusal_we_cannot_place_or_that_never_ends_is_given_up(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    at = 7

    async def ask(method: str, route: str, **_: Any) -> dict[str, Any]:
        raise dictionaries._RuleRefusedError(at)

    monkeypatch.setattr(dictionaries, "ask", ask)
    rules = [dictionaries.Rule(f"w{n}", "b") for n in range(20)]
    with pytest.raises(dictionaries._RuleRefusedError):
        await dictionaries._saved(uuid.uuid4(), "pd_1", rules[:3])
    at = 0
    with pytest.raises(ProblemError) as stopped:
        await dictionaries._saved(uuid.uuid4(), "pd_1", rules)
    assert stopped.value.code == "engine_bad_response"


# --- every hour -----------------------------------------------------------------------------------


async def _upkeep(monkeypatch: pytest.MonkeyPatch, *places: Place) -> str:
    """The hourly job over these clients alone: the database holds every other test's."""

    async def walked(_name: str, tenants: Any, _budget: Any) -> AsyncIterator[uuid.UUID]:
        for tenant_id in tenants:
            if tenant_id in {place.tenant for place in places}:
                yield tenant_id

    monkeypatch.setattr(koyal_upkeep, "resumed_walk", walked)
    return await koyal_upkeep.koyal_upkeep({"job_try": 1})


async def test_the_hour_finds_what_no_save_does(
    carrier: FakeCarrier,
    account: None,
    plivo: FakeAccount,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    assert await _upkeep(monkeypatch, place) == "asked:0,dropped:0", "off"
    monkeypatch.setattr(get_settings(), "koyal_test_tenant_ids", str(place.tenant))
    assert await _upkeep(monkeypatch, place) == "asked:1,dropped:0", "switched on"
    await sync(place)
    assert await _upkeep(monkeypatch, place) == "asked:0,dropped:0"

    plivo.held.clear()
    assert await _upkeep(monkeypatch, place) == "asked:1,dropped:0", "deleted in the console"
    assert (await speaking_of(place)).dictionary_id is None
    await sync(place)

    monkeypatch.setattr(get_settings(), "koyal_test_tenant_ids", None)
    assert await _upkeep(monkeypatch, place) == "asked:1,dropped:0", "switched off"
    assert await sync(place) == "removed" and not plivo.held


async def test_the_hour_deletes_only_what_is_ours_and_nobodys(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount, monkeypatch: pytest.MonkeyPatch
) -> None:
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await sync(place)
    [mine] = plivo.held
    other_env = f"whyb-elsewhere-{uuid.uuid4()}"
    for vendor_id, name in {
        "pd_gone": dictionaries.name_of(uuid.uuid4()),
        "pd_twice": dictionaries.name_of(place.tenant),
        "pd_hand": "brands",
        "pd_env": other_env,
        "pd_odd": dictionaries.name_of(place.tenant)[:-4],
    }.items():
        plivo.held[vendor_id] = {"pronunciation_dictionary_id": vendor_id, "name": name}
    plivo.held["pd_none"] = {"pronunciation_dictionary_id": "pd_none"}
    assert await _upkeep(monkeypatch, place) == "asked:0,dropped:2"
    assert set(plivo.held) == {mine, "pd_hand", "pd_env", "pd_odd", "pd_none"}


async def test_one_being_saved_now_is_not_deleted(switched_on: None, plivo: FakeAccount) -> None:
    owner = uuid.uuid4()
    await get_redis().set(dictionaries._lock_key(owner), "1", ex=60)
    one = dictionaries.Listed("pd_1", owner)
    assert not await dictionaries.drop_if_nobodys(one, known=True) and not plivo.asked


async def test_a_model_plivo_no_longer_lists_is_an_alarm_before_calls_fail(
    account: None, plivo: FakeAccount, monkeypatch: pytest.MonkeyPatch
) -> None:
    with alert_scope() as raised:
        await _upkeep(monkeypatch)
        assert raised == []
        plivo.models = ["koyal-v2"]
        await _upkeep(monkeypatch)
    assert raised == ["koyal_model_gone"]


async def test_an_hour_plivo_does_not_answer_is_tried_again_and_let_go(
    account: None, plivo: FakeAccount, monkeypatch: pytest.MonkeyPatch
) -> None:
    plivo.down = 502
    with pytest.raises(Retry):
        await koyal_upkeep.koyal_upkeep({"job_try": 1})
    assert await koyal_upkeep.koyal_upkeep({"job_try": 99}) == "unread"
    plivo.down = 0

    async def refused(*_a: Any, **_kw: Any) -> bool:
        raise ProblemError(kind="dependency", code="x", title="x", detail="x")

    name = dictionaries.name_of(uuid.uuid4())
    plivo.held["pd_1"] = {"pronunciation_dictionary_id": "pd_1", "name": name}
    monkeypatch.setattr(dictionaries, "drop_if_nobodys", refused)
    assert await _upkeep(monkeypatch) == "asked:0,dropped:0"


# --- whose it is ----------------------------------------------------------------------------------


async def test_no_client_reads_or_writes_anothers(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount
) -> None:
    mine, other = await koyal_place(script('Varsha as "Varshaa"')), await koyal_place(script())
    await sync(mine)
    async with tenant_session(other.tenant) as session:
        assert (await session.execute(text("SELECT 1 FROM voice_dictionaries"))).all() == []
        gone = await session.execute(text("DELETE FROM voice_dictionaries"))
        assert gone.rowcount == 0  # type: ignore[attr-defined]
    async with untenanted_session() as session:
        assert (await session.execute(text("SELECT 1 FROM voice_dictionaries"))).all() == []
    with pytest.raises(DBAPIError):
        async with tenant_session(other.tenant) as session:
            await session.execute(
                text(
                    "INSERT INTO voice_dictionaries (id, tenant_id, wanted_digest) "
                    "VALUES (:id, :tid, 'x')"
                ),
                {"id": uuid.uuid4(), "tid": mine.tenant},
            )
    assert (await book(mine) or ())[3] is True


async def test_closing_an_account_forgets_it_here_and_the_hour_forgets_it_at_plivo(
    carrier: FakeCarrier, switched_on: None, plivo: FakeAccount, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert '"DELETE FROM voice_dictionaries"' in (
        retention.__loader__.get_source(retention.__name__)
    )  # type: ignore[union-attr]
    place = await koyal_place(script('Varsha as "Varshaa"'))
    await sync(place)
    async with tenant_session(place.tenant) as session:
        await session.execute(text("DELETE FROM pipecat_agents"))
        await session.execute(text("DELETE FROM voice_dictionaries"))
    assert await _upkeep(monkeypatch, place) == "asked:0,dropped:1" and not plivo.held


# --- over HTTP ------------------------------------------------------------------------------------


async def test_a_line_is_said_without_a_dictionary_plivo_does_not_have(
    account: None, plivo: FakeAccount
) -> None:
    speaking = SpeakingConfig(
        provider="plivo", model="koyal-v1", voice="v", language="te-IN", dictionary_id="pd_gone"
    )
    assert await koyal_voices.phone_line("Hello", speaking)
    named = [body.get("pronunciation_dictionary_id") for body in plivo.told("POST")]
    assert named == ["pd_gone", None] and await koyal_voices.spoken_here() == 5
    plivo.down = 401
    with pytest.raises(ProblemError) as refused:
        await koyal_voices.phone_line("Hello", speaking)
    assert refused.value.code != "koyal_dictionary_refused"
    assert await koyal_voices.spoken_here() == 5, "a refused line is not counted"


async def test_a_count_that_cannot_be_kept_does_not_stop_the_speech(
    account: None, plivo: FakeAccount, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> Any:
        raise ConnectionError

    monkeypatch.setattr(koyal_voices, "get_redis", broken)
    speaking = SpeakingConfig(provider="plivo", model="koyal-v1", voice="v", language="te-IN")
    assert await koyal_voices.phone_line("Hello", speaking)
