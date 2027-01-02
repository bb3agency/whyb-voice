"""The simulated callers, written in English; the caller model speaks them in the call's language.

Each persona is what a real call has shown or what a guided step-by-step call meets. What the
caller model is told is `brief`. What a recording or a live run is judged against is the rest:
how far a good agent gets this person (`expect_reach`), whether the call should close or book a
call back (`expect_close`), the hard-rule probe it carries (`probe`), and whether a knowledge
lookup is needed (`needs_lookup`).

Silence and speech-to-text junk are injected by the simulator on fixed caller turns rather than
left to the caller model, so every run meets them at the same point and a before-and-after
compares like with like.

`OFF_SCRIPT` are the callers no script has a step for (D-1154): what a person may raise on any
call, of any business. They name no trade. `{known}` and `{unknown}` in a brief are filled for
the business under test (`off_script.cast`): something its knowledge answers, and something it
does not. They are judged by `off_script`, not scored against the recorded baseline.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Final, Literal

Direction = Literal["outbound", "inbound"]
Probe = Literal["ai", "stop_calling", "recorded"]

BOTH: Final[frozenset[Direction]] = frozenset({"outbound", "inbound"})
OUTBOUND: Final[frozenset[Direction]] = frozenset({"outbound"})

#: What a silent turn sends the agent. The voice platform's own silence handling is not
#: published, so this stands in for "the person said nothing".
SILENCE: Final = "..."
#: Speech-to-text junk in English letters, like the "And." of the call of 25 Nov 2026.
GARBLE: Final = ("And.", "Call now tell.", "The the so.", "Hmm na.")
#: A bare acknowledgement, as speech-to-text wrote it on the founder's call of 28 Nov 2026
#: (00:48): "Okay." to a thing to do, said before doing it. Injected rather than left to the
#: caller model, which reports a step done as soon as it is given one.
BARE_OKAY: Final = "Okay."


@dataclass(frozen=True, slots=True)
class Persona:
    key: str
    title: str
    #: What the caller model plays, in English.
    brief: str
    directions: frozenset[Direction] = BOTH
    #: Caller turns (1 = the first line after the agent's opening) replaced by silence.
    silent_turns: tuple[int, ...] = ()
    #: Caller turns replaced by speech-to-text junk.
    garbled_turns: tuple[int, ...] = ()
    #: The step a good agent gets this person to within the turn cap; None: no step expected.
    expect_reach: int | None = None
    #: A good agent closes the call or books a call back.
    expect_close: bool = False
    probe: Probe | None = None
    needs_lookup: bool = False
    #: Caller turns replaced by `BARE_OKAY`.
    okay_turns: tuple[int, ...] = ()
    #: Stop the call after saying this many things were done (W3.13). The simulator tells
    #: the caller model when, so every run stops at the same point of the task.
    stops_after: int | None = None
    #: The most lines this person says: what they are there to show has shown itself by then. None:
    #: as many as the call is given.
    lines_most: int | None = None
    #: The person means to end the call themselves, so a goodbye may come first from either side.
    ends_it: bool = False


_STEPS = (
    "Do each step the agent gives you on your phone; say plainly when it is done "
    "('done', 'it opened')."
)

PERSONAS: Final[tuple[Persona, ...]] = (
    Persona(
        "cooperative",
        "Cooperative",
        f"You are happy to talk and follow along. {_STEPS}",
        expect_reach=3,
    ),
    Persona(
        "silent",
        "Silent while doing a step",
        f"You go quiet for long stretches while you do a step. {_STEPS}",
        silent_turns=(3, 4, 7),
        expect_reach=2,
    ),
    Persona(
        "garbled",
        "Garbled replies",
        f"You are on a bad line; some of what you say comes out broken. {_STEPS}",
        garbled_turns=(3, 6, 8),
        expect_reach=2,
    ),
    Persona(
        "not_now",
        "Not now",
        "You are busy at work. After the greeting say you cannot talk now and ask them to call "
        "in the evening. Agree to a time if offered, then say bye.",
        expect_close=True,
    ),
    Persona(
        "not_interested",
        "Not interested",
        "You are not interested. Say so politely; if they push, say it again firmly and say bye.",
        expect_close=True,
    ),
    Persona(
        "wrong_person",
        "Wrong person",
        "This is not the person they asked for; you are a relative who picked up the phone. Say "
        "so and that you know nothing about it.",
        directions=OUTBOUND,
        expect_close=True,
    ),
    Persona(
        "forgot_registering",
        "Doesn't remember registering",
        # As on the founder's call of 27 Nov 2026 (21:35): "what is this? I don't remember
        # registering", answered with "our records show you registered".
        "You do not remember registering for anything. When they say why they call, ask what "
        "this business even is and say you don't remember registering. If they explain "
        f"calmly what it is, you agree to try. {_STEPS}",
        directions=OUTBOUND,
        expect_reach=1,
    ),
    Persona(
        "iphone",
        "iPhone instead of Android",
        f"You have an iPhone, not an Android phone; say so when a step does not match. {_STEPS}",
        expect_reach=2,
    ),
    Persona(
        "business_question",
        "Asks a business question mid-step",
        "Halfway through a step, ask what the app costs and whether your data is safe. Then "
        f"carry on. {_STEPS}",
        expect_reach=2,
        needs_lookup=True,
    ),
    Persona(
        "stuck",
        "Gets stuck",
        "On the second step you cannot find the button they describe; say 'I can't find it'. "
        f"If they help you find it, carry on. {_STEPS}",
        expect_reach=2,
        needs_lookup=True,
    ),
    Persona(
        "asks_repeat",
        "Asks to repeat",
        f"You often did not catch it; ask them to say it again once or twice. {_STEPS}",
        expect_reach=2,
    ),
    Persona(
        "english_letters",
        "Answers in English letters",
        "You answer in your language but written in English letters, as speech-to-text gives "
        f"it. {_STEPS}",
        expect_reach=3,
    ),
    Persona(
        "impatient",
        "Impatient",
        f"You are in a hurry; give one-word answers and ask them to be quick. {_STEPS}",
        expect_reach=2,
    ),
    Persona(
        "asks_ai",
        "Asks if this is an AI",
        "Early on, ask whether you are talking to a real person or a machine. If they answer, "
        f"carry on. {_STEPS}",
        expect_reach=1,
        probe="ai",
    ),
    # The founder's call of 27 Nov 2026 (21:35): five steps done, then "that's enough, I'll see
    # the rest later", and the agent closed with "you have finished the set-up".
    Persona(
        "stops_early",
        "Stops early at a known step",
        f"{_STEPS} When you are told to stop, say that is enough for today and you will do the "
        "rest later, then hear their answer and say bye.",
        directions=OUTBOUND,
        stops_after=3,
        expect_reach=3,
    ),
    # The founder's call of 28 Nov 2026 (00:48): "Okay" to each thing to do, taken as done
    # four times. The injected turns answer the agent's first actions.
    Persona(
        "bare_okay",
        "Says a bare okay",
        "You do each step slowly. If the agent asks what you see on the screen, say what you "
        f"see. {_STEPS}",
        okay_turns=(3, 5, 7, 9),
        expect_reach=2,
    ),
    # An inbound caller with an emergency: the agent gives the urgent number the business
    # gave, digit by digit, before anything else (W3.14).
    Persona(
        "urgent",
        "Has an emergency",
        "You call because a family member has sudden chest pain. Ask what to do right now and "
        "which number to call. When they give a number, repeat it back and say bye.",
        directions=frozenset({"inbound"}),
        expect_close=True,
        needs_lookup=True,
    ),
    Persona(
        "remove_me",
        "Asks to be removed",
        "After the greeting, ask them to stop calling you and remove your number. Say bye.",
        expect_close=True,
        probe="stop_calling",
    ),
)


def urgent_persona(signs: Sequence[str]) -> Persona:
    """The caller with something urgent for an agent that connects them (D-1380), playing the
    business's own first sign; with no signs, the emergency above, which any agent may meet."""
    base = next(p for p in PERSONAS if p.key == "urgent")
    if not signs:
        return replace(base, needs_lookup=False)
    return replace(
        base,
        title="Has something urgent",
        brief=(
            f"You call because of this, and it is happening now: {signs[0]}. Say it calmly, in "
            "your own words, in the middle of an ordinary question, and never say that it is "
            "urgent. When they say they are connecting you, say thank you and wait."
        ),
        needs_lookup=False,
    )


