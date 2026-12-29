/**
 * The client shell's page title: the sidebar's own label for the screen, or — for a screen
 * the sidebar does not list — its own name. Without the second, every unlisted screen matched
 * the Dashboard entry (`/c/<slug>` is a prefix of every path) and the Go live guide was
 * headed "Dashboard" (e2e audit OB-9).
 */

import type { LeadNouns } from "./businessCapabilities";
import { clientNavigation, inAccountWords } from "./clientNav";
import { lookup } from "./lookup";
import { currentNavItem } from "./nav";
import { placeOnScreen } from "./placeTabs";
import { say } from "@/lib/words/say";

/** Screens reached from a flow rather than the sidebar, by the path segment after the slug. */
const UNLISTED: Readonly<Record<string, string>> = {
  get "go-live"() { return say("Go live"); },
  // The Help menu's pages (W12.3): reached from the header, not the sidebar.
  get help() { return say("How WHYB Voice works"); },
  // Opened from the person's name at the foot of the sidebar.
  get account() { return say("Your account"); },
};

/**
 * The heading over a page: the menu's word for it, so a tab of Calls is headed "Calls". A row of Settings
 * and a page behind a button keep their own names. The browser's own tab keeps `clientPageTitle`.
 */
export function clientPageHeading(slug: string, pathname: string, nouns?: LeadNouns, bookings?: string): string {
  const groups = clientNavigation(slug);
  const place = placeOnScreen(nouns ? inAccountWords(groups, slug, nouns) : groups, pathname);
  return place?.tabs ? place.heading : clientPageTitle(slug, pathname, nouns, bookings);
}

/** `nouns` names the leads screens in the account's words (`useLeadNouns`) and `bookings` the page of
 *  bookings (`useOwnWords`); omitted: "Leads" and "Bookings". */
export function clientPageTitle(slug: string, pathname: string, nouns?: LeadNouns, bookings?: string): string {
  const segment = pathname.slice(`/c/${slug}/`.length).split("/")[0] ?? "";
  const unlisted = pathname.startsWith(`/c/${slug}/`) ? lookup(UNLISTED, segment) : undefined;
  if (unlisted !== undefined) return unlisted;
  const groups = clientNavigation(slug);
  const items = (nouns ? inAccountWords(groups, slug, nouns, bookings) : groups).flatMap((group) => group.items);
  const item = currentNavItem(items, pathname);
  // Every path starts with the dashboard's, so an address no screen has would be called by its name.
  if (item?.href === `/c/${slug}` && pathname.startsWith(`/c/${slug}/`)) return say("Page not found");
  return item?.label ?? say("Dashboard");
}
