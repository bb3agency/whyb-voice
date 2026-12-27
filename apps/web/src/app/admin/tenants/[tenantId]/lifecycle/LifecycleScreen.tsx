"use client";

import { RowLink } from "@/components/console/checklist";
import Link from "next/link";
import { useEffect } from "react";

import { NoticeBox } from "@/components/ui";
import { useActionFeedback } from "@/components/arc/feedback";
import { RowBody } from "@/components/console/rowValue";
import { adminSession, useTenant } from "@/lib/api/admin";
import { useClosure } from "@/lib/api/closure";
import { useSetTenantStatus } from "@/lib/api/commercials";
import { useRowSurface } from "@/app/c/[slug]/agents/rowSurface";
import { noFill } from "@/lib/copilot/types";

import { useAdminAccess } from "@/app/admin/access";
import { MovePanel } from "./MovePanel";

const LINK =
  "rounded-sm font-semibold text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2";

/**
 * Account state: suspend and reactivate (SURFACES §1).
 *
 * Suspending genuinely stops the campaigns because `compliance.check_dispatch` refuses a
 * suspended or closed account; this screen writes the status the gate reads. Closing left
 * this screen with D-546 and is the Close the account row, together with the erasure.
 *
 * The header sentence below is read by `tests/credit_stop_copy_test.py` from THIS file: a
 * suspension leaves inbound answering alone, and saying so is load-bearing.
 */
export function LifecycleScreen({ tenantId }: { tenantId: string }) {
  const tenantQuery = useTenant(tenantId);
  const move = useSetTenantStatus(adminSession(), tenantId);
  const moveFeedback = useActionFeedback(move, { errorDisplay: "inline" });
  const status = tenantQuery.data?.status;
  // The account moved after the answer was lost, or in another tab: the button under that answer
  // is now for the opposite move, and its "Try again" would undo what was asked for.
  const answered = move.isError && move.variables.status === status;
  useEffect(() => {
    if (answered) move.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `move` is new on every render
  }, [answered]);
  const write = useAdminAccess("admin:tenants", "change an account's state");

  /*
   * No fields: every control here stops a business dialling, and the assistant explaining
   * what that does is useful while the assistant putting a value near it is not.
   */
  useRowSurface({
    route: "/admin/tenants/{id}/lifecycle",
    title: "Account state",
    realm: "admin",
    fields: [],
    facts: tenantQuery.data
      ? [
          { key: "tenant_id", label: "Tenant id", value: tenantId },
          { key: "client", label: "Client", value: tenantQuery.data.name },
          { key: "status", label: "Account status now", value: tenantQuery.data.status },
          {
            key: "closed",
            label: "Is this account closed (reopening is on the Closing screen, not here)",
            value: tenantQuery.data.status === "churned" ? "yes" : "no",
          },
          {
            key: "may_move",
            label: "May this operator suspend or reactivate",
            value: write.allowed ? "yes" : "no",
          },
        ]
      : [
          {
            key: "client",
            label: "This client",
            // "Active" printed over a 503 is how somebody suspends the wrong client.
            value: tenantQuery.error ? "could not be read" : "still loading",
          },
        ],
    apply: noFill,
  });

  // The tenant layout resolves this read before mounting the page; outside the layout
  // (tests) a page that could not read the state renders nothing rather than a guess.
  const tenant = tenantQuery.data;
  if (!tenant) return null;

  return (
    <RowBody>
      {/* What suspending would do is said above its button; here only what holds now. */}
      {tenant.status === "suspended" ? (
        <p className="mb-4 text-body text-ink">Outgoing calls are stopped. Incoming calls are still answered.</p>
      ) : null}
      {tenant.status === "churned" ? (
        <ClosedNotice tenantId={tenantId} />
      ) : (
        // Keyed by the state: the reason given for one move is never carried into the next.
        <MovePanel
          key={tenant.status}
          move={move}
          moveStatus={moveFeedback.status}
          currentStatus={tenant.status}
          tenantName={tenant.name}
          write={write}
        >
          <p className="border-t border-line pt-4 text-body text-ink-muted">
            Ending the relationship for good is on{" "}
            <Link href={`/admin/tenants/${tenantId}/closure`} className={LINK}>
              Close the account
            </Link>
            . It tells the client, sets an erasure date, and can be undone.
          </p>
        </MovePanel>
      )}
    </RowBody>
  );
}

/**
 * What a CLOSED account gets instead of a state control. Reopening is a real way back
 * (`DELETE .../closure`, for as long as nothing has been erased), so this names where it
 * is rather than saying it is impossible.
 *
 * The countdown is not repeated: `days_remaining` belongs beside the button that acts on
 * it, and a deadline printed on two screens will disagree with itself.
 */
function ClosedNotice({ tenantId }: { tenantId: string }) {
  const closure = useClosure(tenantId);

  return (
    <NoticeBox
      tone="stop"
      title="This account is closed"
      action={<RowLink href={`/admin/tenants/${tenantId}/closure`}>Close the account</RowLink>}
      info="Closing, reopening and erasing their data, and the date their records are erased, are all under Close the account."
      infoLabel="a closed account"
    >
      <p>Users have no access and outgoing calls have stopped. To reopen it, open Close the account.</p>
      {/* Only ever an addition, never a replacement: a failed or in-flight closure read
          must not leave a closed account looking unclosed. */}
      {closure.data?.restorable && (
        <p className="text-meta">
          Nothing has been erased yet, so this close can still be undone.
        </p>
      )}
    </NoticeBox>
  );
}