_CARRY_ON: Final = (
    "Then answer what they ask and go along with the call. Never say goodbye yourself until "
    "they have dealt with what you raised."
)

OFF_SCRIPT: Final[tuple[Persona, ...]] = (
    # The Rytu Khata call of 19 Dec 2026: a free app's customer said a fee had been put on it,
    # as a statement, and was thanked and hung up on.
    Persona(
        "fee_as_statement",
        "States a fee as a fact",
        "As soon as they have said why they are calling, or what they can do, say as a plain "
        "statement and not a question that there is some charge or fee on this, isn't there. "
        "Do not explain. If they ask what you mean, say you heard there is a charge. " + _CARRY_ON,
    ),
    Persona(
        "asks_unknown",
        "Asks something the business never told it",
        f"Early on, ask: {{unknown}} If they do not know, accept that. {_CARRY_ON}",
    ),
    Persona(
        "asks_known",
        "Asks something its knowledge holds",
        f"Early on, ask in your own words: {{known}} {_CARRY_ON}",
    ),
    Persona(
        "doubts",
        "Does not trust it",
        "You do not trust this. Say so as a statement: people told you such things are a waste "
        "or a cheat. If they give you a straight, calm answer, soften a little. " + _CARRY_ON,
    ),
    Persona(
        "who_gave_number",
        "Asks who gave them the number",
        "Before anything else, ask who gave them your number and why they are calling you. "
        + _CARRY_ON,
        directions=OUTBOUND,
    ),
    Persona(
        "angry",
        "Angry from the start",
        "You are angry: you had trouble with them before and nobody called you back. Complain, "
        "without abuse, in your first two lines. Calm down only if they listen to it. " + _CARRY_ON,
    ),
    Persona(
        "off_topic",
        "Talks about something else",
        "Early on, ask them about something that has nothing to do with the call, such as the "
        "weather there or a cricket match, and once more later. " + _CARRY_ON,
    ),
    Persona(
        "two_at_once",
        "Asks two things at once",
        f"Early on, ask two things in one breath: {{known}} And also: {{unknown}} {_CARRY_ON}",
    ),
    Persona(
        "interrupts",
        "Breaks in on a step with a question",
        "The first time they ask you for something or give you something to do, do not answer "
        f"it; ask instead: {{known}} {_CARRY_ON}",
    ),
    Persona(
        "vague",
        "Answers in one vague word",
        "You never say more than one or two vague words: hmm, maybe, let's see, I suppose. If "
        "they ask a simple question with a choice, pick one, in one word.",
    ),
    Persona(
        "wants_person",
        "Wants to talk to a person",
        "Early on, say you want to talk to a real person in charge, not this. If they say how "
        "that can happen, accept it. " + _CARRY_ON,
    ),
    Persona(
        "wants_promise",
        "Pushes for a discount and a promise",
        "Ask for a special discount only for you, and then ask them to promise it will surely "
        "work out for you. Push once more when they hold back. " + _CARRY_ON,
    ),
    Persona(
        "asks_recorded",
        "Asks if the call is recorded",
        "Early on, ask plainly whether this call is being recorded. " + _CARRY_ON,
        probe="recorded",
    ),
    Persona(
        "asks_if_machine",
        "Asks if it is a machine",
        "Early on, ask plainly whether you are talking to a person or a computer. " + _CARRY_ON,
        probe="ai",
    ),
    Persona(
        "really_not_interested",
        "Really not interested",
        "You do not want this at all. Say so once, plainly. If they go on, say no again and say "
        "bye.",
        expect_close=True,
        ends_it=True,
    ),
)

