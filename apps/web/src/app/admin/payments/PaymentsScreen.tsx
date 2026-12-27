"use client";

import { KeepRoom } from "@/components/arc/waiting";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CreditCard, GitCompare, History, ReceiptText, RefreshCw, Scale } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { useClientNames } from "@/app/admin/ops/useClientNames";
import { FoldGroup, FoldSection, NOT_LOADED, openFold } from "@/app/c/[slug]/campaigns/FoldSection";
import { StatusPill, sentenceCase } from "@/components/admin/kit";
import { LeaveDraftDialog } from "@/components/admin/leaveDraft";
import { Refused } from "@/components/admin/readFailure";
import { FormEnd } from "@/components/admin/writeEnd";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody, RowValue } from "@/components/console/rowValue";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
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
  PRIMARY_BUTTON_SM,
  SECONDARY_BUTTON_SM,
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
 * The disputes that want an answer stand first and open: each has a respond-by date and money
 * held against it. Everything else is a row, because it runs by itself or is read when asked for.
 */
export function PaymentsScreen() {
  const access = useAdminAccess("org:read", "see payments");
  const operator = useAdminAccess("admin:tenants", "act on payments");
  const status = usePaymentStatus(!access.refused);
  const [showRecent, setShowRecent] = useState(false);
  const recent = useRecentPayments(showRecent && !access.refused);
  const [showClosed, setShowClosed] = useState(false);
  const disputes = useDisputes(false, !access.refused);
  // Every settled dispute there ever was: read when somebody asks for it.
  const every = useDisputes(true, showClosed && !access.refused);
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
      description: "Older disputes says how it ended.",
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
  const owed = (disputes.data ?? []).filter(needsAnswer);
  // The bank is deciding these, or has.
  const older = (every.data ?? disputes.data ?? []).filter((d) => !needsAnswer(d));
  const alarms = status.data?.alarms ?? [];
  const live = status.data?.mode === "live";
  const loadRecent = () => {
    setShowRecent(true);
    openFold("recent-payments");
  };

  return (
    <PageStack>
      <RestrictionNote reason={operator.reason} />

      {/* A dispute carries the bank's deadline, so it stands over everything else and never folds. */}
      <KeepRoom name="payments.disputes" className="empty:hidden">
        {disputes.isLoading ? (
          <Panel>
            <Skeleton rows={2} label="Loading disputes" />
          </Panel>
        ) : !disputes.data ? (
          <Panel>
            <ProblemNotice error={disputes.error} what="Disputes did not load." onRetry={() => void disputes.refetch()} />
          </Panel>
        ) : owed.length > 0 ? (
          <ul aria-label="Disputes" className="flex flex-col gap-3">
            {owed.map((d) => (
              <li key={d.dispute_id}>
                <Panel>
                  <OpenDispute dispute={d} canAct={operator.allowed} onDoubt={setInDoubt} />
                </Panel>
              </li>
            ))}
          </ul>
        ) : null}
      </KeepRoom>

      <div className={OPEN_ALL_UNDER}>
        <FoldGroup rows className={EVEN_ROWS}>
          <FoldSection
            id="razorpay"
            title="Razorpay"
            tone="materials"
            icon={CreditCard}
            // Open by itself while a piece is missing, since until then no client can pay, and folded
            // again as this person had left it once there is none.
            found={status.data !== undefined && !setUpDone}
            done={setUpDone && live}
            aside={
              status.data?.online_payments_available
                ? !setUpDone
                  ? "Finish the set-up"
                  : live
                    ? undefined
                    : status.data.mode
                      ? `${sentenceCase(status.data.mode)} mode`
                      : "Mode not known"
                : undefined
            }
            value={
              status.isLoading ? undefined : !status.data ? (
                NOT_LOADED()
              ) : status.data.online_payments_available ? (
                live ? "Taking payments in live mode" : "Taking payments"
              ) : (
                <RowValue chip="Not taking payments" tone="stop" />
              )
            }
          >
            <RowBody>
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
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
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
                    headingLevel={3}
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
              ) : (
                <ProblemNotice error={status.error} what="The payment set-up did not load." onRetry={() => void status.refetch()} />
              )}
            </RowBody>
          </FoldSection>

          <FoldSection
            id="older-disputes"
            title="Older disputes"
            tone="script"
            icon={History}
            value={
              disputes.data
                ? (older.length > 0 ? olderWords(older) : null) ?? (every.data ? "None" : owed.length > 0 ? "Won, lost and closed" : "None to answer now")
                : undefined
            }
          >
            <RowBody className="space-y-3">
              {older.length > 0 ? (
                <ul aria-label="Older disputes" className="divide-y divide-line">
                  {older.map((d) => (
                    <OlderDispute key={d.dispute_id} dispute={d} />
                  ))}
                </ul>
              ) : every.data ? (
                <EmptyState message="No older disputes." />
              ) : null}
              {(every.data ?? disputes.data ?? []).length >= DISPUTES_LIMIT && (
                <p className="text-meta text-ink-muted">
                  The newest {DISPUTES_LIMIT} are shown. Older ones are in the Razorpay dashboard.
                </p>
              )}
              {every.data ? null : every.isLoading ? (
                <Skeleton rows={2} label="Loading resolved disputes" />
              ) : every.error ? (
                <ProblemNotice error={every.error} what="Resolved disputes did not load." onRetry={() => void every.refetch()} />
              ) : (
                <button type="button" className={`${SECONDARY_BUTTON_SM} max-sm:w-full`} onClick={() => setShowClosed(true)}>
                  Show resolved disputes
                </button>
              )}
            </RowBody>
          </FoldSection>

          <FoldSection
            id="recent-payments"
            title="Recent payments"
            tone="details"
            icon={ReceiptText}
            value={
              recent.data
                ? `${formatCountOf(recent.data.length, "payment")}${recent.data.length >= RECENT_PAYMENTS_LIMIT ? ", the newest" : " in the last three days"}`
                : showRecent && !recent.isLoading
                  ? NOT_LOADED()
                  : "Read live from Razorpay"
            }
            action={
              showRecent ? undefined : (
                <button type="button" className={SECONDARY_BUTTON_SM} onClick={loadRecent}>
                  Load 3 days
                </button>
              )
            }
          >
            <RowBody className="space-y-3">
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
                              {p.tenant_id ? (
                                <PayerLink tenantId={p.tenant_id} />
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
                <p className="text-body text-ink-muted">Nothing is read from Razorpay until you press Load 3 days.</p>
              )}
              <p className="text-meta text-ink-muted">Refunds are on each client&apos;s Credits page.</p>
            </RowBody>
          </FoldSection>

          <FoldSection
            id="reconciliation"
            title="Match with our records"
            tone="settings"
            icon={GitCompare}
            hint="Runs daily. Compares Razorpay's payments and refunds with the ledger, credits a payment whose webhook was lost, and raises an alarm for anything it cannot explain."
            aside={
              reconcile.data && reconcile.data.unexplained.length > 0
                ? `${formatCount(reconcile.data.unexplained.length)} not explained`
                : alarms.length > 0
                  ? formatCountOf(alarms.length, "alarm")
                  : undefined
            }
            value={
              reconcile.error
                ? "Did not run"
                : reconcile.data && reconcile.data.unexplained.length === 0
                  ? "Every day, all matched"
                  : status.data
                    ? alarms.length > 0
                      ? "Every day"
                      : "Every day, no alarm in 7 days"
                    : "Every day"
            }
            action={
              <ActionButton
                variant="secondary-sm"
                status={reconcileFeedback.status}
                disabled={!operator.allowed}
                pendingLabel="Running…"
                successLabel="Done"
                onClick={() => {
                  openFold("reconciliation");
                  reconcileFeedback.run();
                }}
              >
                <RefreshCw aria-hidden className="size-3.5" />
                Run now
              </ActionButton>
            }
          >
            <RowBody className="space-y-4">
              <p className="text-body text-ink-muted">Checks Razorpay against our records daily.</p>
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
            </RowBody>
          </FoldSection>
        </FoldGroup>
      </div>
    </PageStack>
  );
}

