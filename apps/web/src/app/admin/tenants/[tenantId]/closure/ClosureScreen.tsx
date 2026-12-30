"use client";

import Link from "next/link";

import { Section } from "@/components/console/section";
import { useState } from "react";
import { Undo2 } from "lucide-react";

import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCountOf,
  formatINRExact,
  formatIST,
  formatISTStamp,
  hasNonZeroDigit,
} from "@/components/ui";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { Why } from "@/components/why";
import { Panel } from "@/components/console/panel";
import { useAdminAccess } from "@/app/admin/access";
import { adminSession, useCachedTenant } from "@/lib/api/admin";
import {
  useClosure,
  useCloseAccount,
  useRestoreAccount,
  useSignupBlock,
  type Closure,
} from "@/lib/api/closure";
import { useTenantErasures } from "@/lib/api/erasure";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useRowSurface } from "@/app/c/[slug]/agents/rowSurface";
import { noFill } from "@/lib/copilot/types";

import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { RowParts } from "../clientRows";
import { ErasurePanel } from "./ErasurePanel";

/**
 * Closing a client business, taking it back, and — once closed — erasing it (D-538, D-546).
 *
 * The screen's job beyond its buttons is to say WHAT HAPPENS NEXT AND BY WHEN. The deadline
 * and the countdown (`erase_after`, `days_remaining`) are the server's, read off the same
 * clock as the hourly erasure sweep, and are never recomputed here: a countdown to
 * destruction derived on the viewer's laptop disagrees with the sweep.
 *
 * Reopening is one click with no confirmation, matching the API: the step-up exists to stop
 * an unattended console ENDING a relationship, and a second factor on the recovery path
 * means the operator who closed the wrong client cannot fix it from where they stand.
 *
 * It does not promise the client's telephone number stops ringing, because it does not:
 * the provider still points it at the agent until that is arranged.
 */