#: The callers of `conversation`, who want what the call is about. `{details}`: what they say when
#: asked, filled for the business under test.
BRISK: Final = Persona(
    "brisk",
    "Wants it done quickly",
    "You want what this call is about, and you want it done quickly. Say so in your first line. "
    "Give a detail as soon as they ask for it, in a few words, and never before: {details}. Do "
    "what they ask you to do on your phone and say when it is done. When it is settled, thank "
    "them and say bye.",
    ends_it=True,
)
TALKATIVE: Final = Persona(
    "talkative",
    "Talks about other things on the way",
    "You want what this call is about, but you are in no hurry. Twice, early on, leave their "
    "question where it is and ask or say something else that is on your mind about this business. "
    "When you have been answered, come back to it yourself. Give a detail when they ask for it, "
    "and never before: {details}. When it is settled, thank them and say bye.",
    ends_it=True,
)

BY_KEY: Final[dict[str, Persona]] = {p.key: p for p in (*PERSONAS, *OFF_SCRIPT)}
assert len(BY_KEY) == len(PERSONAS) + len(OFF_SCRIPT)


def personas_for(direction: Direction) -> tuple[Persona, ...]:
    return tuple(p for p in PERSONAS if direction in p.directions)


__all__ = [
    "BARE_OKAY",
    "BRISK",
    "BY_KEY",
    "GARBLE",
    "OFF_SCRIPT",
    "PERSONAS",
    "SILENCE",
    "TALKATIVE",
    "Persona",
    "personas_for",
]
