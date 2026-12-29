/**
 * THE CLIENT CONSOLE'S NAVIGATION — the one list of what a client can reach and what it
 * is CALLED, and the source of truth for both readers of that fact.
 *
 * It lived inside `app/c/[slug]/layout.tsx` until the copilot needed it. The layout is
 * still the only thing that RENDERS it — the sidebar and the page title read it through
 * `currentNavItem`, exactly as before — but it is no longer the only thing that has to
 * agree with it: `apps/api/copilot/screens.py` carries the same screens so the assistant
 * can tell a client where a thing lives, and `apps/api/copilot/screens_test.py` parses
 * THIS file and fails when the two disagree.
 *
 * So this module is a parse target as well as a value, and that is why it is a small file
 * of plain literals rather than a section of a 500-line shell. Two properties that test
 * depends on, both cheap to keep:
 *
 *  - one entry per line, in the form `{ href: `/c/${slug}/x`, label: "Y", icon: Z },`
 *  - one `heading:` per group, `null` for a group whose screens are sidebar entries themselves.
 *
 * A screen added, renamed or removed here and not in `screens.py` turns that test red —
 * which is the whole point: the defect that produced it was an assistant telling a client,
 * on the billing screen, that there was no billing screen.
 */

import type { ComponentType } from "react";

import {
  BadgeCheck,
  BarChart3,
  BellRing,
  Blocks,
  BookLock,
  BookOpen,
  Bot,
  BrainCircuit,
  CalendarCheck,
  CalendarClock,
  CaseSensitive,
  ClipboardList,
  DoorOpen,
  FileSignature,
  GitMerge,
  Hash,
  LayoutDashboard,
  LifeBuoy,
  Logs,
  Megaphone,
  MessageSquare,
  PhoneIncoming,
  PhoneOff,
  PhoneOutgoing,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Speech,
  Store,
  Target,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
  Workflow,
} from "lucide-react";

import { PipIcon } from "@/components/illustration/pip";
import type { OwnWords } from "@/lib/ownWords";
import { sayGiven } from "@/lib/words/say";

export interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /**
   * A count the sidebar renders beside the label, or `undefined` for no badge.
   *
   * `navigation()` is a pure function of the slug and cannot read a query, so a badge is
   * INJECTED by the component that has the data — see `Sidebar`. That keeps the nav
   * structure a value the a11y sweep and `currentNavItem` can walk without a provider.
   *
   * `undefined` and never `?? 0`, for the bell's reason in `TopHeader`: a coalesce makes
   * a failed read indistinguishable from an all-clear, which is the "nobody is waiting"
   * claim §52 exists to stop the shell making.
   */
  badge?: number;
  /**
   * How urgent the count is: `stop` (red) for something that blocks the account, as an
   * unsigned agreement does; `warn` (amber) for work waiting on a person. Red on every
   * badge would make a routine queue read like a blocked account.
   */
  badgeTone?: "warn" | "stop";
}

export interface NavGroup {
  /** The sidebar entry the group's screens sit under. Null for screens that are entries themselves. */
  heading: string | null;
  /** The menu draws a line over the group. */
  divider?: boolean;
  /** Not in the full menu: Pip, who answers questions about every screen and opens from the bar. */
  footer?: boolean;
  items: NavItem[];
}

/**
 * THE CONSOLE'S SCREENS, BY THE MENU ENTRY THEY SIT UNDER (founder, 26 Dec 2026: the 34 entries were
 * "too much for an average user"). A group with a `heading` is ONE entry of the sidebar: it opens the
 * group's first screen, and the others are tabs beside it (`lib/placeTabs.ts`), rows on the Settings
 * page, or a button on it (Make a call). A screen in a group without one is an entry of its own.
 *
 * Every screen keeps its own address, so a link in an email, a bookmark and Pip still land on it.
 */