export function ClosureScreen({ tenantId }: { tenantId: string }) {
  // The cache only: on an erased client the layout's read is a 404 it deliberately mounts past.
  const tenantQuery = useCachedTenant(tenantId);
  const closure = useClosure(tenantId);
  const restore = useRestoreAccount(tenantId);
  // The answer swaps the closed panels for the close form, so it is said in a toast.
  const restoreFeedback = useActionFeedback(restore, {
    errorDisplay: "inline",
    successToast: "Open again. Erasure cancelled, and the client emailed.",
  });
  const erasures = useTenantErasures(adminSession(), tenantId, closure.data?.closed_at != null);
  const write = useAdminAccess("admin:tenants", "close or reopen a client account");
  // `ops:manage` is the superadmin marker the API checks IN ADDITION to `admin:tenants`
  // before it will erase; previewed so the reason is on screen before anything is typed.
  const erase = useAdminAccess("ops:manage", "erase a client's data");

  /*
   * No fields: every control here ends a relationship (and starts a clock that ends in the
   * destruction of records), reverses one, or erases. The closure REASON is declared as a
   * fact because "why was this closed" is what an operator asking is here for, and it was
   * written by us.
   */
  useRowSurface({
    route: "/admin/tenants/{id}/closure",
    title: "Closing the account",
    realm: "admin",
    fields: [],
    facts: closure.data
      ? [
          { key: "tenant_id", label: "Tenant id", value: tenantId },
          { key: "client", label: "Client", value: tenantQuery.data?.name ?? "could not be read" },
          { key: "status", label: "Account status", value: closure.data.status },
          { key: "closed_at", label: "Closed at", value: formatISTStamp(closure.data.closed_at, "not closed") },
          { key: "reason", label: "Why it was closed", value: closure.data.reason ?? "none recorded" },
          {
            key: "erase_after",
            label: "Records are erased on",
            value: formatISTStamp(closure.data.erase_after, "no erasure scheduled"),
          },
          {
            key: "days_remaining",
            label: "Whole days until the erasure is due",
            value:
              closure.data.days_remaining == null
                ? "not applicable"
                : String(closure.data.days_remaining),
          },
          {
            key: "restorable",
            label: "Can this close still be undone (nothing has been erased)",
            value: closure.data.restorable ? "yes" : "no",
          },
          {
            key: "erased_at",
            label: "Records were erased at",
            value: formatISTStamp(closure.data.erased_at, "not erased"),
          },
          {
            key: "may_close",
            label: "May this operator close or reopen the account",
            value: write.allowed ? "yes" : "no",
          },
          {
            key: "may_erase",
            label: "May this operator erase the account's data (needs ops:manage too)",
            value: erase.allowed ? "yes" : "no",
          },
        ]
      : [
          {
            key: "closure",
            label: "This account's closure state",
            value: closure.error ? "could not be read" : "still loading",
          },
        ],
    apply: noFill,
  });

  if (closure.isLoading)
    return (
      <Skeleton rows={5} />
    );
  // §52: "Not closed" printed over a 503, next to a Close button, is how an account gets
  // closed twice — or how an operator concludes a closure they filed never took. A re-read that
  // failed over an answer we have keeps the page, and the reason being typed on it.
  if (closure.error && !closure.data)
    return (
      <ProblemNotice what="The closing record did not load." error={closure.error} onRetry={() => closure.refetch()} />
    );
  if (!closure.data)
    return (
      <EmptyState message="This client's closure state was not found." />
    );

  // The erasure's own record is read apart from the closure's and can be ahead of it. Once it
  // says the records are gone, nothing here may still count down to it or offer a way back.
  const finished = erasures.data?.find((row) => row.status === "completed");
  const record: Closure =
    closure.data.erased_at == null && finished
      ? { ...closure.data, erased_at: finished.completed_at ?? finished.requested_at, restorable: false }
      : closure.data;
  // Filed by hand before its date, it is worked through at once: the days left are not theirs any more.
  const erasing = erasures.data?.find((row) => row.status !== "completed") !== undefined;
  const name = tenantQuery.data?.name ?? "this client";
  const reopenable = record.closed_at != null && record.erased_at == null && record.restorable;

  return (
    <RowParts>
      {closure.error ? (
        <div>
          <ProblemNotice what="The closing record did not refresh." error={closure.error} onRetry={() => closure.refetch()} />
        </div>
      ) : null}
      {record.erased_at != null ? (
        <>
          <ErasedNotice erasedAt={record.erased_at} />
          <SignupBlock tenantId={tenantId} blocked={record.signups_blocked} write={write} />
          <ErasurePanel tenantId={tenantId} tenantName={name} access={erase} />
        </>
      ) : record.closed_at != null ? (
        <>
          {/* The erasure panel below says that the read failed and tries it again. */}
          <ClosedPanel record={record} erasing={erasing} unread={erasures.error != null && !erasures.data} />
          <SignupBlock tenantId={tenantId} blocked={record.signups_blocked} write={write} />
          {reopenable && (
            <Panel className="space-y-3">
              <p className="text-body text-ink-muted">
                Reopening cancels the erasure and emails the client. Their campaigns, Follow-ups and
                calls about bookings stay off until they start them. Call-backs that were waiting are
                not made.{" "}
                <InfoTip label="reopening">
                  <p>
                    One click and no confirmation, deliberately: reopening destroys nothing,
                    and it is the way back from the mistake the closing confirmation exists
                    to prevent.
                  </p>
                </InfoTip>
              </p>
              <ActionButton
                type="button"
                status={restoreFeedback.status}
                pendingLabel="Reopening…"
                successLabel="Reopened"
                disabled={!write.allowed}
                onClick={() => restore.mutate()}
              >
                <Undo2 className="h-4 w-4" aria-hidden />
                Reopen the account
              </ActionButton>
              <RestrictionNote reason={write.reason} />
              {restore.error != null && <ProblemNotice error={restore.error} />}
            </Panel>
          )}
          <ErasurePanel tenantId={tenantId} tenantName={name} access={erase} />
        </>
      ) : record.status === "churned" ? (
        /* Ended by the pre-D-546 status switch: churned with no closure date. The server
           refuses a close here (`tenant_not_closeable`), so the form is not offered. */
        <>
          <Panel>
            <p className="max-w-prose text-body text-ink-muted">
              Closed before closures had an erasure date. Already stopped; nobody can sign in.
            </p>
          </Panel>
          <ErasurePanel tenantId={tenantId} tenantName={name} access={erase} />
        </>
      ) : (
        <CloseForm
          tenantId={tenantId}
          tenantName={name}
          write={write}
          forfeitedInr={record.forfeited_credit_inr}
        />
      )}
    </RowParts>
  );
}

/** The state in a few words, off the server's clock. Null for an account nobody has closed. */
export function closureWords(record: Closure, erasing = false): string | null {
  if (record.erased_at != null) return "Erased";
  if (record.closed_at == null) return null;
  if (erasing) return "Closed, being erased";
  if (record.days_remaining == null) return "Closed";
  if (record.days_remaining === 0) return "Closed, erasure due today";
  return `Closed, ${formatCountOf(record.days_remaining, "day")} to undo`;
}

