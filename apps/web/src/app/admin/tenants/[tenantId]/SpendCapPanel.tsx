"use client";

import Link from "next/link";
import { useState } from "react";
import { Gauge } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { WriteReceipt } from "@/components/admin/writeEnd";
import { ConfirmDialog } from "@/components/confirmDialog";
import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION } from "@/components/console/section";
import { Why } from "@/components/why";
import {
  Disclosure,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCount,
  formatINRExact,
  formatDecimal,
} from "@/components/ui";
import { useAdminAccess } from "@/app/admin/access";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { useCaps } from "@/lib/api/caps";
import { useRecomputeSpendCap, viewAsSession } from "@/lib/api/admin";
import { formatPayableINR } from "@/lib/numberDisplay";

import { ClientRow, useClientName } from "./clientRows";
import { ROW } from "./tenantSections";


/**
 * The spend cap that is stopping this client's outbound dialling, and the one control
 * that clears it — `POST /v1/ops/tenants/{id}/spend-cap/recompute`.
 *
 * ## Why this lives here and not on /admin/ops
 *
 * It was the fourth operator endpoint with no path in the console, and the only one on
 * that list that names a TENANT: the route puts the tenant in its path and binds its
 * step-up confirmation to that tenant id, precisely so a header captured for one client
 * cannot be replayed against another (`spend_cap_confirmation`, `ops/routes.py`). Putting
 * it on the platform screen would mean a picker — a uuid or a dropdown, with no client's
 * name, no ceiling and no counters beside it, which is `runbooks/calls-stopped.md` §2's
 * curl in a nicer font and with the same failure available: the right button pressed for
 * the wrong client. Here, the operator is already looking at the account they mean, at
 * the ceilings that decide the answer, having arrived from the directory row badged
 * "capped" or from the runbook, which now names this screen.
 *
 * ## Where the flag is read from, which is not the obvious place
 *
 * `TenantSummary.capped` is already in hand on this screen and is NOT the state this
 * control moves. It is `SELECT capped FROM spend_state LIMIT 1` with no month predicate
 * (`admin/service.py`), while the compliance gate asks `spend_capped()`, which treats a
 * row stamped with a CLOSED month as no cap at all. So a tenant capped in July shows
 * `capped: true` on the directory in August while nothing is actually refusing their
 * dials. `CapsOut.capped` comes from `read_spend_counters`, which applies the same month
 * test as the gate — so that is the flag rendered here, and the directory's is reported
 * as the disagreement it is when the two differ.
 *
 * Read through impersonation (`billing:read`, non-mutating, so D-22 allows it and there
 * is no admin-realm twin of this read), WRITTEN through the admin surface with the tenant
 * in the path — the same split as KYC.
 *
 * ## No cap state, no control
 *
 * A failed caps read renders the failure and NOTHING ELSE. The ops screen's rule, applied
 * where it belongs: this button's whole subject is a flag, and a screen that offered it
 * over an unreadable one would let an operator "release" a client who was never capped
 * and report success to them.
 *
 * ## Asked once, with no word to type
 *
 * It only checks the cap again (founder, 23 Dec 2026), but the check can start or stop their
 * outgoing calls, so it is asked. The tenant-bound header the route demands goes with the request.
 */
