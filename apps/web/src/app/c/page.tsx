"use client";

/**
 * `/c` — "take me to my console", for everyone who does not know their own slug.
 *
 * WHY THIS ROUTE EXISTS. Every client screen lives under `/c/<slug>`, and the slug is a
 * fact about the ACCOUNT rather than about the person: it arrives on `/v1/me`, which needs
 * a session, which is exactly what somebody who has just signed in has and nothing else.
 * So the sign-in door could not name a destination, and sent people to `/auth/account`
 * instead — a page whose entire content is "you are signed in", an email panel and two
 * sign-out buttons. The reward for signing in was a dead end, and the same dead end the
 * admin realm had until D-441 (`ADMIN_CONSOLE_PATH`); the client half was harder only
 * because `/admin` needs no slug and this does.
 *
 * ONE RESOLVER, THREE CALLERS. The sign-in door, the guest guard that bounces an
 * already-signed-in person off it, and the marketing header's "your console" link all
 * need the same answer, and none of them can compute it. Three copies of a `/v1/me` read
 * plus a redirect would be three places to get the failure states wrong.
 *
 * IT REDIRECTS RATHER THAN RENDERING, and while it finds out where, it draws the console itself
 * opening (`ConsoleOpening`), not a page of its own. `replace`, never `push`: leaving it in the history means Back from the dashboard
 * lands here and immediately bounces forward again — a Back button that does nothing.
 *
 * WHAT IT DOES NOT DO IS INVENT AN ACCOUNT. A person who belongs to more than one gets
 * `org_required` from `/v1/me`; this then lists their accounts
 * (`GET /v1/auth/client/accounts`) and lets them choose, rather than sending them to
 * whichever account happened to sort first.
 */

