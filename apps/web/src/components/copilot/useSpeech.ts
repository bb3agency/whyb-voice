"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { recordingMimeType, useMicrophone } from "@/components/useMicrophone";
import type { Session } from "@/lib/api/client";
import {
  SILENCE,
  SPEECH_MAX_S,
  endsPiece,
  isQuiet,
  loudness,
  placeAfterEdit,
  speechProblem,
  withWords,
  wordsIn,
  type SpeechProblem,
} from "@/lib/copilot/speech";

/**
 * Speaking to Pip (D-1319): the microphone, the pieces it is cut into, and their words, put into
 * the ask box in the order they were said.
 *
 * ## The decisions
 *
 * - **Pieces, not a cut-off.** The provider hears 30 seconds at a time. A longer question is
 *   recorded as pieces that end at a pause (`endsPiece`), each sent while the next is being
 *   spoken, so the first words are in the box before the person has finished.
 * - **One piece is sent at a time.** Their words must land in order, and a piece is heard in far
 *   less time than the next takes to say. One that could not be sent waits at the head with a
 *   Try again, and those behind it wait with it: nothing said is lost to a dropped connection.
 * - **The words go where the cursor stood** when speaking began, and that place follows the
 *   person's own edits (`placeAfterEdit`): they can type and correct the whole time.
 * - **The box is never given focus from here.** On a phone that opens the keyboard under the
 *   person's thumb and moves the whole panel.
 * - **The microphone never outlives the box.** It stops, keeping what was said, when the panel is
 *   closed, when the tab is hidden and when the phone takes the microphone for a call. When the
 *   panel is taken off the page it stops and nothing more is sent.
 */

const LOOK_EVERY_MS = 100;
/** A track the browser has muted this long is not coming back by itself: a call came in. */
const TAKEN_AWAY_MS = 1000;
/** Speaking for this long and nothing at all reaching the microphone is worth saying. */
const SAY_SILENT_AFTER_S = 4;
/** Speech loses no words at this rate, and the browser's own default can be six times it, which
 *  a phone on a weak signal waits for. */
const BITS_PER_SECOND = 32_000;

const NOTHING_HEARD: SpeechProblem = {
  say: "We did not hear any words. Check your microphone, or speak closer to it, then try again.",
  again: false,
  goOn: false,
};
const TAKEN_AWAY = "Something else took the microphone, so it stopped. What you said until then is kept.";
const LONG_ENOUGH = "That was two minutes, so the microphone stopped. Press it again to go on.";

export interface Speech {
  /** `listening`: the microphone is on. `writing`: it is off and words are still on their way. */
  state: "idle" | "listening" | "writing";
  seconds: number;
  /** The microphone is on and nothing at all has reached it. */
  silent: boolean;
  problem: SpeechProblem | null;
  /** Something that is not a fault but has to be said. */
  note: string | null;
  /** The last words put in the box, for a screen reader. */
  added: string;
  /** Closing the box now would lose something that was said. */
  holding: boolean;
  microphone: ReturnType<typeof useMicrophone>;
  /** Holds `--level`, 0 to 1, how loud it is now: written to the element, never through a render. */
  meter: RefObject<HTMLSpanElement | null>;
  press: () => void;
  again: () => void;
  /** Leave out what has not been written yet. */
  drop: () => void;
}

interface Piece {
  recorder: MediaRecorder;
  /** Nothing reached the microphone during it, so it is not sent and not paid for. */
  empty: boolean;
  /** We ended it, and its sound is still to be handed over. */
  ended: boolean;
  /** The microphone, to switch off once this last piece has been handed over. */
  last: MediaStream | null;
}

function switchOff(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}

interface Recording {
  stream: MediaStream;
  piece: Piece;
  timer: ReturnType<typeof setInterval>;
  sound: AudioContext | null;
}