/** Past the point of any undo. Said once, plainly, with nothing to press. */
function ErasedNotice({ erasedAt }: { erasedAt: string }) {
  return (
    <Panel>
    <NoticeBox
      tone="stop"
      title="This client's records have been erased"
    >
      <p className="mt-1 text-meta opacity-90">
        The erasure ran on {formatIST(erasedAt, { year: true })}. It cannot be undone and the account cannot
        be reopened. What remains is the erasure certificate, below.
      </p>
    </NoticeBox>
    </Panel>
  );
}

/**
 * A closed account: what happens next and by when. The deadline is stated as the date
 * (what the client was told) and the whole days left (what makes it a decision).
 */
function ClosedPanel({
  record,
  erasing,
  unread,
}: {
  record: Closure;
  erasing: boolean;
  /** Whether an erasure is filed could not be read, so the days left may not be theirs. */
  unread: boolean;
}) {
  const undo = !record.restorable
    ? "none. This close can no longer be undone"
    : unread
      ? "not known until the erasure record below loads"
      : erasing
      ? "only until the erasure starts, which is any moment now"
      : record.days_remaining == null
        ? "no erasure is scheduled, so there is no deadline"
        : record.days_remaining === 0
          ? "due today. The next hourly sweep will file the erasure"
          : formatCountOf(record.days_remaining, "day");
  return (
    <Panel>
    <NoticeBox
      tone="stop"
      title={
        erasing
          ? "Closed. Their records are being erased now"
          : record.erase_after
            ? `Closed. Records are erased on ${formatIST(record.erase_after, { year: true })}`
            : "Closed. No erasure is scheduled"
      }
    >
      <dl className="mt-2 space-y-1 text-meta opacity-90">
        <div>
          <dt className="inline font-semibold">Closed at: </dt>
          <dd className="inline">{record.closed_at ? formatIST(record.closed_at, { year: true }) : "—"}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Reason given to the client: </dt>
          <dd className="inline">{record.reason ?? "none recorded"}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Time left to undo: </dt>
          <dd className="inline">{undo}</dd>
        </div>
      </dl>
      <p className="mt-2 text-meta">
        Nobody answers their numbers now. Each number we rent for them is released before its next
        rent day, within 30 days. Reopen before then to keep it.
      </p>
    </NoticeBox>
    </Panel>
  );
}

/**
 * Closed for abuse: whether this account's owners may open a new one. Offered on every closed
 * account, erased or not, because an owner can close it themselves before we do.
 */
function SignupBlock({
  tenantId,
  blocked,
  write,
}: {
  tenantId: string;
  blocked: boolean;
  write: ReturnType<typeof useAdminAccess>;
}) {
  const block = useSignupBlock(tenantId);
  const feedback = useActionFeedback(block, {
    errorDisplay: "inline",
    successToast: (_data, on) => (on ? "Its owners cannot open a new account." : "Its owners can sign up again."),
  });
  return (
    <Panel className="space-y-3">
      <p className="max-w-prose text-body text-ink-muted">
        {blocked
          ? "Closed for abuse: its owners cannot open a new account, by email, Google or an invite as owner. This stays after the erasure."
          : "Its owners can open a new account. If this one was closed for abuse, stop them here."}
      </p>
      {block.error != null && <ProblemNotice error={block.error} />}
      <ActionButton
        variant="secondary"
        status={feedback.status === "success" ? "idle" : feedback.status}
        pendingLabel="Saving…"
        disabled={!write.allowed}
        onClick={() => feedback.run(!blocked)}
      >
        {blocked ? "Let them sign up again" : "Closed for abuse: block new accounts"}
      </ActionButton>
    </Panel>
  );
}

/**
 * The close itself. What it does is stated ABOVE the controls, verbatim, because it is the
 * consequence of the button. The typed word is not the guard (the `X-Confirm-Action` header
 * and `admin:tenants` are); it stops a mis-click and proves the sentence was in front of
 * the operator.
 */
