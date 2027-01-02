"""The three points in the pipeline where a call is watched: what came in, what is answered,
and what went out.

    carrier in -> hearing -> Ear -> caller's turns -> Turns -> model -> guard -> voice
        -> carrier out -> Mouth -> agent's turns

Everything these learn goes to the ledger (what happened) and the conductor (what to do). They
change the flow in three ways: `Ear` holds back words that should not stop the agent and those
that are its own coming back, `Turns` trims what was said before the model is asked again, and
`Mouth` keeps Pipecat from writing the agent's words into the conversation, which the ledger does
from the sound really played.
"""

from __future__ import annotations

import asyncio
from difflib import SequenceMatcher
from typing import Final

import numpy as np
from loguru import logger
from pipecat.frames.frames import (
    AggregatedTextFrame,
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    EagerTranscriptionFrame,
    Frame,
    InputAudioRawFrame,
    InterimTranscriptionFrame,
    InterruptionFrame,
    LLMContextFrame,
    OutputAudioRawFrame,
    ProposedUserStartedSpeakingFrame,
    ProposedUserStoppedSpeakingFrame,
    TranscriptionFrame,
    TTSAudioRawFrame,
    TTSStartedFrame,
    TTSStoppedFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
    UserTurnResponseCancelFrame,
)
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.turns.user_stop import NormalizedMatch
from pipecat.utils.text.word_count import count_spoken_words
from whyb_shared.speech_stops import Ending, Note, SpeechWatch

from voice_worker.guard import never_costs_a_reply
from voice_worker.ledger import CallLedger
from voice_worker.manners import Conductor
from voice_worker.mayna import HeardNothing
from voice_worker.providers import told
from voice_worker.recorder import Recorder
from voice_worker.turn_taking import CallerWords, plain_words

#: A short answer spoken over the agent's last words is answered if it came this late in them.
#: "Yes" said as a question ends is the answer to it; the same word earlier was listening.
_STILL_AN_ANSWER_MS: Final = 2000
#: How far behind the agent its own voice may come back, the recogniser's start included.
_ECHO_LATE_MS: Final = 1200
#: The line is quiet when its sound is this many times softer than the loudest of what is being
#: said. Where the noise is louder than that the model is asked at the recogniser's pause, as ever.
_QUIETER: Final = 6
#: The loudest sample of a piece of sound that could be somebody speaking, of 32,767: about 30 dB
#: under the loudest a line carries. ESTIMATE, to be set against the first recordings.
_LOUD: Final = 1000
#: A quiet this short inside what somebody says is between two words of it.
_BETWEEN_WORDS_MS: Final = 300
#: So many words begun at pick-up and still coming are an explanation and not a hello. ESTIMATE.
_EXPLAINS_WORDS: Final = 6
#: Speech this long, once the recogniser has said that it began, with no word made of it is
#: somebody who was not understood; a cough or a chair is over sooner. ESTIMATE, to be set against
#: the first calls.
_NOT_A_COUGH_MS: Final = 400
#: Words the recogniser is less sure of than this may be misheard: the model is told so, and may ask
#: for them again. ESTIMATE, to be set from what the calls log (`heard`).
_UNSURE: Final = 0.5
#: How many words more or fewer the recogniser may make of the same speech. ESTIMATE.
_SPLIT_OTHERWISE: Final = 3
#: Milliseconds a turn's words may take to be written into the conversation once it is over.
_WRITTEN_STEPS: Final = 200


def answered_words(words: list[str], answered: str) -> int:
    """How many of `words` say what `answered` does. The recogniser may write its last words apart
    or together where it did not before ("twentyfive"), so counting them would answer a word twice
    or lose one."""
    count = len(answered.split())
    if not count or words[:count] == answered.split():
        return min(count, len(words))
    said = "".join(plain_words(answered))
    near = range(max(0, count - _SPLIT_OTHERWISE), min(len(words), count + _SPLIT_OTHERWISE) + 1)
    return max(
        near,
        key=lambda upto: (
            SequenceMatcher(
                None, said, "".join(plain_words(" ".join(words[:upto]))), autojunk=False
            ).ratio(),
            upto,
        ),
        default=len(words),
    )


