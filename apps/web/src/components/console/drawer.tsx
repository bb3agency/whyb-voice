"use client";

// Adapted from interior.dev's drawer (github.com/ddoemonn/interior @3148000, MIT License,
// Copyright (c) 2026 ozzy; notice in components/interior/LICENSE), per the catalogue's
// ADAPT notes: the focus contract is the repo's `useFocusTrap` (the one `ConfirmDialog`
// and `NavDrawer` use) instead of a second trap; it UNMOUNTS when closed, so heavy content
// (a player, a transcript) does not keep running; it does not make the rest of the page
// inert, so a toast raised from inside it is still announced; it is a bottom sheet on a
// phone; and it uses the repo's CSS entry convention (`scrim-enter` + an `@starting-style`
// panel) rather than a spring, like every other modal here.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type FocusEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { DANGER_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { SheetHandle, useSheetDrag } from "@/components/arc/bottom-sheet";
import { tabbablesWithin, useFocusTrap, type InitialFocus } from "@/lib/focusTrap";
import { UnsavedRegistry, useDraftProbe, type UnsavedRegistryValue } from "@/lib/useUnsavedGuard";

const WIDTHS = {
  sm: "sm:w-[min(24rem,calc(100vw-2rem))]",
  md: "sm:w-[min(32rem,calc(100vw-2rem))]",
  lg: "sm:w-[min(44rem,calc(100vw-2rem))]",
} as const;

/** The buttons at the foot. On a phone they share its width, as a dialog's fill it: that is where the thumb is. */
const FOOT =
  "flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] max-sm:[&>:is(a,button)]:flex-auto sm:px-5 sm:pb-3";

const InDrawer = createContext(false);
const HoldDrawer = createContext<(() => () => void) | null>(null);

/** True inside a `Drawer`, whose title and frame a piece must not draw a second time. */
export function useInDrawer(): boolean {
  return useContext(InDrawer);
}

/** `busy` said from inside: a form holds the drawer it stands in open while its save is on the way. */
export function useHoldDrawer(busy: boolean): void {
  const hold = useContext(HoldDrawer);
  useEffect(() => (busy ? hold?.() : undefined), [busy, hold]);
}

/**
 * A SIDE SHEET: a record's detail or a short create form opened OVER the list it belongs
 * to, so the list keeps its place. A panel from the right on a tablet or desktop; a sheet
 * that rises from the bottom and fills the screen on a phone.
 *
 * Modal, with the same contract as `ConfirmDialog`: focus moves inside on open (to the field its
 * body begins with, else to the panel, as with `initialFocus="container"` for one that opens on
 * text to read; never to the close cross, where Enter would shut it), Tab cycles within, Escape and the scrim close it, and focus returns to what opened
 * it. It is rendered only while `open`, so its contents mount fresh each time.
 *
 * Use a page or a `StepFlow` instead when the thing has its own URL-worthy state or more
 * than a short form; a drawer is for a look or a quick edit.
 *
 * ## A form in the body, its submit button in the footer
 *
 * The footer is a sibling of the body, not inside it, so a `type="submit"` button there
 * submits nothing unless it names the form — and a forgotten `form=` attribute is a button
 * that looks right and silently does nothing. Pass the body form's id as `formId` and use
 * `DrawerSubmit` in the footer: it takes the id from the drawer, so the binding cannot be
 * left off.
 *
 * ## Closing over unsaved typing
 *
 * Escape, the scrim and ✕ are one keystroke or one stray tap from discarding a half-typed
 * form. While the drawer holds unsaved edits those three ask first, in the drawer's own
 * footer, rather than closing. A second modal would fight this one's focus trap for Escape.
 * A Cancel button the caller renders is an explicit choice and is not intercepted.
 *
 * The drawer notices typing by itself (`useTypedWords`), so a form nobody wired still asks.
 * A caller that knows better says so with `dirty`, or with `useUnsavedGuard` inside the body,
 * and is then believed: pass `dirty={false}` where nothing typed is worth keeping.
 *
 * ## While its save is on the way
 *
 * `busy` holds it open, as `ConfirmDialog` is held: ✕, Escape, the scrim and a drag wait for the
 * answer. Pass it where the answer carries something shown once (a key, a signing secret), which
 * a drawer closed a second too soon would lose for good, and where closing would read as calling
 * the act off (a number released, an engine switched). A form inside says it with `useHoldDrawer`.
 * Whoever says it greys its own Cancel.
 */
