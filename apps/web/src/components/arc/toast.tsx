"use client";

/**
 * THE toast stack: the one place a short, non-blocking result of an action appears when it
 * cannot be shown beside the control that did it. Mounted once per realm, in
 * `app/c/[slug]/layout.tsx` and `app/admin/layout.tsx`.
 *
 * Adapted from uiarc's `toast-stack` (MIT, see ./LICENSE): an external store read through
 * `useSyncExternalStore` (so a toast can be raised from a mutation callback that outlives
 * the component that started it), update-in-place by id (a "Sending" toast becomes its
 * result rather than stacking a second card), pause while hovered, focused or the tab is
 * hidden, and swipe to dismiss. Arc's tucked-card fan, rolling text and blur crossfades are
 * not carried over: they decorate rather than explain state.
 *
 * Where it sits: the foot of the page, wherever that lies on nothing the person needs next
 * (`toast-place.ts`). A phone shows one at a time, the newest: three would take half its screen.
 *
 * F8 goes to the newest toast from anywhere, a dialog's focus trap included, because the stack stands
 * at the end of the page and Tab would reach an Undo only after every control before it.
 *
 * What a toast is NOT for, so the stack stays quiet:
 * - a success the button already shows (the kit's `ActionButton` turns into a tick);
 * - a form error that belongs beside its field (`ProblemNotice` / `FieldError`);
 * - anything the person must act on before continuing (that is a `ConfirmDialog`).
 *
 * Successes and notes leave by themselves, later the more they say (`toastStore`). An error waits for
 * the person, because a failure that disappears on a timer can be missed entirely: only once they
 * have gone on with the page does its own time to be read begin.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from "motion/react";
import { CircleCheck, CircleX, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import clsx from "clsx";

import { sameSentence } from "@/components/notice";
import { MAIN_CONTENT_ID } from "@/lib/mainContent";
import { say } from "@/lib/words/say";

import { MOTION } from "./motion";
import { readToastScene, toastPlace } from "./toast-place";
import { ToastContext, createStore, timeToRead, type Store, type ToastKind, type ToastRecord } from "./toastStore";

const MAX_VISIBLE = 3;
/** A phone, upright or on its side. */
const SMALL_SCREEN = "(max-width: 639.98px), (max-height: 500px)";
const EMPTY: ToastRecord[] = [];

export type ToastProviderProps = {
  children: ReactNode;
  /** Accessible name of the notifications region. */
  label?: string;
  /** Accessible name of each toast's close button. */
  dismissLabel?: string;
};

export function ToastProvider({
  children,
  label = say("Notifications"),
  dismissLabel = say("Dismiss"),
}: ToastProviderProps) {
  const [store] = useState(createStore);
  return (
    <ToastContext.Provider value={store}>
      {children}
      <ToastViewport store={store} label={label} dismissLabel={dismissLabel} />
    </ToastContext.Provider>
  );
}

const ICON: Record<ToastKind, typeof Info> = {
  success: CircleCheck,
  info: Info,
  warning: TriangleAlert,
  error: CircleX,
  loading: LoaderCircle,
};

const ICON_TONE: Record<ToastKind, string> = {
  success: "text-brand-strong",
  info: "text-ink-muted",
  warning: "text-warn",
  error: "text-danger",
  loading: "text-ink-muted motion-safe:animate-spin",
};

/** Spoken before the title, so tone is not carried by colour alone. */
const KIND_LABEL: Record<ToastKind, string> = {
  get success() { return say("Done"); },
  get info() { return say("Note"); },
  get warning() { return say("Warning"); },
  get error() { return say("Error"); },
  get loading() { return say("Working"); },
};

function useDocumentHidden(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      document.addEventListener("visibilitychange", onChange);
      return () => document.removeEventListener("visibilitychange", onChange);
    },
    () => document.visibilityState === "hidden",
    () => false,
  );
}

function useSmallScreen(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia?.(SMALL_SCREEN);
      query?.addEventListener?.("change", onChange);
      return () => query?.removeEventListener?.("change", onChange);
    },
    () => window.matchMedia?.(SMALL_SCREEN).matches ?? false,
    () => false,
  );
}

