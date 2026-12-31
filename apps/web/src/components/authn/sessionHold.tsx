"use client";

import { useEffect, useId, useRef, useState } from "react";

import { BrandWordmark } from "@/components/brand";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/controls";
import type { HeldPage } from "@/lib/authn/useRealmSession";
import { say } from "@/lib/words/say";

const ASK_EVERY_MS = 4_000;

/**
 * Over a page whose session ended while somebody was typing on it: the page is kept whole
 * underneath, and goes on once they have signed in again in another tab. In another tab, because
 * a sign-in here (a password, Google, an emailed code) would take the page and its words away.
 *
 * A native modal `<dialog>`: it stands above every open sheet and makes all of them inert, which
 * no z-index can promise. It covers the window whole, so nothing of the account is shown to
 * whoever is at the screen while nobody is signed in.
 */
export function SessionHold({ held, signInHref }: { held: HeldPage; signInHref: string }) {
  const box = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const opened = useRef<Window | null>(null);
  const [asked, setAsked] = useState(false);
  const [notYet, setNotYet] = useState(false);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const back = document.activeElement;
    const show = () => {
      if (!element.open) element.showModal?.();
    };
    show();
    // A sheet underneath listens on the document: Escape would close it and lose its words, and
    // its focus trap would swallow Tab.
    const stop = (event: Event) => event.stopPropagation();
    const stay = (event: Event) => event.preventDefault();
    element.addEventListener("keydown", stop);
    element.addEventListener("cancel", stay);
    // Android's second Back closes a dialog without asking it.
    element.addEventListener("close", show);
    return () => {
      element.removeEventListener("keydown", stop);
      element.removeEventListener("cancel", stay);
      element.removeEventListener("close", show);
      element.close?.();
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);

  useEffect(() => {
    if (!asked) return;
    let live = true;
    let next: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      clearTimeout(next);
      if (document.visibilityState === "visible" && (await held.ask())) {
        opened.current?.close();
        return;
      }
      clearTimeout(next);
      if (live) next = setTimeout(() => void look(), ASK_EVERY_MS);
    };
    const now = () => void look();
    next = setTimeout(now, ASK_EVERY_MS);
    document.addEventListener("visibilitychange", now);
    window.addEventListener("focus", now);
    return () => {
      live = false;
      clearTimeout(next);
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("focus", now);
    };
  }, [asked, held]);

  return (
    <dialog
      ref={box}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto border-0 bg-app p-4 text-ink"
    >
      <div className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-4">
        <BrandWordmark height={36} />
        <h2 id={titleId} className="text-heading text-ink">
          {say("Sign in again to go on")}
        </h2>
        <div id={bodyId} className="space-y-1 text-body text-ink-muted">
          <p>{say("You were signed out. What you typed is kept.")}</p>
          <p>{say("Sign in in the new tab, then come back to this one.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={signInHref}
            target="_blank"
            rel="opener"
            className={PRIMARY_BUTTON}
            onClick={(event) => {
              setAsked(true);
              setNotYet(false);
              const tab = window.open(signInHref, "_blank");
              if (!tab) return;
              opened.current = tab;
              event.preventDefault();
            }}
          >
            Sign in
          </a>
          {asked && (
            <button
              type="button"
              className={SECONDARY_BUTTON}
              onClick={() => void held.ask().then((back) => setNotYet(!back))}
            >
              {say("I have signed in")}
            </button>
          )}
          <button type="button" className={SECONDARY_BUTTON} onClick={held.leave}>
            {say("Leave this page")}
          </button>
        </div>
        <p role="status" className="text-meta text-ink-muted">
          {notYet ? say("You are not signed in yet.") : ""}
        </p>
      </div>
    </dialog>
  );
}
