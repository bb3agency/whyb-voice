import type { ComponentType } from "react";

import { PipIcon } from "@/components/illustration/pip";
import { currentNavItem } from "@/lib/nav";
import type { Place } from "@/lib/places";
import {
  AudioLines,
  Building2,
  ClipboardCheck,
  Headphones,
  MessageCircle,
  Settings,
  SlidersHorizontal,
  UserPlus,
  Wallet,
} from "lucide-react";

import type { AdminAccess } from "./access";

/**
 * The admin console's screens: the sidebar and the row of tabs under a page's name render them, the
 * page's name is derived from them, and the command palette offers them. It lives outside
 * `layout.tsx` because a route file may export only Next's own conventions (D-196).
 */

type Icon = ComponentType<{ className?: string }>;

export interface NavItem {
  href: string;
  /** The screen's own name: the palette's, the browser tab's and Pip's. */
  label: string;
  /** Its shorter name in the row of tabs, where the entry over it says the rest. */
  tab?: string;
  /** Opened from a button of its entry's first screen rather than from a tab. */
  byButton?: true;
  /** The tile beside its name, where the entry's own does not say what it is. */
  icon?: Icon;
  /**
   * The permission the screen behind this entry actually needs — the one its own routes
   * declare (`openapi_extra=permission_meta(...)`), not a guess about seniority.
   */
  permission: string;
  /** What the entry lets you do, completing "…so you cannot ___" in the refusal. */
  action: string;
  /**
   * ABSENT for a session that may not use it, rather than shown and dead: the exception to
   * this shell's doctrine, argued at `Sidebar` in `layout.tsx`.
   *
   * It is drawn on `allowed` (the server has SAID yes) rather than on `!refused`, because
   * `refused` is false while the identity read is in flight and after it fails — so
   * keying on it would show this entry to every normal admin for the whole of that
   * window, which is exactly what the flag exists to prevent.
   */
  hideUnlessAllowed?: true;
}

export interface NavGroup {
  /** The sidebar entry. Null for Pip, who opens from the bar over every page and is not one. */
  heading: string | null;
  icon: Icon;
  /** Its colour (`app/places.css`), one for the entry, its tabs and the tile beside the page's name. */
  place: Place;
  /** The menu draws a line over it. */
  divider?: true;
  footer?: true;
  items: NavItem[];
}

/**
 * ONE list, BY THE MENU ENTRY A SCREEN SITS UNDER (founder, 26 Dec 2026: thirty entries were too
 * many). An entry opens its first screen, and the others are tabs beside it, or a button on it (New
 * client). Every screen keeps its own address, so a link in an email or a runbook still lands on it.
 *
 * The health board and the hold queue have a tab rather than being reachable only
 * from a client row, and for the same reason in both cases: the account quietly failing,
 * or held on a gate nobody has looked at, is precisely the one nobody navigates to
 * (`admin/health.py`, `admin/holds.py`). Discovery must not depend on already knowing
 * which client to open.
 *
 * `apps/api/copilot/admin_screens.py` repeats this list for Pip ("under <entry> in the left
 * sidebar"); its test reads this file, so change the two together. It reads one `heading:` for each
 * group and one `href:` and `label:` for each screen, in this order.
 *
 * Each screen carries the PERMISSION it needs, taken from the routes it calls: the directory and
 * the wizard are `admin:tenants` (`admin/routes.py`), the health board and the hold queue are
 * `org:read` (their modules argue why a read of a work list is not the authority to act on it), and
 * Operations is `ops:manage`, which only `superadmin` holds (`core/rbac.py`), so every route that
 * screen calls refuses an `operator`.
 */
