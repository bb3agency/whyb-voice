"use client";

import { KeepRoom } from "@/components/arc/waiting";
import { ServiceLogo } from "@/components/console/serviceLogo";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { StatusPill, sentenceCase } from "@/components/admin/kit";
import { LeaveDraftDialog } from "@/components/admin/leaveDraft";
import { Refused } from "@/components/admin/readFailure";
import { FormEnd } from "@/components/admin/writeEnd";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { Section, TEXT_DANGER_LOOK } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { FileDrop } from "@/components/fileDrop";
import { lookup } from "@/lib/lookup";
import { CopyButton } from "@/components/interior/copy-button";
import {
  Disclosure,
  FIELD,
  FIELD_LABEL,
  Fact,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  PRIMARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatCountOf,
  formatINRExact,
  formatIST,
} from "@/components/ui";
import {
  DISPUTES_LIMIT,
  EVIDENCE_KINDS,
  RECENT_PAYMENTS_LIMIT,
  type Dispute,
  useAcceptDispute,
  useContestDispute,
  useDisputes,
  usePaymentStatus,
  useRecentPayments,
  useRunReconciliation,
} from "@/lib/api/adminPayments";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import { API_BASE } from "@/lib/api/client";

/**
 * `payment_admin_routes._EVIDENCE_TYPES`, `_EVIDENCE_MAX_BYTES` and `EVIDENCE_MAX_FILES`:
 * what the API accepts, checked here too so a refusal comes before the upload.
 */
const EVIDENCE_ACCEPT = "application/pdf,image/jpeg,image/png";
const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
const EVIDENCE_MAX_FILES = 5;
/** `payment_admin_routes.contest`'s own bound on the summary. */
const SUMMARY_MAX = 1000;

/** The API host Razorpay posts to is this deployment's own API (`API_BASE`), never a written-in
 *  production address that would be wrong in every other environment; the path comes from the status read. */
const WEBHOOK_HOST = API_BASE;

/** Razorpay's own method codes, as a person writes them. */
const METHODS: Record<string, string> = {
  upi: "UPI",
  emi: "EMI",
  netbanking: "Net banking",
  card: "Card",
  wallet: "Wallet",
  paylater: "Pay later",
};

const TEXT_LINK =
  "rounded-sm text-brand-strong underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand dark:text-brand-bright";

/**
 * Payments (D-699): is Razorpay set up and in which mode, what to register as the webhook,
 * the payment alarms, the reconciliation, recent payments and every client's disputes.
 * Refunds stay on each client's credits page.
 *
 * Disputes come first after the set-up: an open dispute has a respond-by date and money
 * held against it, while reconciliation runs on its own every day.
 */