export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = "md",
  initialFocus = "first-tabbable",
  closeLabel = "Close",
  formId,
  dirty,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** One line under the title. */
  description?: ReactNode;
  children: ReactNode;
  /** The drawer's actions, pinned to its bottom edge: the primary one last. */
  footer?: ReactNode;
  width?: keyof typeof WIDTHS;
  initialFocus?: InitialFocus;
  closeLabel?: string;
  /** The id of the `<form>` in the body that the footer's `DrawerSubmit` submits. */
  formId?: string;
  /** Unsaved edits the caller tracks itself; left out, the drawer watches its own fields. */
  dirty?: boolean;
  /** Its save is being sent: it cannot be closed until the answer is in. */
  busy?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || !open) return null;
  return createPortal(
    <DrawerPanel
      onClose={onClose}
      title={title}
      description={description}
      footer={footer}
      width={width}
      initialFocus={initialFocus}
      closeLabel={closeLabel}
      formId={formId}
      dirty={dirty}
      busy={busy}
    >
      {children}
    </DrawerPanel>,
    document.body,
  );
}

function DrawerPanel({
  onClose,
  title,
  description,
  children,
  footer,
  width,
  initialFocus,
  closeLabel,
  formId,
  dirty,
  busy: told = false,
}: {
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width: keyof typeof WIDTHS;
  initialFocus: InitialFocus;
  closeLabel: string;
  formId?: string;
  dirty?: boolean;
  busy?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [asking, setAsking] = useState(false);
  const [holds, setHolds] = useState(0);
  const hold = useCallback(() => {
    setHolds((n) => n + 1);
    return () => setHolds((n) => n - 1);
  }, []);
  const busy = told || holds > 0;

  // Drafts reported by `useUnsavedGuard` inside the body. Forwarded to an enclosing
  // registry (a `SettingsLayout` section) too, so a draft in a drawer still stops a
  // section switch behind it.
  const parent = useContext(UnsavedRegistry);
  const drafts = useRef(new Set<string>());
  const guarded = useRef(false);
  const typed = useTypedWords();
  const registry = useMemo<UnsavedRegistryValue>(
    () => ({
      report: (id, isDirty) => {
        guarded.current = true;
        if (isDirty) drafts.current.add(id);
        else drafts.current.delete(id);
        if (drafts.current.size === 0) answered.current();
        parent?.report(id, isDirty);
      },
    }),
    [parent],
  );

  const unsaved = () =>
    dirty === true ||
    drafts.current.size > 0 ||
    (dirty === undefined && !guarded.current && typed.changed());
  useDraftProbe(unsaved);
  const askedFrom = useRef<Element | null>(null);
  const keepOpen = () => {
    setAsking(false);
    const left = askedFrom.current;
    if (left instanceof HTMLElement && left.isConnected) left.focus();
    else panel.current?.focus();
  };
  // The question leaves with its reason: the draft was saved, or taken back.
  const answered = useRef(() => {});
  answered.current = () => {
    if (!asking || dirty === true) return;
    if (question.current?.contains(document.activeElement)) keepOpen();
    else setAsking(false);
  };
  useEffect(() => {
    if (dirty === false) answered.current();
  }, [dirty]);
  const requestClose = () => {
    if (busy) return;
    if (asking) keepOpen();
    else if (unsaved()) {
      askedFrom.current = document.activeElement;
      setAsking(true);
    } else onClose();
  };
  useFocusTrap(panel, true, requestClose, "container");
  // Not under a finger, where a field that takes focus brings the keyboard up over half the sheet.
  const startInField = useRef(initialFocus === "first-tabbable").current;
  useEffect(() => {
    if (!startInField || document.activeElement !== panel.current) return;
    if (window.matchMedia?.("(pointer: coarse)").matches) return;
    const first = tabbablesWithin(body.current)[0];
    if (first?.matches("input, textarea, select")) first.focus();
  }, [startInField]);
  // On a phone the sheet drags down to close; with unsaved typing it springs back and asks.
  const drag = useSheetDrag(panel, {
    onDismiss: requestClose,
    willDismiss: () => !busy && !unsaved(),
  });

  useEffect(() => {
    if (asking) keepEditing.current?.focus();
  }, [asking]);

  return (
    <div data-drawer className="fixed inset-0 z-drawer">
      {/* The scrim closes the drawer, as `NavDrawer`'s does — a button, so it is a real
          control rather than a clickable div. It sits outside the panel, so Tab never
          cycles onto it. */}
      <button
        type="button"
        aria-label={closeLabel}
        tabIndex={-1}
        onClick={requestClose}
        className="scrim-enter absolute inset-0 bg-ink/40"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`sheet-enter absolute inset-x-0 bottom-0 top-3 flex flex-col overflow-hidden rounded-t-2xl bg-surface shadow-overlay outline-none [@media(max-height:32rem)]:overflow-y-auto sm:inset-y-0 sm:left-auto sm:right-0 sm:top-0 sm:rounded-none sm:border-l sm:border-line ${WIDTHS[width]}`}
      >
        <div className="pt-2 sm:hidden">
          <SheetHandle {...drag} />
        </div>
        <div data-drawer-head className="flex items-start justify-between gap-3 border-b border-line px-4 py-3.5 max-sm:pt-2 sm:px-5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-heading font-semibold text-ink [overflow-wrap:anywhere]">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-0.5 text-meta text-ink-muted">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label={closeLabel}
            aria-disabled={busy || undefined}
            // As tall as the title's own line whatever its target, so the two stand level and an
            // empty strip is not left under a title; the cross itself ends on the content's edge.
            className="press -my-1 -mr-3 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:-my-2.5 touch:-mr-4 touch:h-11 touch:w-11 aria-disabled:cursor-not-allowed aria-disabled:text-ink-faint"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
        {/* `relative` keeps `sr-only` text (absolutely positioned) inside this scroller.
            Without it that text is laid out against the panel, which then has room to scroll
            and carries the title off the top when something low in the body takes focus. */}
        <div
          ref={body}
          onFocusCapture={typed.onFocusCapture}
          onSubmitCapture={() => setAsking(false)}
          // Room under the box being typed in, so it is never left against the pinned foot. On a
          // phone lying on its side the title and the foot would leave a strip to work in, so there
          // they scroll away with the body.
          className="relative scroll-pb-24 flex-1 overflow-y-auto overscroll-contain px-4 py-4 [@media(max-height:32rem)]:flex-[1_0_auto] [@media(max-height:32rem)]:overflow-visible sm:px-5"
        >
          <UnsavedRegistry.Provider value={registry}>
            <HoldDrawer.Provider value={hold}>
              <InDrawer.Provider value={true}>{children}</InDrawer.Provider>
            </HoldDrawer.Provider>
          </UnsavedRegistry.Provider>
        </div>
        {asking && !busy ? (
          <div
            ref={question}
            role="group"
            aria-label="Unsaved changes"
            className={FOOT}
          >
            <p role="alert" className="basis-full text-meta text-ink">
              Close without saving? What you typed here will be lost.
            </p>
            <button ref={keepEditing} type="button" onClick={keepOpen} className={SECONDARY_BUTTON}>
              Keep editing
            </button>
            <button type="button" onClick={onClose} className={DANGER_BUTTON}>
              Discard changes
            </button>
          </div>
        ) : (
          footer && (
            <div className={FOOT}>
              <DrawerForm.Provider value={formId}>{footer}</DrawerForm.Provider>
            </div>
          )
        )}
      </div>
    </div>
  );
}

