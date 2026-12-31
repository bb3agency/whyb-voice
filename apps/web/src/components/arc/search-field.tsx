"use client";

/**
 * THE search box: a labelled `type="search"` input with a leading magnifier and a clear
 * button, for filtering a list. Adapted from uiarc's `search-field` (MIT, see ./LICENSE),
 * on `FIELD_INLINE_ICON`'s look, with what the catalogue asked for: an optional visually
 * hidden label, a 44px clear target on touch, Escape clears, every string a prop, and no
 * blur on the clear button.
 *
 * WHYB Voice's list searches go to the API, so the component reports text two ways:
 * `onValueChange` on every keystroke (to keep the box controlled) and `onSearch` after the
 * typing settles (`debounceMs`), which is what a screen sends to the server. Enter calls
 * `onSearch` at once, so nobody waits out the debounce after pressing it.
 */

import { forwardRef, startTransition, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { Search, X } from "lucide-react";
import { useLook } from "@/lib/look";
import clsx from "clsx";

import { FIELD_INLINE_ICON, FIELD_LABEL } from "@/components/ui";
import { isImeComposing } from "@/lib/imeEnter";
import { say } from "@/lib/words/say";

export type SearchFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> & {
  label: string;
  /** Keep the label for screen readers only, when the screen already says what is searched. */
  hideLabel?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  /** The settled query, after `debounceMs` without typing, on Enter, and on clear. */
  onSearch?: (query: string) => void;
  debounceMs?: number;
  clearLabel?: string;
  /**
   * For a box over a long table that its own screen draws: the letter shows at once and the screen
   * follows when it has time, a later letter overtaking it. Not where Enter reads `value`, which
   * can still be a letter behind.
   */
  deferred?: boolean;
  /** Pressing "/" anywhere outside a field focuses this box. One per screen. */
  slashToFocus?: boolean;
  /** Extra classes for the wrapper (its width). */
  className?: string;
};

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  {
    label,
    hideLabel = false,
    value: screenValue,
    onValueChange: tellScreen,
    deferred = false,
    onSearch,
    debounceMs = 300,
    clearLabel = say("Clear search"),
    slashToFocus = false,
    className,
    id,
    maxLength = 100,
    onKeyDown,
    ...rest
  },
  ref,
) {
  const generatedId = useId();
  const look = useLook();
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current as HTMLInputElement);
  const [typed, setTyped] = useState(screenValue);
  const told = useRef(screenValue);
  // A layout effect, so it runs before the next letter: what differs then came from elsewhere
  // (filters cleared, a saved view), never from a letter on its way.
  useLayoutEffect(() => {
    if (screenValue === told.current) return;
    told.current = screenValue;
    setTyped(screenValue);
  }, [screenValue]);
  const value = deferred ? typed : screenValue;
  const onValueChange = (next: string) => {
    if (!deferred) return tellScreen(next);
    setTyped(next);
    told.current = next;
    startTransition(() => tellScreen(next));
  };
  const searchRef = useRef(onSearch);
  searchRef.current = onSearch;
  const lastSent = useRef(value);

  // Debounced report of the settled query. A value equal to the last one sent (Enter
  // already sent it, or a parent reset) is not sent twice.
  useEffect(() => {
    if (!searchRef.current || value === lastSent.current) return undefined;
    const timer = window.setTimeout(() => {
      if (value === lastSent.current) return;
      lastSent.current = value;
      searchRef.current?.(value);
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [value, debounceMs]);

  useEffect(() => {
    if (!slashToFocus) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [slashToFocus]);

  const send = (query: string) => {
    lastSent.current = query;
    searchRef.current?.(query);
  };
  const clear = () => {
    onValueChange("");
    send("");
    input.current?.focus();
  };

  const inputId = id ?? generatedId;
  return (
    <div className={clsx("min-w-0", className)}>
      <label htmlFor={inputId} className={hideLabel ? "sr-only" : clsx(FIELD_LABEL, "mb-1")}>
        {label}
      </label>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
        <input
          {...rest}
          ref={input}
          id={inputId}
          type="search"
          value={value}
          maxLength={maxLength}
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.defaultPrevented || isImeComposing(event)) return;
            if (event.key === "Escape" && value !== "") {
              // Escape empties the box first; a second Escape is left to the page.
              event.preventDefault();
              event.stopPropagation();
              clear();
            } else if (event.key === "Enter") {
              event.preventDefault();
              send(value);
            }
          }}
          className={clsx(
            FIELD_INLINE_ICON,
            "placeholder:text-ellipsis",
            // Room for the clear button only while there is something to clear: kept empty, it cut a
            // phone's placeholder ("Name or last dig").
            look && value === "" ? "w-full pr-3" : "w-full pr-9 touch:pr-12",
            "[&::-webkit-search-cancel-button]:appearance-none",
          )}
        />
        {value !== "" ? (
          <button
            type="button"
            onClick={clear}
            aria-label={clearLabel}
            className="absolute inset-y-0 right-0.5 my-auto grid h-7 w-7 place-items-center rounded text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:h-11 touch:w-11"
          >
            <X aria-hidden className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
});
