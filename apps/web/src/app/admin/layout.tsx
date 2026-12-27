"use client";

import { usePathname } from "next/navigation";
import { useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Lock, PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { adminAccess, useAdminMe } from "@/app/admin/access";
import { adminPageHeading, adminPlace, currentItem, menuEntries, type MenuEntry } from "@/app/admin/adminNav";
import { AdminPlaceTabs } from "@/app/admin/AdminPlaceTabs";
import { AdminShellFallback, MENU_PART } from "@/app/admin/AdminShellFallback";
import { AdminTopHeader } from "@/app/admin/AdminTopHeader";
import { useMenuCounts } from "@/app/admin/menuCounts";
import { Providers } from "@/app/providers";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ToastProvider } from "@/components/arc/toast";
import { Tooltip } from "@/components/arc/tooltip";
import { AuthPageFrame } from "@/components/authPage";
import { NavDrawer } from "@/components/navDrawer";
import {
  SIDEBAR_FOOTER_CLASS,
  SIDEBAR_ROW_CLASS,
  SidebarBrand,
  SidebarLabel,
  sidebarFadeClass,
  sidebarNavClass,
  sidebarPanelClass,
  useCurrentRowInView,
  useSidebarCollapse,
} from "@/components/sidebarCollapse";
import { FrameGuard } from "@/components/frameGuard";
import { AheadLink } from "@/components/console/aheadLink";
import { PageTopFrame } from "@/components/console/pageTop";
import { PlaceIcon } from "@/components/console/placeMark";
import { LookMarker } from "@/components/lookMarker";
import { OfflineBanner } from "@/components/offline";
import {
  Card,
  MAIN_CONTENT_ID,
  NoticeBox,
  PRIMARY_BUTTON,
  SHELL_MAIN_CLASS,
  SHELL_RAIL_CLASS,
  SkipLink,
} from "@/components/ui";
import { LeaveGuard } from "@/components/leaveGuard";
import { Why } from "@/components/why";
import { MainFocus } from "@/lib/mainFocus";
import { ApiProblem } from "@/lib/api/client";
import { useLook } from "@/lib/look";
import { useTabTitle } from "@/lib/tabTitle";
import { AdminIdleTimeoutModal } from "@/components/authn/adminIdleTimeoutModal";
import { StepUpPrompt } from "@/components/authn/stepUpPrompt";
import { BalancesStrip } from "@/components/admin/balances";
import { HaltStrip } from "@/components/admin/haltStrip";
import { ShellNotices } from "@/components/shellNotices";
import { AdminLiveUpdates } from "@/components/admin/adminLiveUpdates";
import { OperatorsWay } from "@/components/admin/operatorsWay";
import { ViewAsGrantsOwner } from "@/components/admin/viewAsGrantsOwner";
import { adminAuthn, ADMIN_SIGN_IN_PATH } from "@/lib/authn/adminAuthn";
import { isSessionGone } from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";
import {
  AdminSessionGate,
  AdminSessionProvider,
  useAdminSession,
  useAdminSessionRow,
} from "@/lib/authn/adminSession";

/**
 * Admin realm shell — `admin.whybvoice.com`.
 *
 * A SEPARATE route group from `/c/[slug]` on purpose (TRD §11): different realm,
 * different `__Host-` session cookie, different navigation. ("Different Clerk
 * application" until D-177; the boundary is ours to keep now.) Nothing here imports the client
 * realm's session helpers — no `ClientRealmProvider`, no `useClientRealm`, no
 * `devSession` — so an admin token and a client token cannot be confused by a shared
 * code path. The one thing the two shells share is the design language, which is in
 * `globals.css` and `components/ui.tsx` and carries no session at all.
 *
 * It is built to feel like the client shell's SIBLING rather than its copy: the same short
 * sidebar and the same bar over it (`AdminTopHeader`). What is deliberately different is a safety
 * property rather than a decoration: an operator with cross-client reach must never be one glance
 * away from believing they are inside a client's own dashboard, the same instinct behind D-22's
 * impersonation banner. The bar says "WHYB Voice admin, Operator console" where a client's says the
 * business, and the operator's mark at its end is dark where a client's is green
 * (`ADMIN_REALM_MARK`), which is seen before any word is read and is there on a phone too.
 *
 * The previous shell was `min-h-full` inside a `body` that `globals.css` gives
 * `overflow: hidden` — so a long admin table could not be scrolled to the bottom at all.
 * The `fixed inset-0` shell the client realm already uses is what makes the main panel
 * own its own scrolling, which is why the migration is a fix and not only a repaint.
 */

