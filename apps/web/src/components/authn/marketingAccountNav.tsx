"use client";

/**
 * The marketing header's right-hand side, which used to offer "Sign in" to people who
 * already were.
 *
 * A visitor holding a live session was shown the same two calls to action as a stranger —
 * "Sign in" and "Create a workspace" — so the one thing they wanted, their console, was
 * the one thing the page did not link to, and the most prominent button invited them to
 * make a SECOND workspace. Nothing was broken; it was just addressed to the wrong person.
 *
 * WHY A CLIENT COMPONENT INSIDE A SERVER PAGE. `app/page.tsx` is a server component and
 * the session cookie is `HttpOnly`, so neither the server render nor any script can read
 * it — the only way to know is to ask the API. That is a round trip, and it must not
 * block the marketing page's first paint, so this island renders the signed-OUT state
 * immediately and swaps once the answer lands. See `_settled` for why it never flickers
 * the other way.
 *
 * THE CLIENT REALM ONLY, and that is a boundary rather than an omission. This header
 * belongs to `app.whybvoice.com` and its "Sign in" already pointed at the client door;
 * probing the admin realm from here would be the realm bleed CLAUDE.md forbids, and it
 * would put an operator's session state on a public marketing page. An operator visiting
 * this page sees the signed-out header, which is correct — they have no client session,
 * and the door it offers is not theirs.
 *
 * NOT A SESSION RESTORE. The header needs a yes or no, and most visitors here have no
 * session, so it asks `readClientSignedIn`, which answers a stranger 200 rather than the
 * 401 a restore gets (and the browser prints as an error on every load). It touches none
 * of the realm's restore state, so it cannot convince the console or the sign-in page of
 * anything either.
 */

import { AppHostLink } from "@/components/marketing/appHostLink";
import Link from "next/link";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import {
  BUSINESS_SETUP_PATH,
  CLIENT_ACCOUNT_PATH,
  CLIENT_CONSOLE_PATH,
  CLIENT_SIGN_IN_PATH,
} from "@/lib/authn/clientPaths";
import { clientConsoleUrl } from "@/lib/consoleOrigin";

// Absolute for the same reason as the console link: this header renders on the apex, and
// the API credentials the apex for `/v1/auth/` and `/v1/public/` only, so the account
// page's `/v1/me` read is refused there and the page could only show an error.
const ACCOUNT_HREF = clientConsoleUrl(CLIENT_ACCOUNT_PATH);

// TIGHTER BELOW `sm`, because this nav shares one row with the logo and the menu button at
// 320px. The secondary link is not in that row at all below `sm` (see `LINK_FROM_SM`).
const LINK_FROM_SM =
  "hidden sm:inline-flex h-10 items-center touch:min-h-11 rounded-lg px-3 text-sm font-emphasis whitespace-nowrap text-ink-muted hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong dark:hover:bg-white/5";
const SIGN_IN_ON_PHONE =
  "mk-header-signin press hidden items-center min-h-11 rounded-full text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong";
// The page's own primary button (`pageShell.CTA_PRIMARY`: its corner, weight and press) at the
// header's size. Its words stop growing at 20px, so at twice the text size the row still fits a
// phone with its menu. On a phone it is drawn at 36px, so the row stays light, and `before` gives the
// thumb its 44px.
const PRIMARY =
  "press relative inline-flex h-[min(2.25rem,44px)] items-center gap-1.5 before:absolute before:inset-x-0 before:-inset-y-[5px] rounded-full border border-transparent bg-action px-[14px] text-[length:min(0.875rem,20px)] font-emphasis whitespace-nowrap text-on-action hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-surface sm:px-4 sm:text-sm";

export interface MarketingAccountNavProps {
  /**
   * Where the header's call to action goes, and what it says.
   *
   * IT IS NO LONGER THE SIGNUP DOOR, and the prop is generic for that reason rather than
   * out of taste. The founder's decision of 5 Sep 2026 makes the header CTA deliberately
   * low-commitment — it sends a cold visitor into the page rather than at an account
   * form, and the signup call to action lives in the hero and at the foot where the
   * reader has been given a reason for it. `components/marketing/siteHeader.tsx` owns
   * both values; this component owns only the row they sit in.
   */
  readonly ctaHref: string;
  readonly ctaLabel: string;
}

/** Signed out, or signed in with a business to open or one still to set up. */
type Visitor = "stranger" | "owner" | "settingUp";

const Who = createContext<Visitor>("stranger");

/**
 * Asks once whether the visitor is signed in and tells both readers: the header row and the
 * menu's account item. Two hooks would be two restore round trips on a marketing page.
 */
export function MarketingAccountProvider({ children }: { children: ReactNode }) {
  const [who, setWho] = useState<Visitor>("stranger");
  useEffect(() => {
    const abandoned = new AbortController();
    // After the page works: the question brings the session machinery with it, and the header is
    // already right for a visitor nobody knows.
    const asked = import("@/lib/authn/clientAuthn").then(({ readClientSignedIn }) => readClientSignedIn(abandoned.signal));
    asked.then(
      ({ signed_in, has_business }) => {
        if (abandoned.signal.aborted || !signed_in) return;
        setWho(has_business ? "owner" : "settingUp");
      },
      // SIGNED IN ONLY WHEN THE SERVER SAID SO. A failed or pending answer keeps the
      // signed-out header: a marketing page that hid its sign-in link because a request
      // failed would strand somebody whose session had in fact expired, on the one page
      // that can send them to fix it.
      () => undefined,
    );
    return () => abandoned.abort();
  }, []);
  return <Who.Provider value={who}>{children}</Who.Provider>;
}