class Ear(FrameProcessor):
    """After the hearing: what the caller did, and whether it may stop the agent.

    Words that get past here take the turn (`TranscriptionUserTurnStartStrategy`), so whatever
    must not stop the agent is stopped here: too few words, a listener's "haan ji", and the
    agent's own voice."""

    def __init__(
        self,
        *,
        ledger: CallLedger,
        conductor: Conductor,
        recorder: Recorder | None,
        silence_ms: int,
        interrupt_words: int,
        words: CallerWords,
        early_answers: bool,
        ask_after_quiet_ms: int,
        noise_wait_ms: int,
    ) -> None:
        super().__init__(name="ear")
        self._ask_after_ms = ask_after_quiet_ms if early_answers else 0
        #: The words the model was last asked about early; empty when no such answer stands.
        self._asked = ""
        #: The loudest sample of what is being said, and when the line last sounded like speech.
        self._loudest = 0
        self._loud_at = 0
        self._rules = words
        self._early = early_answers
        self._noise_wait_ms = noise_wait_ms
        self._ledger = ledger
        self._conductor = conductor
        self._recorder = recorder
        self._silence_ms = silence_ms
        self._words = interrupt_words
        self._held: list[str] = []
        self._held_at = 0
        #: All that is held was begun before the opening could be heard.
        self._held_from_pick_up = False
        #: What is being said was. Its words come after the opening has begun, because the
        #: recogniser is behind the voice, and would cut it and the notices in it.
        self._from_pick_up = False
        #: The turn strategies were told that speech began, so they wait to be told it ended.
        self._start_told = False
        #: Since when, and until when, the caller's line has been loud, on the call's clock.
        self._loud_from_ms = self._loud_to_ms = -_ECHO_LATE_MS
        #: Since when it was last loud before there was a recogniser to hear it.
        self._waiting_from_ms: int | None = None
        self._cut = False
        self._speaking = False
        #: They began to speak while the agent was speaking.
        self._over_agent = False
        self._began_at = 0
        #: How long the line had been loud by then.
        self._loud_before_ms = 0.0
        #: The words so far of what is being said, since when they have not changed, and whether
        #: they went on to take the turn.
        self._partial = ""
        self._partial_at = 0
        self._let_by = False
        #: They stopped the agent, or an answer on its way.
        self._stopped_agent = False
        #: They came before the opening was over, or they were only listening while the agent was
        #: quiet.
        self._partial_early = self._partial_listening = False
        #: What is held was taken from a noise, so the agent may have stopped before it was.
        self._held_in_noise = False
        #: The agent speaks, and when it last stopped, as told here: the conductor is told a moment
        #: before or after.
        self._agent_on = False
        self._agent_stopped_ms = 0
        #: Those of them that were answered already, because a noise went on after them.
        self._answered = ""
        #: The caller's last sound, on the call's clock: Sarvam says so only after the quiet
        #: that ends a turn, so that quiet is taken off.
        self.stopped_ms = 0

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if direction == FrameDirection.UPSTREAM:
            await self.push_frame(frame, direction)
            if isinstance(frame, InterruptionFrame):
                self._cut = True
            elif isinstance(frame, BotStartedSpeakingFrame):
                # A turn taken while the agent was quiet cut nothing.
                self._cut, self._agent_on = False, True
            elif isinstance(frame, BotStoppedSpeakingFrame):
                await self._agent_stopped()
            return
        if isinstance(frame, InputAudioRawFrame):
            # Nothing further on hears the caller, and fifty of these a second through every
            # stage was most of what a call cost this process.
            self._conductor.streamed()
            if self._recorder is not None:
                self._recorder.add("caller", frame.audio)
            samples = np.frombuffer(frame.audio[: len(frame.audio) // 2 * 2], dtype=np.int16)
            peak = int(np.abs(samples.astype(np.int32)).max()) if samples.size else 0
            if peak >= _LOUD:
                self._ledger.caller_loud_ms += samples.size * 1000 / frame.sample_rate
                self._line_is_loud()
            await self._mind_the_noise()
            if self._ask_after_ms:
                await self._mind_the_quiet(peak)
            return
        if isinstance(frame, ProposedUserStartedSpeakingFrame):
            self._speaking, self._over_agent = True, self._conductor.agent_speaking
            waited_s = self._waited_s()
            ago_s = self._began_ago_s() if waited_s is None else waited_s
            self._from_pick_up = self._conductor.began_before_opening(ago_s)
            self._partial, self._let_by, self._answered = "", False, ""
            self._asked, self._loudest = "", 0
            self._began_at = self._ledger.now_ms()
            self._loud_before_ms = self._ledger.caller_loud_ms
            self._ledger.caller_started(ago_s)
            self._conductor.caller_started()
            self._start_told = not self._conductor.opening_unheard
            if not self._start_told:
                return
        elif isinstance(frame, ProposedUserStoppedSpeakingFrame):
            if self._speaking and (self._partial or not self._answered):
                self.stopped_ms = max(0, self._ledger.now_ms() - self._silence_ms)
            self._speaking = False
            self._conductor.caller_stopped()
            if self._conductor.opening_unheard and not self._start_told:
                return
            await self.push_frame(frame, direction)
            await self._answer_early()
            return
        elif isinstance(frame, InterimTranscriptionFrame):
            await self._hears(frame)
            return
        elif isinstance(frame, TranscriptionFrame):
            self._ledger.words_in()
            await self._said(frame)
            return
        elif isinstance(frame, HeardNothing):
            await self._nothing_made_of_it()
            return
        await self.push_frame(frame, direction)

    def _line_is_loud(self) -> None:
        now = self._ledger.now_ms()
        if now - self._loud_to_ms > _BETWEEN_WORDS_MS:
            self._loud_from_ms = now
        self._loud_to_ms = self._ledger.loud_at_ms = now
        if self._ledger.hearing_from_ms is None:
            self._waiting_from_ms = self._loud_from_ms

    def _waited_s(self) -> float | None:
        """How long ago speech began that waited for the recogniser's socket, which opens beside
        the call and may take seconds. It is given that sound all at once and first says speech
        began just after, by when the line may long be quiet. None for any other speech."""
        began, self._waiting_from_ms = self._waiting_from_ms, None
        given, now = self._ledger.hearing_from_ms, self._ledger.now_ms()
        if began is None or given is None or now - given > _ECHO_LATE_MS:
            return None
        return (now - began) / 1000

    def _began_ago_s(self) -> float:
        """How long ago what the recogniser has just called speech began. It says so late and gives
        no time, so this is read off the sound, no further back than the recogniser can be: a line
        that is always loud would otherwise have begun at the start of the call."""
        now = self._ledger.now_ms()
        if now - self._loud_to_ms > _ECHO_LATE_MS:
            return 0.0
        return min(now - self._loud_from_ms, _ECHO_LATE_MS) / 1000

    def _new(self, text: str) -> str:
        """`text` without the words answered already."""
        words = text.split()
        return " ".join(words[answered_words(words, self._answered) :])

    def _only_listening(self, text: str) -> bool:
        """Said over the agent or while its answer is on its way, and no reason for another."""
        busy = self._conductor.agent_speaking or self._conductor.reply_coming
        return busy and self._rules.only_listening(text)

    def _over_the_opening(self) -> bool:
        """What is being said was begun at pick-up, and the opening is not over. Noise can keep the
        recogniser on one piece of speech for minutes, in which the caller also answers and
        interrupts."""
        return self._from_pick_up and self._conductor.opening_sounds

    def _kept_back(self, text: str) -> bool:
        """Said over the agent and not enough to stop it."""
        if not self._conductor.agent_speaking:
            return False
        if self._over_the_opening():
            return True
        if self._rules.asks_to_stop(text):
            return False
        return (
            count_spoken_words(text) < self._words
            or self._rules.only_listening(text)
            or self._rules.repeats(text, self._ledger.last_line())
        )

    async def _hears(self, frame: InterimTranscriptionFrame) -> None:
        text = self._new(frame.text)
        if not text:
            return
        self._conductor.caller_heard()
        if text != self._partial:
            self._partial, self._partial_at = text, self._ledger.now_ms()
            unheard = self._conductor.opening_unheard
            self._partial_early = unheard or self._over_the_opening()
            speaking = self._conductor.agent_speaking
            self._partial_listening = not speaking and self._only_listening(text)
        if self._conductor.opening_unheard or self._conductor.screened:
            # Whoever comes on after a screening phone is told the opening, not answered.
            return
        if (
            self._over_the_opening()
            and count_spoken_words(text) >= _EXPLAINS_WORDS
            and self._conductor.may_open_again()
        ):
            await self._give_way()
            return
        if self._only_listening(text) or self._kept_back(text) or self._is_echo(text):
            return
        if self._answered and not self._let_by:
            # The noise was a person after all, who went on.
            await self.push_frame(ProposedUserStartedSpeakingFrame())
        if not self._let_by:
            self._stopped_agent = self._conductor.agent_speaking or self._conductor.reply_coming
        self._let_by = True
        frame.text = text
        await self.push_frame(frame)
        if self._ask_after_ms:
            await self._other_words()

    async def _give_way(self) -> None:
        """Somebody was already explaining something when the opening began: it stops, hears them
        out, and is said again from its start."""
        logger.info("opening_gave_way")
        self._cut = True
        await self.broadcast_interruption()
        self._conductor.open_again()

    def _is_echo(self, text: str) -> bool:
        """An echo is of what the agent is saying now. The same words from earlier in its line are
        the caller choosing one of the things it offered."""
        if not (self._over_agent or self._conductor.agent_speaking):
            return False
        return self._rules.is_echo(text, self._ledger.said_since(self._began_at - _ECHO_LATE_MS))

    async def _answer_early(self) -> None:
        """Have the model begin on the words so far. The final ones take the recogniser most of a
        second longer (`sarvam/pipecat-production-guide.md`, section 12: 1.31 s from the end of
        speech with 0.5 s of it the pause), and they are nearly always the same."""
        if not self._early or not self._let_by or not self._partial:
            return
        text = " ".join([*self._held, self._partial])
        if self._ask_after_ms and self._asked and NormalizedMatch().matches(self._asked, text):
            return
        if self._rules.wait_ms(text, self._ledger.last_line()):
            return
        self._asked = text
        await self.push_frame(
            EagerTranscriptionFrame(text, "", self._ledger.answered_at.isoformat())
        )

    async def _mind_the_quiet(self, peak: int) -> None:
        """Ask as soon as the line itself has gone quiet. The recogniser says so only after its
        whole pause, and its message back."""
        now = self._ledger.now_ms()
        self._loudest = max(self._loudest, peak)
        if peak * _QUIETER > self._loudest:
            self._loud_at = now
        elif self._speaking and not self._asked and now - self._loud_at >= self._ask_after_ms:
            await self._answer_early()

    async def _other_words(self) -> None:
        """The words changed. An answer to the ones before them is no use, and if the caller has
        fallen quiet these are asked about now."""
        text = " ".join([*self._held, self._partial])
        if self._asked and not NormalizedMatch().matches(self._asked, text):
            self._asked = ""
            await self.push_frame(UserTurnResponseCancelFrame())
        if not self._speaking:
            await self._answer_early()

    async def _mind_the_noise(self) -> None:
        """A fan, a road or a television can keep the recogniser hearing speech after the caller
        has finished, and it gives its final words only once that ends. Words that have not changed
        for the console's `own_loop_noise_wait_ms` are taken as the last ones, whether they have
        taken the turn or were held back because the agent was speaking."""
        speaks = self._agent_on or self._conductor.agent_speaking
        if self._held_in_noise and not (speaks or self._conductor.opening_unheard):
            await self._answer_held()
        if not (self._speaking and self._partial):
            return
        if self._ledger.now_ms() - self._partial_at < self._noise_wait_ms:
            # Nobody is asked if they are there while their words wait, however long that is set.
            self._conductor.caller_heard()
            return
        text, let_by = self._partial, self._let_by
        logger.info("caller_taken_as_finished")
        self.stopped_ms = self._partial_at
        self._answered = f"{self._answered} {text}".strip()
        self._partial, self._let_by = "", False
        self._conductor.caller_stopped()
        if let_by or self._start_told:
            await self.push_frame(ProposedUserStoppedSpeakingFrame())
        self._ledger.words_in()
        if let_by:
            await self._heard(text)
        elif self._is_echo(text):
            self._own_voice()
        else:
            await self._heard(text, held_back=True)

    async def _said(self, frame: TranscriptionFrame) -> None:
        text = self._new(frame.text)
        self._answered = ""
        if not text:
            return
        if self._is_echo(text):
            self._own_voice()
            return
        await self._heard(text, kept=not frame.interruptible)

    async def _nothing_made_of_it(self) -> None:
        """Words were shown and then taken back. Where they stopped the agent the caller hears it
        break off, so they are answered as they stood: Pipecat waits three seconds for others and
        then has the model ask what was said. On a quiet line a cough asks for no answer, and
        somebody who spoke for longer is asked to say it again."""
        if self._let_by and self._stopped_agent and self._partial:
            self._ledger.words_in()
            await self._heard(self._partial)
        elif self._ledger.caller_loud_ms - self._loud_before_ms >= _NOT_A_COUGH_MS:
            await self._conductor.could_not_hear()

    def _own_voice(self) -> None:
        """Not the caller's, so in no record of what they said."""
        self._ledger.own_voice()
        logger.info("own_voice_heard")

    async def _heard(self, text: str, *, kept: bool = False, held_back: bool = False) -> None:
        """`kept`: the words must outlast the interruption their own turn makes (`keypad`).
        `held_back`: they were said over the agent, which may have stopped since."""
        ended_ms = self.stopped_ms or self._ledger.now_ms()
        self._ledger.caller_said(text, ended_ms, (self._loud_from_ms, self._loud_to_ms))
        self._conductor.caller_said()
        if self._conductor.comes_after_screening():
            if self._conductor.agent_speaking:
                await self._give_way()
            else:
                self._conductor.open_again()
        if self._conductor.opens_again and self._conductor.waiting_to_open:
            # Answered after the opening, which begins once they have been quiet for a moment.
            self._hold(text)
            return
        if self._conductor.waiting_to_open:
            # Said before the agent has opened: the model reads it, and the opening answers it.
            self._ledger.context.add_message({"role": "user", "content": text})
            self._conductor.person_spoke_first()
            return
        if held_back:
            if not self._partial_listening:
                self._hold(text, at=self._partial_at, early=self._partial_early)
                self._held_in_noise = True
            return
        if self._conductor.opening_unheard or self._kept_back(text):
            self._hold(text)
            return
        if self._only_listening(text):
            return
        # Words held earlier in the same breath belong in front of these.
        await self._pass_on(" ".join([*self._held, text]), kept=kept)

    def _hold(self, text: str, *, at: int | None = None, early: bool | None = None) -> None:
        if early is None:
            early = self._over_the_opening() or self._conductor.opening_unheard
        self._held_from_pick_up = early and (self._held_from_pick_up or not self._held)
        self._held.append(text)
        self._held_at = self._ledger.now_ms() if at is None else at

    async def _pass_on(self, text: str, *, kept: bool = False) -> None:
        self._held.clear()
        said = TranscriptionFrame(text, "", self._ledger.answered_at.isoformat(), finalized=True)
        said.interruptible = not kept
        await self.push_frame(said)

    async def _agent_stopped(self) -> None:
        cut, self._cut = self._cut, False
        self._agent_on, self._agent_stopped_ms = False, self._ledger.now_ms()
        if cut:
            self._held_in_noise = False
            if self._conductor.on_a_machine:
                self._held.clear()
            return
        await self._answer_held()

    async def _answer_held(self) -> None:
        """The agent is quiet: what was said over it is answered if it calls for an answer."""
        self._held_in_noise = False
        if self._conductor.on_a_machine:
            # A mailbox's greeting, heard before it was known for one, is not answered.
            self._held.clear()
        if not self._held:
            return
        text = " ".join(self._held)
        if self._conductor.reply_coming and self._rules.only_listening(text):
            # "Okay" over a line that only covers their wait. As a turn it would call off what is
            # being looked up for them.
            self._held.clear()
            return
        early = self._held_from_pick_up
        late = not early and self._agent_stopped_ms - self._held_at <= _STILL_AN_ANSWER_MS
        # How many words may stop the agent says nothing of how many are worth an answer.
        enough = count_spoken_words(text) >= (2 if early else max(self._words, 2)) or (
            not early and self._rules.wants_answer(text, self._ledger.last_line())
        )
        if late or (enough and not self._rules.only_listening(text)):
            await self._pass_on(text)
        elif early:
            # A hello is not answered twice, and the model is still shown it.
            self._ledger.said_before_agent(text)
        self._held.clear()


class Turns(FrameProcessor):
    """In front of the model: the last place before it is asked to answer.

    An answer asked for early belongs to no turn until that turn is over. The model service holds
    it (Pipecat's `SpeculationGate`) and lets it go on `UserStoppedSpeakingFrame`, which passes
    here first, so the turn is begun here before its answer comes out."""

    def __init__(
        self, *, ledger: CallLedger, conductor: Conductor, ear: Ear, watch: SpeechWatch
    ) -> None:
        super().__init__(name="turns")
        self._watch = watch
        self._note: Note | None = None
        self._ledger = ledger
        self._conductor = conductor
        self._ear = ear
        #: The conversation an answer was asked for early with; None when none is held.
        self._early: LLMContext | None = None
        self._turn_open = False
        #: The founder's line that answers this turn in the model's place, or ends the call; empty
        #: when the model is asked.
        self._line = ""
        #: How this turn ends the call; None when it does not.
        self._ending: Ending | None = None

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if direction == FrameDirection.DOWNSTREAM:
            if isinstance(frame, InterruptionFrame):
                # Before anything is asked again, so the model reads what was heard and not
                # what was written.
                self._forget()
                self._ledger.cut()
                self._conductor.cut()
            elif isinstance(frame, UserTurnResponseCancelFrame):
                self._forget()
            elif isinstance(frame, UserStartedSpeakingFrame):
                self._turn_open = True
            elif isinstance(frame, UserStoppedSpeakingFrame):
                self._turn_open = False
                if self._early is not None:
                    await self._let_it_out(self._early)
                    self._early = None
            elif isinstance(frame, LLMContextFrame):
                if not self._conductor.takes_turns():
                    return
                asked = frame.context
                self._ending = self._ending_for(frame.context)
                self._line = self._line_for(frame.context)
                if self._line or self._closes:
                    # The model is not asked: what is said, if anything, is known.
                    if frame.speculation and self._turn_open:
                        self._early = asked
                    else:
                        await self._answer_without_the_model()
                    return
                self._ledger.model_asked()
                frame.context = self._noted(frame.context)
                if frame.speculation and self._turn_open:
                    self._early = asked
                else:
                    self._begin()
        await self.push_frame(frame, direction)

    def _line_for(self, asked: LLMContext) -> str:
        line = ""
        with never_costs_a_reply("line_check"):
            spoken = self._ledger.conversation(asked.messages)
            language = self._ledger.language or self._watch.language
            line = self._watch.parting(spoken, self._ending, language)
            if not (line or self._closes):
                line = self._watch.line_answer(spoken, language)
        return line

    def _forget(self) -> None:
        self._early, self._note, self._line, self._ending = None, None, "", None

    def _ending_for(self, asked: LLMContext) -> Ending | None:
        ending: Ending | None = None
        if self._conductor.may_hang_up:
            with never_costs_a_reply("ending"):
                ending = self._watch.ending(self._ledger.conversation(asked.messages))
        return ending

    @property
    def _closes(self) -> bool:
        """The line closes on this turn with no answer of the model's."""
        return self._ending in ("said", "lost")

    async def _answer_without_the_model(self) -> None:
        line, self._line = self._line, ""
        if self._closes:
            lost, self._ending = self._ending == "lost", None
            await self._conductor.nothing_left_to_say(lost=lost, line=line)
            return
        self._begin()
        self._watch.line_said(line)
        await self._conductor.answer(line)

    def _noted(self, asked: LLMContext) -> LLMContext:
        """The conversation with a line about this turn after it, when there is one to say. Last, so
        what the model's provider has cached of the request still serves; on a copy, so the next
        turn does not read it."""
        self._note = None
        with never_costs_a_reply("note"):
            spoken = self._ledger.conversation(asked.messages)
            sure = self._ledger.heard_sure
            unsure = sure is not None and sure < _UNSURE
            self._note = self._watch.note(spoken, self._ledger.language, unsure=unsure)
        if self._note is None:
            return asked
        return LLMContext([*asked.messages, told(self._note.text)], asked.tools, asked.tool_choice)

    def note_sent(self) -> Note | None:
        """The line the reply that begins now was asked for with."""
        note, self._note = self._note, None
        return note

    def _begin(self) -> None:
        self._conductor.turn_began(self._ear.stopped_ms or self._ledger.now_ms())
        if self._ending == "goodbye":
            # Their goodbye ends the call, and not the model's memory of hanging up after its own.
            self._ending = None
            self._conductor.after_goodbye_hang_up()

    async def _let_it_out(self, asked: LLMContext) -> None:
        if not self._conductor.takes_turns():
            await self.push_frame(UserTurnResponseCancelFrame())
            return
        # Pipecat says the turn is over just before it writes the caller's words, and an answer
        # let out first would take its place in front of them. `asked` holds all there was when the
        # model was asked, so the words are written once a caller's message is there that is not in
        # it. Not told by how many there are: a recogniser that ends the turn with its last words
        # may have them written before this stage is asked.
        known = {id(message) for message in asked.messages}
        for _ in range(_WRITTEN_STEPS):
            if any(
                isinstance(message, dict)
                and message.get("role") == "user"
                and id(message) not in known
                for message in reversed(self._ledger.context.messages)
            ):
                break
            await asyncio.sleep(0.001)
        if self._line or self._closes:
            await self._answer_without_the_model()
        else:
            self._begin()


class Mouth(FrameProcessor):
    """After the carrier's end: sound that has really gone to the caller."""

    def __init__(
        self, *, ledger: CallLedger, conductor: Conductor, recorder: Recorder | None
    ) -> None:
        super().__init__(name="mouth")
        self._ledger = ledger
        self._conductor = conductor
        self._recorder = recorder

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if direction == FrameDirection.DOWNSTREAM:
            if isinstance(frame, OutputAudioRawFrame):
                # The office sound comes by too, between and under what the agent says.
                if isinstance(frame, TTSAudioRawFrame):
                    self._ledger.played(len(frame.audio))
                if self._recorder is not None:
                    self._recorder.add("agent", frame.audio)
                return
            if isinstance(frame, AggregatedTextFrame):
                return
            if isinstance(frame, TTSStartedFrame):
                self._ledger.playing(frame.context_id)
            elif isinstance(frame, TTSStoppedFrame):
                self._ledger.finished(frame.context_id)
            elif isinstance(frame, BotStartedSpeakingFrame):
                self._conductor.agent_started()
            elif isinstance(frame, BotStoppedSpeakingFrame):
                self._conductor.agent_stopped()
        await self.push_frame(frame, direction)


__all__ = ["Ear", "Mouth", "Turns", "answered_words"]
