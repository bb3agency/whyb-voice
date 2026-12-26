"""The AI writing a WhatsApp message (`whatsapp/wording`, `workers/whatsapp_wording`, D-1162): what
it is asked, what its answer is held to, and what reaches the owner. The model is stood in for;
the checks, the database and the job are real."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.whatsapp import graph, templates, wording
from apps.workers import chat
from apps.workers import whatsapp_wording as worker
from scripts import eval_whatsapp_wording as measured
from sqlalchemy import text
from tests.business_copy_test import LEG
from tests.business_copy_test import keyed as keyed
from tests.whatsapp_client_screen_test import _client, _connected
from tests.whatsapp_meta_health_test import fake_graph as fake_graph
from tests.whatsapp_meta_health_test import meta_app as meta_app

NAME, TIME = "Your business name", "Visit time"
SHOP = "Lakshmi Traders sells rice in Guntur. Delivery is free above 500 rupees."
GOOD = "Hello from [Your business name]!\n\nYour visit is on [Visit time]. See you soon."


@pytest.fixture(autouse=True)
def connectable(meta_app: None, fake_graph: dict[str, Any]) -> None:
    """Meta's sign-up switched on and stood in for, so a client can connect."""


def _rules(**over: Any) -> worker.Rules:
    held: dict[str, Any] = {"keep": (NAME, TIME), "offer": ("Order number",), "language": "en"}
    return worker.Rules(**{**held, "known": SHOP, **over})


def _problems(message: str, *, title: str = "", footer: str = "", **over: Any) -> str:
    raw = {"title": title, "message": message, "footer": footer}
    return " ".join(worker.problems(worker.read(raw), _rules(**over)))


@pytest.mark.parametrize(
    ("message", "said"),
    [
        (GOOD, ""),
        (GOOD + " Order [Order number] is packed.", ""),
        ("Hello from [Your business name]! See you soon.", "[Visit time] must be in"),
        (GOOD + " Again [Visit time] please.", "more than once"),
        (GOOD + " Ask for [Discount code] there.", "not one of the DETAILS"),
        (GOOD + " Show {{3}} there.", "No other placeholder"),
        (GOOD + " Bring ____ with you.", "No other placeholder"),
        (GOOD + " Pay 900 rupees there.", "The number 900 is not in the material"),
        # Free above 500 is the business's own word.
        (GOOD + " Delivery is free above 500 rupees.", ""),
        (GOOD + " See https://elsewhere.example today.", "Remove the link"),
        (GOOD + " Written by ChatGPT.", "technology company"),
        (GOOD + " " + "word " * 130, "longer than 600"),
        ("[Your business name] says your visit is on [Visit time]. Bye.", "starts or ends"),
        ("Hello from [Your business name], come on [Visit time].", "starts or ends"),
        ("", "empty"),
    ],
)
def test_the_code_says_what_is_wrong_so_the_model_can_put_it_right(message: str, said: str) -> None:
    found = _problems(message)
    assert (said in found) if said else found == "", found


@pytest.mark.parametrize(
    ("code", "message", "right"),
    [
        ("te", "నమస్కారం, [Visit time] కి మీ విజిట్ ఖరారైంది. ధన్యవాదాలు.", True),
        # Words people use as they are stay in English letters.
        ("te", "నమస్కారం, మీ booking [Visit time] కి confirm అయింది. ధన్యవాదాలు.", True),
        ("te", "Namaskaram, mee visit [Visit time] ki khararaindi. Dhanyavadalu.", False),
        ("te", "नमस्ते, आपकी विज़िट [Visit time] पर पक्की है। धन्यवाद।", False),
        ("hi", "नमस्ते, आपकी विज़िट [Visit time] पर पक्की है। धन्यवाद।", True),
        ("en", "नमस्ते, आपकी विज़िट [Visit time] पर पक्की है। धन्यवाद।", False),
    ],
)
def test_the_language_asked_for_is_the_language_written(
    code: str, message: str, right: bool
) -> None:
    found = _problems(message, keep=(TIME,), language=code)
    assert (found == "") is right, found


def test_a_tidied_message_loses_and_adds_no_number_or_link() -> None:
    owner = (
        "ur visit is [Visit time] pls bring 2 photos and rs 1,500 see https://lakshmi.example/map"
    )
    kept = (
        "Your visit is on [Visit time]. Please bring 2 photos and Rs 1500. "
        "See https://lakshmi.example/map for the way."
    )
    held = {"keep": (TIME,), "offer": (), "owner": owner, "known": owner}
    assert _problems(kept, **held) == ""
    assert "number 1,500 is missing" in _problems(kept.replace("1500", "the fee"), **held)
    assert "Put back the link" in _problems(
        kept.replace("https://lakshmi.example/map", "the map"), **held
    )
    assert "number 3 is not in the material" in _problems(
        kept.replace("2 photos", "3 photos"), **held
    )