/**
 * The secondary account link ("Sign in", or "Your account" once signed in) as a menu row.
 * Below `sm` the header row holds only the one button, so this is where a phone finds it.
 */
export function MarketingAccountMenuItem({ className }: { className: string }) {
  return useContext(Who) !== "stranger" ? (
    <Link href={ACCOUNT_HREF} className={className}>
      Your account
    </Link>
  ) : (
    <Link href={CLIENT_SIGN_IN_PATH} className={className}>
      Sign in
    </Link>
  );
}

export function MarketingAccountNav({ ctaHref, ctaLabel }: MarketingAccountNavProps) {
  const who = useContext(Who);
  const signedIn = who !== "stranger";

  // BOTH STATES ARE ALWAYS RENDERED, stacked in one grid cell, so the slot is as wide as
  // the wider of the two from the first paint and the answer landing moves nothing else in
  // the header. The answer then swaps the layers, the new one fading in; reduced motion swaps
  // them instantly. Rendering only the current state
  // reflowed the row when a signed-in visitor's answer arrived, a second change on a page
  // that had already loaded. The server and a no-script visitor get the signed-out layer.
  return (
    // NAMED, because the page now renders four navigation landmarks (this one, the
    // header's section nav, the header's menu and the footer's legal list) and axe's
    // `landmark-unique` rule is about a screen-reader user moving between them by name.
    <nav aria-label="Account" className="grid">
      <AccountLayer shown={!signedIn}>
        {/* Below `sm` the row is the logo, ONE button and the menu; "Sign in" is a menu row
            there (`MarketingAccountMenuItem`). Two account links beside a menu read as three
            doors to a phone visitor. */}
        <Link href={CLIENT_SIGN_IN_PATH} className={LINK_FROM_SM}>
          Sign in
        </Link>
        {/* On a phone, while the page's own hero shows the door, its place holds a quiet
            "Sign in" (`mk-header-signin` in globals.css). Both stand in one cell, so the row
            never moves. */}
        <Link href={CLIENT_SIGN_IN_PATH} className={SIGN_IN_ON_PHONE}>
          {/* Drawn at 36px; the link around it keeps the 44px a thumb needs. */}
          <span className="inline-flex h-[min(2.25rem,44px)] items-center rounded-full border border-line bg-surface px-[16px] text-[length:min(0.875rem,20px)] font-semibold whitespace-nowrap">
            Sign in
          </span>
        </Link>
        <AppHostLink href={ctaHref} className={`mk-header-door ${PRIMARY}`}>
          {ctaLabel}
        </AppHostLink>
      </AccountLayer>
      <AccountLayer shown={signedIn}>
        {/* `/c`, not `/c/<slug>`: this component has a session and no slug, and the junction
            is what turns one into the other. Linking anywhere else would mean a second
            `/v1/me` read here purely to build an href.
            ABSOLUTE, because this nav renders on the APEX, which serves `/c` and refuses
            `/c/<slug>` — so the bare path reached the junction and died at its destination. */}
        {/* THE SAME PLACES AS THE SIGNED-OUT ROW: a quiet link, then the one button at the edge.
            Words only: a grid icon says nothing the word does not. The short word below `sm`
            keeps this state no wider than the signed-out one, or the shared 320px row loses the
            logo for every visitor.
            The account screen is NOT a sign-out: this is a marketing page, and putting the one
            destructive session control next to a call to action is how somebody ends a session
            they meant to open. `/auth/account` owns that. */}
        <Link href={ACCOUNT_HREF} className={LINK_FROM_SM}>
          Your account
        </Link>
        {who === "settingUp" ? (
          // No dashboard to open yet: back to the form they left.
          <Link href={clientConsoleUrl(BUSINESS_SETUP_PATH)} className={PRIMARY}>
            Finish setup
          </Link>
        ) : (
          <Link href={clientConsoleUrl(CLIENT_CONSOLE_PATH)} className={PRIMARY} aria-label="Open dashboard">
            <span aria-hidden className="sm:hidden">
              Dashboard
            </span>
            <span aria-hidden className="hidden sm:inline">
              Open dashboard
            </span>
          </Link>
        )}
      </AccountLayer>
    </nav>
  );
}

/**
 * One of the two stacked states. The hidden one is `invisible` (so it keeps its width but
 * is not painted, announced or clicked), `inert` (out of the tab order even before the
 * stylesheet applies) and `aria-hidden`, so the landmark only ever holds one set of links.
 */
function AccountLayer({ shown, children }: { shown: boolean; children: ReactNode }) {
  return (
    <div
      // Only the state arriving fades: two solid buttons fading through each other read as one
      // broken one.
      className={`relative col-start-1 row-start-1 flex items-center gap-2 justify-self-end ${
        shown
          ? "visible opacity-100 ease-out motion-safe:transition-opacity motion-safe:duration-(--duration-base)"
          : "invisible opacity-0"
      }`}
      {...(shown ? {} : { inert: true, "aria-hidden": true })}
    >
      {children}
    </div>
  );
}
