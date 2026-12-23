"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";

import { ConsoleOpening } from "@/app/c/ConsoleOpening";
import { SetupOpening } from "@/components/authn/setupFrame";
import { lastPlace, type LastPlace } from "@/lib/authn/lastPlace";

/**
 * What stands between a sign-in and the page it leads to: that page's own shape, so there is one
 * screen from the press to the page (founder, 23 and 24 December 2026).
 *
 * Which page is the server's answer and comes at the end of the wait; until then the shape is of
 * the place this browser last was. `first` is what the server paints, which cannot know that, and
 * `unsure` is for a browser that has been in neither.
 */
export function WayIn({ first, unsure }: { first: ReactNode; unsure: ReactNode }) {
  const [place, setPlace] = useState<LastPlace | null | "unread">("unread");
  // Before the paint, so the first thing drawn after the server's is the right one.
  useLayoutEffect(() => setPlace(lastPlace()), []);
  if (place === "unread") return <>{first}</>;
  if (place === "setup") return <SetupOpening />;
  return <>{place === "dashboard" ? <ConsoleOpening /> : unsure}</>;
}