export function SpendCapRow({
  tenantId,
  slug,
  directoryCapped,
}: {
  tenantId: string;
  slug: string;
  directoryCapped: boolean;
}) {
  const caps = useCaps(viewAsSession(slug));
  const clientName = useClientName(tenantId);
  const recompute = useRecomputeSpendCap(tenantId);
  const recomputeFeedback = useActionFeedback(recompute, { errorDisplay: "inline" });
  // `ops:manage`, not `admin:tenants` — this is the one control on this screen whose route
  // lives under `/v1/ops`, and only `superadmin` holds it (core/rbac.py). Gating it with
  // the panel's neighbours would offer an `operator` a button whose only outcome is a 403.
  const write = useAdminAccess("ops:manage", "check a client's spending limit");
  const [asking, setAsking] = useState(false);

  const data = caps.data;

  return (
    <ClientRow
      id={ROW.limit}
      title="Spending limit"
      tone="task"
      icon={Gauge}
      failed={caps.isError}
      value={
        data && !caps.isError
          ? `${data.effective_cap_spend_inr === null ? "No limit" : formatPayableINR(data.effective_cap_spend_inr)}, used ${formatPayableINR(data.spend_used_inr)}`
          : null
      }
      chip={data?.capped ? "Limit reached" : data && directoryCapped ? "The client list disagrees" : undefined}
      chipTone={data?.capped ? "stop" : "warn"}
      done={data?.capped === false && !directoryCapped}
    >
      {caps.error ? (
        <>
          <p className="mb-3 text-body text-ink-muted">
            Whether it is reached is not known, so nothing is offered here.
          </p>
          <ProblemNotice what="The spending limit did not load." error={caps.error} onRetry={() => caps.refetch()} />
        </>
      ) : caps.isLoading || !data ? (
        <Skeleton rows={3} />
      ) : (
        <div className="space-y-4">
          {data.capped ? (
            <NoticeBox tone="stop" title="Outgoing calls are stopped: spending limit reached">
              <p className="mt-1">Incoming calls are still answered.</p>
            </NoticeBox>
          ) : (
            <p className="text-body text-ink-muted">
              Other blockers are on{" "}
              <Link href={`/admin/tenants/${tenantId}/readiness`} className="underline underline-offset-2">
                Before their first call
              </Link>
              .
            </p>
          )}
          {/* The two flags come from different predicates and CAN disagree; when they
              do, the reason is almost always a row still stamped with a closed billing
              month. Saying so turns a confusing screen into a diagnosis. */}
          {directoryCapped !== data.capped && (
            <NoticeBox tone="neutral">
              The client list says {directoryCapped ? "reached" : "not reached"}, which disagrees.
              Usually a row left from a closed month.{" "}
              <InfoTip label="the mark in the client list">
                The client list does not look at which month the mark is from; this panel does, as
                the calls do. Checking again changes nothing for such a row.
              </InfoTip>
            </NoticeBox>
          )}

          {/* MONEY AS STRINGS. Every rupee field here is an exact decimal the API sent as
              text (hard rule 7); `formatINRExact` groups the digits and never parses them. */}
          <div>
          <dl className="divide-y divide-line border-y border-line">
            {/* The cap is always about the month we are in, whatever month the page shows. */}
            <CapFact
              label="Spent this month"
              value={formatINRExact(data.spend_used_inr)}
              note={`${formatDecimal(data.minutes_used)} minutes`}
            />
            <CapFact
              label="Limit in force"
              value={formatINRExact(data.effective_cap_spend_inr)}
              note={
                data.effective_cap_minutes === null
                  ? "no minute limit"
                  : `${formatCount(data.effective_cap_minutes)} minutes`
              }
            />
            <CapFact
              label="Our limit"
              value={formatINRExact(data.plan_cap_spend_inr)}
              note={
                data.plan_cap_minutes === null
                  ? "no minute limit"
                  : `${formatCount(data.plan_cap_minutes)} minutes`
              }
            />
            {/* Theirs, and only they can move it — the one line that decides whether this
                button can help at all. No link to change it: this column is the
                client's own instruction to stop them at a figure, and the operator
                console has no route that writes it (see `billing/cap_routes.py`). A link
                here would promise a control that does not exist. */}
            <CapFact
              label="Their own limit"
              value={formatINRExact(data.client_cap_spend_inr)}
              note={
                data.client_cap_minutes === null
                  ? "no minute limit"
                  : `${formatCount(data.client_cap_minutes)} minutes`
              }
            />
          </dl>
          {data.trial_active && (
            <p className="mt-2 text-meta text-ink-muted">On a free trial, no rupees count towards the limit.</p>
          )}
          {/* "Raise the ceiling first" says where. Only OUR ceiling is ours to move:
              `PUT /v1/billing/caps` is client-realm and stays that way. */}
          <Link href={`/admin/tenants/${tenantId}/commercials#${ROW.terms}`} className={`${TEXT_ACTION} mt-1`}>
            Change our limit
          </Link>
          </div>

          {/* The SERVER's before/after and the numbers that decided it. `capped: true`
              after a recompute is the route working, so it is rendered as an explanation
              rather than as a failure. */}
          {recompute.data ? (
            <WriteReceipt againLabel="Check again" onAgain={recompute.reset}>
            <NoticeBox
              tone={recompute.data.capped ? "warn" : "ok"}
              title={
                recompute.data.capped
                  ? "Checked. This client is still over the limit"
                  : recompute.data.capped_before
                    ? "Checked. Calls can go out again"
                    : "Not over the limit. Calls can go out."
              }
            >
              {recompute.data.capped ? (
              <p className="mt-1">
                {`They have spent ${formatINRExact(recompute.data.spend_used_inr)} of ${formatINRExact(
                      recompute.data.effective_cap_spend_inr,
                    )} this month, so the limit in force is still the smaller number. Raise ours, or ask them to raise theirs, and check again.`}
              </p>
              ) : (
                <Why label="Details" className="mt-1">
                  {recompute.data.capped_before
                    ? "Their next call is allowed. Campaigns start again by themselves."
                    : "They were not over it before this check either. Campaigns run as they did."}
                </Why>
              )}
            </NoticeBox>
            </WriteReceipt>
          ) : (
          <Disclosure
            variant="inline"
            headingLevel={4}
            title="Check the limit again"
            // Open where it can be the next step: a client this stops, or two flags that disagree.
            defaultOpen={data.capped || directoryCapped !== data.capped}
            className="border-t border-line"
          >
          <div className="space-y-4">
            {/* WHAT IT DOES AND WHAT IT CANNOT DO, before the click. The second half is
                what stops this being read as an "un-cap" button. */}
            <div className="text-body">
              <p className="font-semibold text-ink">This only checks. It does not lift the limit.</p>
              <p className="mt-1 text-ink-muted">
                Compares what they spent this month with today&apos;s limit. A client still over it
                stays stopped, so raise the limit first. Incoming calls are never affected.
              </p>
            </div>
            <ActionButton
              variant="secondary"
              disabled={!write.allowed}
              onClick={() => {
                resetIfSettled(recompute);
                setAsking(true);
              }}
            >
              Check this client&apos;s limit again
            </ActionButton>
            <RestrictionNote reason={write.reason} />
          </div>
          </Disclosure>
          )}
          {asking && (
            <ConfirmDialog
              title="Check this client's spending limit again?"
              confirmLabel="Check again"
              pendingLabel="Checking…"
              tone="primary"
              status={recomputeFeedback.status}
              error={recompute.error}
              onCancel={() => setAsking(false)}
              onConfirm={() => recompute.mutate(undefined, { onSuccess: () => setAsking(false) })}
            >
              Under the limit, the outgoing calls and campaigns of {clientName} start again at once. At or
              over it, they stop.
            </ConfirmDialog>
          )}
        </div>
      )}
    </ClientRow>
  );
}

/** One cap figure with the minute ceiling that goes with it — rupees and minutes are two
 * ceilings, and `LEAST` is taken over each independently. The amounts end on one edge, so
 * four of them read down as a column. */
function CapFact({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="min-w-0 text-body text-ink-muted">{label}</dt>
      <dd className="shrink-0 text-right text-body tabular-nums text-ink">
        <span className="font-semibold">{value}</span>
        <span className="block text-meta text-ink-muted">{note}</span>
      </dd>
    </div>
  );
}