export const ADMIN_NAV: NavGroup[] = [
  {
    heading: "Clients",
    icon: Building2,
    place: "green",
    items: [
      {
        href: "/admin",
        label: "Clients",
        tab: "All clients",
        permission: "admin:tenants",
        action: "open the client directory",
      },
      {
        href: "/admin/new",
        label: "New client",
        icon: UserPlus,
        byButton: true,
        permission: "admin:tenants",
        action: "create clients",
      },
      {
        href: "/admin/health",
        label: "Client health",
        tab: "Health",
        permission: "org:read",
        action: "open the client health board",
      },
    ],
  },
  {
    // The queues where a client waits on us.
    heading: "To review",
    icon: ClipboardCheck,
    place: "rose",
    items: [
      {
        href: "/admin/kyc-reviews",
        label: "Identity reviews",
        tab: "Identity",
        permission: "admin:tenants",
        action: "open the identity review queue",
      },
      {
        href: "/admin/holds",
        label: "Held accounts",
        tab: "Held",
        permission: "org:read",
        action: "open the hold queue",
      },
      {
        // D-1225: every "Ask us" pressed in the client console, answered with a yes or a no.
        href: "/admin/client-requests",
        label: "Client requests",
        tab: "Requests",
        permission: "admin:tenants",
        action: "answer what clients ask for",
      },
      {
        // Complaints the phone company forwarded about a client's calls (TRAI's UCC process):
        // proof is due within seven days.
        href: "/admin/call-complaints",
        label: "Call complaints",
        tab: "Complaints",
        permission: "admin:tenants",
        action: "answer call complaints",
      },
      {
        // D-1117: every client on the way to its new number, and the one next action for each.
        href: "/admin/new-numbers",
        label: "New numbers",
        permission: "admin:tenants",
        action: "open the clients getting a new number",
      },
      {
        // D-941 amended: the numbers clients authorised us to register with the telephone
        // company, and whether we have. `org:read` is what the board's GET carries
        // (`compliance/a2p_filing_routes.py`); marking filed asks `admin:tenants` on the page.
        href: "/admin/calling-numbers",
        label: "Calling numbers",
        tab: "Numbers to file",
        permission: "org:read",
        action: "open the calling numbers to file",
      },
    ],
  },
  {
    heading: "Money",
    icon: Wallet,
    place: "festival",
    items: [
      {
        // D-699: Razorpay set-up, disputes, reconciliation and recent payments. Refunds stay
        // on each client's credits page.
        href: "/admin/payments",
        label: "Payments",
        permission: "org:read",
        action: "see payments",
      },
      {
        // The money twin of the health board: one answers "which client is broken", this answers
        // "which client is costing us money".
        // `billing:read` is what `GET /v1/admin/spend` requires — the same permission the
        // per-client margin card needs — so an admin role without it meets a sentence
        // here rather than a 403 on the page.
        href: "/admin/spend",
        label: "Money board",
        permission: "billing:read",
        action: "open the fleet money board",
      },
      {
        // What a minute really cost us, by week and month, and what moved it (D-1325).
        href: "/admin/spend/cost-per-minute",
        label: "Cost per minute",
        permission: "billing:read",
        action: "see what a minute costs us",
      },
      {
        // What is left at every outside service, and who is warned (D-1169). `org:read`, so
        // every admin may open it: the figures are `ops:manage`, but each admin sets their own warnings here.
        href: "/admin/balances",
        label: "Balances",
        permission: "org:read",
        action: "see what is left at each service",
      },
    ],
  },
  {
    heading: "Operations",
    icon: SlidersHorizontal,
    place: "garden",
    divider: true,
    items: [
      {
        href: "/admin/ops",
        label: "Operations",
        tab: "Now",
        permission: "ops:manage",
        action: "open the operations console",
      },
      {
        // The alert board (D-591): only the loudest alarms are emailed and every other one is here
        // and nowhere else, so it is a tab of its own and not a panel on Operations.
        //
        // `ops:manage` is the permission the route carries (`apps/api/ops/routes.py`).
        href: "/admin/ops/alerts",
        label: "Alerts",
        permission: "ops:manage",
        action: "read what the platform has raised alarms about",
      },
      {
        // The auto-healer (D-701): what it repaired, what it is holding, what needs a
        // person, and its kill switches. Next to Alerts because most alarms now open an
        // incident here.
        href: "/admin/ops/healer",
        label: "Auto-healer",
        permission: "ops:manage",
        action: "read and steer the auto-healer",
      },
      {
        // Its own screen: somebody paged about a slow call will not scroll the platform switches
        // to find it.
        href: "/admin/ops/reply-times",
        label: "Response time",
        tab: "Response time",
        permission: "ops:manage",
        action: "read the voice response-time report",
      },
    ],
  },
  {
    heading: "Call quality",
    icon: Headphones,
    place: "evening",
    items: [
      {
        href: "/admin/qa-sampling",
        label: "Call quality checks",
        tab: "Checks",
        permission: "org:read",
        action: "open the call quality checks",
      },
      {
        // D-949: what agents got wrong on real calls, by kind, and marking the platform rule
        // behind one fixed. `ops:manage`, as both routes (`agents/call_mistake_routes.py`).
        href: "/admin/ops/call-mistakes",
        label: "Call mistakes",
        tab: "Mistakes",
        permission: "ops:manage",
        action: "read and mark the call mistakes",
      },
      {
        // D-944: the fleet's weekly reply speed by language, the data a public page would
        // use. Nothing public shows it while `public_quality_page_enabled` is off.
        href: "/admin/ops/reply-speed",
        label: "Reply speed",
        permission: "ops:manage",
        action: "read the reply speed by language",
      },
      {
        // D-937: how Pip's answers went, by area and tool, with answers to review.
        href: "/admin/ops/pip-quality",
        label: "Pip quality",
        permission: "ops:manage",
        action: "read Pip's quality scores",
      },
    ],
  },
  {
    heading: "Voices",
    icon: AudioLines,
    place: "evening",
    items: [
      {
        // Which voices this platform offers (D-588, D-590). Not a panel on Operations: an operator
        // who has just made a voice looks for the place that offers it to clients.
        //
        // `ops:manage` is the permission every route the screen calls carries
        // (`apps/api/ops/hosted_voice_routes.py`, and the refresh in `ops/routes.py`).
        href: "/admin/ops/voices",
        label: "Voices",
        permission: "ops:manage",
        action: "add and manage the voices this platform offers",
      },
      {
        // The blind Cartesia / Sarvam listening test that decides Studio's voice provider
        // (D-946). `ops:manage`, as every route it calls (`ops/voice_comparison_routes.py`).
        href: "/admin/ops/voice-comparison",
        label: "Voice comparison",
        tab: "Comparison",
        permission: "ops:manage",
        action: "run the blind voice comparison",
        hideUnlessAllowed: true,
      },
      {
        // The words and lines agents say, their review, and what the call checks listen for, on
        // one page (D-1137). `ops:manage` is what every route it calls carries
        // (`apps/api/ops/{spoken_style,speak_review,voice_lines,call_words}_routes.py`).
        href: "/admin/ops/how-agents-speak",
        label: "How agents speak",
        permission: "ops:manage",
        action: "change how agents speak",
      },
    ],
  },
  {
    heading: "Messages",
    icon: MessageCircle,
    place: "sea",
    items: [
      {
        // Not a panel on Operations: whoever handles a regulator's complaint follows
        // `runbooks/dnc-complaint.md` and does not scroll a screen of platform switches.
        href: "/admin/ops/dnc",
        label: "Do-not-call list",
        tab: "Do not call",
        permission: "ops:manage",
        action: "change the platform-wide do-not-call list",
      },
      {
        // Clients' own WhatsApp through Meta (D-784): Meta's weekly onboarding limit against our
        // count, WHYB Voice's Meta set-up, webhook health and each client's numbers. Its route
        // (`apps/api/whatsapp/admin_routes.py`) carries `admin:tenants`.
        href: "/admin/ops/whatsapp",
        label: "Clients' WhatsApp",
        permission: "admin:tenants",
        action: "read clients' WhatsApp",
      },
      {
        // The strip above every client console (D-869). `admin:tenants` is what each of its
        // routes carries (`apps/api/announcements/routes.py`): it speaks to clients.
        href: "/admin/announcements",
        label: "Announcements",
        permission: "admin:tenants",
        action: "publish announcements to clients",
      },
    ],
  },
  {
    heading: "Settings",
    icon: Settings,
    place: "green",
    divider: true,
    items: [
      {
        // D-1403: what clients can use, one switch each, and what each starts with. Its read and its
        // switches carry `platform:config`, so it is hidden from whom the configuration is.
        href: "/admin/ops/features",
        label: "Client features",
        permission: "platform:config",
        action: "switch client features on or off",
        hideUnlessAllowed: true,
      },
      {
        // Platform settings, vendor credentials and key management (D-457): apart from Operations,
        // which is the screen for when calls have stopped.
        //
        // `platform:config` is the permission its primary read carries
        // (`GET /v1/ops/config`, `apps/api/ops/config_routes.py`) — NOT `ops:manage`,
        // which is Operations' permission and a different authority. The credential panels on
        // the same screen gate themselves on `platform:secrets`, which is narrower still,
        // so a session holding one and not the other gets the screen and a withheld card.
        //
        // Hidden, not locked, for anyone without the permission. See `hideUnlessAllowed`.
        href: "/admin/ops/config",
        label: "Platform configuration",
        tab: "Configuration",
        permission: "platform:config",
        action: "change platform configuration or save vendor credentials",
        hideUnlessAllowed: true,
      },
      {
        // D-1097: which voice engine runs, and moving every agent to another one or back.
        // `platform:config`, as every route on the surface (`apps/api/ops/engine_switch_routes.py`).
        href: "/admin/ops/engine",
        label: "Switch engine",
        permission: "platform:config",
        action: "switch the voice engine",
      },
      {
        // Not a panel on Operations: an operator about to take the platform down follows
        // `runbooks/maintenance-window.md`, and must find the drain that is counting down.
        //
        // `ops:manage` is the permission every route on the surface carries
        // (`apps/api/ops/maintenance_routes.py`).
        href: "/admin/ops/maintenance",
        label: "Planned maintenance",
        tab: "Maintenance",
        permission: "ops:manage",
        action: "schedule or end a platform maintenance window",
      },
      {
        // `admin:operators` edits the role table, so an admin who could reach it could grant
        // themselves every other permission (`core/rbac.py`). Shown and dead rather than hidden:
        // "open Admin accounts and add her" is a sentence one operator says to another.
        href: "/admin/operators",
        label: "Admin accounts",
        tab: "Admins",
        permission: "admin:operators",
        action: "manage who may use this console",
      },
    ],
  },
  {
    // Opened from Pip's button at the top of every page, whose panel links to it.
    heading: null,
    icon: PipIcon,
    place: "evening",
    footer: true,
    items: [
      {
        href: "/admin/assistant",
        label: "Pip",
        permission: "copilot:admin",
        action: "open Pip's page",
      },
    ],
  },
];

