"use client";

import { useEffect, useRef } from "react";

/** `CloseWatcher` (HTML Standard, close requests): in TypeScript's DOM types only from a later release. */
interface Watcher {
  onclose: (() => void) | null;
  destroy(): void;
}

/** Chrome sends a close request for Escape too, right after the key press the panel has answered. */
const ESCAPE_MS = 200;
let escapedAt = -Infinity;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", (event) => void (event.key === "Escape" && (escapedAt = performance.now())), true);
}

/** The panels that listen, oldest first. One request can end two watchers made without a press between
 *  them, and only the panel on top is meant. */
const listening: object[] = [];

/**
 * THE PHONE'S BACK CLOSES WHAT IS OPEN OVER THE PAGE, as in every app on an Android phone. Without
 * this, Back with a sheet open left the page behind it, and took with it what was typed in the sheet.
 *
 * Through the browser's own close requests (MDN, `CloseWatcher`: Chrome and Android from 126, Firefox
 * 149, Safari 27.3; read 27 Dec 2026) and not an entry added to the history, which a reload and a link
 * inside the sheet both leave behind. An older browser does as it did.
 *
 * `onRequest` may keep the panel open, to ask about unsaved words first. It hears the next request only
 * once the person has touched the page again, so Back can never be made to do nothing for good.
 */
export function useCloseRequest(active: boolean, onRequest: () => void): void {
  const request = useRef(onRequest);
  request.current = onRequest;
  useEffect(() => {
    const Watch = (window as { CloseWatcher?: new () => Watcher }).CloseWatcher;
    if (!active || !Watch) return undefined;
    const token = {};
    listening.push(token);
    let watcher: Watcher | null = null;
    const listen = () => {
      if (watcher) return;
      const next = new Watch();
      watcher = next;
      next.onclose = () => {
        watcher = null;
        if (listening[listening.length - 1] !== token || performance.now() - escapedAt < ESCAPE_MS) listen();
        else request.current();
      };
    };
    listen();
    // One request ends a watcher. A press on the page starts the next, if the panel is still here.
    document.addEventListener("pointerup", listen, true);
    return () => {
      document.removeEventListener("pointerup", listen, true);
      listening.splice(listening.indexOf(token), 1);
      watcher?.destroy();
    };
  }, [active]);
}
