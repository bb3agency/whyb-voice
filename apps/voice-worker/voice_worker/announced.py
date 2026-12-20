"""A recording before anybody has spoken: "the call has been forwarded to voice mail".

On a call we placed, such words are nobody greeting us. They are known by the console's list
(`whyb_shared.announcements`) and not by a model, which may be wrong, late or out of credit: on the
founder's call of 20 Dec 2026 it was out of credit, the recording was answered with the opening,
and the person who then came on was asked to say it again (D-1170).

They are taken out here, in front of everything that would answer them, for as long as the opening
has not been heard. They stay in the call's record, since they were said on it. The first other
words are a person's, or a mailbox's own greeting, and are judged as any first words are. Once the
opening has sounded, everything goes by: a mailbox that starts to talk over it is the model's
`voicemail_reached` tool's to know.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from loguru import logger
from pipecat.frames.frames import Frame, InterimTranscriptionFrame, TranscriptionFrame
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from whyb_shared.announcements import is_announcement

from voice_worker.ledger import CallLedger


class Announcements(FrameProcessor):
    """Between the hearing and whatever decides who answered."""

    def __init__(
        self,
        ledger: CallLedger,
        *,
        unheard: Callable[[], bool],
        on_recording: Callable[[str], Awaitable[None]],
        on_words: Callable[[], Awaitable[None]],
    ) -> None:
        super().__init__(name="announcements")
        self._ledger = ledger
        #: Whether nobody has heard the opening yet.
        self._unheard = unheard
        self._on_recording, self._on_words = on_recording, on_words

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if (
            isinstance(frame, TranscriptionFrame | InterimTranscriptionFrame)
            and frame.text.strip()
            and self._unheard()
        ):
            if is_announcement(frame.text):
                if isinstance(frame, TranscriptionFrame):
                    logger.info("recording_answered")
                    self._ledger.words_in()
                    self._ledger.caller_said(frame.text, self._ledger.now_ms())
                # Also at the words so far: the opening is due the moment they fall quiet, and the
                # final ones come after that.
                await self._on_recording(frame.text)
                return
            if isinstance(frame, TranscriptionFrame):
                await self._on_words()
        await self.push_frame(frame, direction)


__all__ = ["Announcements"]