/** What was pressed, from its own group outwards: a pressed button can be gone when its answer comes. */
function useLastPressed(region: RefObject<HTMLElement | null>): { groups: () => Element | null; goneOnAt: number } {
  const chain = useRef<Element[]>([]);
  const [goneOnAt, setGoneOnAt] = useState(0);
  useEffect(() => {
    const onPress = (event: Event) => {
      if (!(event.target instanceof Element) || region.current?.contains(event.target)) return;
      const next: Element[] = [];
      for (let at = event.target.closest("a, button, summary, input, select, textarea, label")?.parentElement; at && next.length < 6; at = at.parentElement) next.push(at);
      chain.current = next;
      setGoneOnAt(Date.now());
    };
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("keydown", onPress, true);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("keydown", onPress, true);
    };
  }, [region]);
  const groups = useCallback(() => chain.current.find((group) => group.isConnected) ?? null, []);
  return { groups, goneOnAt };
}

function ToastViewport({
  store,
  label,
  dismissLabel,
}: {
  store: Store;
  label: string;
  dismissLabel: string;
}) {
  const toasts = useSyncExternalStore(store.subscribe, store.snapshot, () => EMPTY);
  const hidden = useDocumentHidden();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hidden || hovered || focused;
  const visible = toasts.slice(0, useSmallScreen() ? 1 : MAX_VISIBLE);
  const region = useRef<HTMLElement>(null);
  const { groups, goneOnAt } = useLastPressed(region);
  // The stack stands at the end of the page, so a pressed button in it that goes away with its card
  // left the keyboard at the top. It goes back to where it was before it came here.
  const cameFrom = useRef<HTMLElement | null>(null);
  const goBack = useCallback(() => {
    if (!region.current?.contains(document.activeElement)) return;
    if (cameFrom.current?.isConnected) cameFrom.current.focus({ preventScroll: true });
    cameFrom.current = null;
  }, []);
  // Closing a toast removes the element the pointer or the focus was on, and a removed
  // element is not guaranteed to send `pointerout` or `focusout`, so the pause is re-read
  // from the page once a closed card has left. Without this, a toast closed with its X could
  // pause every later toast until the stack was hovered again. A frame later, because
  // `onExitComplete` runs before the card's node is detached.
  const recheckPause = useCallback(() => {
    requestAnimationFrame(() => {
      const el = region.current;
      if (el === null) return;
      if (!el.contains(document.activeElement)) setFocused(false);
      if (!el.matches(":hover")) setHovered(false);
    });
  }, []);
  // Portalled into <body> once mounted, so no stacking context in a shell can trap the layer.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Worked out from what is on the page (`toastPlace`), and again whenever something opens, closes,
  // scrolls or changes size while a toast is up.
  const newestId = toasts[0]?.id;
  const up = newestId !== undefined;
  useLayoutEffect(() => {
    const stack = region.current;
    if (!up || !stack) return undefined;
    let frame = 0;
    const place = () => {
      const { left, foot, width } = toastPlace(readToastScene(stack.offsetHeight, groups(), stack));
      stack.style.setProperty("--toast-left", `${left}px`);
      stack.style.setProperty("--toast-foot", `${foot}px`);
      // What it stands over has already left the home indicator its room.
      stack.style.setProperty("--toast-safe", foot > 16 ? "0px" : "env(safe-area-inset-bottom, 0px)");
      stack.style.setProperty("--toast-width", `${width}px`);
    };
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    place();
    const opened = typeof MutationObserver === "undefined" ? null : new MutationObserver(soon);
    opened?.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(soon);
    sizes?.observe(stack);
    const main = document.getElementById(MAIN_CONTENT_ID);
    if (main) sizes?.observe(main);
    window.addEventListener("resize", soon);
    // The keyboard comes up over the page.
    window.visualViewport?.addEventListener("resize", soon);
    // A bar at the foot lets go of it at the page's end.
    document.addEventListener("scroll", soon, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      opened?.disconnect();
      sizes?.disconnect();
      window.removeEventListener("resize", soon);
      window.visualViewport?.removeEventListener("resize", soon);
      document.removeEventListener("scroll", soon, { capture: true });
    };
  }, [up, newestId, mounted, groups]);

  useEffect(() => {
    if (!up) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "F8" || event.defaultPrevented) return;
      const first = region.current?.querySelector<HTMLElement>("[role=group] button");
      if (!first) return;
      event.preventDefault();
      first.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [up]);

  // Two live regions, filled with the newest toast's words: errors interrupt (assertive),
  // everything else waits its turn (polite). The cards themselves are not live regions,
  // because a region that re-renders on every timer tick re-announces.
  const newest = toasts[0];
  const spoken = newest ? `${KIND_LABEL[newest.kind]}: ${newest.title}${saysMore(newest) ? `. ${newest.description}` : ""}${newest.action ? `. ${newest.action.label}` : ""}` : "";
  const assertive = newest?.kind === "error" ? spoken : "";
  const polite = newest && newest.kind !== "error" ? spoken : "";

  if (!mounted) return null;
  return createPortal(
    <section
      ref={region}
      aria-label={label}
      aria-keyshortcuts="F8"
      onPointerOver={() => setHovered(true)}
      onPointerOut={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHovered(false);
      }}
      onFocus={(e) => {
        setFocused(true);
        const from = e.relatedTarget;
        if (from instanceof HTMLElement && !e.currentTarget.contains(from)) cameFrom.current = from;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
      // The newest nearest the edge. `pointer-events-none` lets clicks fall through the gaps; each
      // card takes its own pointer events back.
      className="pointer-events-none fixed left-(--toast-left,0.75rem) bottom-[calc(var(--toast-foot,1rem)+var(--toast-safe,0px))] w-(--toast-width,calc(100vw-1.5rem)) z-toast flex flex-col-reverse gap-2"
    >
      <span role="status" aria-live="polite" className="sr-only">
        {polite}
      </span>
      <span role="alert" aria-live="assertive" className="sr-only">
        {assertive}
      </span>
      <AnimatePresence initial={false} onExitComplete={recheckPause}>
        {visible.map((t) => (
          <ToastCard
            key={t.id}
            toast={t}
            paused={paused}
            goneOn={goneOnAt > t.raisedAt}
            dismissLabel={dismissLabel}
            store={store}
            goBack={goBack}
          />
        ))}
      </AnimatePresence>
    </section>,
    document.body,
  );
}

/** The second line, unless it is the title over again. */
function saysMore({ title, description }: ToastRecord): string | undefined {
  return description && !sameSentence(title, description) ? description : undefined;
}

function ToastCard({
  toast,
  paused,
  goneOn,
  dismissLabel,
  store,
  goBack,
}: {
  toast: ToastRecord;
  paused: boolean;
  /** The person has pressed something else since it came. */
  goneOn: boolean;
  dismissLabel: string;
  store: Store;
  /** Gives the focus back to the page, for a press that takes this card away. */
  goBack: () => void;
}) {
  const { id } = toast;
  const onDismiss = useCallback(() => store.dismiss(id), [store, id]);
  const reduced = useReducedMotion() === true;
  const remaining = useRef(toast.duration);
  const startedAt = useRef(0);

  // An error with no time of its own has read-and-gone-on time once the person goes on.
  const lasts = toast.kind === "error" && goneOn ? Math.min(toast.duration, timeToRead(toast)) : toast.duration;
  // A new version restarts the countdown: the toast now says something new.
  useEffect(() => {
    remaining.current = lasts;
  }, [toast.version, lasts]);

  // Count down only while nothing pauses the stack; bank what ran so a resumed toast
  // finishes its own budget instead of starting over.
  useEffect(() => {
    if (paused || !Number.isFinite(remaining.current)) return undefined;
    startedAt.current = Date.now();
    const handle = window.setTimeout(onDismiss, Math.max(0, remaining.current));
    return () => {
      window.clearTimeout(handle);
      remaining.current -= Date.now() - startedAt.current;
    };
  }, [paused, toast.version, lasts, onDismiss]);

  const onDragEnd = useCallback(
    (_: unknown, info: PanInfo) => {
      if (Math.abs(info.offset.x) > 72 || Math.abs(info.velocity.x) > 500) onDismiss();
    },
    [onDismiss],
  );

  /** The code is for our support to look up: asked for, not read by everyone. */
  const [codeShown, setCodeShown] = useState(false);
  const Icon = ICON[toast.kind];
  const description = saysMore(toast);
  // A short word to press stands in the title's own line, which keeps the card low.
  const actionBeside = !description && !toast.code && toast.action !== undefined && toast.action.label.length <= 10;
  const oneLine = !description && !toast.code && (!toast.action || actionBeside);
  const enterFrom = reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 };

  const action = toast.action ? (
    <button
      type="button"
      onClick={() => {
        goBack();
        toast.action?.onClick();
        onDismiss();
      }}
      className="press button-words inline-flex shrink-0 min-h-8 items-center justify-center rounded-md border border-line bg-surface px-2.5 text-meta font-semibold text-ink hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 touch:px-4"
    >
      {toast.action.label}
    </button>
  ) : null;

  const detailsBeside = !toast.action;
  const details = toast.code && !codeShown ? (
    <button
      type="button"
      onClick={(event) => {
        // The button goes with the press; the keyboard stays on the card.
        event.currentTarget.closest<HTMLElement>("[role=group]")?.querySelector<HTMLElement>("[data-toast-close]")?.focus();
        setCodeShown(true);
      }}
      className={clsx(
        "press inline-flex min-h-7 shrink-0 items-center rounded-md px-1.5 text-meta font-emphasis text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11",
        detailsBeside ? "-my-1 -mr-3 touch:-my-3" : "-ml-1.5",
      )}
    >
      {say("Details")}
    </button>
  ) : null;
  return (
    <motion.div
      layout={reduced ? false : "position"}
      initial={enterFrom}
      animate={{ opacity: 1, y: 0, x: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, transition: { duration: MOTION.duration.fast } }}
      transition={reduced ? { duration: MOTION.duration.fast } : MOTION.spring.snappy}
      drag={reduced ? false : "x"}
      dragSnapToOrigin
      dragElastic={0.4}
      onDragEnd={onDragEnd}
      role="group"
      aria-label={`${KIND_LABEL[toast.kind]}: ${toast.title}`}
      data-kind={toast.kind}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Not also the drawer it stands over.
        event.stopPropagation();
        goBack();
        onDismiss();
      }}
      className="pointer-events-auto touch-pan-y rounded-card border border-line bg-surface shadow-overlay"
    >
      <div className={clsx("flex gap-3 p-3", oneLine ? "items-center" : "items-start")}>
        <Icon aria-hidden className={clsx("h-4 w-4 shrink-0", !oneLine && "mt-0.5", ICON_TONE[toast.kind])} />
        <div className="min-w-0 flex-1">
          <p className="break-words text-body font-semibold text-ink">{toast.title}</p>
          {description ? (
            <p className="mt-0.5 break-words text-meta text-ink-muted">{description}</p>
          ) : null}
          {toast.code && codeShown ? (
            <p className="mt-0.5 break-all text-meta text-ink-muted">{say("Error code {code}", { code: toast.code })}</p>
          ) : null}
          {(details && !detailsBeside) || (action && !actionBeside) ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              {detailsBeside ? null : details}
              {actionBeside ? null : action}
            </div>
          ) : null}
        </div>
        {detailsBeside ? details : null}
        {actionBeside ? action : null}
        <button
          type="button"
          onClick={() => {
            goBack();
            onDismiss();
          }}
          aria-label={dismissLabel}
          data-toast-close=""
          className="-mr-1 -my-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-md text-ink-faint hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:-my-3 touch:h-11 touch:w-11"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>
    </motion.div>
  );
}

export { useSaidByToast, useToast, type ToastAction, type ToastApi, type ToastKind, type ToastOptions } from "./toastStore";
