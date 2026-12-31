"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { knownOffline } from "@/lib/api/client";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";
import { say, sayGiven } from "@/lib/words/say";

/** What a press that cannot open its page says while the browser is offline. */
export const OFFLINE_MOVE = {
  id: "offline-link",
  kind: "info",
  get title() {
    return sayGiven("You are offline");
  },
  get description() {
    return say("That page opens once you are connected.");
  },
} as const;

type Push = ReturnType<typeof useRouter>["push"];

/**
 * `router.push` for a button that opens a page. Offline it stays and says so, as a link does (`LeaveGuard`).
 */
export function useOpenPage(): Push {
  const router = useRouter();
  const { toast } = useToast();
  return useCallback(
    (...to: Parameters<Push>) => {
      if (knownOffline()) toast(OFFLINE_MOVE);
      else router.push(...to);
    },
    [router, toast],
  );
}

/**
 * Where a press on a link would take the reader inside this app, or null when it is not a
 * plain move to another page: a new tab, a download, another site, or the same page (whose
 * own menus, `SettingsLayout` among them, ask for themselves). With `samePage`, the opposite: only
 * a link to this page that the router would fetch again (the tab it is on, another `?section=`).
 */
function destinationOf(event: MouseEvent, samePage = false): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement)) return null;
  if (link.hasAttribute("download") || (link.target && link.target !== "_self")) return null;
  const to = new URL(link.href, window.location.href);
  if (to.origin !== window.location.origin) return null;
  if ((to.pathname === window.location.pathname) !== samePage) return null;
  // A jump inside the page asks the server for nothing.
  if (samePage && to.search === window.location.search && link.getAttribute("href")?.includes("#")) return null;
  return to.pathname + to.search + to.hash;
}

/** Newer browsers say where in the history they are; the others are taken to have gone back one. */
type PlacedHistory = EventTarget & { currentEntry?: { index: number } | null };
const placeInHistory = (): number | null =>
  (window as unknown as { navigation?: PlacedHistory }).navigation?.currentEntry?.index ?? null;

/**
 * Asks before a link leaves a page that holds unsaved typing (`useUnsavedGuard`). Mounted once
 * per console frame, so the sidebar, the top bar and a link inside the page are all covered.
 *
 * Offline it stops the link altogether: the router cannot fetch the next page, falls back to loading
 * it whole, and the browser puts its own "No internet" screen in place of the console.
 *
 * It listens on the document in the capture phase: the press has to be stopped before
 * `next/link` sees it, and a link in a portal (a menu, a drawer) is outside the frame's tree.
 *
 * The browser's own Back is held too: on a phone it is how people leave. The address has moved by
 * the time the page hears of it, so the move is hidden from the router (a capture listener on the
 * window runs before its own), taken back, and made again if the reader says so. Nothing is added to
 * the history for this, so Back never needs a second press.
 */
export function LeaveGuard() {
  const router = useRouter();
  const [to, setTo] = useState<string | null>(null);
  /** The held Back (or Forward) as the steps that make it again. */
  const [steps, setSteps] = useState<number | null>(null);
  const { toast } = useToast();
  const pathname = usePathname();
  const shown = useRef(pathname);
  shown.current = pathname;
  /** The next `popstate` is the move the reader agreed to. */
  const agreed = useRef(false);

  useEffect(() => {
    const navigation = (window as unknown as { navigation?: PlacedHistory }).navigation;
    // Where in the history the page on the screen is.
    let home = placeInHistory();
    let returning = false;
    const moved = (event: Event) => {
      if ((event as Event & { navigationType?: string }).navigationType !== "traverse") home = placeInHistory();
    };
    navigation?.addEventListener("currententrychange", moved);
    const pop = (event: PopStateEvent) => {
      const at = placeInHistory();
      const same = window.location.pathname === shown.current;
      if (same && returning) {
        returning = false;
        event.stopImmediatePropagation();
        return;
      }
      // A step within the page (a tab, a part of it) loses nothing.
      if (agreed.current || same || !hasOpenDrafts()) {
        agreed.current = false;
        home = at;
        return;
      }
      event.stopImmediatePropagation();
      const made = home !== null && at !== null && at !== home ? at - home : -1;
      returning = true;
      window.history.go(-made);
      setTo(null);
      setSteps(made);
    };
    window.addEventListener("popstate", pop, true);
    return () => {
      navigation?.removeEventListener("currententrychange", moved);
      window.removeEventListener("popstate", pop, true);
    };
  }, []);

  useEffect(() => {
    const hold = (event: MouseEvent) => {
      const offline = knownOffline();
      if (!offline && !hasOpenDrafts()) return;
      const destination = destinationOf(event);
      if (destination === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (offline) toast(OFFLINE_MOVE);
      else setTo(destination);
    };
    // On `<html>`, so that a screen which opens its own parts without the server (`AgentRows`, a
    // capture listener on the document) has taken its press first, and the link itself has not.
    const holdSamePage = (event: MouseEvent) => {
      if (!knownOffline() || destinationOf(event, true) === null) return;
      event.preventDefault();
      event.stopPropagation();
      toast(OFFLINE_MOVE);
    };
    const page = document.documentElement;
    document.addEventListener("click", hold, true);
    page.addEventListener("click", holdSamePage, true);
    return () => {
      document.removeEventListener("click", hold, true);
      page.removeEventListener("click", holdSamePage, true);
    };
  }, [toast]);

  if (to === null && steps === null) return null;
  return (
    <ConfirmDialog
      title={say("Leave without saving?")}
      confirmLabel={say("Discard changes")}
      pendingLabel="Discarding…"
      cancelLabel={say("Keep editing")}
      error={null}
      onCancel={() => {
        setTo(null);
        setSteps(null);
      }}
      onConfirm={() => {
        setTo(null);
        setSteps(null);
        if (to !== null) {
          router.push(to);
          return;
        }
        agreed.current = true;
        window.history.go(steps ?? -1);
      }}
    >
      <p>{say("Your changes on this page have not been saved.")}</p>
    </ConfirmDialog>
  );
}