import { useCallback, useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";

import { Providers } from "@/app/providers";
import { AuthPageFrame } from "@/components/authPage";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { ActionButton } from "@/components/arc/feedback";
import { useSignOut } from "@/components/authn/sidebarSignOut";
import { WayIn } from "@/components/authn/wayIn";
import { LookMarker } from "@/components/lookMarker";
import { Avatar, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { useUnscopedMe } from "@/lib/api/hooks";
import { ApiProblem, apiRequest } from "@/lib/api/client";
import { FIRST_RUN_PATH, type FirstRun } from "@/lib/api/firstRun";
import { GO_LIVE_PATH, type GoLive } from "@/lib/api/goLive";
import { ROLE_COPY } from "@/lib/api/members";
import { clientRealmSession } from "@/lib/authn/realmSessions";
import { CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { rememberPlace } from "@/lib/authn/lastPlace";
import { businessSetupUrl } from "@/lib/authn/wayOnward";
import { clientConsoleUrl } from "@/lib/consoleOrigin";
import { MY_ACCOUNTS_KEY, listMyAccounts } from "@/lib/authn/myAccounts";
import { ClientSessionGate, ClientSessionProvider } from "@/lib/authn/clientSession";
import { lookup } from "@/lib/lookup";

import { ConsoleOpening } from "./ConsoleOpening";

export default function ClientConsoleJunction() {
  return (
    <Providers>
      <LookMarker />
      <ClientSessionProvider>
        {/* Its own document while it says anything (`landmark`), so the gate's rare answers are
            readable; the ordinary wait is the console itself, opening. */}
        <div className="flex min-h-dvh flex-col bg-app">
          <ClientSessionGate landmark pending={<Opening />}>
            <Resolve />
          </ClientSessionGate>
        </div>
      </ClientSessionProvider>
    </Providers>
  );
}

/** The dashboard, opening; or the set-up form, in a browser that was last setting a business up. */
function Opening() {
  return <WayIn first={<ConsoleOpening />} unsure={<ConsoleOpening />} />;
}

/** The frame round the two answers this page stops at: which account, and why it could not open. */
function Stopped({ children }: { children: ReactNode }) {
  return (
    <AuthPageFrame realmLabel="Client dashboard">
      <Panel>
        <div className="space-y-3">{children}</div>
      </Panel>
    </AuthPageFrame>
  );
}

/**
 * On to a console page. Inside this origin the router changes the page and the frame stays drawn;
 * the marketing host cannot serve a console page, so from there it is a new document.
 */
function useOnward(): (path: string) => void {
  const router = useRouter();
  return useCallback(
    (path) => {
      const url = new URL(clientConsoleUrl(path), window.location.href);
      if (url.origin === window.location.origin) router.replace(path);
      else window.location.replace(url.href);
    },
    [router],
  );
}

/**
 * How long the door waits for each read that only chooses between two pages. Both pages are open
 * without it, and one that hung kept the console shut for `REQUEST_TIMEOUT_MS`.
 */
const SIDE_READ_MS = 4_000;

function Resolve() {
  // `useUnscopedMe` (lib/api/hooks.ts) — the same read `/auth/account` makes, from the
  // same place, under its own key. It used to be written out here; the day a second page
  // needed "who am I, without a slug" the read moved rather than being copied.
  const me = useUnscopedMe();
  const slug = me.data?.organization?.slug ?? null;
  // A FIRST-TIME OWNER MEETS THEIR AGENT FIRST (D-855): no agent made any other way, and
  // "Meet your agent" not finished or put aside. Signed-up and invited owners alike. Anyone
  // else goes to the dashboard. A failed read keeps nobody out: it falls through to the
  // dashboard, whose invitation reads the same answer again.
  // Only decided once `/v1/me` has answered: `slug` is null until then, so nothing below
  // runs on a guess.
  const owner =
    me.data !== undefined &&
    me.data.permissions.includes("org:manage") &&
    me.data.impersonating === false;
  const firstRun = useQuery({
    queryKey: ["junction-first-run", slug],
    queryFn: () => apiRequest<FirstRun>(clientRealmSession(slug as string), FIRST_RUN_PATH, { timeoutMs: SIDE_READ_MS }),
    enabled: Boolean(slug) && owner,
    retry: false,
  });
  const firstRunDecided = !owner || firstRun.isSuccess || firstRun.isError;
  const due = firstRun.data?.due === true;
  // AFTER THE FIRST PAYMENT, THE GO-LIVE GUIDE (D-859), while it is owed and neither finished
  // nor put aside. Asked only once the first run is not due, so a new owner meets their agent
  // first; a failed read falls through to the dashboard, which offers the guide again.
  const goLive = useQuery({
    queryKey: ["junction-go-live", slug],
    queryFn: () => apiRequest<GoLive>(clientRealmSession(slug as string), GO_LIVE_PATH, { timeoutMs: SIDE_READ_MS }),
    enabled: Boolean(slug) && owner && firstRunDecided && !due,
    retry: false,
  });
  const decided = firstRunDecided && (!owner || due || goLive.isSuccess || goLive.isError);
  const goLiveDue = goLive.data?.due === true;

  const onward = useOnward();
  // `replace`, never `push`: see the module docstring — this junction must not sit in the history.
  useEffect(() => {
    if (slug) rememberPlace("dashboard");
    if (slug && decided) onward(due ? `/c/${slug}/agents/first` : goLiveDue ? `/c/${slug}/go-live` : `/c/${slug}`);
  }, [slug, decided, due, goLiveDue, onward]);

  // A signed-in person with no workspace yet (a new self-serve account, D-703) goes to
  // create one rather than reading a refusal, with the partner's code they arrived with.
  const noWorkspace =
    me.error instanceof ApiProblem && me.error.status === 403 && me.error.code === "forbidden";
  useEffect(() => {
    if (!noWorkspace) return;
    rememberPlace("setup");
    window.location.replace(businessSetupUrl(window.location.search));
  }, [noWorkspace]);

  const several = me.error instanceof ApiProblem && me.error.code === "org_required";
  if (several) return <ChooseAccount />;

  if (me.error instanceof ApiProblem && me.error.code === "account_closed") return <Closed error={me.error} />;

  if (me.error != null && !noWorkspace) {
    return (
      <Stopped>
        <h1 className="text-title text-ink">We could not open your dashboard</h1>
        {/* With its retry: "Sign in again" alone went in a circle, because the sign-in page sends a
            person who is signed in straight back here. */}
        <ProblemNotice error={me.error} onRetry={() => void me.refetch()} />
        <a href={CLIENT_SIGN_IN_PATH} className={SECONDARY_BUTTON}>
          Sign in again
        </a>
      </Stopped>
    );
  }

  // The read, and the moment after it while the console's own page arrives.
  return <Opening />;
}

/** Their only business was closed. "Sign in again" would lead straight back here. */
function Closed({ error }: { error: ApiProblem }) {
  const leaving = useSignOut({ authn: clientAuthn, signInPath: CLIENT_SIGN_IN_PATH, asToast: true });
  return (
    <Stopped>
      <h1 className="text-title text-ink">This account is closed</h1>
      <ProblemNotice error={error} />
      <div className="flex flex-wrap gap-2">
        <ActionButton
          variant="secondary"
          status={leaving.busy ? "pending" : "idle"}
          pendingLabel="Signing out…"
          onClick={leaving.signOut}
        >
          Sign out
        </ActionButton>
        <a href={businessSetupUrl()} className={SECONDARY_BUTTON}>
          Set up another business
        </a>
      </div>
    </Stopped>
  );
}

/** More than one business: the person picks. Oldest membership first, as `/v1/me` would. */
function ChooseAccount() {
  const accounts = useQuery({ queryKey: MY_ACCOUNTS_KEY, queryFn: listMyAccounts, retry: false });
  if (accounts.isPending) return <ConsoleOpening />;
  if (accounts.isError) {
    return (
      <Stopped>
        <h1 className="text-title text-ink">Choose a business</h1>
        <ProblemNotice error={accounts.error} onRetry={() => void accounts.refetch()} />
      </Stopped>
    );
  }
  return (
    <Stopped>
      <h1 className="text-title text-ink">Choose a business</h1>
      <p className="text-body text-ink-muted">Your login opens more than one.</p>
      <ul className={`divide-y divide-line ${accounts.data.more ? "" : "-mb-3"}`}>
        {accounts.data.accounts.map((account) => (
          <li key={account.slug}>
            <a
              href={`/c/${account.slug}`}
              className="-mx-3 flex items-center justify-between gap-3 rounded-md px-3 py-3 text-ink hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <span className="flex min-w-0 items-center gap-3">
                <Avatar name={account.name} />
                <span className="min-w-0 text-body font-semibold [overflow-wrap:anywhere]">{account.name}</span>
              </span>
              <StatusPill>{lookup(ROLE_COPY, account.role)?.label ?? "Team member"}</StatusPill>
            </a>
          </li>
        ))}
      </ul>
      {accounts.data.more ? (
        <p className="text-meta text-ink-muted">Only the first 50 are shown.</p>
      ) : null}
    </Stopped>
  );
}
