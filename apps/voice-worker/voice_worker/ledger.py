"""What was really said, heard and spent on one call, and what the model is told was said.

THE MODEL AND THE TRANSCRIPT HOLD WHAT THE CALLER HEARD. Text leaves for the voice seconds
before it is heard, and a caller who talks over the agent hears only part of it. Pipecat writes
an agent's words into the conversation from its voice services' text frames, which for Sarvam
means a whole reply as soon as its first sound arrives, so a reply cut off after two words was
remembered as said. Here every piece of speech is one `Utterance` with the sound received for
it and the sound played, and `cut` trims it to what was played before the next turn is
answered. Where in the text the sound had got to is an ESTIMATE from its length, because
Bulbul sends no word times and Cartesia's are not given for every language.

Everything runs on the event loop's own thread, so nothing here is locked.
"""

from __future__ import annotations

import asyncio
import json
import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Final, Literal

from pipecat.processors.aggregators.llm_context import LLMContext
from whyb_shared.events import Speaker
from whyb_shared.number_reading import number_word
from whyb_shared.opening_notices import says_ai, says_recorded
from whyb_shared.speech_stops import Spoken
from whyb_shared.voice_session import (
    TOOL_ANSWER_MAX,
    CallSpend,
    ReportedTurn,
    ToolRun,
    TurnTiming,
)

from voice_worker.settings import BYTES_PER_SECOND

#: Characters an agent speaks in a second, until this call has finished a sentence of its own
#: to measure. ESTIMATE: 571 characters a call minute on our production calls with the agent
#: speaking about two thirds of it (D-728).
_CHARS_PER_SECOND: Final = 14.0
#: Turns of one speaker closer together than this are one turn in the transcript.
_SAME_TURN_MS: Final = 1500

#: The processor name of the stand-in voice (`providers.stand_in_behind`), by which its usage is
#: told from the agent's own voice's (`gauges.Gauges`).
STAND_IN_VOICE: Final = "StandInVoice"

Kind = Literal["reply", "line", "filler"]
#: Between the name of a piece of speech and the number of an earlier piece that had it.
_EARLIER: Final = "#"

_WORD: Final = re.compile(r"\S+")


def _one_digit(word: str) -> bool:
    """A digit read out on its own, as a figure or as a word ("eight")."""
    value = number_word(word.strip(".,;:"))
    return value is not None and 0 <= value <= 9


def left_to_say(text: str, heard_s: float, chars_per_s: float) -> str:
    """What to say again of `text` when its sound broke off after `heard_s`: from the word before
    the one it had got to, because the place is an estimate and a word said twice costs less than
    one never said. Digits read out one by one are begun again: half of a phone number is none."""
    words = list(_WORD.finditer(text))
    reached = heard_s * chars_per_s
    at = sum(1 for word in words if word.end() <= reached)
    at = max(0, min(at, len(words) - 1) - 1)
    while at > 0 and all(_one_digit(words[i][0]) for i in (at - 1, at)):
        at -= 1
    return text[words[at].start() :] if words else ""


@dataclass(slots=True)
class Utterance:
    """One unbroken piece of the agent's speech, from the text sent to the sound played."""

    kind: Kind
    interruptible: bool
    #: Where it belongs in the conversation, so words said before a tool ran are not put after
    #: the tool's answer.
    anchor: int
    text: str = ""
    message: dict[str, Any] | None = None
    received: int = 0
    played: int = 0
    #: The voice has sent all the sound it is going to send.
    complete: bool = False
    over: bool = False
    #: The caller took the turn from it, so nothing more of it is coming.
    stopped: bool = False
    #: Its voice lost its socket, so no more sound is coming for the text it has.
    broken: bool = False
    #: The caller spoke over it, and part of it was never heard.
    cut: bool = False
    #: Cut, and what was written said something about being an AI or being recorded.
    notice: bool = False
    started_ms: int | None = None
    ended_ms: int | None = None