def test_a_title_meta_would_refuse_never_costs_the_owner_the_message() -> None:
    raw = {"title": "*Visit* [Visit time]", "message": GOOD, "footer": "Lakshmi"}
    with pytest.raises(worker.UnusableAnswerError) as sent_back:
        worker.accepted(raw, _rules())
    assert "title" in sent_back.value.problems
    assert worker.lenient(raw, _rules()) == worker.Written(None, GOOD, "Lakshmi")
    assert worker.lenient({**raw, "message": "Hello."}, _rules()) is None


def _ask(**over: Any) -> wording.WordingIn:
    return wording.WordingIn.model_validate(
        {
            "account_id": str(uuid.uuid4()),
            "ask": "tidy",
            "language": "en",
            "purpose": "Visit fixed",
            "message": "hi ur visit [Visit time] call 98765 43210 or rice@lakshmi.example",
            "offer": [NAME, TIME],
            **over,
        }
    )


def test_the_owners_own_number_is_hidden_from_the_model_and_never_lost() -> None:
    request, rules = worker.request_text(_ask(), business=SHOP)
    assert "98765" not in request and "rice@" not in request
    assert "[Phone number 1]" in request and "[Email address 2]" in request
    # What the owner used stays; what they did not is not offered when tidying.
    assert set(rules.keep) == {TIME, "Phone number 1", "Email address 2"}
    assert rules.offer == ()
    answer = (
        "Hello, your visit is on [Visit time]. Call [Phone number 1] or write to [Email address 2]"
    )
    # A phone number may end a message: to Meta it is the owner's word, not a blank.
    assert worker.problems(worker.Written(None, answer, None), rules) == []
    assert worker._restored(answer, rules.private).endswith(
        "Call 98765 43210 or write to rice@lakshmi.example"
    )


def test_each_request_is_told_its_own_job_and_marketing_may_sell() -> None:
    write, rules = worker.request_text(
        _ask(ask="write", message="", wish="say parking is free for 2 hours"), business=SHOP
    )
    assert "WHAT THE OWNER WANTS\nsay parking is free for 2 hours" in write
    assert rules.keep == () and set(rules.offer) == {NAME, TIME}
    # The owner's wish is the owner's word: its number may be used.
    assert (
        worker.problems(worker.Written(None, "Park free for 2 hours. Welcome!", None), rules) == []
    )
    fix, _ = worker.request_text(_ask(ask="fix", problem="Meta read it as an advert."), business="")
    assert "WHAT IS WRONG\nMeta read it as an advert." in fix and "THE BUSINESS" not in fix
    for ask in worker.ASK:
        assert "must not sell" in worker.instruction(ask, language="Telugu")
        assert "Write in Telugu only" in worker.instruction(ask, language="Telugu")
        assert "must not sell" not in worker.instruction(ask, language="English", marketing=True)


# --- the whole job ---------------------------------------------------------------------------


class Model:
    """Answers in order, and keeps what it was asked."""

    def __init__(self, *answers: Any) -> None:
        self.answers = list(answers)
        self.asked: list[tuple[str, str]] = []

    async def __call__(self, request: str, instruction: str, *, task: str, **kw: Any) -> Any:
        self.asked.append((task, request))
        answer = self.answers.pop(0)
        if isinstance(answer, ProblemError):
            raise answer
        return SimpleNamespace(value=kw["parse"](answer), earlier=(), model="m")


def _refused(code: str) -> ProblemError:
    return ProblemError(kind="dependency", code=code, title="x", detail="x")


def _fault(quote: str, says: str, kind: str = "language") -> dict[str, str]:
    return {"kind": kind, "quote": quote, "says": says}


def _said(message: str) -> dict[str, str]:
    return {"title": "", "message": message, "footer": ""}


