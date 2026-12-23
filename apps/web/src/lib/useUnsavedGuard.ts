"use client";

import { createContext, useContext, useEffect, useId, useRef } from "react";

/**
 * ASK BEFORE THROWING SOMEBODY'S TYPING AWAY — the half of the question that belongs to
 * the BROWSER rather than to the assistant.
 *
 * `lib/copilot/unsaved.ts` already answers this for one mover: the screen assistant, which
 * knows it is about to navigate and asks in `ConfirmDialog` first. Every other way out of
 * a half-finished form went unasked — a reload, a closed tab, a back gesture off the
 * console — and on a mid-range Android a background tab being reloaded is routine rather
 * than exotic. The work at stake is a call script, an extraction schema, a handover list
 * or a campaign: twenty minutes of typing, and nothing of it is saved until a button is
 * pressed.
 *
 * ## Why `beforeunload`, and what it does NOT cover
 *
 * This is the only mechanism the platform offers for a page the browser is ABOUT to
 * discard, and it is not a choice between mechanisms:
 *
 *  - The dialog is asked for by calling `preventDefault()` on the event, with
 *    `returnValue = ""` alongside it for older engines that still read that property.
 *    Both are documented as the way to trigger it, and the wording of the prompt is the
 *    browser's — a page cannot supply it, which is why this hook takes no message.
 *    (MDN, `Window: beforeunload event`, read 7 Sep 2026 — via search summary; the MDN
 *    host is egress-blocked from this container, so the API shape is additionally pinned
 *    by the test beside it rather than by a page anyone here could open.)
 *  - Browsers only show it after a **sticky activation** — a real interaction with the
 *    page. That is not a limitation here: this hook is armed only once somebody has typed
 *    into the form, which is itself the interaction.
 *  - **It does not fire for an in-app route change.** Next's App Router navigates on the
 *    client and the document is never unloaded. `LeaveGuard` (`components/leaveGuard.tsx`),
 *    mounted once in each console's frame, holds a press on a link while any form here is
 *    dirty and asks; the screen assistant asks for its own moves (`lib/copilot/unsaved.ts`).
 *    The browser's Back button is not held: the App Router offers no way to refuse it.
 *
 * ## Why a hook rather than a component
 *
 * Because the thing it needs is a boolean the form already computes. Every caller here
 * had a `dirty` — or a comparison one line from being one — before this existed; the hook
 * adds no state, no context and no provider, and unregisters the moment the form is clean
 * again so a saved form does not nag on the way out.
 */
export function useUnsavedGuard(dirty: boolean): void {
  // An in-app move this hook CAN see: a settings section switch (`SettingsLayout`), which
  // unmounts the section and its draft. The layout provides this registry and asks before
  // switching while any section reports unsaved edits. Outside one, it is a no-op.
  const registry = useContext(UnsavedRegistry);
  const id = useId();
  useEffect(() => {
    if (!registry) return;
    registry.report(id, dirty);
    return () => registry.report(id, false);
  }, [registry, id, dirty]);

  useEffect(() => {
    if (!dirty) return;
    openDrafts.add(id);
    return () => void openDrafts.delete(id);
  }, [id, dirty]);

  useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Legacy engines read this instead of the canceled flag. The STRING is ignored by
      // every current browser — none of them shows page-supplied text — so it is empty
      // rather than a sentence somebody would later try to word.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);
}

/** Tells the page that holds a form whether it has unsaved edits; false once the form is gone. */
export function useDirtyReport(dirty: boolean, report: ((dirty: boolean) => void) | undefined): void {
  useEffect(() => {
    if (!dirty) return;
    report?.(true);
    return () => report?.(false);
    // Only the form's own state: a page passes a new function on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty]);
}

/**
 * Where `useUnsavedGuard` reports a draft to a container that can move the reader without
 * unloading the page. `report(id, dirty)` is called whenever a guarded form's dirtiness
 * changes and with `false` when it unmounts.
 */
export type UnsavedRegistryValue = { report: (id: string, dirty: boolean) => void };
export const UnsavedRegistry = createContext<UnsavedRegistryValue | null>(null);

/**
 * Every dirty form on the page. A module value, not context, because the frame that asks sits
 * above the pages that report, and nothing is drawn from it: it is read when a link is pressed.
 */
const openDrafts = new Set<string>();
const draftProbes = new Set<() => boolean>();

/** For a sheet that finds out by itself whether words were typed in it: asked only when needed. */
export function useDraftProbe(ask: () => boolean): void {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    const probe = () => latest.current();
    draftProbes.add(probe);
    return () => void draftProbes.delete(probe);
  }, []);
}

export function hasOpenDrafts(): boolean {
  return openDrafts.size > 0 || [...draftProbes].some((typed) => typed());
}

export type TextField = HTMLInputElement | HTMLTextAreaElement;

/** Kinds of input whose text is a person's own words, and so would be missed. */
const WRITTEN = new Set(["text", "email", "tel", "url", "number", "password"]);

export function isWritten(target: EventTarget | null): target is TextField {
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
 * Whether words were typed anywhere on the page since `watch` began, in a field that is still
 * there. For the whole page going at once, where most forms have no guard of their own. It cannot
 * tell a saved field from an unsaved one, so what is said from it must not claim either.
 */
export function watchTyping(): { typed: () => boolean; stop: () => void } {
  const before = new Map<TextField, string>();
  const reached = (event: FocusEvent) => {
    for (const field of before.keys()) if (!field.isConnected) before.delete(field);
    if (isWritten(event.target) && !before.has(event.target)) before.set(event.target, event.target.value);
  };
  document.addEventListener("focusin", reached);
  return {
    typed: () => [...before].some(([field, value]) => field.isConnected && field.value.trim() !== value.trim()),
    stop: () => document.removeEventListener("focusin", reached),
  };
}
