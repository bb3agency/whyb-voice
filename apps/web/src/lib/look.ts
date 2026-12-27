"use client";

import { usePathname } from "next/navigation";

/**
 * WHICH LOOK A ROUTE WEARS (D-1129). The WHYB look is opt-in per route, so screens convert one
 * at a time; a route that is not listed renders exactly as it did before.
 *
 * Every route has been converted, so the root layout writes it on `<html>` once and `look.css` reads it from
 * there; components whose MARKUP differs call `useLook`. On the document itself, never found with
 * `:root:has(...)`: that made the browser work out the style of the whole page again whenever anything
 * anywhere on it came or went, 60 ms on a phone for each letter typed over a list (`tests/look.test.ts`).
 */
export type Look = "whyb";

export type LookRoute = {
  /** `/c/<any>/calls` is written with a `*` for the slug: one `*` stands for one path segment. Covers the pages under it too. */
  path: string;
  /** This page only, not the pages under it. */
  exact?: boolean;
};

/** Screens converted so far. Add a line here when a screen is finished (HOW-TO-CONVERT.md). */
const CONVERTED: readonly LookRoute[] = [
  // Both consoles whole, an address nobody made included: its not-found page stands in the shell.
  { path: "/c" },
  { path: "/admin" },
  { path: "/", exact: true },
  { path: "/pricing" },
  { path: "/roi" },
  { path: "/solutions" },
  { path: "/industries" },
  { path: "/guides" },
  { path: "/integrations" },
  { path: "/why-whyb-voice" },
  { path: "/security" },
  { path: "/resources" },
  { path: "/partners" },
  { path: "/trust" },
  { path: "/at-a-glance" },
  { path: "/developers" },
  { path: "/telugu" },
  { path: "/business-types" },
  { path: "/jobs" },
  { path: "/compare" },
  { path: "/status" },
  { path: "/legal" },
  { path: "/signup" },
  { path: "/auth" },
  { path: "/invite" },
  { path: "/oauth" },
];

/** The kit on one page (`app/look-kit`), which answers 404 outside development. */
const DEVELOPMENT_ONLY: readonly LookRoute[] = process.env.NODE_ENV === "development" ? [{ path: "/look-kit" }] : [];

const segments = (path: string) => path.split("/").filter(Boolean);

// Segment by segment, never `includes()`: an account may be called what a screen is called.
function covers(route: LookRoute, path: string[]): boolean {
  const want = segments(route.path);
  if (route.exact ? want.length !== path.length : want.length > path.length) return false;
  return want.every((part, i) => part === "*" || part === path[i]);
}

/** Exported for tests: the rule, against any list. */
export function lookIn(routes: readonly LookRoute[], pathname: string | null | undefined): Look | undefined {
  const path = segments(pathname ?? "");
  return routes.some((route) => covers(route, path)) ? "whyb" : undefined;
}

export function lookFor(pathname: string | null | undefined): Look | undefined {
  return lookIn([...CONVERTED, ...DEVELOPMENT_ONLY], pathname);
}

export function useLook(): Look | undefined {
  return lookFor(usePathname());
}