export function clientNavigation(slug: string): NavGroup[] {
  return inAccountLanguage([
    {
      heading: null,
      items: [
        { href: `/c/${slug}`, label: "Dashboard", icon: LayoutDashboard },
        // Directly under Dashboard because it is the daily triage queue, the one list with a
        // time cost attached to ignoring it; the header bell promotes the same queue.
        { href: `/c/${slug}/attention`, label: "Needs attention", icon: Target },
      ],
    },
    {
      heading: null,
      divider: true,
      items: [
        { href: `/c/${slug}/agents`, label: "Agents", icon: Bot },
      ],
    },
    {
      heading: "Knowledge",
      items: [
        { href: `/c/${slug}/knowledge`, label: "Knowledge", icon: BookOpen },
        // The business's own facts, which every agent answers with (D-695). What the agents know
        // starts from them, and Settings has a row for them too.
        { href: `/c/${slug}/settings/business`, label: "Business details", icon: Store },
      ],
    },
    {
      heading: null,
      items: [
        { href: `/c/${slug}/campaigns`, label: "Campaigns", icon: Megaphone },
      ],
    },
    {
      // "Inbound" stays the word (founder, 16 Nov and 28 Nov 2026).
      heading: "Inbound",
      items: [
        // D-997: what each of the business's numbers says when called, in one agent's voice.
        { href: `/c/${slug}/inbound`, label: "Inbound", icon: PhoneIncoming },
        // WHYB Voice's numbers and the client's existing one forwarded to them, as two
        // sections of one screen. The path keeps its old segment so existing links land.
        { href: `/c/${slug}/phone-number`, label: "Phone numbers", icon: Hash },
        // What happens to callers if an agent cannot take calls (D-701).
        { href: `/c/${slug}/settings/line-protection`, label: "If a line fails", icon: LifeBuoy },
      ],
    },
    {
      // D-1332: who is coming and when. In the menu of a business that takes bookings, under its own
      // word for them (`withBookings`, `inAccountWords`).
      heading: null,
      divider: true,
      items: [
        { href: `/c/${slug}/appointments`, label: "Bookings", icon: CalendarCheck },
      ],
    },
    {
      heading: "Calls",
      divider: true,
      items: [
        { href: `/c/${slug}/calls`, label: "Calls", icon: Logs },
        { href: `/c/${slug}/callbacks`, label: "Call-backs", icon: CalendarClock },
        // One person, one call, now or at a time (founder, 5 Nov 2026): the one-person
        // counterpart of Campaigns. "Make a call" over "Dialer", a campaign word in this trade.
        { href: `/c/${slug}/make-a-call`, label: "Make a call", icon: PhoneOutgoing },
      ],
    },
    {
      heading: "People",
      items: [
        { href: `/c/${slug}/leads`, label: "People", icon: Users },
        // D-940: the steps each lead goes through after it arrives or after a call.
        { href: `/c/${slug}/follow-ups`, label: "Follow-ups", icon: Workflow },
        // One screen per client (D-716): how new leads are called, the after-hours queue
        // and the sources they come from.
        { href: `/c/${slug}/lead-sources`, label: "Sources and hours", icon: GitMerge },
        // What every call writes down for a lead (founder decision 15).
        { href: `/c/${slug}/settings/lead-details`, label: "What is noted", icon: ClipboardList },
      ],
    },
    {
      heading: "Performance",
      items: [
        { href: `/c/${slug}/performance`, label: "Performance", icon: BarChart3 },
        // D-1044: what would make results better, across the account.
        { href: `/c/${slug}/improve`, label: "Improve", icon: TrendingUp },
        { href: `/c/${slug}/quality`, label: "Practice calls", icon: ShieldCheck },
      ],
    },
    {
      heading: null,
      divider: true,
      items: [
        { href: `/c/${slug}/integrations`, label: "Integrations", icon: Blocks },
      ],
    },
    {
      heading: "Billing",
      items: [
        // ONE hub (D-525); the four old routes redirect into the tab that answers them. It reads
        // on `wallet:read`, which staff hold, so a staff member still sees why dialling stopped;
        // the owner's figures are refused per tab inside the screen.
        { href: `/c/${slug}/billing`, label: "Billing", icon: Wallet },
        // What WHYB Voice absorbs until a ceiling, as against what the client is billed for.
        { href: `/c/${slug}/ai-assist`, label: "AI usage", icon: Sparkles },
      ],
    },
    {
      // Set once, or a duty to look up: a row each on the Settings page, in this order.
      heading: "Settings",
      items: [
        { href: `/c/${slug}/settings`, label: "Settings", icon: Settings },
        // What the business calls its people, its bookings and their stages (D-1334).
        { href: `/c/${slug}/settings/your-words`, label: "Your words", icon: CaseSensitive },
        { href: `/c/${slug}/settings/team`, label: "Team", icon: UserCog },
        // What we send the OWNER.
        { href: `/c/${slug}/settings/alerts`, label: "Alerts", icon: BellRing },
        // The AI and recording notices every call opens with, one switch each for the whole
        // account (D-1021).
        { href: `/c/${slug}/settings/call-notices`, label: "Call notices", icon: Speech },
        // An ACCOUNT-wide default that happens to be about agents; one agent can still be put
        // on its own model, and that control is on the agent.
        { href: `/c/${slug}/settings/models`, label: "AI model", icon: BrainCircuit },
        { href: `/c/${slug}/do-not-call`, label: "Do not call", icon: PhoneOff },
        { href: `/c/${slug}/messaging-consent`, label: "Messaging consent", icon: MessageSquare },
        // Until the owner has accepted, `agreements_blocker` refuses every dial and every publish,
        // so the menu's Settings entry carries their count.
        { href: `/c/${slug}/agreements`, label: "Agreements", icon: FileSignature },
        // The other door: the identity check that legally gates outbound dialling (D-692)
        // and (D-875) what we hold; `/verification` redirects here.
        { href: `/c/${slug}/verify-business`, label: "Verify your business", icon: BadgeCheck },
        { href: `/c/${slug}/data-rights`, label: "Data requests", icon: ScrollText },
        { href: `/c/${slug}/caller-notice`, label: "Privacy notice", icon: BookLock },
        // D-943: what to do, in order, if customers' data leaks.
        { href: `/c/${slug}/breach-playbook`, label: "If data leaks", icon: ShieldAlert },
        { href: `/c/${slug}/settings/close-account`, label: "Close this account", icon: DoorOpen },
      ],
    },
    {
      heading: null,
      footer: true,
      items: [
        // Opened from Ask Pip in the bar over every screen, and an entry only in the trial's short menu.
        { href: `/c/${slug}/assistant`, label: "Pip", icon: PipIcon },
      ],
    },
  ]);
}

