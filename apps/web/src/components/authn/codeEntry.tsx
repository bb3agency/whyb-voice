"use client";

/**
 * The step where a person types the code we emailed, for all four places that ask for one:
 * both sign-in doors, creating an account, verifying an address and "Confirm it is still you".
 *
 * Focus is put in the boxes when the step opens (the control that opened it has gone, and a
 * phone brings its number keypad up), after a refused code and after a new one is sent. A
 * step that opens is never the first paint of a page, so this steals focus from nothing.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/actionButton";
import { FieldMessage } from "@/components/formValidation";
import { OtpInput } from "@/components/interior/otp-input";
import { OTP_LENGTH } from "@/lib/authn/otp";

export function useCodeEntry() {
  const field = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [shakes, setShakes] = useState(0);
  const [refused, setRefused] = useState(false);
  const [short, setShort] = useState(false);

  const type = useCallback((next: string) => {
    setCode(next);
    setRefused(false);
    setShort(false);
  }, []);
  /** Empty boxes, ready for a new code. */
  const restart = useCallback(() => {
    type("");
    field.current?.focus();
  }, [type]);
  /** The server said no: the boxes empty, turn red and shake once. */
  const refuse = useCallback(() => {
    restart();
    setRefused(true);
    setShakes((n) => n + 1);
  }, [restart]);
  /** For the button: whether all the digits are there, saying so at the boxes when not. */
  const isWhole = useCallback((value: string) => {
    if (value.length === OTP_LENGTH) return true;
    setShort(true);
    field.current?.focus();
    return false;
  }, []);

  return useMemo(
    () => ({ code, field, shakes, refused, short, type, restart, refuse, isWhole }),
    [code, shakes, refused, short, type, restart, refuse, isWhole],
  );
}

export type CodeEntry = ReturnType<typeof useCodeEntry>;

export function CodeField({
  entry,
  onComplete,
  checking,
}: {
  entry: CodeEntry;
  /** The last digit sends the code by itself, where the code is all there is to send. */
  onComplete?: (code: string) => void;
  checking: boolean;
}) {
  const errorId = useId();
  const { field } = entry;
  useEffect(() => field.current?.focus(), [field]);
  return (
    <div>
      <OtpInput
        label="Six-digit code"
        length={OTP_LENGTH}
        value={entry.code}
        onChange={entry.type}
        onComplete={onComplete}
        status={entry.refused || entry.short ? "error" : "idle"}
        shakeKey={entry.shakes}
        readOnly={checking}
        describedBy={entry.short ? errorId : undefined}
        inputRef={field}
      />
      {entry.short ? <FieldMessage id={errorId}>Type all {OTP_LENGTH} digits.</FieldMessage> : null}
    </div>
  );
}

/**
 * The news that a new code was sent. Always in the page, so a screen reader hears it arrive,
 * and out of the layout until there is something to say.
 */
export function CodeResent({ resent }: { resent: boolean }) {
  return (
    <p role="status" className={resent ? "text-body text-ink-muted" : "sr-only"}>
      {resent ? "A new code is on its way. It replaces the last one." : ""}
    </p>
  );
}

/** Ask for another code. While the person must wait it is a plain line, not a greyed button. */
export function ResendCode({
  cooldown,
  status,
  onSend,
}: {
  /** Seconds until another may be asked for. */
  cooldown: number;
  status: FeedbackStatus;
  onSend: () => void;
}) {
  if (cooldown > 0) {
    return (
      <p className="flex min-h-8 items-center text-body tabular-nums text-ink-muted touch:min-h-11">
        Send a new code in {cooldown}s
      </p>
    );
  }
  return (
    // Only the pending face: the countdown that follows a send is the confirmation.
    <ActionButton
      variant="text"
      status={status === "pending" ? "pending" : "idle"}
      pendingLabel="Sending…"
      onClick={onSend}
    >
      Send a new code
    </ActionButton>
  );
}
