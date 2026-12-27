"use client";

/**
 * The CLIENT realm's provider, guard, gate and guest-only quartet (D-174, §5.5).
 *
 * The twin of `adminSession.tsx` and duplicated from it rather than sharing with it —
 * CLAUDE.md's "never share session logic", and AUTH-MIGRATION §3's reason for the rule:
 * "a `realm` parameter on one shared module is one bad conditional away from presenting an
 * admin credential on a client surface". Every realm-dependent value below is a literal
 * naming the client realm, and neither file imports the other.
 *
 * ## What differs from the admin twin, and why — because a copy that differs by accident
 * ## is worse than either
 *
 *  - **No idle-timeout modal.** §5.6 puts one on the admin realm only, and the timeouts
 *    say why: `REALM_TIMEOUTS` (`apps/api/authn/sessions.py`) gives the admin realm 30
 *    minutes idle and 8 hours absolute, and the client realm 12 hours and 14 days. Those
 *    differ "because their blast radii differ by an order of magnitude". A modal warning a
 *    clinic receptionist that their session expires in five minutes, twice a day, is a
 *    control that trains people to dismiss controls.
 *  - **The guest bounce lands on the account page**, not on a console — the client console
 *    lives at `/c/<slug>` and this realm's session machinery does not yet know a slug (see
 *    D-174 on what the cutover still owes).
 */

import { createContext, useContext, useEffect, type ReactNode } from "react";

import { SessionGate } from "@/components/authn/sessionGate";
import { SessionHold } from "@/components/authn/sessionHold";

import {
  CLIENT_SIGN_IN_PATH,
  clientAuthn,
} from "./clientAuthn";
import { RESTORE_DEADLINE_MS } from "./realm";
import { withNext } from "./nextPath";
import { signedInDestination } from "./wayOnward";
import { useRealmSession, type RealmSessionState } from "./useRealmSession";

/** After the restore deadline, never before it — see `adminSession.tsx` for the argument. */
export const CLIENT_WATCHDOG_MS = RESTORE_DEADLINE_MS + 2_000;

const CLIENT_REALM_LABEL = "WHYB Voice";

const CLIENT_GUEST_PATHS = [
  CLIENT_SIGN_IN_PATH,
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/accept-invitation",
  "/signup",
];

/** Hard navigation with the reload-loop guard. See the admin twin for both reasons. */
export function redirectToClientSignIn(): void {
  if (typeof window === "undefined") return;
  const here = window.location.pathname;
  if (
    CLIENT_GUEST_PATHS.some(
      (path) => here === path || here.startsWith(`${path}/`),
    )
  )
    return;
  window.location.assign(CLIENT_SIGN_IN_PATH);
}

const ClientSessionContext = createContext<RealmSessionState | null>(null);

export function ClientSessionProvider({ children }: { children: ReactNode }) {
  const state = useRealmSession(clientAuthn, "session", { holdTyping: true });
  const { status } = state;

  useEffect(() => {
    if (status !== "restoring") return;
    const timer = setTimeout(redirectToClientSignIn, CLIENT_WATCHDOG_MS);
    return () => clearTimeout(timer);
  }, [status]);

  return (
    <ClientSessionContext.Provider value={state}>
      {children}
      {state.held && (
        <SessionHold
          held={state.held}
          signInHref={withNext(CLIENT_SIGN_IN_PATH, `${window.location.pathname}${window.location.search}`)}
        />
      )}
    </ClientSessionContext.Provider>
  );
}

export function useClientSession(): RealmSessionState {
  const state = useContext(ClientSessionContext);
  if (!state) {
    throw new Error(
      "useClientSession must be used inside <ClientSessionProvider>",
    );
  }
  return state;
}

/** Fail-closed: `ready` is the only status that reaches `children`. */
export function ClientSessionGate({
  children,
  /**
   * Passed through to `SessionGate`. TRUE from the console shell, where this gate is the
   * entire document and must supply its `main` landmark — including the `#main-content`
   * the shell's always-rendered `SkipLink` points at — and its heading; FALSE (the
   * default) from `/auth/account`, which renders it inside `AuthPageFrame`'s `<main>`.
   */
  landmark = false,
  /** Drawn while the gate waits, in place of its own skeleton (`SessionGate.waiting`): the console
   *  passes its frame so the sidebar and top bar show meanwhile. */
  pending,
}: {
  children: ReactNode;
  landmark?: boolean;
  pending?: ReactNode;
}) {
  const { status, retry } = useClientSession();
  if (status === "ready") return <>{children}</>;
  return (
    <SessionGate
      status={status}
      realm="client"
      realmLabel={CLIENT_REALM_LABEL}
      signInPath={CLIENT_SIGN_IN_PATH}
      onRetry={retry}
      landmark={landmark}
      waiting={pending}
    />
  );
}

/**
 * Sends a person who is already signed in on to the console. Its own audience — see §5.4.
 *
 * THE FORM IS DRAWN WHILE WE ASK. Almost everyone here is signed out, and the commonest way in is
 * having just signed out; grey bars first made both wait for an answer they already knew. Someone
 * who is signed in sees the console opening the moment the answer comes, and a sign-in pressed
 * meanwhile is safe: it moves the realm's generation, which drops the older answer.
 */
export function ClientGuestOnly({
  children,
  opening,
}: {
  children: ReactNode;
  /** The page being opened, in its own shape, for a person who is in already; without one the form stays. */
  opening: ReactNode;
}) {
  const { status, session } = useRealmSession(clientAuthn, "guest");
  const alreadyIn = status === "ready" && session !== null;

  useEffect(() => {
    if (!alreadyIn || typeof window === "undefined") return;
    // THE CONSOLE, and this is the half that would have made the sign-in redirect
    // unreliable rather than merely wrong — the same pair D-441 found on the admin realm.
    // `SignInForm.onSignedIn` navigates, and in the same commit the session goes non-null,
    // so this effect fires too: two `window.location` calls in one tick, later one wins.
    // While the two named different destinations, where a person landed after signing in
    // was a race. Both now call `signedInDestination` — and it goes through `clientConsoleUrl`, because
    // this guard renders on the AUTH screens, which are served on the apex, and the apex
    // refuses `/c/`: a bare `/c` reaches the junction and the junction forwards to
    // `/c/<slug>`, which 404s. A race between a correct destination and a wrong one is
    // still a wrong destination half the time.
    void signedInDestination().then((url) => window.location.assign(url));
  }, [alreadyIn]);

  return <>{alreadyIn && opening ? opening : children}</>;
}