export function useSpeech({
  session,
  realm,
  hidden,
  box,
  value,
  onChange,
}: {
  session: Session;
  realm: "client" | "admin";
  hidden: boolean;
  box: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
}): Speech {
  const [listening, setListening] = useState(false);
  const [writing, setWriting] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [silent, setSilent] = useState(false);
  const [problem, setProblem] = useState<SpeechProblem | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [added, setAdded] = useState("");
  const meter = useRef<HTMLSpanElement | null>(null);

  const live = useRef<Recording | null>(null);
  /** Pieces stopped whose sound the browser has not handed over yet. */
  const ending = useRef(0);
  const waiting = useRef<Blob[]>([]);
  const sending = useRef<AbortController | null>(null);
  const gotWords = useRef(false);
  /** Refused, or left out by the person: what the browser still hands over is not sent either. */
  const unwanted = useRef(false);
  const gone = useRef(false);

  // ---- the text ------------------------------------------------------------------------------
  const text = useRef(value);
  /** Where the next words go; null while nobody is speaking. */
  const place = useRef<number | null>(null);
  const caret = useRef<{ from: number; to: number } | null>(null);
  /** The person has put the cursor in the box. Until then a browser reports the start of whatever
   *  draft the box was handed, and the words go after it. */
  const touched = useRef(false);
  const change = useRef(onChange);
  useLayoutEffect(() => {
    change.current = onChange;
  });
  useLayoutEffect(() => {
    if (text.current !== value) {
      if (place.current !== null) place.current = placeAfterEdit(text.current, value, place.current);
      text.current = value;
    }
    // A value set from code sends the browser's cursor to the end: put it back among the words it
    // stood in. Only in a box that has the focus, because on an iPhone this alone can give it.
    const back = caret.current;
    caret.current = null;
    if (back === null || box.current === null) return;
    // Words added at the end of a long question are the ones to read.
    if (place.current === value.length) box.current.scrollTop = box.current.scrollHeight;
    if (document.activeElement === box.current) box.current.setSelectionRange(back.from, back.to);
  }, [value, box]);
  useEffect(() => {
    if (box.current !== null && document.activeElement === box.current) touched.current = true;
    const mark = (event: FocusEvent) => {
      if (event.target === box.current) touched.current = true;
    };
    document.addEventListener("focusin", mark);
    return () => document.removeEventListener("focusin", mark);
  }, [box]);

  const write = (words: string) => {
    if (words === "") return;
    gotWords.current = true;
    const was = text.current;
    const at = Math.min(place.current ?? was.length, was.length);
    const next = withWords(was, at, words);
    const own = box.current;
    if (own !== null) {
      const grew = next.text.length - was.length;
      const moved = (point: number) => (point > at ? point + grew : point === at ? next.at : point);
      caret.current = { from: moved(own.selectionStart), to: moved(own.selectionEnd) };
    }
    text.current = next.text;
    place.current = next.at;
    setAdded(words);
    change.current(next.text);
  };

  // ---- sending -------------------------------------------------------------------------------
  const settle = () => {
    setWriting(false);
    if (live.current !== null || ending.current > 0 || waiting.current.length > 0) return;
    place.current = null;
    if (!gotWords.current) setProblem((already) => already ?? NOTHING_HEARD);
  };

  const sendAll = async () => {
    if (sending.current !== null) return;
    const controller = new AbortController();
    sending.current = controller;
    setWriting(true);
    while (waiting.current.length > 0) {
      try {
        const words = await wordsIn(session, realm, waiting.current[0], controller.signal);
        if (controller.signal.aborted) return;
        waiting.current.shift();
        write(words);
        // The piece it was about is in the box: there is nothing left to try again.
        setProblem((met) => (met?.again ? null : met));
      } catch (error) {
        if (controller.signal.aborted) return;
        const met = speechProblem(error);
        setProblem(met);
        if (met.again) break;
        waiting.current.shift();
        if (!met.goOn) {
          stop();
          waiting.current = [];
          unwanted.current = true;
        }
      }
    }
    sending.current = null;
    settle();
  };

  // ---- the microphone ------------------------------------------------------------------------
  const record = (stream: MediaStream): Piece => {
    const type = recordingMimeType();
    const recorder = new MediaRecorder(stream, {
      ...(type ? { mimeType: type } : {}),
      audioBitsPerSecond: BITS_PER_SECOND,
    });
    const piece: Piece = { recorder, empty: false, ended: false, last: null };
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.onstop = () => {
      if (piece.ended) ending.current -= 1;
      if (piece.last !== null) switchOff(piece.last);
      if (gone.current) return;
      const sound = new Blob(chunks, { type: recorder.mimeType.split(";")[0] || "audio/webm" });
      if (sound.size > 0 && !piece.empty && !unwanted.current) waiting.current.push(sound);
      if (waiting.current.length > 0) void sendAll();
      else if (sending.current === null) settle();
    };
    recorder.start();
    return piece;
  };

  const stop = useCallback((why?: string) => {
    const now = live.current;
    if (now === null) return;
    live.current = null;
    clearInterval(now.timer);
    if (now.piece.recorder.state === "inactive") {
      // The browser ended it itself when the microphone was taken away.
      switchOff(now.stream);
    } else {
      // The words are on their way from here, not from when the browser hands the sound over: the
      // box says so in the same moment the microphone goes off.
      if (!gone.current) setWriting(true);
      ending.current += 1;
      now.piece.ended = true;
      now.piece.last = now.stream;
      now.piece.recorder.stop();
    }
    void now.sound?.close().catch(() => undefined);
    setListening(false);
    setSilent(false);
    if (why !== undefined) setNote(why);
  }, []);

  const begin = (stream: MediaStream) => {
    const own = box.current;
    place.current = own !== null && touched.current ? own.selectionEnd : text.current.length;
    gotWords.current = false;
    unwanted.current = false;
    setProblem(null);
    setNote(null);
    setAdded("");
    setSeconds(0);

    const piece = record(stream);
    const ear = listenTo(stream);
    const started = performance.now();
    let pieceFrom = started;
    let quietFrom: number | null = null;
    let takenFrom: number | null = null;
    let loudest = 0;
    let everLoudest = 0;
    const look = () => {
      const now = live.current;
      if (now === null) return;
      const at = performance.now();
      const elapsed = (at - started) / 1000;
      const level = ear?.level() ?? null;
      if (level !== null) {
        loudest = Math.max(loudest, level);
        everLoudest = Math.max(everLoudest, level);
        quietFrom = isQuiet(level, loudest) ? (quietFrom ?? at) : null;
        now.piece.empty = loudest < SILENCE;
        // Speech sits low on a straight scale; the root lifts it to where the bars can show it.
        meter.current?.style.setProperty("--level", Math.min(1, Math.sqrt(level) * 1.8).toFixed(2));
      }
      setSeconds(Math.floor(elapsed));
      setSilent(level !== null && everLoudest < SILENCE && elapsed >= SAY_SILENT_AFTER_S);

      const track = stream.getAudioTracks()[0];
      takenFrom = track?.muted ? (takenFrom ?? at) : null;
      if (track?.readyState === "ended" || (takenFrom !== null && at - takenFrom >= TAKEN_AWAY_MS)) {
        stop(TAKEN_AWAY);
      } else if (elapsed >= SPEECH_MAX_S) {
        stop(LONG_ENOUGH);
      } else if (
        endsPiece({
          pieceS: (at - pieceFrom) / 1000,
          quietMs: quietFrom === null ? 0 : at - quietFrom,
          heardAnything: loudest >= SILENCE,
        })
      ) {
        // The next piece starts in the same breath this one ends, in the middle of the pause.
        ending.current += 1;
        now.piece.ended = true;
        now.piece.recorder.stop();
        now.piece = record(stream);
        pieceFrom = at;
        loudest = 0;
        quietFrom = null;
      }
    };
    live.current = { stream, piece, timer: setInterval(look, LOOK_EVERY_MS), sound: ear?.sound ?? null };
    setListening(true);
  };
  const microphone = useMicrophone(begin, "first time");

  useEffect(() => {
    if (hidden) stop();
  }, [hidden, stop]);
  useEffect(() => {
    if (!listening) return undefined;
    const away = () => {
      if (document.visibilityState === "hidden") stop();
    };
    document.addEventListener("visibilitychange", away);
    return () => document.removeEventListener("visibilitychange", away);
  }, [listening, stop]);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      stop();
      sending.current?.abort();
      sending.current = null;
      waiting.current = [];
    };
  }, [stop]);

  const state = listening ? "listening" : writing ? "writing" : "idle";
  return {
    state,
    seconds,
    silent,
    problem,
    note,
    added,
    holding: state !== "idle" || problem?.again === true,
    microphone,
    meter,
    press: () => {
      if (state === "listening") stop();
      else if (state === "idle") void microphone.press();
    },
    again: () => {
      setProblem(null);
      void sendAll();
    },
    drop: () => {
      sending.current?.abort();
      sending.current = null;
      waiting.current = [];
      if (live.current === null) unwanted.current = true;
      setWriting(false);
      setProblem(null);
    },
  };
}

/** How loud the microphone is, or null where the browser gives no way to know. */
function listenTo(stream: MediaStream): { sound: AudioContext; level: () => number | null } | null {
  if (typeof AudioContext === "undefined") return null;
  try {
    const sound = new AudioContext();
    const analyser = sound.createAnalyser();
    analyser.fftSize = 2048;
    sound.createMediaStreamSource(stream).connect(analyser);
    // An iPhone may start one asleep, and a sleeping one hears silence.
    if (sound.state === "suspended") void sound.resume().catch(() => undefined);
    const samples = new Float32Array(analyser.fftSize);
    return {
      sound,
      level: () => {
        if (sound.state !== "running") return null;
        analyser.getFloatTimeDomainData(samples);
        return loudness(samples);
      },
    };
  } catch {
    return null;
  }
}
