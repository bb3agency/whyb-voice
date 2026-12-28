"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";

import { SECONDARY_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";
import { MicrophoneDialog, recordingMimeType, useMicrophone } from "@/components/useMicrophone";

/** A clip stops itself here: our speech-to-text takes clips under 30 seconds (Sarvam's REST
 *  reference, `apps/workers/speech_to_text.py`). */
export const MAX_RECORDING_S = 30;

/**
 * "Say it": one clip of up to 30 seconds. How the microphone is asked for is `useMicrophone`'s.
 *
 * Used by the teach box's voice note and the spoken brief of "Meet your agent" (D-855).
 */
export function VoiceButton({
  disabled,
  onRecorded,
  onTypeInstead,
  label = "Say it",
  small = false,
  why = "Say what your agents should know. Your browser will ask to use the microphone; choose Allow.",
}: {
  disabled: boolean;
  onRecorded: (blob: Blob) => void;
  /** Close the question and put the cursor in the text box. */
  onTypeInstead: () => void;
  label?: string;
  /** The small size, for a row of small buttons. */
  small?: boolean;
  /** The dialog's sentence before the browser asks for the microphone. */
  why?: string;
}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  // False once the box holding the button is gone. A clip the person walked away from is
  // not sent (it would still be uploaded and transcribed).
  const mounted = useRef(true);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    const media = recorder.current;
    recorder.current = null;
    if (media && media.state !== "inactive") media.stop();
    setRecording(false);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, []);

  const stopButton = useRef<HTMLButtonElement>(null);
  // The 30-second limit, outside the state updater: an updater must stay pure, and React
  // may run one twice. It ends too when the box is folded away: a microphone is not left on
  // with nothing on the screen to say so or to stop it.
  useEffect(() => {
    if (recording && (seconds >= MAX_RECORDING_S || stopButton.current?.checkVisibility?.() === false)) stop();
  }, [recording, seconds]);

  const microphone = useMicrophone((stream) => {
    const type = recordingMimeType();
    const media = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    media.ondataavailable = (event) => chunks.push(event.data);
    media.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(chunks, { type: media.mimeType.split(";")[0] || "audio/webm" });
      if (blob.size > 0 && mounted.current) onRecorded(blob);
    };
    recorder.current = media;
    media.start();
    setSeconds(0);
    setRecording(true);
    timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
  });

  const left = MAX_RECORDING_S - seconds;
  const look = small ? SECONDARY_BUTTON_SM : SECONDARY_BUTTON;
  return (
    <>
      {recording ? (
        <button ref={stopButton} type="button" className={look} onClick={stop}>
          <Square aria-hidden className="h-3.5 w-3.5 fill-current text-danger" />
          Stop · <span className="tabular-nums">0:{String(seconds).padStart(2, "0")}</span>
        </button>
      ) : (
        <button type="button" className={look} onClick={() => void microphone.press()} disabled={disabled || microphone.starting}>
          <Mic aria-hidden className={small ? "h-3.5 w-3.5" : "h-4 w-4"} />
          {label}
        </button>
      )}
      {recording ? (
        <span className="text-meta text-ink-muted" aria-live="polite">
          Recording, {left <= 10 ? `${left} ${left === 1 ? "second" : "seconds"} left` : `up to ${MAX_RECORDING_S} seconds`}
        </span>
      ) : null}
      {microphone.error ? (
        <p role="alert" className="basis-full text-meta text-danger">
          {microphone.error}
        </p>
      ) : null}
      <MicrophoneDialog microphone={microphone} why={why} onTypeInstead={onTypeInstead} />
    </>
  );
}