async def _asked(
    monkeypatch: pytest.MonkeyPatch, model: Model, **over: Any
) -> tuple[wording.WordingOut, str]:
    tenant_id = await _client()
    account_id, _waba = await _connected(tenant_id)

    async def nothing(*_a: Any, **_kw: Any) -> None:
        return None

    monkeypatch.setattr(worker, "ask_json", model)
    for name in ("meter_earlier", "meter_assist", "meter_refusal"):
        monkeypatch.setattr(worker.crm_assist, name, nothing)
    async with tenant_session(tenant_id) as session:
        piece = await wording.request(
            session, tenant_id=tenant_id, ask=_ask(account_id=str(account_id), **over)
        )
        payload = (
            await session.execute(
                text(
                    "SELECT payload FROM outbox_messages WHERE job = :j "
                    "AND payload->>'wording_id' = :w"
                ),
                {"j": wording.JOB, "w": str(piece.id)},
            )
        ).scalar_one()
        waiting = await wording.read(session, account_id=account_id, wording_id=piece.id)
        assert waiting.state == "writing"
    said = await worker.write_whatsapp_message({}, dict(payload))
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError):
            await wording.read(session, account_id=account_id, wording_id=uuid.uuid4())
        return await wording.read(session, account_id=account_id, wording_id=piece.id), said


def test_a_date_is_never_told_to_the_writer_as_a_phone_number() -> None:
    """FAILS IF: "the sale is on 12-10-2026" reaches the writer as "the sale is on [Phone number
    1]", and customers are told to call a date."""
    ask = _ask(
        ask="write", message="", wish="Sale on 12-10-2026, 10.30 - 12.30.\nCall 98765 43210."
    )
    request, rules = worker.request_text(ask, business="")
    assert "on 12-10-2026, 10.30 - 12.30" in request
    assert rules.private == {"Phone number 1": "98765 43210"}


TIDY = "Hello, your visit is on [Visit time]. Call [Phone number 1] or [Email address 2]. See you."


async def test_an_answer_is_read_again_before_the_owner_sees_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model = Model(_said(TIDY), {"faults": []})
    out, said = await _asked(monkeypatch, model)
    assert [task for task, _ in model.asked] == ["whatsapp_message", "whatsapp_message_check"]
    assert "THE NEW MESSAGE" in model.asked[1][1]
    assert (said, out.state, out.check) == ("written", "ready", [])
    assert out.message is not None and "98765 43210" in out.message
    assert "Phone number 1" not in out.message


