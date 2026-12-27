/**
 * THE TABS OVER A SCREEN: the screens that share its menu entry (`clientNavigation`), and the parts a
 * screen itself is divided into, as one row. A tab is a link, because each is an address of its own.
 *
 * Billing and Knowledge draw the row themselves (`Tabs` with `links`), so that a half-written answer is
 * asked about before another part of the same screen takes its place.
 */
import type { NavGroup } from "./clientNav";
import { lookup } from "./lookup";
import { currentNavItem } from "./nav";
import { say } from "@/lib/words/say";

export interface PlaceTab {
  href: string;
  label: string;
}

/** What a group's first screen is called among its tabs, where the entry already has its name. */
const FIRST_TAB: Readonly<Record<string, string>> = {
  get knowledge() { return say("What they know"); },
  get inbound() { return say("Lines"); },
  get calls() { return say("All calls"); },
  get leads() { return say("People"); },
  get performance() { return say("Results"); },
  get billing() { return say("Overview"); },
};

/** The other parts of a screen that has parts, by its own `?tab=`. */
const OWN_PARTS: Readonly<Record<string, readonly { tab: string; label: string }[]>> = {
  knowledge: [
    { tab: "questions", get label() { return say("Questions"); } },
    { tab: "training", get label() { return say("Training"); } },
  ],
  billing: [
    { tab: "transactions", get label() { return say("Payments"); } },
    { tab: "statements", get label() { return say("Statements"); } },
  ],
};

/** Where the neighbours stand among the first screen's own parts (0 is its first). */
const NEIGHBOURS_AT: Readonly<Record<string, number>> = { knowledge: 2, billing: 3 };

/** A screen opened from a button of its place rather than from a tab. */
const BY_BUTTON: ReadonlySet<string> = new Set(["make-a-call"]);

const segment = (href: string) => href.split("/").pop() ?? "";

export interface PlaceOnScreen {
  /** The menu's word, which heads the screen. */
  heading: string;
  /** The address of the entry itself. */
  home: string;
  /** Null on a page under a tab (one call), on a screen a button opens and on a page of Settings. */
  tabs: PlaceTab[] | null;
  /** The tab's address without its `?tab=`. */
  current: string;
  /** The first screen draws the row itself. */
  ownRow: boolean;
}

/** The place `pathname` is in, or null where its entry has one screen. `groups` in the account's words. */
export function placeOnScreen(groups: NavGroup[], pathname: string): PlaceOnScreen | null {
  const path = pathname.replace(/\/$/, "");
  const item = currentNavItem(groups.flatMap((group) => group.items), path);
  const group = item && groups.find((each) => each.items.includes(item));
  const first = group?.items[0];
  if (!item || !group || group.heading === null || !first || group.items.length < 2) return null;
  const name = segment(first.href);
  const place = { heading: group.heading, home: first.href, current: item.href, ownRow: false };
  if (name === "settings" || BY_BUTTON.has(segment(item.href)) || path !== item.href) return { ...place, tabs: null };
  const parts = (lookup(OWN_PARTS, name) ?? []).map((part) => ({ href: `${first.href}?tab=${part.tab}`, label: part.label }));
  const neighbours = placeLinks(groups, first.href);
  const own = [{ href: first.href, label: lookup(FIRST_TAB, name) ?? first.label }, ...parts];
  const at = lookup(NEIGHBOURS_AT, name) ?? 1;
  return {
    ...place,
    ownRow: parts.length > 0 && item === first,
    tabs: [...own.slice(0, at), ...neighbours, ...own.slice(at)],
  };
}

/** The screens beside a place's first one, for the row that screen draws itself. */
export function placeLinks(groups: NavGroup[], home: string): PlaceTab[] {
  const group = groups.find((each) => each.items[0]?.href === home);
  return (group?.items.slice(1) ?? [])
    .filter((item) => !BY_BUTTON.has(segment(item.href)))
    .map((item) => ({ href: item.href, label: item.label }));
}
