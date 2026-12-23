"use client";

import { LookMarker } from "@/components/lookMarker";

import { ClientShellFallback } from "./[slug]/ClientShellFallback";

/** An account's own address, whose page's shape can be drawn before it is opened. */
const IN_AN_ACCOUNT = /^\/c\/[^/]+(\/|$)/;

/**
 * THE CONSOLE, OPENING: its frame in grey, over the whole window, from the press until the real
 * one stands in the same places. Shown by every page that leads to the console (`/c`, the sign-in
 * form, the return from Google), so the way in has one look and not one for each step.
 *
 * `at` is the page being opened; an address without an account ("/c") is drawn as the dashboard.
 */
export function ConsoleOpening({ at, over = false }: { at?: string | null; over?: boolean }) {
  const page = (at ?? "").split(/[?#]/)[0] ?? "";
  const path = IN_AN_ACCOUNT.test(page) ? page : "/c/-";
  const frame = (
    <div data-app-shell inert={over} className="fixed inset-0 z-modal flex flex-col overflow-hidden bg-app font-sans">
      <LookMarker />
      <ClientShellFallback slug={path.split("/")[2] ?? "-"} at={path} />
    </div>
  );
  if (!over) return frame;
  // Over a page that has its own `<main>` and heading: the frame is only seen, and the words are
  // said beside it.
  return (
    <>
      <span role="status" className="sr-only">
        Opening your dashboard…
      </span>
      {frame}
    </>
  );
}