async def test_what_the_reader_finds_is_put_right_once_and_the_rest_is_told(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    doubt = "It should not say see you."
    better = TIDY.replace("See you.", "Please bring a photo.")
    model = Model(
        _said(TIDY),
        {"faults": [_fault("See you.", doubt)]},
        _said(better),
        {"faults": [_fault("your visit", "Check the day.")]},
    )
    out, _ = await _asked(monkeypatch, model)
    assert f'"See you.": {doubt}' in model.asked[2][1] and "YOUR LAST ANSWER" in model.asked[2][1]
    assert out.message is not None and out.message.endswith("Please bring a photo.")
    assert out.check == ["Check the day."]


@pytest.mark.parametrize(
    ("fault", "kept"),
    [
        (_fault("come today", "Today is not stated.", "added"), True),
        # The reader's own mistakes, each seen on 20 Dec 2026.
        (_fault("free parking", "Parking is not stated.", "added"), False),
        (_fault("Lakshmi Traders", "The name was not in the message.", "added"), False),
        (_fault("order is ready", "It lost that the order is ready.", "lost"), False),
        (_fault("bring the bill", "It no longer asks for the bill.", "lost"), True),
        (_fault("", "Something is wrong."), False),
        ({"kind": "taste", "quote": "come today", "says": "Not nice."}, False),
    ],
)
def test_a_fault_counts_only_when_its_words_are_there(fault: dict[str, str], kept: bool) -> None:
    found = worker._faults(
        {"faults": [fault]},
        material="order is ready, bring the bill\n\nTHE BUSINESS\nLakshmi Traders, a rice shop.",
        message="Hello from *Lakshmi Traders*. Your order is ready, come today.",
    )
    assert bool(found) is kept


def test_two_stars_become_whatsapps_one() -> None:
    written = worker.read(
        {"title": "**Ready**", "message": "**Your order** is ready.", "footer": ""}
    )
    assert (written.title, written.message) == ("Ready", "*Your order* is ready.")


async def test_no_second_reading_is_no_reason_to_lose_the_message(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    out, _ = await _asked(monkeypatch, Model(_said(TIDY), _refused("assist_down")))
    assert (out.state, out.check) == ("ready", [])


@pytest.mark.parametrize(
    ("code", "failure"),
    [
        (worker.ANSWER_UNUSABLE_CODE, "not_written"),
        ("assist_quota_exhausted", "allowance"),
        ("assist_down", "unavailable"),
    ],
)
async def test_a_message_it_could_not_write_says_why(
    monkeypatch: pytest.MonkeyPatch, code: str, failure: str
) -> None:
    if failure == "allowance":
        code = f"assist_{worker.QUOTA_EXHAUSTED_REASON}"
    out, said = await _asked(monkeypatch, Model(_refused(code)))
    assert (out.state, out.failure, said) == ("failed", failure, code)


async def test_a_piece_whose_worker_is_gone_stops_being_waited_for() -> None:
    tenant_id = await _client()
    account_id, _waba = await _connected(tenant_id)
    piece = uuid.uuid4()
    old = (datetime.now(UTC) - timedelta(minutes=10)).isoformat()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE whatsapp_accounts SET wording = CAST(:w AS jsonb)"),
            {"w": json.dumps({"id": str(piece), "state": "writing", "at": old})},
        )
        out = await wording.read(session, account_id=account_id, wording_id=piece)
    assert (out.state, out.failure) == ("failed", "unavailable")


# --- the ready-made messages -------------------------------------------------------------------


def _standard(purpose: str) -> templates.StandardTemplate:
    return next(t for t in templates.STANDARD if t.purpose == purpose)


def test_a_ready_made_message_keeps_each_detail_on_its_own_number() -> None:
    booking = _standard("booking_confirmed")
    good = {
        "key": "booking_confirmed.en",
        "title": "Table booked",
        "message": "Your table is booked for [Booking date and time] at [Your business name]. "
        "To change it, call [Your phone number]. See you.",
        "footer": "",
    }
    owed = [(booking, "en"), (booking, "hi")]
    lost = {"key": "booking_confirmed.hi", "title": "", "message": "नमस्ते", "footer": ""}
    known = booking.bodies["en"]
    with pytest.raises(worker.UnusableAnswerError) as sent_back:
        worker.all_tailored({"messages": [good, lost]}, owed=owed, known=known)
    # Only the one that is wrong is sent back, named.
    assert "booking_confirmed.hi" in sent_back.value.problems
    assert "booking_confirmed.en" not in sent_back.value.problems
    kept, _ = worker._each({"messages": [good, lost]}, owed, known)
    assert kept == {
        ("booking_confirmed", "en"): (
            "Table booked",
            "Your table is booked for {{2}} at {{1}}. To change it, call {{3}}. See you.",
        )
    }


def test_every_standard_message_passes_the_checks_it_is_rewritten_under() -> None:
    for template in templates.STANDARD:
        for language in template.bodies:
            rules = worker.Rules(
                keep=template.variables,
                offer=(),
                language=language,
                known=template.bodies[language],
            )
            written = worker.Written(None, worker._marked(template, language), None)
            assert worker.problems(written, rules) == [], (template.purpose, language)


async def test_seeding_uses_the_businesss_words_where_there_are_any(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _client()
    account_id, waba = await _connected(tenant_id)
    sent: dict[tuple[str, str], graph.MessageParts] = {}

    async def create(**kw: Any) -> tuple[str, str]:
        sent[(kw["name"], kw["language"])] = kw["parts"]
        return str(1000 + len(sent)), "PENDING"

    monkeypatch.setattr(graph, "create_template", create)
    own = "Namaste from {{1}}. We rang you and missed you. Please call us."
    async with tenant_session(tenant_id) as session:
        owed = await templates.standard_owed(session, tenant_id=tenant_id, account_id=account_id)
        await templates.seed_standard(
            session,
            tenant_id=tenant_id,
            account_id=account_id,
            waba_id=waba,
            token="t",
            tailored={("missed_call", "en"): ("We missed you", own)},
        )
        left = await templates.standard_owed(session, tenant_id=tenant_id, account_id=account_id)
    assert len(owed) == len(sent) and left == []
    missed = sent[("whyb_missed_call", "en")]
    assert (missed.header, missed.body) == ("We missed you", own)
    assert sent[("whyb_missed_call", "hi")].body == _standard("missed_call").bodies["hi"]


@pytest.mark.parametrize("reply", ["down", "unusable"])
async def test_the_standby_never_writes_a_clients_message(
    keyed: None, monkeypatch: pytest.MonkeyPatch, reply: str
) -> None:
    """FAILS IF: a Gemini failure reaches the Sarvam standby, whose words told customers a
    booking was confirmed and to come today (20 Dec 2026). The owner is told to try again, and
    nothing half-written is kept."""
    tenant_id = await _client()
    account_id, _waba = await _connected(tenant_id)
    asked: list[str] = []

    async def complete(leg: chat.ChatLeg, _messages: Any, **_kw: Any) -> chat.ChatOutcome:
        asked.append(leg.dialect)
        if leg.dialect == "google" and reply == "down":
            raise httpx.ConnectError("down")
        said = "" if leg.dialect == "google" else "Your booking is confirmed. Come today."
        return chat.ChatOutcome(
            content=json.dumps(_said(said)),
            finish_reason="stop",
            usage=chat.TokenUsage(prompt_tokens=10, output_tokens=5),
        )

    async def nothing(*_a: Any, **_kw: Any) -> None:
        return None

    monkeypatch.setattr(chat, "complete", complete)
    monkeypatch.setattr(worker, "writer_leg", lambda: LEG)
    monkeypatch.setattr(worker.crm_assist, "meter_refusal", nothing)
    async with tenant_session(tenant_id) as session:
        piece = await wording.request(
            session,
            tenant_id=tenant_id,
            ask=_ask(account_id=str(account_id), ask="write", message="", keep=[]),
        )
    await worker.write_whatsapp_message(
        {},
        {"tenant_id": str(tenant_id), "account_id": str(account_id), "wording_id": str(piece.id)},
    )
    async with tenant_session(tenant_id) as session:
        out = await wording.read(session, account_id=account_id, wording_id=piece.id)
    assert set(asked) == {"google"}
    assert (out.state, out.title, out.message, out.footer) == ("failed", None, None, None)
    assert out.failure == ("unavailable" if reply == "down" else "not_written")

    asked.clear()

    async def shop(*_a: Any, **_kw: Any) -> tuple[str, None]:
        return SHOP, None

    monkeypatch.setattr(worker, "business_context", shop)
    assert await worker.tailor(tenant_id, [(_standard("missed_call"), "en")]) == {}
    assert set(asked) == {"google"}


async def test_with_no_model_the_standard_words_go_out(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id: UUID = await _client()

    async def down(*_a: Any, **_kw: Any) -> Any:
        raise _refused("assist_down")

    async def nothing(*_a: Any, **_kw: Any) -> None:
        return None

    monkeypatch.setattr(worker, "ask_json", down)
    monkeypatch.setattr(worker.crm_assist, "meter_refusal", nothing)
    assert await worker.tailor(tenant_id, [(_standard("missed_call"), "en")]) == {}
    assert await worker.tailor(tenant_id, []) == {}


@pytest.mark.parametrize("reader", ["content", "objects", "silent"])
async def test_a_ready_made_message_goes_out_only_when_a_second_reading_found_nothing(
    reader: str,
) -> None:
    """Nobody reads these before Meta does, so one in doubt keeps the standard words."""
    missed = _standard("missed_call")
    own = "Namaste from [Your business name]. We rang you and missed you. Please call us."

    class Reader:
        async def ask(self, _request: str, _told: str, *, task: str, parse: Any, **_kw: Any) -> Any:
            if task == "whatsapp_messages":
                return parse({"messages": [{"key": "missed_call.en", **_said(own)}]})
            if reader == "silent":
                raise _refused("assist_down")
            wrong = [_fault("We rang you", "Say called.")] if reader == "objects" else []
            return parse({"faults": wrong})

    words = await worker.ready_made(Reader(), [(missed, "en")], business="A rice shop.")  # type: ignore[arg-type]
    expected = "Namaste from {{1}}. We rang you and missed you. Please call us."
    assert words == ({("missed_call", "en"): (None, expected)} if reader == "content" else {})


# --- the live measurement's own cases ------------------------------------------------------------


async def test_the_live_cases_run_through_the_products_own_writer() -> None:
    """`scripts/eval_whatsapp_wording`, with the model's answer stood in for: a right one passes
    and a wrong one is named, so a live "right" means what it says."""
    cases = {case.id: case for case in measured.load()}
    assert {c.ask["ask"] for c in cases.values()} == set(worker.ASK)
    assert {c.ask["language"] for c in cases.values()} == {"en", "te", "hi"}

    class Desk:
        def __init__(self, message: str) -> None:
            self.message = message

        async def ask(self, _request: str, _told: str, *, task: str, parse: Any, **_kw: Any) -> Any:
            return parse(_said(self.message) if task == "whatsapp_message" else {"faults": []})

    case = cases["tidy_keeps_phone_and_link"]
    right = (
        "Your bike [Vehicle number] is ready after service. Call [Phone number 1] or see "
        "https://ravimotors.example/pickup for our timings."
    )
    assert (await measured.run(case, Desk(right))).faults == []
    advert = cases["fix_advert"]
    wrong = "Your booking on [Booking time] is confirmed! Get 20% off your next haircut, book now!"
    found = (await measured.run(advert, Desk(wrong))).faults
    assert found == ["must not say: next haircut, book now"]
    same = cases["tidy_already_right"]
    assert (await measured.run(same, Desk(str(same.ask["message"])))).faults == []