const screens = ADMIN_NAV.flatMap((group) => group.items);

/** The screen this path belongs to: the page's name, the open tab and the lit entry all read it. */
export function currentItem(pathname: string): NavItem | undefined {
  return currentNavItem(screens, pathname);
}

/** Where a page stands in the menu. */
export interface AdminPlace {
  group: NavGroup;
  item: NavItem;
  /** The entry's tabs, or null on a page under a tab, behind a button, or in an entry of one screen. */
  tabs: NavItem[] | null;
}

export function adminPlace(pathname: string): AdminPlace | null {
  const path = pathname.replace(/\/$/, "");
  const item = currentItem(path);
  const group = item && ADMIN_NAV.find((each) => each.items.includes(item));
  if (!item || !group) return null;
  const tabs = group.items.filter((each) => !each.byButton);
  return { group, item, tabs: path === item.href && !item.byButton && tabs.length > 1 ? tabs : null };
}

/** The name over a page: the menu's word on a tab, the screen's own everywhere else. */
export function adminPageHeading(place: AdminPlace | null): string {
  return (place?.tabs && place.group.heading) || (place?.item.label ?? "Clients");
}

export interface MenuEntry {
  group: NavGroup;
  heading: string;
  /** The first screen this account may open. It opens the entry. */
  opens: NavItem;
  /** Null where one opens; else every screen of the entry is refused, and why. */
  refusal: string | null;
}

/**
 * The sidebar's entries for one account. An entry stands closed only when every screen under it is
 * refused, and then says which they are: their tabs cannot be seen from outside. An entry whose every
 * screen is hidden from this account is not there at all.
 */
export function menuEntries(accessTo: (item: NavItem) => AdminAccess): MenuEntry[] {
  return ADMIN_NAV.flatMap((group): MenuEntry[] => {
    if (group.heading === null) return [];
    const seen = group.items.filter((item) => !item.hideUnlessAllowed || accessTo(item).allowed);
    const [first] = seen;
    if (!first) return [];
    const open = seen.find((item) => !accessTo(item).refused);
    return [
      {
        group,
        heading: group.heading,
        opens: open ?? first,
        refusal: open
          ? null
          : `Your admin account does not have permission to open ${listed(seen.map((item) => item.label))}. Ask a super admin.`,
      },
    ];
  });
}

/** "Alerts", "Alerts or Voices", "Alerts, Voices or Payments". */
function listed(names: string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : (names[0] ?? "");
}
