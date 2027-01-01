"use client";

import { useEffect, useState } from "react";

import { serverNow } from "@/lib/serverClock";

/** The time by the server's clock, moved on while the page is open, for words that depend on it. */
export function useNow(everyMs = 20_000): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const move = () => setNow(serverNow());
    const timer = window.setInterval(move, everyMs);
    // A phone stops the timers of a page it put away.
    document.addEventListener("visibilitychange", move);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", move);
    };
  }, [everyMs]);
  return now;
}
