"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ModalDialog } from "@/components/modalDialog";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";

/**
 * The container the browser records in, best first. Chrome, Firefox and Safari from 18.4
 * record WebM/Opus; older iOS Safari records only MP4/AAC, so it is asked for next rather
 * than assumed. Both are on the server's accepted lists (`teach/teaching.VOICE_CONTENT_TYPES`,
 * `copilot/speech._SIGNATURES`). An empty string lets the browser use its own default.
 */
const RECORDING_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"] as const;

export function recordingMimeType(
  supports: (type: string) => boolean = (type) => MediaRecorder.isTypeSupported(type),
): string {
  return RECORDING_TYPES.find((type) => supports(type)) ?? "";
}

/** What the browser says about the microphone before we ask for it. */
async function microphonePermission(): Promise<PermissionState | "unknown"> {
  try {
    const status = await navigator.permissions?.query({ name: "microphone" as PermissionName });
    return status?.state ?? "unknown";
  } catch {
    // Safari and Firefox may not know the "microphone" name, or the API at all.
    return "unknown";
  }
}

function errorName(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.name : "";
}

const ALLOWED_KEY = "whyb.microphoneAllowed";

function allowedBefore(): boolean {
  try {
    return window.localStorage.getItem(ALLOWED_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberAllowed(): void {
  try {
    window.localStorage.setItem(ALLOWED_KEY, "1");
  } catch {
    // Storage blocked: our question shows again next time.
  }
}

/**
 * Getting the microphone. The browser's own prompt is easy to miss or dismiss, and once refused
 * it never shows again, so we explain before it appears: already allowed opens the microphone
 * straight away; not yet asked opens our dialog, whose button triggers the browser's prompt;
 * blocked opens the same dialog saying how to unblock it.
 *
 * `explain: "first time"` leaves our dialog out once this browser has given the microphone. An
 * iPhone answers "prompt" on every visit, and there a person who speaks often would press twice
 * each time.
 *
 * A microphone granted after the person has left is switched off at once rather than left on
 * with nobody to stop it.
 */
export function useMicrophone(
  onOpen: (stream: MediaStream) => void,
  explain: "every time" | "first time" = "every time",
) {
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"ask" | "blocked" | null>(null);
  const [starting, setStarting] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const open = async () => {
    setStarting(true);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      rememberAllowed();
      setAsking(null);
      onOpen(stream);
    } catch (caught) {
      // Granted, and then the recorder would not start: the microphone is not left on.
      stream?.getTracks().forEach((track) => track.stop());
      const name = errorName(caught);
      if (name === "NotAllowedError") {
        setAsking("blocked");
      } else {
        setAsking(null);
        setError(
          name === "NotFoundError"
            ? "No microphone found on this device."
            : "We could not use your microphone. Allow it, or type it.",
        );
      }
    } finally {
      setStarting(false);
    }
  };

  const press = async () => {
    setError(null);
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot record. Type it instead.");
      return;
    }
    const state = await microphonePermission();
    if (state === "granted" || (state !== "denied" && explain === "first time" && allowedBefore())) {
      await open();
      return;
    }
    setAsking(state === "denied" ? "blocked" : "ask");
  };

  const close = useCallback(() => setAsking(null), []);
  const clearError = useCallback(() => setError(null), []);
  return { asking, starting, error, press, open, close, clearError };
}

/** Our own question before the browser's, and how to unblock a microphone that was refused. */
export function MicrophoneDialog({
  microphone,
  why,
  onTypeInstead,
}: {
  microphone: ReturnType<typeof useMicrophone>;
  /** What is said before the browser asks. */
  why: string;
  /** Close the question and put the cursor in the text box. */
  onTypeInstead: () => void;
}) {
  const { asking, starting, open, close } = microphone;
  if (asking === null) return null;
  return (
    <ModalDialog
      title={asking === "blocked" ? "Your microphone is blocked" : "Allow your microphone"}
      description={
        asking === "blocked" ? (
          <ol className="list-decimal space-y-1 pl-5">
            <li>Tap the icon left of the address bar.</li>
            <li>Set Microphone to Allow.</li>
            <li>Press Try again.</li>
          </ol>
        ) : (
          <p>{why}</p>
        )
      }
      onClose={close}
      actions={
        <>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            onClick={() => {
              close();
              // After the dialog has handed focus back to the button, so the text box keeps it.
              setTimeout(onTypeInstead, 0);
            }}
          >
            Type it instead
          </button>
          <button type="button" className={PRIMARY_BUTTON} onClick={() => void open()} disabled={starting}>
            {asking === "blocked" ? "Try again" : "Allow microphone"}
          </button>
        </>
      }
    />
  );
}