type TextField = HTMLInputElement | HTMLTextAreaElement;

/** Kinds of input whose text is a person's own words, and so would be missed. */
const WRITTEN = new Set(["text", "email", "tel", "url", "number", "password"]);

function isWritten(target: EventTarget): target is TextField {
  if (target instanceof HTMLTextAreaElement) return !target.readOnly;
  // A combobox's text is a search over a list, not an answer.
  return (
    target instanceof HTMLInputElement &&
    WRITTEN.has(target.type) &&
    !target.readOnly &&
    target.getAttribute("role") !== "combobox"
  );
}

/**
 * What each text field held when the person first reached it. Read from the elements rather
 * than from React, because `defaultValue` follows a controlled field's value. A field that
 * has since left the page is not counted: its form was saved, or took another turn.
 */
function useTypedWords() {
  const before = useRef(new Map<TextField, string>());
  return {
    onFocusCapture: (event: FocusEvent) => {
      const field = event.target;
      if (isWritten(field) && !before.current.has(field)) before.current.set(field, field.value);
    },
    changed: () =>
      [...before.current].some(([field, value]) => field.isConnected && field.value.trim() !== value.trim()),
  };
}

const DrawerForm = createContext<string | undefined>(undefined);

/**
 * The footer's submit button, bound to the drawer's `formId`. Rendered outside a drawer
 * that names its form it would submit nothing, so that is refused at render rather than
 * discovered by a person pressing a dead button.
 */
export function DrawerSubmit(props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "form">) {
  const form = useContext(DrawerForm);
  if (form === undefined) {
    throw new Error("DrawerSubmit must be in the footer of a Drawer given a formId.");
  }
  return <button {...props} type="submit" form={form} />;
}
