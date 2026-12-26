"use client";

/**
 * What a client sees about planned maintenance: a banner before it, a door during it.
 *
 * ══ TWO COMPONENTS, ONE QUERY, BECAUSE THERE ARE TWO SITUATIONS ═════════════════════
 *
 * A client meets a window in one of two states and only one of them can make a successful
 * request:
 *
 * - **before it closes** (`scheduled`, `draining`) — nothing is shed, `GET /v1/maintenance`
 *   answers, and `MaintenanceBanner` puts a strip above every screen.
 * - **while it is closed** (`active`) — EVERY client request is refused with a 503 whose
 *   code is `platform_maintenance`, including the banner's own. `MaintenanceGate` reads the
 *   answer out of that refusal and renders the door instead of the app.
 *
 * The failure IS the answer, which is why the gate does not treat the query's error state
 * as something to hide. A second request to find out why the first failed would fail in
 * exactly the same way.
 *
 * ══ WHY THE DOOR REPLACES THE APP RATHER THAN LETTING EACH SCREEN FAIL ══════════════
 *
 * Without it, a locked-out client meets twenty screens each rendering their own red box
 * about a request that did not go through — the "generic error" the founder's brief
 * explicitly refuses. One page, once, saying what is happening and when it ends, is the
 * requirement; and it is a REPLACEMENT rather than an overlay so nothing behind it keeps
 * polling into a closed door.
 *
 * ══ THE SHELL STAYS ═════════════════════════════════════════════════════════════════
 *
 * The gate wraps `children` inside the layout, not the layout itself, so the sidebar,
 * the header and the skip link survive. A client who lands here should see their own
 * console with a message in it, not a bare error page that could be anybody's.
 *
 * ══ NOTHING HERE IS COMPUTED FROM THE BROWSER'S CLOCK ═══════════════════════════════
 *
 * Both the strip and the door render the server's own instants (`formatIST`, which fixes
 * the ZONE and never the offset) and the server's own `Retry-After` count. A laptop whose
 * clock is wrong would otherwise tell a shop owner to come back at a time nobody chose.
 */

import type { ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { Wrench } from "lucide-react";
import { NoticePill } from "@/components/noticePill";
import { NoticeBox, formatIST } from "@/components/ui";
import { maintenanceFromProblem, useMaintenanceBanner, type ClientMaintenance } from "@/lib/api/maintenance";
import { useClientRealm } from "@/lib/api/session";
import { useLastAnswer } from "@/lib/lastAnswer";

/**
 * Roughly how long until the platform is back, from the server's own count.
 *
 * Rounded UP to the minute and never to zero: "back in less than a minute" is a true and
 * useful sentence, and "back in 0 minutes" beside a door that is still shut is not.
 */
function backIn(seconds: number | null): string {
  if (seconds === null) return "shortly";
  const minutes = Math.ceil(seconds / 60);
  if (minutes <= 1) return "in less than a minute";
  if (minutes < 90) return `in about ${minutes} minutes`;
  return `in about ${Math.round(minutes / 60)} hours`;
}

/**
 * The strip that appears above every client screen while a window is scheduled or
 * draining. Renders nothing at all otherwise — no wrapper, no empty live region — so a
 * client on an ordinary day pays no DOM for it (`OfflineBanner`'s rule).
 *
 * `role="status"` (polite), not `role="alert"`: a window announced hours ahead is not an
 * interruption, and a screen reader should finish the sentence it is on.
 */
export function MaintenanceBanner() {
  // The realm's session rather than a prop, for `ClientCopilotDock`'s reason: it is the
  // one this document restored, and it carries an operator's view-as session unchanged
  // when one is looking. Both components here therefore require the provider, which is
  // exactly where the layout mounts them.
  const { session } = useClientRealm();
  const window = useMaintenanceBanner(session);
  const announced = window.data?.state === "scheduled" || window.data?.state === "draining";
  const shown = useLastAnswer<ClientMaintenance>(
    "maintenance",
    window.isPending ? undefined : announced ? (window.data ?? null) : null,
  );
  // The clock only ever hides last visit's notice of a window that is over; one still ahead is
  // the server's to state, a moment later.
  const over = window.isPending && Date.parse(shown?.ends_at ?? "") < Date.now();
  if (shown === null || over) return null;
  const { state } = shown;
  const reason = shown.reason ? <p>{shown.reason}</p> : null;
  return state === "scheduled" ? (
    <NoticePill
      icon={Wrench}
      tone="info"
      title="Maintenance"
      brief={`${formatIST(shown.starts_at)} to ${formatIST(shown.ends_at)}. Your numbers keep ringing`}
      details={
        <>
          <p>
            {formatIST(shown.starts_at)} to {formatIST(shown.ends_at)}.
          </p>
          <p>The dashboard closes. Your phone numbers keep ringing.</p>
          {reason}
        </>
      }
    />
  ) : (
    <NoticePill
      icon={Wrench}
      tone="look"
      title="Maintenance starts soon"
      brief={`Back by ${formatIST(shown.ends_at)}`}
      details={
        <>
          <p>Your work is safe. Back by {formatIST(shown.ends_at)}.</p>
          {reason}
        </>
      }
    />
  );
}

/**
 * The door. Renders `children` normally; renders the maintenance page instead when the
 * platform has refused this client with a maintenance 503.
 *
 * It reads the refusal from the BANNER's query rather than from a query of its own, which
 * is what keeps this to one request per minute during a window instead of one per screen.
 */
export function MaintenanceGate({ children }: { children: ReactNode }) {
  const { session } = useClientRealm();
  const window = useMaintenanceBanner(session);
  const shut = maintenanceFromProblem(window.error);
  if (shut === null) return <>{children}</>;
  return (
    <Panel>
      <NoticeBox
        tone="warn"
        title={<h2 className="text-heading">WHYB Voice is down for planned maintenance</h2>}
      >
        {/* THE OPERATOR'S OWN SENTENCE, VERBATIM. It is what the client was emailed and
            what they read in the banner; re-wording it here would give them two accounts
            of one outage. */}
        <p className="mt-2 max-w-prose">{shut.detail}</p>
        <p className="mt-3 max-w-prose">
          We expect to be back <span className="font-semibold">{backIn(shut.retryAfterSeconds)}</span>.
          Reload this page then.
        </p>
        <ul className="mt-3 max-w-prose list-disc space-y-1 pl-5">
          <li>
            <span className="font-semibold">Your phone numbers keep ringing.</span> Callers
            hear when to call back.
          </li>
          <li>A running campaign pauses and will resume by itself.</li>
          <li>Nothing is deleted.</li>
        </ul>
      </NoticeBox>
    </Panel>
  );
}
