"""What several phones ringing for one caller come to, whatever order Plivo tells it in
(`engine/hand_over_try`)."""

from __future__ import annotations

import itertools
from collections.abc import Iterable
from typing import Any

import pytest
from apps.api.engine.hand_over_try import HandOverTry, RungPerson

RAVI, SITA, ANIL = "+919876500001", "+919876500002", "+919876500003"


def _try(*phones: str, urgent: bool = True) -> HandOverTry:
    return HandOverTry(urgent=urgent, people=[RungPerson(to=phone) for phone in phones])


def leg(phone: str, action: str, seconds: int | None = None, *, billed: int | None = None) -> Any:
    said = {"DialAction": action, "DialBLegUUID": f"leg-{phone}", "DialBLegTo": phone[1:]}
    if seconds is not None:
        said |= {"DialBLegDuration": str(seconds)}
        said |= {"DialBLegBillDuration": str(seconds if billed is None else billed)}
    return said


def result(status: str, phone: str = "", *, turn: int = 0) -> dict[str, str]:
    return {
        "DialStatus": status,
        "DialBLegUUID": f"leg-{phone}" if phone else "",
        "turn": str(turn),
    }


def heard(trying: HandOverTry, words: Iterable[dict[str, str]]) -> HandOverTry:
    for word in words:
        trying = trying.heard(word)
    return trying


def test_whoever_picked_up_first_is_known_in_every_order_the_words_can_come() -> None:
    """Sita answers, talks for 90 seconds and hangs up; the others were cut off unanswered."""
    words = [
        leg(SITA, "answer"),
        leg(SITA, "connected"),
        leg(RAVI, "hangup", 0),
        leg(ANIL, "hangup", 0),
        leg(SITA, "hangup", 90),
        result("completed", SITA),
    ]
    for order in itertools.permutations(words):
        said = _try(RAVI, SITA, ANIL)
        for word in order:
            # Each is told twice, as Plivo may.
            said = said.heard(word).heard(word)
            assert said.status in (None, "completed"), "nobody is ever told that all was missed"
            assert said.taken_by is None or said.taken_by.to == SITA
        assert (said.taken_by and said.taken_by.to, said.talked_s) == (SITA, 90)
        assert said.lost_race_s == []


@pytest.mark.parametrize("with_connected", [True, False])
def test_two_who_pick_up_together_are_one_talk_and_one_phone_cut_off(with_connected: bool) -> None:
    """Whether Plivo says `connected` of the caller's phone alone is not known, so it must hold
    without that word as well."""
    joined = [leg(SITA, "connected")] if with_connected else []
    words = [
        leg(RAVI, "answer"),
        leg(SITA, "answer"),
        *joined,
        leg(RAVI, "hangup", 1),
        leg(ANIL, "hangup", 0),
        leg(SITA, "hangup", 75),
        result("completed", SITA),
    ]
    for order in itertools.permutations(words):
        said = heard(_try(RAVI, SITA, ANIL), order)
        assert (said.taken_by and said.taken_by.to, said.talked_s) == (SITA, 75)
        assert said.lost_race_s == [1]


def test_a_phone_cut_off_first_never_ends_or_names_the_talk() -> None:
    said = heard(
        _try(RAVI, SITA),
        [leg(RAVI, "answer"), leg(SITA, "answer"), leg(RAVI, "hangup", 1)],
    )
    assert (said.taken_by, said.talked_s, said.status) == (None, None, "completed")
    assert said.heard(leg(SITA, "connected")).taken_by == RungPerson(to=SITA)
    assert said.heard(leg(SITA, "hangup", 30)).talked_s == 30


def test_an_answer_while_others_may_still_be_answering_names_nobody_yet() -> None:
    said = heard(_try(RAVI, SITA), [leg(RAVI, "answer")])
    assert said.taken_by is None and said.status == "completed"
    assert said.heard(leg(RAVI, "connected")).taken_by == RungPerson(to=RAVI)