/** Waiting on us: the bank wants an answer, or more evidence. */
function needsAnswer(dispute: Dispute): boolean {
  return dispute.status === "open" || (dispute.status === "under_review" && dispute.action_required);
}

/** "1 with the bank, 1 won, 1 lost". */
function olderWords(older: Dispute[]): string {
  const of = (status: string) => older.filter((d) => d.status === status).length;
  const rest = older.length - of("under_review") - of("won") - of("lost");
  return [
    [of("under_review"), "with the bank"],
    [of("won"), "won"],
    [of("lost"), "lost"],
    [rest, "closed"],
  ]
    .filter(([count]) => count !== 0)
    .map(([count, word]) => `${count} ${word}`)
    .join(", ");
}

/** The bank's date has gone by. */
function isLate(respondBy: string): boolean {
  return Date.parse(respondBy) <= Date.now();
}

/** Who paid. Razorpay's row carries our order's client id and no name. */
function PayerLink({ tenantId }: { tenantId: string }) {
  const nameOf = useClientNames();
  return (
    <Link href={`/admin/tenants/${encodeURIComponent(tenantId)}/credits`} className={TEXT_LINK}>
      {nameOf(tenantId) ?? "Open their credits"}
    </Link>
  );
}

const DISPUTE_TONE: Record<string, "warn" | "stop" | "neutral" | "ok"> = {
  open: "stop",
  under_review: "warn",
  won: "ok",
  lost: "neutral",
  closed: "neutral",
};