@dataclass(slots=True)
class _Heard:
    text: str
    start_ms: int
    end_ms: int


@dataclass(slots=True)
class CallLedger:
    context: LLMContext
    answered_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    spend: CallSpend = field(default_factory=CallSpend)
    #: What of `spend` was asked of a provider directly, which Pipecat's metrics never see
    #: (`CallReport.side_spend`).
    side_spend: CallSpend = field(default_factory=CallSpend)
    interruptions: int = 0
    timings: list[TurnTiming] = field(default_factory=list)
    tool_runs: list[ToolRun] = field(default_factory=list)
    #: Set when a turn of either side is over or a tool has answered: what the call has come to is
    #: worth keeping now (`call.Call._keep_so_far`).
    progressed: asyncio.Event = field(default_factory=asyncio.Event)
    _began: float = field(default_factory=time.monotonic)
    _speech: dict[str, Utterance] = field(default_factory=dict)
    _playing: str = ""
    #: What a lost socket left unsaid, with its kind and place, until it is said again.
    _rests: list[tuple[str, Kind, int]] = field(default_factory=list)
    _heard: list[_Heard] = field(default_factory=list)
    _speech_began_ms: int | None = None
    #: The language the voice speaks now; empty until it has spoken.
    language: str = ""
    #: How sure the recogniser was of the caller's last words, 0 to 1; None where it does not say.
    heard_sure: float | None = None
    _turn_from_ms: int | None = None
    #: The last turn's answer has neither sounded nor been given up.
    _answer_owed: bool = False
    _final_at: int | None = None
    _asked_at: int | None = None
    _token_at: int | None = None
    _measured_chars: float = 0.0
    _measured_seconds: float = 0.0
    #: Why the agent's own voice gave way to the stand-in on this call (`voice_links.Why`); empty
    #: while it has not.
    stand_in_why: str = ""
    #: The same of the hearing: why Sarvam took over from Mayna (`mayna`).
    hearing_stand_in_why: str = ""
    #: How often a second request for an answer was made beside or after a slow one, and how often
    #: it was the one that spoke (`gemini_turns`).
    second_requests: int = 0
    second_requests_won: int = 0
    #: What tells a silent line from a person nobody heard (`CallReport.wordless_sounds` and the
    #: two after it).
    own_voice_heard: int = 0
    caller_loud_ms: float = 0.0
    _wordless: int = 0
    #: When the recogniser was first given the line's sound, what had waited for it included; None
    #: until then.
    hearing_from_ms: int | None = None

    #: When a piece of the agent's sound last went to the caller.
    _sounded_ms: int | None = None
    #: When the caller's line last sounded like somebody speaking; None when it never has.
    loud_at_ms: int | None = None

    def quiet_ms(self) -> int:
        """How long their line has made no sound that could be a voice."""
        return self.now_ms() - (self.loud_at_ms or 0)

    def now_ms(self) -> int:
        return int((time.monotonic() - self._began) * 1000)

    # -- the caller --------------------------------------------------

    def caller_started(self, ago_s: float = 0.0) -> None:
        """The recogniser says speech began. `ago_s`: how long before that the line says it did,
        never before the caller's last words were over."""
        self._wordless += self._speech_began_ms is not None
        began = self.now_ms() - int(ago_s * 1000)
        self._speech_began_ms = max(began, self._heard[-1].end_ms if self._heard else 0)

    def own_voice(self) -> None:
        """What the recogniser heard was the agent, coming back down the line."""
        self.own_voice_heard += 1
        self._speech_began_ms = None

    def wordless_sounds(self) -> int:
        """Sounds taken for speech that no words came of."""
        return self._wordless + (self._speech_began_ms is not None)

    def words_in(self) -> None:
        """The recogniser's final words for what the caller said have arrived."""
        self._final_at = self.now_ms()

    def caller_said(self, text: str, ended_ms: int, loud_ms: tuple[int, int] | None = None) -> None:
        """`loud_ms`: from when until when the line was last loud, which is when words were said
        that the recogniser gave no start of. Placed at their end, or at the end of the words
        before them, "okay" stood after the reply to it."""
        start = self._speech_began_ms
        if start is None:
            start = ended_ms
            before = self._heard[-1].end_ms if self._heard else 0
            if loud_ms is not None and before <= loud_ms[0] <= loud_ms[1]:
                start, ended_ms = loud_ms
        self._speech_began_ms = None
        self._heard.append(_Heard(text, max(0, min(start, ended_ms)), max(0, ended_ms)))
        self.progressed.set()

    def tool_ran(self, name: str, answer: Mapping[str, Any]) -> None:
        """A business tool answered. Cut to `TOOL_ANSWER_MAX` as text; the model had all of it."""
        text = json.dumps(answer, ensure_ascii=False, default=str)[:TOOL_ANSWER_MAX]
        self.tool_runs.append(ToolRun(name=name[:64], at_ms=self.now_ms(), answer=text))
        self.progressed.set()

    def asked_beside(self, *, won: bool) -> None:
        self.second_requests += 1
        self.second_requests_won += won

    # -- one reply's delay --------------------------------------------------

    def model_asked(self) -> None:
        self._asked_at, self._token_at = self.now_ms(), None

    def turn_began(self, caller_stopped_ms: int) -> None:
        """An answer is owed, and the model has been asked for it; the delay counts from the
        caller's last sound."""
        self._turn_from_ms = caller_stopped_ms
        self._answer_owed = True
        self.timings.append(
            TurnTiming(
                turn=len(self.timings),
                caller_stopped_ms=caller_stopped_ms,
                heard_ms=self._since_caller(self._final_at),
                decided_ms=self._since_caller(self.now_ms()),
                asked_ms=self._since_caller(self._asked_at),
                first_token_ms=self._since_caller(self._token_at),
            )
        )

    def _since_caller(self, at: int | None) -> int | None:
        if at is None or self._turn_from_ms is None:
            return None
        return max(0, at - self._turn_from_ms)

    def _owed(self) -> TurnTiming | None:
        """The turn whose answer has not begun to sound."""
        return self.timings[-1] if self._answer_owed and self.timings else None

    def first_token(self) -> None:
        """Words of an answer left the model. Asked early, before their turn has begun."""
        if self._token_at is None:
            self._token_at = self.now_ms()
        timing = self._owed()
        if timing is not None and timing.first_token_ms is None:
            timing.first_token_ms = self._since_caller(self._token_at)

    def first_sentence(self) -> None:
        timing = self._owed()
        if timing is not None and timing.first_sentence_ms is None:
            timing.first_sentence_ms = self._since_caller(self.now_ms())

    def _first_sound(self, kind: Kind) -> None:
        timing = self._owed()
        if timing is None:
            return
        since = self._since_caller(self.now_ms())
        if timing.first_audio_ms is None:
            timing.first_audio_ms = since
            timing.filler_first = kind == "filler"
        if kind == "reply":
            timing.answer_audio_ms = since
            self._answer_owed = False

    # -- the agent's speech --------------------------------------------------

    def anchor(self) -> int:
        return len(self.context.messages)

    def said_before_agent(self, text: str) -> None:
        """What the caller said before the agent's first words, in its place in front of them."""
        messages: list[Any] = self.context.messages
        first = next(
            (
                at
                for at, m in enumerate(messages)
                if isinstance(m, dict) and m.get("role") == "assistant"
            ),
            None,
        )
        messages.insert(
            len(messages) if first is None else first, {"role": "user", "content": text}
        )

    def sent(
        self,
        key: str,
        text: str,
        *,
        kind: Kind,
        anchor: int,
        interruptible: bool,
        stand_in: bool = False,
        side: bool = False,
        charged: bool = True,
    ) -> None:
        """`text` was handed to the voice, which bills for it whether or not it is heard.
        `side`: handed over outside the Pipecat voice service, which therefore never counted it.
        Not `charged`: the voice asks its provider itself, and says so then (`charged`)."""
        if charged:
            self.charged(len(text), stand_in=stand_in, side=side)
        said = self._speech.get(key)
        if said is not None and (said.broken or (said.over and not said.stopped)):
            # A model that paused in the middle of its reply, or a voice that lost its socket: what
            # there was has been heard, and the rest is a piece of its own, which the caller can
            # still cut.
            before = f"{key}{_EARLIER}{len(self._speech)}"
            self._speech = {
                before if name == key else name: each for name, each in self._speech.items()
            }
            if self._playing == key:
                self._playing = before
            said = None
        if said is None:
            said = Utterance(kind=kind, interruptible=interruptible, anchor=anchor)
            self._speech[key] = said
        said.text = f"{said.text} {text.strip()}".strip()
        if kind == "filler":
            # A thinking sound is in the transcript and not in the conversation: the model
            # reads it as an answer it has already begun.
            return
        if said.message is None:
            said.message = {"role": "assistant", "content": said.text}
            messages: list[Any] = self.context.messages
            messages.insert(self._place(anchor), said.message)
        else:
            said.message["content"] = said.text

    def _place(self, anchor: int) -> int:
        """`anchor`, or after what the agent has said there already."""
        messages: list[Any] = self.context.messages
        ours = {id(said.message) for said in self._speech.values() if said.message is not None}
        at = min(anchor, len(messages))
        while at < len(messages) and id(messages[at]) in ours:
            at += 1
        return at

    def known(self, key: str) -> bool:
        """`key` was handed to a voice."""
        return key in self._speech

    def charged(self, characters: int, *, stand_in: bool, side: bool = False) -> None:
        """A provider was sent this much to say. The stand-in's characters are counted apart: they
        are another provider's, at its price."""
        for spend in (self.spend, self.side_spend) if side else (self.spend,):
            if stand_in:
                spend.stand_in_characters += characters
            else:
                spend.spoken_characters += characters

    def received(self, key: str | None, size: int) -> None:
        said = self._speech.get(key or "")
        if said is not None:
            said.received += size

    def synthesis_done(self, key: str | None) -> None:
        said = self._speech.get(key or "")
        if said is not None:
            said.complete = True

    def playing(self, key: str | None) -> None:
        """The carrier's end reached this speech. Kept by name: its text may still be waiting
        for a socket to reopen, and is not here yet."""
        self._playing = key or ""

    def sounding(self, within_ms: int) -> bool:
        """The caller was sent some of the agent's sound this lately."""
        return self._sounded_ms is not None and self.now_ms() - self._sounded_ms <= within_ms

    def played(self, size: int) -> None:
        self._sounded_ms = self.now_ms()
        said = self._speech.get(self._playing)
        if said is None or said.over:
            return
        if said.started_ms is None:
            said.started_ms = self.now_ms()
            self._first_sound(said.kind)
        said.played += size
        said.ended_ms = self.now_ms()

    def finished(self, key: str | None) -> None:
        """Playback of this speech reached its end."""
        if key and self._playing.startswith(f"{key}{_EARLIER}"):
            # The voice knows the earlier piece by the name the later one has here.
            key = self._playing
        said = self._speech.get(key or "")
        if said is None or said.over or not said.played:
            return
        said.over = True
        self._measured_chars += len(said.text)
        self._measured_seconds += said.played / BYTES_PER_SECOND
        if said.kind != "filler":
            self.progressed.set()

    def conversation(self, messages: Sequence[Any] | None = None) -> list[Spoken]:
        """What was said and heard so far, in the model's own order; of `messages` when the model
        is asked with others than the call's."""
        cut = {id(s.message): s.notice for s in self._speech.values() if s.cut and s.message}
        lines: list[Spoken] = []
        for message in self.context.messages if messages is None else messages:
            # Pipecat keeps a provider's own marks between the messages, which are no dicts.
            role = message.get("role") if isinstance(message, dict) else None
            text = message.get("content") if isinstance(message, dict) else None
            if role == "tool":
                lines.append(Spoken("tool", ""))
            elif role in ("user", "assistant") and isinstance(text, str):
                speaker: Speaker = "caller" if role == "user" else "agent"
                over = cut.get(id(message))
                lines.append(Spoken(speaker, text, cut=over is not None, notice=bool(over)))
        return lines

    def last_line(self) -> str:
        """The last thing the agent said, or is saying."""
        for said in reversed(self._speech.values()):
            if said.text and said.kind != "filler" and said.started_ms is not None:
                return said.text
        return ""

    def last_heard(self) -> str:
        """The caller's last words."""
        return self._heard[-1].text if self._heard else ""

    def answered_by_them(self) -> str:
        """The agent's line that the caller's last words came after."""
        at = self._heard[-1].start_ms if self._heard else 0
        for said in reversed(self._speech.values()):
            if said.kind != "filler" and said.started_ms is not None and said.started_ms < at:
                return said.text
        return ""

    def said_since(self, at_ms: int) -> str:
        """The agent's words that sounded from `at_ms` on, as near as the sound played tells."""
        pieces: list[str] = []
        for said in self._speech.values():
            if said.started_ms is None or (said.ended_ms or said.started_ms) < at_ms:
                continue
            after = (said.ended_ms or said.started_ms) - max(at_ms, said.started_ms)
            before = max(0, said.played - after * BYTES_PER_SECOND // 1000)
            start, end = self._reached(said, before), self._reached(said, said.played)
            # Whole words, and the one on either side: the place is an estimate.
            start = said.text.rfind(" ", 0, max(0, said.text.rfind(" ", 0, start))) + 1
            stop = said.text.find(" ", min(len(said.text), end + 1))
            pieces.append(said.text[start : stop if stop >= 0 else None])
        return " ".join(pieces)

    def speech_open(self) -> bool:
        """Anything sent to the voice that has not been played to its end or cut."""
        return any(not said.over for said in self._speech.values())

    def answer_open(self) -> bool:
        """The same of words that answer, and not only fill a wait."""
        return any(not said.over and said.kind != "filler" for said in self._speech.values())

    def cut(self) -> None:
        """The caller took the turn: keep only what they had heard of everything unfinished."""
        self._answer_owed = False
        self._rests.clear()
        for said in self._speech.values():
            if said.over or not said.interruptible:
                continue
            said.over = said.stopped = True
            whole = said.text
            self._trim(said)
            if said.text and said.text != whole:
                self.interruptions += 1
                said.cut, said.notice = True, says_ai(whole) or says_recorded(whole)
            if said.text and said.kind != "filler":
                self.progressed.set()

    def first_sounded_at(self) -> float | None:
        """When the agent first made a sound, on `time.monotonic()`."""
        started = [s.started_ms for s in self._speech.values() if s.started_ms is not None]
        return self._began + min(started) / 1000 if started else None

    def close(self) -> None:
        """The line closed: whatever was playing is trimmed the same way, and no one
        interrupted it."""
        for said in self._speech.values():
            if not said.over:
                said.over = True
                self._trim(said)

    def give_up_unfinished(self) -> None:
        """Speech whose sound came and whose end never did: left open, the agent would be taken
        to be about to speak for the rest of the call."""
        for said in self._speech.values():
            if not said.over and said.received:
                said.over = True
                self._trim(said)

    def break_off(self, keys: Sequence[str]) -> bool:
        """The voice lost its socket while it was making the speech of these names. What has come
        of each is still played; what has not is kept to be said again (`take_unsaid`). Whether
        there is any."""
        for key in keys:
            said = self._speech.get(key)
            if said is None or said.over or said.complete or not said.text:
                continue
            if not said.received:
                self._rests.append((said.text, said.kind, said.anchor))
                said.over = said.broken = True
                self._trim(said)
                continue
            if self._reached(said, said.received) < len(said.text):
                heard_s = said.received / BYTES_PER_SECOND
                rest = left_to_say(said.text, heard_s, self.pace())
                said.text = said.text[: len(said.text) - len(rest)].strip()
                self._write(said)
                self._rests.append((rest, said.kind, said.anchor))
            said.complete = said.broken = True
        return bool(self._rests)

    def take_rest(self) -> str:
        """What a lost socket left of the reply that is still being written, to be said in front of
        what comes next of it."""
        rests, self._rests = self._rests, []
        self._rests = [rest for rest in rests if rest[1] == "line"]
        return " ".join(text for text, kind, _ in rests if kind == "reply")

    def take_unsaid(self) -> list[tuple[str, Kind, int]]:
        """Speech the voice made no sound for (its text, kind and place), taken out of the
        conversation so it can be said again."""
        rests, self._rests = self._rests, []
        lost = [s for s in self._speech.values() if not s.over and not s.received]
        words = [(s.text, s.kind, s.anchor) for s in lost]
        for said in lost:
            said.over = True
            self._trim(said)
        return rests + words

    def _trim(self, said: Utterance) -> None:
        said.text = self._heard_part(said)
        self._write(said)

    def _write(self, said: Utterance) -> None:
        """Its words as they now stand in the conversation, where one with none has no turn."""
        if said.message is None:
            return
        if said.text:
            said.message["content"] = said.text
            return
        messages: list[Any] = self.context.messages
        for index, message in enumerate(messages):
            if message is said.message:
                del messages[index]
                break
        said.message = None

    def pace(self) -> float:
        """Characters the voice says in a second, from this call once it has said enough."""
        if self._measured_seconds >= 1:
            return self._measured_chars / self._measured_seconds
        return _CHARS_PER_SECOND

    def _reached(self, said: Utterance, played: int) -> int:
        """How far into its text a piece of speech is once `played` of its sound has been."""
        if said.complete and said.received:
            total = float(said.received)
        else:
            total = max(float(said.received), len(said.text) / self.pace() * BYTES_PER_SECOND)
        return min(len(said.text), int(len(said.text) * played / total))

    def _heard_part(self, said: Utterance) -> str:
        if not said.played:
            return ""
        upto = self._reached(said, said.played)
        if upto >= len(said.text):
            return said.text
        # Never half a word: the caller heard it begin, and the model cannot finish it.
        head = said.text[:upto]
        if upto < len(said.text) and not said.text[upto].isspace():
            head = head[: head.rfind(" ") + 1]
        return head.strip()

    # -- the report --------------------------------------------------

    def fillers(self) -> list[str]:
        """Each thinking line that sounded, once."""
        said = (s.text for s in self._speech.values() if s.kind == "filler" and s.started_ms)
        return list(dict.fromkeys(line[:500] for line in said if line))[:20]

    def turns(self) -> list[ReportedTurn]:
        rows: list[tuple[Speaker, str, int, int]] = [
            ("caller", h.text, h.start_ms, h.end_ms) for h in self._heard
        ]
        for said in self._speech.values():
            # Of what is being said now, only what has been heard.
            text = said.text if said.over else self._heard_part(said)
            if text and said.started_ms is not None:
                rows.append(("agent", text, said.started_ms, said.ended_ms or said.started_ms))
        rows.sort(key=lambda row: row[2])
        turns: list[ReportedTurn] = []
        for speaker, text, start, end in rows:
            last = turns[-1] if turns else None
            if (
                last is not None
                and last.speaker == speaker
                and start - (last.end_ms or last.start_ms) <= _SAME_TURN_MS
            ):
                last.text = f"{last.text} {text}"[:8000]
                last.end_ms = max(last.end_ms or 0, end)
            else:
                turns.append(
                    ReportedTurn(speaker=speaker, text=text[:8000], start_ms=start, end_ms=end)
                )
        return turns[:2000]


__all__ = ["CallLedger", "Kind", "Utterance", "left_to_say"]