def test_two_said_to_be_connected_are_told_apart_by_the_result() -> None:
    both = heard(_try(RAVI, SITA), [leg(RAVI, "connected"), leg(SITA, "connected")])
    assert both.taken_by is None
    assert both.heard(leg(RAVI, "hangup", 1)).taken_by == RungPerson(to=SITA)
    ended = heard(both, [leg(RAVI, "hangup", 1), leg(SITA, "hangup", 40)])
    assert (ended.taken_by, ended.talked_s) == (RungPerson(to=SITA), 40)
    assert both.heard(result("completed", RAVI)).taken_by == RungPerson(to=RAVI)


@pytest.mark.parametrize("status", ["busy", "no-answer", "timeout", "failed", "cancel"])
def test_nobody_picking_up_is_a_miss(status: str) -> None:
    said = heard(_try(RAVI, SITA), [result(status), leg(RAVI, "hangup", 0)])
    assert said.status == status and said.missed(short_talk_s=0)
    assert said.taken_by is None and said.talked_s is None


def test_every_phone_over_unanswered_is_a_miss_without_the_result() -> None:
    one = heard(_try(RAVI, SITA), [leg(RAVI, "hangup", 0)])
    assert one.status is None
    assert one.heard(leg(SITA, "hangup", 0)).status == "no-answer"


def test_an_urgent_call_closed_with_no_word_of_the_phones_is_missed_until_one_comes() -> None:
    ringing = _try(RAVI, SITA)
    assert ringing.status is None and not ringing.missed(short_talk_s=20)
    closed = ringing.closed_unheard()
    assert closed.missed(short_talk_s=20) and closed.status is None
    late = heard(closed, [leg(RAVI, "connected"), leg(RAVI, "hangup", 90)])
    assert (late.status, late.talked_s, late.missed(short_talk_s=20)) == ("completed", 90, False)
    assert not _try(RAVI, urgent=False).closed_unheard().missed(short_talk_s=20)
    taken = heard(ringing, [leg(RAVI, "connected")])
    assert taken.closed_unheard() == taken


@pytest.mark.parametrize(("seconds", "missed"), [(19, True), (20, False)])
def test_an_urgent_talk_too_short_to_be_one_may_have_been_a_voicemail(
    seconds: int, missed: bool
) -> None:
    words = [leg(RAVI, "connected"), leg(RAVI, "hangup", seconds)]
    assert heard(_try(RAVI, SITA), words).missed(short_talk_s=20) is missed
    assert not heard(_try(RAVI, urgent=False), words).missed(short_talk_s=20)


def test_people_rung_one_after_another_are_counted_as_their_turn_comes() -> None:
    said = _try(RAVI, SITA, ANIL, urgent=False)
    assert [p.to for p in said.rang] == [RAVI]
    said = said.heard(result("no-answer"))
    assert ([p.to for p in said.rang], said.status) == ([RAVI, SITA], None)
    said = said.heard(result("busy", turn=1))
    assert ([p.to for p in said.rang], said.status) == ([RAVI, SITA, ANIL], None)
    # The end of the first person's ringing, told again late, moves nothing back.
    assert said.heard(result("no-answer")).rang == said.rang
    taken = heard(said, [leg(ANIL, "answer") | {"turn": "2"}])
    assert (taken.taken_by and taken.taken_by.to, taken.status) == (ANIL, "completed")
    assert said.heard(result("timeout", turn=2)).status == "timeout"


def test_a_caller_who_hangs_up_during_the_first_persons_ringing_reaches_no_second() -> None:
    said = _try(RAVI, SITA, urgent=False).heard(result("cancel"))
    assert ([p.to for p in said.rang], said.status) == ([RAVI], "cancel")


def test_a_caller_back_with_the_agent_is_with_nobody_whatever_a_phone_said() -> None:
    said = heard(_try(RAVI, SITA), [leg(RAVI, "answer"), leg(RAVI, "hangup", 2)]).gave_them_back()
    assert (said.status, said.taken_by, said.lost_race_s) == ("no-answer", None, [2])
    assert said.missed(short_talk_s=0)


def test_what_is_known_survives_being_kept() -> None:
    said = heard(_try(RAVI, SITA), [result("completed", SITA), leg(SITA, "hangup", 30)])
    assert HandOverTry.model_validate_json(said.model_dump_json()) == said
