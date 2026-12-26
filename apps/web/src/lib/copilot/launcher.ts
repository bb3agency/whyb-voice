"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * "OPEN THE ASSISTANT WITH THIS REQUEST" — how a button on a screen reaches the panel.
 *
 * The panel is mounted once by the realm shell and the buttons that prefill it live twenty
 * components away inside a screen, so this is a tiny event channel rather than a context: a
 * provider in the layout would be the same wiring plus a re-render of every screen on every
 * open. `registry.ts` is a store for the same reason.
 *
 * The request PREFILLS the ask box and never sends it. A person reads what is about to be
 * asked, edits it, and presses Ask themselves — so a button can never spend the account's
 * allowance, or start an action, on a single click.
 */

export interface AssistantRequest {
  /** What to put in the ask box. Absent opens the panel as it was. */
  prompt?: string;
}

type Listener = (request: AssistantRequest) => void;

const listeners = new Set<Listener>();

/** Open the side panel, optionally with a prefilled request. A no-op when no panel is
 *  mounted (a screen rendered outside a realm shell, as in a unit test). */
export function openAssistant(request: AssistantRequest = {}): void {
  for (const listener of listeners) listener(request);
}

/*
 * A CONVERSATION LAID INTO THE PAGE answers these requests itself: a side panel over it would be
 * the same thread twice. The dock asks whether one is on screen rather than keeping a list of
 * routes, because the first-agent screen draws one only while the person talks it through with Pip.
 */
let conversationsInPage = 0;
const pageWatchers = new Set<() => void>();

function watchPage(onChange: () => void): () => void {
  pageWatchers.add(onChange);
  return () => {
    pageWatchers.delete(onChange);
  };
}

/** Called by the panel; `inPage` when it is part of the page rather than over it. */
export function useConversationInPage(inPage: boolean): void {
  useEffect(() => {
    if (!inPage) return undefined;
    conversationsInPage += 1;
    pageWatchers.forEach((tell) => tell());
    return () => {
      conversationsInPage -= 1;
      pageWatchers.forEach((tell) => tell());
    };
  }, [inPage]);
}

/** Is a conversation part of the page on screen? */
export function usePageHasConversation(): boolean {
  return useSyncExternalStore(
    watchPage,
    () => conversationsInPage > 0,
    () => false,
  );
}

/** The panel's half: be told when a screen asks for the panel. */
export function useAssistantRequests(onRequest: Listener): void {
  const latest = useRef(onRequest);
  useEffect(() => {
    latest.current = onRequest;
  });
  useEffect(() => {
    const listener: Listener = (request) => latest.current(request);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
}

/*
 * IS THE SIDE PANEL OPEN, and close it from outside it. On a phone the panel stands between the
 * shell's bars, whose buttons stay in reach: they have to say that Pip is what is on screen, and to
 * put it away when somebody goes elsewhere.
 */
let panelOpen = false;
const openWatchers = new Set<() => void>();
const closers = new Set<() => void>();

function watchOpen(onChange: () => void): () => void {
  openWatchers.add(onChange);
  return () => {
    openWatchers.delete(onChange);
  };
}

function sayOpen(open: boolean): void {
  if (panelOpen === open) return;
  panelOpen = open;
  openWatchers.forEach((tell) => tell());
}

/** Is Pip's side panel open? */
export function useAssistantOpen(): boolean {
  return useSyncExternalStore(
    watchOpen,
    () => panelOpen,
    () => false,
  );
}

/** Put the side panel away. An answer still on its way is kept, as with its own close button. */
export function closeAssistant(): void {
  for (const close of closers) close();
}

/** The dock's half: say whether the panel is open, and close it when asked. */
export function useAssistantPanel(open: boolean, onClose: () => void): void {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => {
    sayOpen(open);
    return () => sayOpen(false);
  }, [open]);
  useEffect(() => {
    const close = () => latest.current();
    closers.add(close);
    return () => {
      closers.delete(close);
    };
  }, []);
}