/**
 * An entry this session cannot use is SHOWN AND DEAD, never hidden — and the choice is
 * the console's existing doctrine rather than a preference.
 *
 * The client realm never hides a control the session may not use: `useWriteAccess` +
 * `RestrictionNote` disable it and print why (`lib/api/hooks.ts`), and `/c/[slug]/usage`
 * — a whole SCREEN a `staff` member may not read — keeps its nav entry and answers with a
 * sentence rather than vanishing from the sidebar. Three things make that the right
 * default here too:
 *
 * 1. **A console whose shape depends on the viewer cannot be talked about.** "Open
 *    Operations and halt outbound" is a sentence one operator says to another during an
 *    incident; an entry that is simply absent reads as a broken build, and the next move
 *    is a support ticket about missing navigation rather than a message to a superadmin.
 * 2. **Hiding buys no security.** The API is the enforcement (`requires()` on every
 *    route), the role table is in the repo, and the permission name is the most useful
 *    part of the refusal — it is what the operator has to ask for.
 * 3. **It is one mechanism, not two.** The controls INSIDE these screens are disabled
 *    with their reason; a nav that hid instead would mean the console answered the same
 *    question two different ways depending on where you asked it.
 *
 * An entry holds several screens, so it stands closed only when every one of them is refused, and its
 * reason then names them (`menuEntries`). While one is open the entry leads to the first that is, and
 * the refused ones are closed among its tabs (`AdminPlaceTabs`).
 *
 * The one case that must not be treated as a refusal is not knowing: see `adminAccess`,
 * where navigation deliberately fails OPEN.
 *
 * ## The exception
 *
 * `hideUnlessAllowed` makes a screen ABSENT rather than dead: Platform configuration ("only super
 * admin has access to ops config panel", the founder) and Voice comparison. The first reason above
 * does not hold for them: the tier boundary puts them with one account by product decision, so no
 * operator will be told to open one and none of them has anybody to ask. Hiding still buys no
 * security and is not claimed to: the API refuses every route on the screen.
 *
 * WHICH SIDE OF THE UNKNOWN IT FALLS ON IS THE OPPOSITE, AND HAS TO BE. Everything else stays a live
 * link while the identity read is in flight or after it failed, so an unreadable identity cannot lock
 * an operator out of the console (BACKEND-PATTERNS §6). `refused` is false in both of those states, so
 * a hidden screen keyed on `!refused` would show to every normal admin for the whole in-flight window
 * and permanently after a failed read. It renders on `allowed`: absent until the server has said yes.
 */
