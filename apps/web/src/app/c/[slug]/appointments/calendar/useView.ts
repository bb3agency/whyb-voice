"use client";

import { useState, useSyncExternalStore } from "react";

export type View = "list" | "day" | "week" | "month";
const VIEWS: readonly string[] = ["list", "day", "week", "month"];
const KEPT = "whyb.bookings-view.";
const still = () => () => {};

function kept(slug: string): View {
  try {
    const held = window.localStorage.getItem(KEPT + slug) ?? "";
    return VIEWS.includes(held) ? (held as View) : "list";
  } catch {
    return "list";
  }
}

/** The view chosen last in this browser, as a calendar opens on the one it was left on. `start` is
 *  for a page opened about one day, which is the list. */
export function useView(slug: string, start: View | null): [View, (view: View) => void] {
  const [chosen, setChosen] = useState<View | null>(start);
  const last = useSyncExternalStore(still, () => kept(slug), () => "list" as const);
  const choose = (view: View) => {
    setChosen(view);
    try {
      window.localStorage.setItem(KEPT + slug, view);
    } catch {
      // Storage is closed: the choice holds until the page is left.
    }
  };
  return [chosen ?? last, choose];
}
