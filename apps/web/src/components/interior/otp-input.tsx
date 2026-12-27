"use client";

// Adapted from interior.dev (github.com/ddoemonn/interior @3148000), MIT License,
// Copyright (c) 2026 ozzy. Full notice: ./LICENSE.

/**
 * A one-time-code field drawn as boxes, built on ONE real `<input>`.
 *
 * The upstream component rendered one input per character. We use a single input laid
 * over the boxes instead, for three reasons that each matter on a sign-in screen:
 *
 * - **Autofill.** iOS and Android offer the code from the email or SMS above the keyboard
 *   and fill ONE field with all of it; a password manager does the same. One input with
 *   `autocomplete="one-time-code"` is exactly what they target.
 * - **Screen readers.** One labelled field announced once ("Six-digit code, 3 of 6
 *   characters") rather than six fields to tab through.
 * - **Editing comes from the platform.** Typing advances, Backspace steps back, paste and
 *   select-all work, because they are the input's own behaviour rather than ours.
 *
 * The caret is held at the end, so the box that looks active is always the one the next
 * digit lands in. The component is controlled: the parent owns the value, which is what
 * lets a refused code be cleared and the field kept focused for the next try.
 *
 * `onComplete` fires once per transition to a full code — not on every render while
 * full, and not when a full value is set again unchanged — so a parent that submits from
 * it cannot double-submit from a re-render.
 */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type Ref,
} from "react";
import { FIELD_LABEL } from "@/components/controls";
import { asciiDigits } from "@/lib/phoneNumber";
import { useReducedMotion } from "@/lib/reducedMotion";

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
/** How long a character that was taken back fades for. */
const LEAVE_MS = 80;

/**
 * Played by the browser itself (`Element.animate`). The motion library this used is larger than
 * everything else on the sign-in page together. A browser without it shows the end at once.
 */
function play(el: HTMLElement | null, frames: Keyframe[], timing: KeyframeAnimationOptions): Animation | undefined {
  return typeof el?.animate === "function" ? el.animate(frames, timing) : undefined;
}

export type OtpMode = "numeric" | "alphanumeric";
export type OtpStatus = "idle" | "error" | "success";

const NOT_ALLOWED = /[^0-9a-zA-Z]/g;

/** Only the characters a code can hold, at most `length` of them. */
export function sanitizeOtp(raw: string, length: number, mode: OtpMode = "numeric"): string {
  const kept = mode === "numeric" ? asciiDigits(raw) : raw.replace(NOT_ALLOWED, "");
  return kept.slice(0, length);
}

export type OtpInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** Called once each time the value BECOMES a full code. */
  onComplete?: (value: string) => void;
  /** The field's accessible name, e.g. "Six-digit code". Rendered as a visible label. */
  label: string;
  length?: number;
  mode?: OtpMode;
  status?: OtpStatus;
  /**
   * Change this to shake the boxes — a counter bumped on each refused code, so a second
   * wrong code shakes again. Ignored under reduced motion; the error message carries it.
   */
  shakeKey?: number;
  /** Ids of elements that describe the field (its hint, its error). */
  describedBy?: string;
  /** Keeps focus and the typed code, but takes no input (a check is in flight). */
  readOnly?: boolean;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
};