function Sidebar({
  isMobileOpen,
  onClose,
}: {
  isMobileOpen: boolean;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const { isCollapsed, toggle } = useSidebarCollapse();
  // ONE identity read for the whole nav — `adminAccess` is a pure verdict on it, so the
  // number of entries can change without breaking the rules of hooks.
  const me = useAdminMe();
  // The SAME screen the page's name comes from: two computations cannot disagree if there is only one.
  const current = currentItem(pathname);
  const counts = useMenuCounts();
  const navId = useId();
  const navRef = useRef<HTMLElement>(null);
  useCurrentRowInView(navRef, current?.href);

  const renderEntry = ({ group, heading, opens, refusal }: MenuEntry) => {
    const { icon } = group;
    const active = current !== undefined && group.items.includes(current);
    // An entry is open on every one of its screens, and "this page" only on the one it leads to.
    const here = opens === current ? "page" : active ? "true" : undefined;
    const row = active
      ? "bg-(--place-tint) font-semibold text-ink"
      : refusal
        ? "text-ink-faint hover:bg-ink/[0.04]"
        : "text-ink-muted hover:bg-ink/[0.04] hover:text-ink";

    if (refusal) {
      const reasonId = `${navId}-why-${opens.href}`;
      return (
        // The sentence is not under the row, where several would make the menu a wall of text. It
        // comes on hover, focus and a tap, and describes the button to a screen reader whether or
        // not it is on screen.
        <>
          <Tooltip content={isCollapsed ? `${heading}. ${refusal}` : refusal} side="right" at="once" opensOnPress>
            <button
              type="button"
              aria-disabled="true"
              aria-current={here}
              aria-describedby={reasonId}
              data-place={group.place}
              className={`${SIDEBAR_ROW_CLASS} w-full cursor-default ${row}`}
            >
              <PlaceIcon icon={icon} active={active} quiet />
              <SidebarLabel isCollapsed={isCollapsed}>{heading}</SidebarLabel>
              <Lock aria-hidden className={`-mx-2 h-3.5 w-3.5 shrink-0 ${sidebarFadeClass(isCollapsed)}`} />
            </button>
          </Tooltip>
          <span hidden id={reasonId}>
            {refusal}
          </span>
        </>
      );
    }

    const known = group.items.flatMap((item) => counts[item.href] ?? []);
    const waiting = known.reduce((sum, each) => sum + each, 0);
    return (
      <Tooltip content={heading} side="right" at="once" off={!isCollapsed}>
        <AheadLink
          href={opens.href}
          onClick={onClose}
          aria-current={here}
          data-place={group.place}
          // Geometry (padding, the 44px finger target, the clip that keeps a collapsing row
          // from pushing its icon off centre) is `SIDEBAR_ROW_CLASS`, shared with the client
          // shell so the two consoles' rows cannot drift apart or animate differently.
          className={`${SIDEBAR_ROW_CLASS} transition-colors ${row}`}
        >
          <span className="relative flex shrink-0">
            <PlaceIcon icon={icon} active={active} />
            {/* The closed rail fades the count out with the label, so the icon keeps a dot. */}
            {waiting > 0 && (
              <span
                aria-hidden
                className={`absolute -right-1 -top-1 size-2 rounded-full bg-danger ring-2 ring-surface ${isCollapsed ? "opacity-0 lg:opacity-100" : "opacity-0"}`}
              />
            )}
          </span>
          {/* MOUNTED IN BOTH STATES, faded and clipped rather than removed — see
              `components/sidebarCollapse.tsx`. */}
          <SidebarLabel isCollapsed={isCollapsed}>{heading}</SidebarLabel>
          {/* No zero, and nothing while the lists are read: the menu does not claim that nobody waits. */}
          {waiting > 0 && (
            <span
              aria-label={`${waiting} waiting`}
              className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-danger-soft px-1.5 text-meta font-semibold text-danger ${sidebarFadeClass(isCollapsed)}`}
            >
              {waiting > 99 ? "99+" : waiting}
            </span>
          )}
        </AheadLink>
      </Tooltip>
    );
  };

  return (
    <NavDrawer
      isOpen={isMobileOpen}
      onClose={onClose}
      label="Admin navigation"
      // Width, the width TRANSITION, and the rule that the mobile drawer keeps a base
      // width of its own whatever `isCollapsed` holds — all one expression, shared with
      // the client shell. See `components/sidebarCollapse.tsx`.
      className={sidebarPanelClass(isCollapsed)}
    >
      <SidebarBrand onClose={onClose} title="WHYB Voice admin" subtitle="Operator console" />

      <nav ref={navRef} aria-label="Main menu" className={sidebarNavClass}>
        <div>
          {menuEntries((item) => adminAccess(me, item.permission, item.action)).map((entry) => (
            <div key={entry.heading} className={entry.group.divider ? MENU_PART : undefined}>
              {renderEntry(entry)}
            </div>
          ))}
        </div>
      </nav>

      <MenuFoot isCollapsed={isCollapsed} onToggle={toggle} />
    </NavDrawer>
  );
}

/** The foot of the menu holds the one control that is about the menu. Who is signed in, the version and
 *  the way out are in the operator's menu in the bar (`AdminAccountMenu`). */
function MenuFoot({ isCollapsed, onToggle }: { isCollapsed: boolean; onToggle: () => void }) {
  const Icon = isCollapsed ? PanelLeftOpen : PanelLeftClose;
  const label = isCollapsed ? "Open the menu" : "Close the menu";
  return (
    // Below `lg` the panel is a drawer, which has its own way to close.
    <div className={`${SIDEBAR_FOOTER_CLASS} max-lg:hidden`}>
      <Tooltip content={label} side="right" at="once" off={!isCollapsed}>
        <button
          type="button"
          data-sidebar-collapse-toggle
          onClick={onToggle}
          aria-expanded={!isCollapsed}
          className={`${SIDEBAR_ROW_CLASS} mb-0 w-full text-ink-muted transition-colors hover:bg-ink/[0.04] hover:text-ink`}
        >
          <Icon aria-hidden className="size-4 shrink-0" />
          <SidebarLabel isCollapsed={isCollapsed}>{label}</SidebarLabel>
        </button>
      </Tooltip>
    </div>
  );
}

/** `/admin/tenants/<id>/...` -> `<id>`, or null off a client's pages. */
function tenantIdOf(pathname: string): string | null {
  return /^\/admin\/tenants\/([^/]+)/.exec(pathname)?.[1] ?? null;
}

/**
 * The page's own name over it, under the WHYB look. Not on one client's pages: there the client's
 * name is the `h1` and `TenantShell` heads the page under its section menu.
 */
function AdminPageTop({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const oneClient = tenantIdOf(pathname) !== null;
  const on = useLook() !== undefined && !oneClient;
  const place = adminPlace(pathname);
  // `TenantShell` names the tab too, by the client.
  useTabTitle(oneClient ? null : (place?.item.label ?? "Clients"));
  const home = place?.group.items[0];
  return (
    <PageTopFrame
      on={on}
      title={adminPageHeading(place)}
      badge={place ? { place: place.group.place, icon: place.item.icon ?? place.group.icon } : undefined}
      back={place?.item.byButton && home && place.group.heading ? { href: home.href, label: place.group.heading } : undefined}
      tabs={
        place?.tabs ? (
          <FrameGuard part="tabs">
            <AdminPlaceTabs place={place} />
          </FrameGuard>
        ) : null
      }
    >
      {children}
    </PageTopFrame>
  );
}

/**
 * The console, behind the ADMIN realm's own session (D-177).
 *
 * `AdminSessionProvider` runs the restore-on-mount that `lib/authn/adminSession.tsx`
 * describes: one `GET /v1/auth/admin/session` through the `__Host-` cookie the browser
 * cannot read, single-flighted, with a deadline and a generation counter.
 * `AdminSessionGate` then paints nothing but the gate until that answers `ready` — an
 * ALLOWLIST, so a status somebody adds later cannot fall through to the console.
 *
 * Three things this deliberately does NOT do:
 *
 * 1. **It does not share a line of session logic with the client realm.** The import is
 *    `lib/authn/adminSession`, whose twin `clientSession` it never touches — two modules,
 *    two module-scoped `createRealmAuthn` instances, two caches (CLAUDE.md conventions,
 *    TRD §11). That this file reads like `c/[slug]/layout.tsx` is the shape of the rule,
 *    not a shared helper waiting to be extracted: a `realm` parameter on one provider is
 *    one bad conditional away from presenting an admin credential on a client surface.
 * 2. **It does not wrap the sign-in page.** `/auth/admin/**` lives in `app/(auth)/`, off
 *    this layout's filesystem chain, precisely so this gate cannot redirect a signed-out
 *    operator into a page it would itself gate — an infinite redirect. `AdminGuestOnly`
 *    is that page's own inverse guard, with its own `"guest"` audience.
 * 3. **It changes nothing about a local run.** A `dev:admin:<uuid>` bearer is still what
 *    a local box speaks (`core/auth.py`'s two guards), and the restore call answers from
 *    it exactly as it answers from a cookie — the transport sends both.
 *
 * The provider sits OUTSIDE `Providers` on purpose. Everything below it makes
 * authenticated calls the moment it mounts — `useAdminMe` and `useHeldTenants` fire from
 * the shell itself — and a QueryClient mounted above the auth gate would start those
 * queries for someone on their way to the sign-in page.
 */
/**
 * What an operator sees when the API refuses their session for want of a second factor.
 *
 * ## This is an EXPLANATION, never the gate
 *
 * The gate is `apps/api/core/auth.py::_require_second_factor`, which refuses every
 * admin-realm session whose `mfa_verified_at` is NULL. Nothing in this file makes anything
 * safe: a browser that skipped this component would get `second_factor_required` on every
 * single request instead of a sentence, which is precisely the failure this removes.
 * `tests/admin_mfa_test.py` is where the property lives.
 *
 * ## Why it hangs off the identity read rather than off the session row
 *
 * `useAdminMe()` is the first authenticated call this shell makes, on every route, and it
 * goes through the same verifier as everything else — so the answer it gets IS the
 * deployment's real MFA policy. Reading `mfa_complete` off the restored `SessionOut`
 * instead would render this panel from the BROWSER's copy of a fact the server re-decides
 * per request. The refusal that matters is the server's, so that is the one that speaks.
 *
 * ONE CODE, because the server has one condition. `mfa_claim_missing` went with Clerk
 * (D-177): it existed because a custom JWT template could silently drop the `fva` claim
 * and "unknown" had to fail closed, and a NULL column cannot be ambiguous. `mfa_required`
 * became `second_factor_required`, which is the code the auth router already raised for
 * the identical state.
 *
 * It REPLACES the console rather than sitting above it: every panel underneath would
 * otherwise render its own refusal, and a screen that half-works against an API refusing
 * every call is worse than one honest page.
 */
const MFA_PROBLEM_CODES = ["second_factor_required"] as const;

/**
 * The admin realm's idle bound, warned about rather than sprung.
 *
 * `authn/sessions.REALM_TIMEOUTS` ends an idle operator session server-side, and until
 * D-177 the only screen that warned about it was `/auth/admin` — the one page an operator
 * is not on while they work. Mounting it here is the seam that was missing: the warning
 * belongs where the form somebody is halfway through filling in lives.
 *
 * `enabled` off the session row rather than off the gate's status, so it never runs a
 * countdown for a session that does not exist; the bound off the same row, so "Stay
 * signed in" (D-766) moves the warning from 25 minutes to 11 h 55 min.
 */
function AdminIdleWarning() {
  return <AdminIdleTimeoutModal session={useAdminSessionRow()} />;
}

function AdminMfaGate({ children }: { children: React.ReactNode }) {
  const me = useAdminMe();
  const problem = me.error instanceof ApiProblem ? me.error : null;
  const refused =
    problem !== null &&
    (MFA_PROBLEM_CODES as readonly string[]).includes(problem.code);

  if (!refused || problem === null) return <>{children}</>;

  return (
    <AuthPageFrame realmLabel="Operator console" about={false}>
      <h1 className="sr-only">Two-step verification required</h1>
      <Card>
        <div className="space-y-4">
          <NoticeBox tone="stop" title="Two-step verification required">
            <p className="mt-1">{problem.message}</p>
            {problem.remediation && <p className="mt-2">{problem.remediation}</p>}
          </NoticeBox>
          <SignInAgain />
          <Why>
            <p className="text-meta">
              The operator console holds cross-client data and the platform
              controls, so this is required of every admin account. It is not
              something this screen can waive.
            </p>
          </Why>
        </div>
      </Card>
    </AuthPageFrame>
  );
}

/**
 * The way out of the refusal above. It signs this session out first: the sign-in page sends anybody
 * who still holds one straight back here (`AdminGuestOnly`), which is also why there is no second
 * button to sign out with.
 */
function SignInAgain() {
  const leave = () => window.location.assign(ADMIN_SIGN_IN_PATH);
  const signOut = useMutation({
    ...SEND_NOW,
    mutationFn: () => adminAuthn.signOut(),
    onSuccess: leave,
    onError: (error) => {
      if (isSessionGone(error)) leave();
    },
  });
  const feedback = useActionFeedback(signOut, { errorDisplay: "inline" });
  return (
    <div className="space-y-2">
      <ActionButton
        status={feedback.status}
        className={`${PRIMARY_BUTTON} w-full`}
        pendingLabel="Signing out…"
        onClick={() => feedback.run()}
      >
        Sign in again
      </ActionButton>
      {signOut.error != null && !isSessionGone(signOut.error) && (
        <p role="alert" className="text-meta text-danger">
          This session could not be closed. Check your connection and press again.
        </p>
      )}
    </div>
  );
}

/** The frame of the console while the session is checked; every other answer is the gate's own. */
function AdminConsoleGate({ children }: { children: React.ReactNode }) {
  const { status } = useAdminSession();
  if (status === "restoring") return <AdminShellFallback />;
  return <AdminSessionGate landmark>{children}</AdminSessionGate>;
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  return (
    <AdminSessionProvider>
      {/* Above the gate, so its waiting and refusal screens wear the page's look. */}
      <LookMarker />
      {/* `landmark`: the gate replaces the entire shell, so it owns the document's
          `main` and its heading while it is on screen. See `SessionGate`. */}
      <AdminConsoleGate>
        <ViewAsGrantsOwner />
        <Providers>
          <AdminIdleWarning />
          {/* Mounted OUTSIDE `AdminMfaGate` and above every screen, because the refusal it
              answers can arrive from anywhere — including from inside the transport, while
              `lib/api/admin.ts` mints a view-as grant, where no screen is in scope
              (D-210). One subscriber, sixteen gated routes; see
              `lib/authn/stepUpPrompt.ts` for why the ask is an external store. It renders
              nothing until something asks. */}
          <StepUpPrompt />
          <AdminMfaGate>
            {/* Every feed on the console refetches when the change stream says it moved
                (D-774). Inside the MFA gate: a session that has not finished its second
                factor is refused the stream like everything else. */}
            <AdminLiveUpdates />
            {/* `ToastProvider` app-wide for this realm, so `useToast()` works on any admin
                screen the shell renders. Its notifications region is `fixed` (bottom middle, top on a phone),
                renders AFTER the shell subtree and is `pointer-events-none` with an empty
                `aria-live` polite region until a toast fires — so it adds no landmark the
                a11y sweep flags, no focusable element ahead of `SkipLink`, and no DOM the
                "you are here" / identity nav checks read. Inside `AdminMfaGate` (not above
                it) so it wraps only the console, never the MFA refusal notice. */}
            <ToastProvider>
              {/* `data-app-shell` is what `globals.css` scopes its `overflow: hidden` pin
                  to. The document scrolls by default; a shell that clips its own content is
                  the only thing that needs the document to stop. */}
              {/* A column, like the client shell's: the bar over the window's whole width, then
                  the sidebar beside the page. */}
              <div
                data-app-shell
                className="fixed inset-0 flex flex-col overflow-hidden bg-app font-sans"
              >
                {/* FIRST focusable thing in the shell — WCAG 2.4.1, Level A. Same component,
                    same target id and same position as the client shell's, because the two
                    shells are siblings and a reader who learns the control in one must find
                    it in the other. */}
                <SkipLink />
                <MainFocus />
                <LeaveGuard />
                <AdminTopHeader onMenuToggle={() => setIsMobileOpen(true)} />
                <div className="flex min-h-0 flex-1">
                  <Sidebar isMobileOpen={isMobileOpen} onClose={() => setIsMobileOpen(false)} />
                  {/* `tabIndex={-1}`: a fragment target that is not focusable scrolls but
                      does not take focus, which is the classic reason a skip link does
                      nothing on the next Tab. */}
                  <main
                    id={MAIN_CONTENT_ID}
                    tabIndex={-1}
                    className={SHELL_MAIN_CLASS}
                  >
                    <div className={SHELL_RAIL_CLASS}>
                      {/* About the whole console, so over the page's title; nothing on an ordinary day. */}
                      <ShellNotices>
                        <OfflineBanner />
                        <FrameGuard part="halt notice">
                          <HaltStrip />
                        </FrameGuard>
                        {/* A service every call needs is out or nearly: said on every page (D-1169). */}
                        <FrameGuard part="balances notice">
                          <BalancesStrip />
                        </FrameGuard>
                      </ShellNotices>
                      <OperatorsWay>
                        <AdminPageTop>{children}</AdminPageTop>
                      </OperatorsWay>
                    </div>
                  </main>
                </div>
              </div>
            </ToastProvider>
          </AdminMfaGate>
        </Providers>
      </AdminConsoleGate>
    </AdminSessionProvider>
  );
}