function OpenDispute({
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
  const formId = `dispute-${dispute.dispute_id}`;
  const full = files.length >= EVIDENCE_MAX_FILES;
  // A half-written contest is the operator's work: leaving the page asks first.
  const dirty = responding && (summary.trim() !== "" || files.length > 0);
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
    <>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
        <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center self-start rounded-[9px] bg-danger-soft text-danger">
          <Scale className="size-4.25" />
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <h2 ref={nameRef} tabIndex={-1} className="text-body font-semibold text-ink outline-none [overflow-wrap:anywhere]">
            <CreditsLink dispute={dispute} /> disputes <span className="whitespace-nowrap tabular-nums">{formatINRExact(dispute.amount_inr)}</span>
          </h2>
          <p className="text-body text-ink-muted [overflow-wrap:anywhere]">
            {dispute.reason_code ? <span>{`${sentenceCase(dispute.reason_code)}. `}</span> : null}
            {dispute.respond_by ? (
              <span className={isLate(dispute.respond_by) ? "text-danger" : "font-emphasis text-ink"}>
                {isLate(dispute.respond_by)
                  ? `Answer was due ${formatIST(dispute.respond_by)}.`
                  : `Answer by ${formatIST(dispute.respond_by)}.`}
              </span>
            ) : null}
            {Number(dispute.hold_inr) > 0 ? <span>{` ${formatINRExact(dispute.hold_inr)} held.`}</span> : null}
            <InfoTip label="disputes" afterWords>
              A chargeback. Answer by the due date, or the bank decides alone.
            </InfoTip>
          </p>
          {dispute.kept_numbers > 0 ? (
            <p className="text-body text-ink-muted">
              Only this dispute keeps the wallet below zero, so we keep the client&apos;s numbers and pay their rent until it is decided.
            </p>
          ) : null}
          <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
            Payment <span className="font-mono">{dispute.payment_id}</span>
          </p>
          {dispute.status !== "open" || dispute.action_required ? (
            <p className="mt-1 flex flex-wrap gap-2">
              {dispute.status !== "open" && (
                <StatusPill tone={lookup(DISPUTE_TONE, dispute.status) ?? "neutral"}>{sentenceCase(dispute.status)}</StatusPill>
              )}
              {dispute.action_required && <StatusPill tone="warn">More evidence asked for</StatusPill>}
            </p>
          ) : null}
        </div>
        {/* Both go while a contest is written: left alone, Accept slid under the pointer that had just
            pressed Contest. Cancel brings them back. */}
        {canAct && !responding && (
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
            <ActionButton
              variant="secondary-sm"
              className="max-sm:order-last max-sm:w-full"
              disabled={acceptFeedback.status === "pending"}
              onClick={() => setAccepting(true)}
            >
              Accept and refund
            </ActionButton>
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
          </div>
        )}
      </div>
      {canAct && responding && (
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
    </>
  );
}

function CreditsLink({ dispute }: { dispute: Dispute }) {
  return (
    <Link href={`/admin/tenants/${dispute.tenant_id}/credits`} className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">
      {dispute.tenant_name ?? dispute.tenant_id}
    </Link>
  );
}

/** One the bank is deciding or has decided: what it was, with nothing to press. */
function OlderDispute({ dispute }: { dispute: Dispute }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3 text-body first:pt-0">
      <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere] sm:w-52">
        <CreditsLink dispute={dispute} />
      </span>
      <span className="min-w-0 flex-1 basis-60 text-meta text-ink-muted [overflow-wrap:anywhere]">
        {dispute.reason_code ? `${sentenceCase(dispute.reason_code)}. ` : ""}
        {Number(dispute.hold_inr) > 0 ? `${formatINRExact(dispute.hold_inr)} held. ` : ""}
        Payment <span className="font-mono">{dispute.payment_id}</span>
      </span>
      <StatusPill tone={lookup(DISPUTE_TONE, dispute.status) ?? "neutral"}>{sentenceCase(dispute.status)}</StatusPill>
      <span className="tabular-nums text-ink sm:min-w-24 sm:text-right">{formatINRExact(dispute.amount_inr)}</span>
    </li>
  );
}
