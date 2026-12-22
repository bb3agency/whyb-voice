"use client";

import Link from "next/link";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FormEnd, WriteReceipt } from "@/components/admin/writeEnd";
import { InfoTip } from "@/components/console/infoTip";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { Why } from "@/components/why";
import {
  Disclosure,
  FIELD,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCount,
  formatINRExact,
} from "@/components/ui";
import { useAdminAccess } from "@/app/admin/access";
import { useCaps } from "@/lib/api/caps";
import { useRecomputeSpendCap, viewAsSession } from "@/lib/api/admin";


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
 */
export function SpendCapPanel({
  tenantId,
  slug,
  directoryCapped,
}: {
  tenantId: string;
  slug: string;
  directoryCapped: boolean;
}) {
  const caps = useCaps(viewAsSession(slug));
  const recompute = useRecomputeSpendCap(tenantId);
  const recomputeFeedback = useActionFeedback(recompute, { errorDisplay: "inline" });
  // `ops:manage`, not `admin:tenants` — this is the one control on this screen whose route
  // lives under `/v1/ops`, and only `superadmin` holds it (core/rbac.py). Gating it with
  // the panel's neighbours would offer an `operator` a button whose only outcome is a 403.
  const write = useAdminAccess("ops:manage", "recompute a client's spend cap");
  const [confirm, setConfirm] = useState("");

  const data = caps.data;
  const ready = confirm === "RECOMPUTE";

  return (
    <Section
      panel
      headingLevel={3}
      title="Spend cap"
      action={data ? <StatusPill tone={data.capped ? "stop" : "ok"}>{data.capped ? "Capped" : "Not capped"}</StatusPill> : undefined}
    >
      {caps.error ? (
        <>
          <p className="mb-3 text-body text-ink-muted">
            The cap state could not be read, so nothing is offered here.
          </p>
          <ProblemNotice what="The spending limit did not load." error={caps.error} onRetry={() => caps.refetch()} />
        </>
      ) : caps.isLoading || !data ? (
        <Skeleton rows={3} />
      ) : (
        <div className="space-y-4">
          {data.capped ? (
            <NoticeBox tone="stop" title="Outbound calling is STOPPED for this client by the spend cap">
              <p className="mt-1">Outgoing calls are refused. Incoming calls carry on.</p>
            </NoticeBox>
          ) : (
            <p className="text-body text-ink-muted">
              Other blockers are under Compliance, on Before their first call.
            </p>
          )}
          {/* The two flags come from different predicates and CAN disagree; when they
              do, the reason is almost always a row still stamped with a closed billing
              month. Saying so turns a confusing screen into a diagnosis. */}
          {directoryCapped !== data.capped && (
            <NoticeBox tone="neutral">
              The client directory says {directoryCapped ? "capped" : "not capped"}, which disagrees.
              Usually a row left from a closed month.{" "}
              <InfoTip label="the directory badge">
                The badge reads the flag without checking its billing month; this panel applies
                the gate&apos;s month test. Recomputing writes nothing for such a row.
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
              note={`${data.minutes_used} minutes`}
            />
            <CapFact
              label="Ceiling in force"
              value={formatINRExact(data.effective_cap_spend_inr)}
              note={
                data.effective_cap_minutes === null
                  ? "no minute ceiling"
                  : `${formatCount(data.effective_cap_minutes)} minutes`
              }
            />
            <CapFact
              label="Our ceiling"
              value={formatINRExact(data.plan_cap_spend_inr)}
              note={
                data.plan_cap_minutes === null
                  ? "no minute ceiling"
                  : `${formatCount(data.plan_cap_minutes)} minutes`
              }
            />
            {/* Theirs, and only they can move it — the one line that decides whether this
                button can help at all. No link to change it: this column is the
                client's own instruction to stop them at a figure, and the operator
                console has no route that writes it (see `billing/cap_routes.py`). A link
                here would promise a control that does not exist. */}
            <CapFact
              label="Their own ceiling"
              value={formatINRExact(data.client_cap_spend_inr)}
              note={
                data.client_cap_minutes === null
                  ? "no minute ceiling"
                  : `${formatCount(data.client_cap_minutes)} minutes`
              }
            />
          </dl>
          {data.trial_active && (
            <p className="mt-2 text-meta text-ink-muted">On a free trial, no rupees count against the cap.</p>
          )}
          {/* "Raise the ceiling first" says where. Only OUR ceiling is ours to move:
              `PUT /v1/billing/caps` is client-realm and stays that way. */}
          <Link href={`/admin/tenants/${tenantId}/commercials`} className={`${TEXT_ACTION} mt-1`}>
            Change our ceiling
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
                  ? "Recomputed. This client is still capped"
                  : recompute.data.capped_before
                    ? "Recomputed. The cap is released"
                    : "Not capped. Calls can go out."
              }
            >
              {recompute.data.capped ? (
              <p className="mt-1">
                {`They have spent ${formatINRExact(recompute.data.spend_used_inr)} of ${formatINRExact(
                      recompute.data.effective_cap_spend_inr,
                    )} this month, so the ceiling in force is still the smaller number. Raise it (or ask them to raise theirs, if the effective ceiling is the client's) and run this again.`}
              </p>
              ) : (
                <Why label="Details" className="mt-1">
                  {recompute.data.capped_before
                    ? "Their next call is allowed. Campaigns start again by themselves."
                    : "They were not capped before this check either. Campaigns run as they did."}
                </Why>
              )}
            </NoticeBox>
            </WriteReceipt>
          ) : (
          <Disclosure
            variant="inline"
            headingLevel={4}
            title="Recompute the cap"
            // Open where it can be the next step: a client this stops, or two flags that disagree.
            defaultOpen={data.capped || directoryCapped !== data.capped}
            className="border-t border-line"
          >
          <form
            className="space-y-4"
            // A typed confirmation is the only gate and it is not a rule about an answer,
            // so there is nothing for `useFormValidation` to word. `noValidate` all the
            // same, so a rule added later cannot be answered by the browser.
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              recompute.mutate(undefined, { onSuccess: () => setConfirm("") });
            }}
          >
            {/* WHAT IT DOES AND WHAT IT CANNOT DO, before the click. The second half is
                what stops this being read as an "un-cap" button. */}
            <div className="text-body">
              <div className="min-w-0">
                <p className="text-body font-semibold text-ink">
                  This checks the cap again. It does not lift it.
                </p>
                <p className="mt-1 text-ink-muted">
                  Re-checks this month&apos;s metered usage against today&apos;s ceiling; a
                  client still over it stays stopped, so raise the ceiling first. This client
                  only. It never moves a counter and never affects incoming calls.
                </p>
              </div>
            </div>

            <label className="block">
              <span className={FIELD_LABEL}>Type RECOMPUTE to confirm</span>
              <input
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                disabled={!write.allowed}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className={`${FIELD} font-mono`}
              />
            </label>

            <FormEnd error={recompute.error}>
              <ActionButton
                type="submit"
                variant="secondary"
                status={recomputeFeedback.status}
                pendingLabel="Recomputing…"
                successLabel="Recomputed"
                disabled={!write.allowed || !ready}
                waitingFor={write.allowed && !ready ? "Type RECOMPUTE first." : null}
              >
                Recompute this client&apos;s spend cap
              </ActionButton>
              <RestrictionNote reason={write.reason} />
            </FormEnd>
          </form>
          </Disclosure>
          )}
        </div>
      )}
    </Section>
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