function CloseForm({
  tenantId,
  tenantName,
  write,
  forfeitedInr,
}: {
  tenantId: string;
  tenantName: string;
  write: ReturnType<typeof useAdminAccess>;
  /** The unused credit the client loses on closure (D-699), as the server's DIGITS. */
  forfeitedInr: string;
}) {
  const close = useCloseAccount(tenantId);
  // The form leaves with the answer, so the answer is said in a toast.
  const closeFeedback = useActionFeedback(close, {
    errorDisplay: "inline",
    successToast: `${tenantName} is closed. The client is emailed.`,
  });
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [forAbuse, setForAbuse] = useState(false);
  const reasonMissing = reason.trim().length < 3;
  const wordMissing = !confirmationMatches(typed, "CLOSE");
  const blocked = reasonMissing || wordMissing;
  const touched = reason !== "" || typed !== "" || forAbuse;
  useUnsavedGuard(touched && close.data == null);

  return (
    <Section panel headingLevel={3} title={`Close ${tenantName}`}>
      <form
        className="max-w-prose space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // `graceDays: null` sends no `grace_days`, so the server's GRACE_DAYS stays the
          // one place the window is decided.
          close.mutate({ reason: reason.trim(), graceDays: null, forAbuse });
        }}
      >
        <div>
          <p className="text-body text-ink [text-wrap:pretty]">
            Stops the account now. Calls, transcripts and leads are erased on a set date. Undo here
            until then.
          </p>
          <Why label="What closing does" className="mt-1">
            Nobody at the client can sign in, no outgoing call or campaign runs, no agent can be
            published and no invite can be sent or used. The client is emailed, and messaged on
            WhatsApp if they opted in. Nothing is deleted on the day you close. Their numbers stop
            answering that day, and each one we rent for them is released before its next rent day,
            within 30 days, unless you reopen.
          </Why>
        </div>

        <NoticeBox tone={hasNonZeroDigit(forfeitedInr) ? "warn" : "neutral"}>
          <p className="text-body">
            Unused credit: <strong>{formatINRExact(forfeitedInr)}</strong>. Lost on closing, not refunded.
          </p>
          <Why className="mt-1">
            The Refund Policy says so when the client leaves, or broke our rules. It is owed back when
            we end the agreement for our own reasons, when the client did not accept new terms or a new
            supplier, and for a charge made in error. Refund it on{" "}
            <Link href={`/admin/tenants/${tenantId}/credits`} className="font-semibold underline underline-offset-2">
              Credits
            </Link>{" "}
            before you close.
          </Why>
        </NoticeBox>

        <RestrictionNote reason={write.reason} />

        <div>
          <label htmlFor="closure-reason" className={FIELD_LABEL}>
            Why this account is closing
          </label>
          <textarea
            id="closure-reason"
            required
            aria-describedby="closure-reason-hint"
            rows={3}
            maxLength={500}
            value={reason}
            disabled={!write.allowed}
            onChange={(event) => {
              setReason(event.target.value);
              resetIfSettled(close);
            }}
            className={`${FIELD} block`}
          />
          <span id="closure-reason-hint" className={FIELD_HINT}>
            Required. The client&apos;s email quotes it, so write it for them.
          </span>
        </div>

        <label className="flex items-start gap-2 text-body text-ink touch:min-h-11">
          <input
            type="checkbox"
            checked={forAbuse}
            disabled={!write.allowed}
            onChange={(event) => {
              setForAbuse(event.target.checked);
              resetIfSettled(close);
            }}
            className="mt-1 h-4 w-4 rounded border-line accent-brand-strong touch:h-5 touch:w-5"
          />
          <span>
            Closed for abuse
            <span className="block text-meta text-ink-muted">
              Its owners cannot open a new account with the same login or email, also after the erasure.
              You can lift it here later.
            </span>
          </span>
        </label>

        <TypedConfirmation
          phrase="CLOSE"
          hint={`For ${tenantName}. Undo is possible until the erasure date.`}
          value={typed}
          onChange={(value) => {
            setTyped(value);
            resetIfSettled(close);
          }}
          disabled={!write.allowed}
        />

        {close.error != null && <ProblemNotice error={close.error} />}
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton
            type="submit"
            variant="danger"
            status={closeFeedback.status}
            pendingLabel="Closing…"
            successLabel="Closed"
            disabled={blocked || !write.allowed}
            className="max-sm:w-full"
          >
            Close this account
          </ActionButton>
          {blocked && write.allowed && (
            <span className={`text-meta ${touched ? "text-warn" : "text-ink-muted"}`}>
              {reasonMissing
                ? "Say why. The client is sent it."
                : "Type CLOSE to go on."}
            </span>
          )}
        </div>
      </form>
    </Section>
  );
}