export function PaymentsScreen() {
  const access = useAdminAccess("org:read", "see payments");
  const operator = useAdminAccess("admin:tenants", "act on payments");
  const status = usePaymentStatus(!access.refused);
  const [showRecent, setShowRecent] = useState(false);
  const recent = useRecentPayments(showRecent && !access.refused);
  const [showClosed, setShowClosed] = useState(false);
  const disputes = useDisputes(showClosed, !access.refused);
  const reconcile = useRunReconciliation();
  // The refusal and the counts are both printed under the section.
  const reconcileFeedback = useActionFeedback(reconcile, { errorDisplay: "inline" });

  // An answer to the bank whose reply was lost: once the list, read again, has it no more, the row and
  // the question on it are gone, and this says what that means.
  const { toast } = useToast();
  const [inDoubt, setInDoubt] = useState<Dispute | null>(null);
  const settled = inDoubt !== null && disputes.data !== undefined && !disputes.data.some((d) => d.dispute_id === inDoubt.dispute_id);
  useEffect(() => {
    if (!settled || inDoubt === null) return;
    toast({
      kind: "info",
      title: `${inDoubt.tenant_name ?? "The client"}: the dispute is not open any more`,
      description: "Show resolved disputes says how it ended.",
    });
    setInDoubt(null);
  }, [settled, inDoubt, toast]);

  if (access.refused) {
    return (
      <PageStack>
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      </PageStack>
    );
  }

  const setUpDone =
    status.data !== undefined &&
    status.data.online_payments_available &&
    status.data.key_id_set &&
    status.data.key_secret_set &&
    status.data.webhook_secret_set &&
    status.data.provider_orders_available &&
    (!status.data.mode || !status.data.key_id_mode || status.data.mode === status.data.key_id_mode);
  const owed = (disputes.data ?? []).filter(
    (d) => d.status === "open" || (d.status === "under_review" && d.action_required),
  );
  const firstDue = owed.reduce<string | null>(
    (soonest, d) => (d.respond_by && (soonest === null || Date.parse(d.respond_by) < Date.parse(soonest)) ? d.respond_by : soonest),
    null,
  );

  return (
    <PageStack>
      <PageTop
        summaryPending={status.isLoading && "Razorpay is taking payments in live mode. 1 dispute needs an answer by 24 Dec."}
        summary={
          <>
            {status.data ? (
              status.data.online_payments_available ? (
                <>
                  Razorpay is taking payments
                  {status.data.mode ? (
                    <>
                      {" "}
                      in <b>{status.data.mode}</b> mode
                    </>
                  ) : (
                    ", mode not known"
                  )}
                  .{" "}
                </>
              ) : (
                <>
                  <b>Payments are not available.</b>{" "}
                </>
              )
            ) : null}
            {owed.length > 0 ? (
              <>
                <b>
                  {owed.length} {owed.length === 1 ? "dispute needs" : "disputes need"} an answer
                </b>
                {firstDue ? (isLate(firstDue) ? <>. The first was due {formatIST(firstDue)}</> : <> by {formatIST(firstDue)}</>) : null}.{" "}
              </>
            ) : null}
            Refunds are on each client&apos;s Credits page.
          </>
        }
      />

      <RestrictionNote reason={operator.reason} />

      {/* The disputes carry a bank's deadline, so they lead; the set-up and the nightly check
          stand beside them. */}
      <PageColumns
        side={
          <>
      <Section
        panel
      title={
        <span className="inline-flex items-center gap-2 align-middle">
          <ServiceLogo service="razorpay" className="h-5 w-5" />
          Razorpay set-up
        </span>
      }
    >
        {status.isLoading ? (
          <Skeleton rows={3} label="Reading the payment set-up" />
        ) : status.data ? (
          <div className="space-y-4">
            <NoticeBox
              tone={status.data.online_payments_available ? "ok" : "warn"}
              title={
                status.data.online_payments_available
                  ? status.data.mode
                    ? `Taking payments in ${status.data.mode} mode`
                    : "Taking payments. Mode not known"
                  : "Payments are not available"
              }
            >
              {status.data.unavailable_reason && <p>Reason: {status.data.unavailable_reason}</p>}
              {status.data.mode && status.data.key_id_mode && status.data.mode !== status.data.key_id_mode && (
                <p>The key id belongs to {status.data.key_id_mode} mode, not {status.data.mode}.</p>
              )}
            </NoticeBox>
            {/* Read once, while setting Razorpay up. It opens by itself while a piece is missing. */}
            <Disclosure
              variant="inline"
              headingLevel={3}
              title="Keys and webhook"
              defaultOpen={!setUpDone}
              showLabel=""
              hideLabel=""
            >
              <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
              <Fact label="Key id">
                {status.data.key_id_set ? `Set (${status.data.key_id_mode ?? "unknown mode"})` : "Not set"}
              </Fact>
              <Fact label="Key secret">{status.data.key_secret_set ? "Set" : "Not set"}</Fact>
              <Fact label="Webhook secret">{status.data.webhook_secret_set ? "Set" : "Not set"}</Fact>
              <Fact label="Orders">
                {status.data.provider_orders_available ? "Can be created" : "Cannot be created"}
              </Fact>
            </dl>
                <div>
                  <p className="flex items-center gap-1 text-meta text-ink-muted">
                    Webhook URL
                    <InfoTip label="the webhook URL">
                      Register this address in the Razorpay dashboard, with the events below ticked.
                    </InfoTip>
                  </p>
                  {/* One line that shortens: what is used is the copy, not the reading. */}
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="min-w-0 truncate font-mono text-meta text-ink"
                      title={`${WEBHOOK_HOST}${status.data.webhook_path}`}
                    >
                      {`${WEBHOOK_HOST}${status.data.webhook_path}`}
                    </span>
                    <CopyButton value={`${WEBHOOK_HOST}${status.data.webhook_path}`} label="Copy webhook URL" />
                  </div>
                </div>
                <Disclosure
                  variant="inline"
                  headingLevel={4}
                  title="Events to tick in the Razorpay dashboard"
                  showLabel=""
                  hideLabel=""
                >
                  <ul className="space-y-1 font-mono text-meta text-ink-muted">
                    {status.data.subscribed_events.map((event) => (
                      <li key={event}>{event}</li>
                    ))}
                  </ul>
                </Disclosure>
              </div>
            </Disclosure>
          </div>
        ) : (
          <ProblemNotice error={status.error} what="The payment set-up did not load." onRetry={() => void status.refetch()} />
        )}
      </Section>

      <Section
        panel
        title="Reconciliation"
        info="Runs daily. Compares Razorpay's payments and refunds with the ledger, credits a payment whose webhook was lost, and raises an alarm for anything it cannot explain."
        description="Checks Razorpay against our records daily."
      >
        <div className="space-y-4">
          <div className="flex">
            <ActionButton
              variant="secondary-sm"
              className="max-sm:w-full"
              status={reconcileFeedback.status}
              disabled={!operator.allowed}
              pendingLabel="Running…"
              successLabel="Reconciled"
              onClick={() => reconcileFeedback.run()}
            >
              Run reconciliation now
            </ActionButton>
          </div>
          <ProblemNotice error={reconcile.error} />
          {reconcile.data && (
            <SettingRows>
              <SettingRow
                label="Checked"
                value={`${formatCountOf(reconcile.data.payments_seen, "payment")} and ${formatCountOf(reconcile.data.refunds_seen, "refund")} over ${formatCountOf(reconcile.data.window_days, "day")}`}
              />
              <SettingRow label="Credited late" value={reconcile.data.credited_late.join(", ") || "None"} />
              <SettingRow
                label="Refunds recorded late"
                value={reconcile.data.refunds_recorded_late.join(", ") || "None"}
              />
              <SettingRow
                label="Disputes recorded late"
                value={(reconcile.data.disputes_recorded_late ?? []).join(", ") || "None"}
              />
              <SettingRow label="Unexplained" value={reconcile.data.unexplained.join(", ") || "None"} />
              <SettingRow
                label="Settlements"
                value={`${formatCount(reconcile.data.settlements)}, ${formatINRExact(reconcile.data.settled_inr)}`}
              />
            </SettingRows>
          )}
          {status.data && status.data.alarms.length > 0 && (
            <div>
              <h3 className="text-body font-semibold text-ink">Payment alarms, last 7 days</h3>
              <ul className="mt-2 divide-y divide-line">
                {status.data.alarms.map((alarm) => (
                  <li
                    key={`${alarm.code}-${alarm.last_seen_at}`}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-meta last:pb-0"
                  >
                    <span className="min-w-0 text-ink">
                      {sentenceCase(alarm.code.replace(/\./g, " "))}
                      <span className="block font-mono text-ink-muted [overflow-wrap:anywhere]">{alarm.code}</span>
                    </span>
                    <span className="text-ink-muted">
                      {sentenceCase(alarm.severity)}
                      {alarm.open ? ", still open" : ""}. {formatCountOf(alarm.occurrences, "time")}, last{" "}
                      {formatIST(alarm.last_seen_at)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Section>

          </>
        }
      >
      <KeepRoom name="payments.disputes">
      <Section
        panel
        title="Disputes"
        description="Chargebacks. Answer by the due date, or the bank decides alone."
      >
        {disputes.isLoading ? (
          <Skeleton rows={2} label="Loading disputes" />
        ) : disputes.data && disputes.data.length > 0 ? (
          <>
            <ul aria-label="Disputes" className="divide-y divide-line">
              {disputes.data.map((d) => (
                <DisputeRow key={d.dispute_id} dispute={d} canAct={operator.allowed} onDoubt={setInDoubt} />
              ))}
            </ul>
            {disputes.data.length >= DISPUTES_LIMIT && (
              <p className="mt-2 text-meta text-ink-muted">
                The newest {DISPUTES_LIMIT} are shown. Older ones are in the Razorpay dashboard.
              </p>
            )}
          </>
        ) : disputes.data ? (
          <EmptyState message={showClosed ? "No disputes." : "No open disputes."} />
        ) : (
          <ProblemNotice error={disputes.error} what="Disputes did not load." onRetry={() => void disputes.refetch()} />
        )}
        {/* At the foot, and only under a list that loaded: it adds rows to that list. */}
        {disputes.data ? (
          <label className="mt-3 flex min-h-8 w-fit items-center gap-2 text-meta text-ink-muted touch:min-h-11">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(e) => setShowClosed(e.target.checked)}
            />
            Show resolved disputes
          </label>
        ) : null}
      </Section>
      </KeepRoom>

      <Section
        panel
      title={
        <span className="inline-flex items-center gap-2 align-middle">
          <ServiceLogo service="razorpay" className="h-5 w-5" />
          Recent payments at Razorpay
        </span>
      }
      description="Read live from Razorpay when you ask for it."
    >
        {showRecent ? (
          recent.data ? (
            recent.data.length === 0 ? (
              <EmptyState message="No payments in the last three days." />
            ) : (
              <>
                <ul aria-label="Recent payments" className="divide-y divide-line">
                  {recent.data.map((p) => (
                    <li
                      key={p.payment_id}
                      className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 text-meta text-ink-muted">
                        <p className="text-body font-semibold text-ink">{sentenceCase(p.status)}</p>
                        <p>
                          {formatIST(new Date(p.created_at * 1000).toISOString())}
                        </p>
                        <p>
                          {p.method ? (lookup(METHODS, p.method) ?? sentenceCase(p.method)) : "Method not given"}
                          {p.international ? ", international" : ""}
                        </p>
                        <p className="font-mono [overflow-wrap:anywhere]">{p.payment_id}</p>
                      </div>
                      <div className="shrink-0 text-right text-meta text-ink-muted">
                        <p className="text-body font-semibold tabular-nums text-ink">{formatINRExact(p.amount_inr)}</p>
                        {/* Razorpay's row carries our order's client id and no name, so it links. */}
                        {p.tenant_id ? (
                          <Link href={`/admin/tenants/${encodeURIComponent(p.tenant_id)}/credits`} className={TEXT_LINK}>
                            Open their credits
                          </Link>
                        ) : (
                          "No order record"
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
                {recent.data.length >= RECENT_PAYMENTS_LIMIT && (
                  <p className="mt-2 text-meta text-ink-muted">
                    The newest {RECENT_PAYMENTS_LIMIT} are shown. Older ones are in the Razorpay
                    dashboard.
                  </p>
                )}
              </>
            )
          ) : recent.isLoading ? (
            <Skeleton rows={3} label="Reading Razorpay" />
          ) : (
            <ProblemNotice error={recent.error} what="Recent payments did not load." onRetry={() => void recent.refetch()} />
          )
        ) : (
          <button type="button" className={`${SECONDARY_BUTTON} max-sm:w-full`} onClick={() => setShowRecent(true)}>
            Load the last three days
          </button>
        )}
      </Section>
      </PageColumns>
    </PageStack>
  );
}

/** The bank's date has gone by. */
function isLate(respondBy: string): boolean {
  return Date.parse(respondBy) <= Date.now();
}

const DISPUTE_TONE: Record<string, "warn" | "stop" | "neutral" | "ok"> = {
  open: "stop",
  under_review: "warn",
  won: "ok",
  lost: "neutral",
  closed: "neutral",
};

function DisputeRow({
  dispute,
  canAct,
  onDoubt,
}: {
  dispute: Dispute;
  canAct: boolean;
  /** Nobody knows whether this one was accepted. */
  onDoubt: (dispute: Dispute) => void;
}) {
  const accept = useAcceptDispute();
  const contest = useContestDispute();
  // Both refusals are printed where the decision is made (the dialog, the form); both
  // successes close what they were made in, so the toast says what happened.
  const acceptFeedback = useActionFeedback(accept, {
    errorDisplay: "inline",
    successToast: "Dispute accepted",
    // The payer is the client itself: every payment here bought its calling credit.
    successDescription: `${dispute.tenant_name ?? "The client"} is refunded through their bank.`,
  });
  const contestFeedback = useActionFeedback(contest, {
    errorDisplay: "inline",
    successToast: "Contest sent to the bank",
  });
  const doubtful = outcomeUnknown(accept.error);
  useEffect(() => {
    if (doubtful) onDoubt(dispute);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per lost answer, for the dispute it was about
  }, [doubtful]);
  const [responding, setResponding] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const nameRef = useRef<HTMLParagraphElement>(null);
  const contestRef = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const [summary, setSummary] = useState("");
  const [kind, setKind] = useState(EVIDENCE_KINDS[0]?.value ?? "billing_proof");
  const [files, setFiles] = useState<File[]>([]);
  const [tooMany, setTooMany] = useState<string | null>(null);
  // The bank is deciding while a dispute is under review; it takes no answer then unless it asks
  // for more evidence.
  const open =
    dispute.status === "open" || (dispute.status === "under_review" && dispute.action_required);
  const formId = `dispute-${dispute.dispute_id}`;
  const full = files.length >= EVIDENCE_MAX_FILES;
  // A half-written contest is the operator's work: leaving the page asks first.
  const dirty = open && responding && (summary.trim() !== "" || files.length > 0);
  useUnsavedGuard(dirty);
  // Opening and closing the form each remove the button that was pressed.
  const wasResponding = useRef(false);
  useEffect(() => {
    if (responding) summaryRef.current?.focus();
    else if (wasResponding.current) (contestRef.current ?? nameRef.current)?.focus();
    wasResponding.current = responding;
  }, [responding]);
  const discard = () => {
    resetIfSettled(contest);
    setLeaving(false);
    setResponding(false);
    setSummary("");
    setFiles([]);
    setTooMany(null);
  };
  const shortSummary = summary.trim().length < 10;
  const waitingFor = shortSummary
    ? files.length === 0
      ? "Write at least 10 characters for the bank, and add a file."
      : "Write at least 10 characters for the bank."
    : files.length === 0
      ? "Add at least one evidence file."
      : null;

  useEffect(() => {
    if (acceptFeedback.status === "success") setAccepting(false);
  }, [acceptFeedback.status]);
  useEffect(() => {
    if (contestFeedback.status !== "success") return;
    setResponding(false);
    setSummary("");
    setFiles([]);
    setTooMany(null);
  }, [contestFeedback.status]);

  /** Holds at most `EVIDENCE_MAX_FILES`; the rest are refused here, before any upload. */
  const addFiles = (picked: File[]) => {
    const room = Math.max(0, EVIDENCE_MAX_FILES - files.length);
    const kept = picked.slice(0, room);
    const left = picked.length - kept.length;
    setFiles((held) => [...held, ...kept]);
    setTooMany(
      left > 0
        ? `A contest takes at most ${EVIDENCE_MAX_FILES} files, so ${left === 1 ? "1 file was" : `${left} files were`} not added. Remove one to add another.`
        : null,
    );
  };

  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-4 text-body font-semibold text-ink">
        <p ref={nameRef} tabIndex={-1} className="min-w-0 outline-none [overflow-wrap:anywhere]">
          <Link href={`/admin/tenants/${dispute.tenant_id}/credits`} className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">
            {dispute.tenant_name ?? dispute.tenant_id}
          </Link>
        </p>
        <p className="shrink-0 tabular-nums">{formatINRExact(dispute.amount_inr)}</p>
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-meta text-ink">
        <StatusPill tone={lookup(DISPUTE_TONE, dispute.status) ?? "neutral"}>{sentenceCase(dispute.status)}</StatusPill>
        {dispute.action_required && <StatusPill tone="warn">More evidence asked for</StatusPill>}
        {open && dispute.respond_by
          ? isLate(dispute.respond_by)
            ? `Answer was due ${formatIST(dispute.respond_by)}`
            : `Respond by ${formatIST(dispute.respond_by)}`
          : null}
      </p>
      <div className="mt-1.5 text-meta text-ink-muted">
        <p>
          {[
            dispute.reason_code ? `Reason: ${dispute.reason_code.replace(/_/g, " ")}.` : "",
            Number(dispute.hold_inr) > 0 ? `${formatINRExact(dispute.hold_inr)} held.` : "",
          ].join(" ")}
        </p>
        <p className="[overflow-wrap:anywhere]">
          Payment <span className="font-mono">{dispute.payment_id}</span>
        </p>
      </div>
      {/* Both go while a contest is written: left alone, Accept slid under the pointer that had just
          pressed Contest. Cancel brings them back. */}
      {open && canAct && !responding && (
        <div className="mt-3 flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
          <button
            ref={contestRef}
            type="button"
            className={PRIMARY_BUTTON_SM}
            aria-expanded={false}
            aria-controls={formId}
            onClick={() => setResponding(true)}
          >
            Contest
          </button>
          <ActionButton
            variant="secondary-sm"
            className={`${TEXT_DANGER_LOOK} [&:not(:disabled)]:border-danger/50! max-sm:w-full`}
            disabled={acceptFeedback.status === "pending"}
            onClick={() => setAccepting(true)}
          >
            Accept and refund
          </ActionButton>
        </div>
      )}
      {open && canAct && responding && (
        <div id={formId} className="mt-4 space-y-4 border-t border-line pt-4">
          <label className="block">
            <span className={FIELD_LABEL}>Summary for the bank</span>
            <textarea
              ref={summaryRef}
              className={FIELD}
              value={summary}
              maxLength={SUMMARY_MAX}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>
          <label className="block">
            <span className={FIELD_LABEL}>Evidence type</span>
            <select className={FIELD} value={kind} onChange={(e) => setKind(e.target.value)}>
              {EVIDENCE_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <FileDrop
            label="Evidence documents"
            hint={
              full
                ? `${EVIDENCE_MAX_FILES} of ${EVIDENCE_MAX_FILES} files chosen. Remove one to add another.`
                : `Up to ${EVIDENCE_MAX_FILES} files, PDF, JPEG or PNG, 5 MB each.`
            }
            accept={EVIDENCE_ACCEPT}
            maxBytes={EVIDENCE_MAX_BYTES}
            multiple
            disabled={contestFeedback.status === "pending" || full}
            onFiles={addFiles}
            files={files}
            onRemove={(index) => {
              setFiles((held) => held.filter((_, i) => i !== index));
              setTooMany(null);
            }}
          />
          {tooMany && (
            <p role="alert" className="text-meta text-warn">
              {tooMany}
            </p>
          )}
          <FormEnd error={contest.error}>
            <div className="flex flex-wrap items-center justify-end gap-2 max-sm:flex-col max-sm:items-stretch">
              {waitingFor ? <p className="text-meta text-ink-muted sm:mr-auto">{waitingFor}</p> : null}
              <ActionButton
                variant="secondary"
                className="max-sm:order-last max-sm:w-full"
                disabled={contestFeedback.status === "pending"}
                onClick={() => (dirty ? setLeaving(true) : discard())}
              >
                Cancel
              </ActionButton>
              <ActionButton
                className="max-sm:w-full"
                status={contestFeedback.status}
                disabled={waitingFor !== null}
                pendingLabel="Sending…"
                successLabel="Sent"
                onClick={() =>
                  contestFeedback.run({
                    disputeId: dispute.dispute_id,
                    summary,
                    evidenceKind: kind,
                    files,
                    amountInr: "",
                  })
                }
              >
                Contest with evidence
              </ActionButton>
            </div>
          </FormEnd>
        </div>
      )}
      {leaving && <LeaveDraftDialog onStay={() => setLeaving(false)} onLeave={discard} />}
      {/* The refund leaves the platform's account the moment the bank is told, so the
          operator sees the amount and the client once more before it goes. */}
      {accepting && (
        <ConfirmDialog
          title="Accept this dispute?"
          confirmLabel="Accept and refund"
          pendingLabel="Accepting…"
          successLabel="Accepted"
          cancelLabel="Keep the dispute open"
          status={acceptFeedback.status}
          error={accept.error}
          onCancel={() => {
            resetIfSettled(accept);
            setAccepting(false);
          }}
          onConfirm={() => acceptFeedback.run(dispute.dispute_id)}
        >
          <p>
            {formatINRExact(dispute.amount_inr)} goes back to {dispute.tenant_name ?? "the client"} through their
            bank, and the credit it bought is gone. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </li>
  );
}