/** The list above in the language the account reads. The words above stay English, for the test that
 *  parses them and for Pip. */
function inAccountLanguage(groups: NavGroup[]): NavGroup[] {
  return groups.map((group) => ({
    ...group,
    heading: group.heading && sayGiven(group.heading),
    items: group.items.map((item) => ({ ...item, label: sayGiven(item.label) })),
  }));
}

/** One entry of the sidebar: where it opens, and every address it is the menu's word for. */
export interface NavEntry extends NavItem {
  /** Begins a part of the menu, with a line over it. */
  divider: boolean;
  screens: NavItem[];
}

/** The sidebar's entries, top to bottom. Pip is not one: Ask Pip is in the bar over every screen. */
export function sidebarEntries(groups: NavGroup[]): NavEntry[] {
  return groups.flatMap((group): NavEntry[] => {
    if (group.footer) return [];
    const [first] = group.items;
    if (group.heading !== null && first)
      return [{ ...first, label: group.heading, divider: group.divider === true, screens: group.items }];
    return group.items.map((item, at) => ({ ...item, divider: group.divider === true && at === 0, screens: [item] }));
  });
}

/**
 * THE SHORT TRIAL SIDEBAR (founder, 28 Nov 2026): what a trial owner needs before their first
 * test call, in this order. Paths under `/c/<slug>`; `""` is the dashboard. The last one sits
 * under a hairline, apart from the daily ones.
 *
 * A FILTER over `clientNavigation()` rather than a second list, so this file stays the one
 * literal `screens_test.py` parses and Pip can still name every screen.
 */
export const TRIAL_NAV_PATHS = ["", "/agents", "/make-a-call", "/calls", "/assistant", "/billing"] as const;

/** What the trial sidebar calls the agents entry: a new owner has one agent, not a roster. */
export const TRIAL_AGENTS_LABEL = "Your agent";

/**
 * The trial sidebar's entries, in `TRIAL_NAV_PATHS` order, taken from `groups` so account
 * words and badges carry over. A path the navigation does not have is skipped, never made up.
 */
export function trialNavigation(groups: NavGroup[], slug: string): NavItem[] {
  const byHref = new Map(groups.flatMap((group) => group.items).map((item) => [item.href, item]));
  return TRIAL_NAV_PATHS.flatMap((path) => {
    const item = byHref.get(`/c/${slug}${path}`);
    if (!item) return [];
    return [path === "/agents" ? { ...item, label: sayGiven(TRIAL_AGENTS_LABEL) } : item];
  });
}

/**
 * Does this account get the short sidebar? Only on a trial with no test minute used yet, and
 * only once `GET /v1/trial` has answered: while it loads, or after it fails, the full sidebar
 * shows, because hiding screens on a guess would hide them from an account that needs them.
 */
export function showsTrialNav(trial: { on_trial: boolean; minutes_used: number } | undefined): boolean {
  return trial !== undefined && trial.on_trial && trial.minutes_used === 0;
}

/**
 * The navigation in this account's words: the list of its people and the page of its bookings under
 * what it calls them (`useOwnWords`), paths kept. Applied by the readers that render a label
 * (`ClientSidebar`, `clientPageTitle`), so the list above stays the one literal `screens_test.py`
 * parses.
 */
export function inAccountWords(groups: NavGroup[], slug: string, own: OwnWords): NavGroup[] {
  const words = new Map([
    [`/c/${slug}/leads`, own.People],
    [bookingsHref(slug), own.Bookings],
  ]);
  return groups.map((group) => {
    const word = words.get(group.items[0]?.href ?? "");
    if (word === undefined) return group;
    const [first, ...others] = group.items;
    return { ...group, heading: group.heading === null ? null : word, items: [{ ...first!, label: word }, ...others] };
  });
}

const bookingsHref = (slug: string) => `/c/${slug}/appointments`;

/**
 * The menu with the bookings page or without it. With it, the page leads the part Calls would begin,
 * so the line over Calls moves up to it; without it, the menu is as it was before there was such a page.
 */
export function withBookings(groups: NavGroup[], slug: string, shown: boolean): NavGroup[] {
  const at = groups.findIndex((group) => group.items[0]?.href === bookingsHref(slug));
  if (!shown) return groups.filter((_, index) => index !== at);
  return groups.map((group, index) => (index === at + 1 ? { ...group, divider: false } : group));
}