export function OtpInput({
  value,
  onChange,
  onComplete,
  label,
  length = 6,
  mode = "numeric",
  status = "idle",
  shakeKey = 0,
  describedBy,
  readOnly = false,
  disabled = false,
  inputRef,
  className = "",
}: OtpInputProps) {
  const reduced = useReducedMotion();
  const id = useId();
  const [focused, setFocused] = useState(false);
  const boxes = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLInputElement | null>(null);

  const setRefs = useCallback(
    (el: HTMLInputElement | null) => {
      ownRef.current = el;
      if (typeof inputRef === "function") inputRef(el);
      else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el;
    },
    [inputRef],
  );

  // Shake on a refused code: horizontal translate only, under 300ms, ease-out, and only
  // when motion is welcome. A real-world "no" — the boxes refuse the code — rather than a
  // decorative effect, and it plays once per refusal.
  useEffect(() => {
    if (shakeKey === 0 || reduced) return;
    const at = [0, -6, 5, -3, 0].map((x) => ({ transform: `translateX(${x}px)`, easing: EASE_OUT }));
    play(boxes.current, at, { duration: 280 });
  }, [shakeKey, reduced]);

  const keepCaretAtEnd = useCallback(() => {
    const el = ownRef.current;
    if (!el) return;
    const end = el.value.length;
    const start = el.selectionStart ?? end;
    const stop = el.selectionEnd ?? end;
    // Select-all is left alone, so typing or Backspace replaces the whole code.
    const all = start === 0 && stop === end && end > 0;
    if (!all && (start !== end || stop !== end)) {
      try {
        el.setSelectionRange(end, end);
      } catch {
        // Some input types refuse selection APIs; ours is text, but never let a cosmetic
        // caret rule throw inside an event handler.
      }
    }
  }, []);

  const commit = useCallback(
    (next: string) => {
      if (next === value) return;
      onChange(next);
      if (next.length === length && onComplete) onComplete(next);
    },
    [length, onChange, onComplete, value],
  );

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    commit(sanitizeOtp(event.currentTarget.value, length, mode));
  };

  // Paste is handled so a full code always REPLACES what is there: the native insert would
  // append it after the caret and the overflow would be cut, keeping stale digits.
  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = sanitizeOtp(event.clipboardData.getData("text"), length, mode);
    event.preventDefault();
    if (pasted.length === 0 || readOnly) return;
    commit(pasted.length >= length ? pasted : sanitizeOtp(value + pasted, length, mode));
  };

  const error = status === "error";
  const success = status === "success";
  const activeIndex = Math.min(value.length, length - 1);

  return (
    <div className={`w-full ${className}`}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <div ref={boxes} className="relative mt-2 w-full max-w-[22rem]">
        <div aria-hidden className="grid gap-2 sm:gap-2.5" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
          {Array.from({ length }, (_, i) => {
            const char = value[i] ?? "";
            const active = focused && !readOnly && i === activeIndex;
            return (
              <div
                key={i}
                className={`relative grid h-12 place-items-center rounded-xl border bg-surface transition-[border-color,box-shadow] duration-150 ease-out sm:h-14 ${
                  error
                    ? "border-danger"
                    : success
                      ? "border-brand-strong dark:border-brand-bright"
                      : active
                        ? "border-brand-strong shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_22%,transparent)] dark:border-brand-bright"
                        : char
                          ? "border-ink/25"
                          : "border-line"
                } ${disabled ? "opacity-50" : ""}`}
              >
                <Character char={char} reduced={reduced} />
                {active && !char ? <Caret reduced={reduced} /> : null}
              </div>
            );
          })}
        </div>
        <input
          ref={setRefs}
          id={id}
          name="one-time-code"
          type="text"
          inputMode={mode === "numeric" ? "numeric" : "text"}
          pattern={mode === "numeric" ? "[0-9]*" : undefined}
          autoComplete="one-time-code"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          value={value}
          readOnly={readOnly}
          disabled={disabled}
          aria-invalid={error || undefined}
          aria-describedby={describedBy}
          onChange={handleChange}
          onPaste={handlePaste}
          onFocus={() => {
            setFocused(true);
            keepCaretAtEnd();
          }}
          onBlur={() => setFocused(false)}
          onSelect={keepCaretAtEnd}
          onClick={keepCaretAtEnd}
          // 16px so iOS does not zoom the page on focus; the text itself is transparent,
          // the boxes underneath draw it. High-contrast colours would paint it over them.
          className="forced-color-adjust-none absolute inset-0 h-full w-full cursor-text appearance-none rounded-xl border-0 bg-transparent text-base text-transparent caret-transparent outline-none selection:bg-transparent disabled:cursor-not-allowed"
        />
      </div>
    </div>
  );
}

const CHARACTER = "col-start-1 row-start-1 font-mono text-xl font-semibold tabular-nums text-ink";

/** One box's character: a new one rises in, and the one it takes the place of fades out under it. */
function Character({ char, reduced }: { char: string; reduced: boolean }) {
  const shown = useRef(char);
  const here = useRef<HTMLSpanElement>(null);
  const gone = useRef<HTMLSpanElement>(null);
  const [leaving, setLeaving] = useState("");
  // Before the paint, so a character is never seen in place and then sent back to rise.
  useLayoutEffect(() => {
    const before = shown.current;
    if (before === char) return;
    shown.current = char;
    if (!reduced) {
      play(here.current, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "translateY(0px)" }], { duration: 140, easing: EASE_OUT });
    }
    setLeaving(before);
  }, [char, reduced]);
  useLayoutEffect(() => {
    if (leaving === "") return;
    play(gone.current, [{ opacity: 1 }, { opacity: 0 }], { duration: LEAVE_MS, easing: EASE_OUT, fill: "forwards" });
    const timer = window.setTimeout(() => setLeaving(""), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  return (
    <>
      {leaving ? (
        <span ref={gone} className={CHARACTER}>
          {leaving}
        </span>
      ) : null}
      {char ? (
        <span key={char} ref={here} className={CHARACTER}>
          {char}
        </span>
      ) : null}
    </>
  );
}

function Caret({ reduced }: { reduced: boolean }) {
  const line = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (reduced) return;
    const frames = [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }];
    const blink = play(line.current, frames, { duration: 1060, iterations: Infinity });
    return () => blink?.cancel();
  }, [reduced]);
  return <span ref={line} className="col-start-1 row-start-1 block h-6 w-px rounded-full bg-ink" />;
}
