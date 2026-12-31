"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CheckCheck, Webhook } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { NAME_LINK, QueueList, QueueRow } from "@/app/admin/QueueRow";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { StatusPill } from "@/components/admin/kit";
import { Refused } from "@/components/admin/readFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody } from "@/components/console/rowValue";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { FileDrop } from "@/components/fileDrop";
import { CopyButton } from "@/components/interior/copy-button";
import {
  MonoValue,
  type NoticeTone,
  ProblemNotice,
  PRIMARY_BUTTON_SM,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatIST,
  formatISTDate,
  formatPhone,
} from "@/components/ui";
import {
  AWAITING_PROOF,
  PROOF_ACCEPT,
  PROOF_MAX_BYTES,
  type AdminComplaint,
  useAdminComplaint,
  useAdminComplaints,
  useSendComplaintProof,
  useShowComplaintAddress,
} from "@/lib/api/callComplaints";
import { lookup } from "@/lib/lookup";
import { plainWords, wordsFor } from "@/lib/plainWords";

const STATUS: Record<string, { label: string; tone: NoticeTone }> = {
  open: { label: "Proof owed", tone: "warn" },
  rejected: { label: "Proof refused", tone: "stop" },
  proof_submitted: { label: "Proof sent", tone: "info" },
  accepted: { label: "Closed", tone: "ok" },
};

/** The consent ledger's own codes, in words. */
const CONSENT_STATUS: Record<string, string> = { granted: "Agreed", declined: "Said no", withdrawn: "Took it back" };
const CONSENT_PURPOSE: Record<string, string> = {
  marketing: "marketing calls",
  callback: "a call-back",
  messaging: "messages",
  recording: "call recording",
};

const HOUR_MS = 3_600_000;

/** The one state a row shows: when its proof is due while proof is owed, else what became of it. */
function rowState(complaint: AdminComplaint, now: number): { label: string; tone: NoticeTone } {
  const status = lookup(STATUS, complaint.status) ?? { label: plainWords(complaint.status), tone: "neutral" as const };
  if (!AWAITING_PROOF.has(complaint.status)) return status;
  const due = complaint.proof_due_at;
  return Date.parse(due) <= now
    ? { label: `Proof late, was due ${formatISTDate(due) ?? formatIST(due)}`, tone: "stop" }
    : { label: `Proof due ${formatIST(due)}`, tone: dueTone(complaint, now) };
}

/** How near the deadline is: inside two days, or not. */
function dueTone(complaint: AdminComplaint, now: number): NoticeTone {
  return Date.parse(complaint.proof_due_at) - now <= 48 * HOUR_MS ? "warn" : "neutral";
}

/**
 * Call complaints: what a phone company forwarded about a client's calls (TRAI's UCC process).
 * The ones that owe proof are the page, soonest deadline first; the answered ones are a row under them. Each complaint opens to the consent we recorded
 * for the complainant at that business and the proof upload. We never write the proof: a person
 * makes it from the client's own record of the opt-in.
 */
export function CallComplaintsScreen() {
  const access = useAdminAccess("admin:tenants", "answer call complaints");
  // The address carries a platform key, so only a superadmin may be shown it.
  const setUp = useAdminAccess("platform:config", "set up call complaints");
  const complaints = useAdminComplaints(access.allowed);
  // Moves on every minute, so a due chip turns red when the deadline passes with the page open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  // The complaint whose proof was just sent: it leaves this list for "Answered", and focus follows it.
  const [sent, setSent] = useState<string | null>(null);
  const moved = sent !== null && complaints.data?.some((c) => c.id === sent && !AWAITING_PROOF.has(c.status));
  useEffect(() => {
    if (!moved) return;
    document.getElementById("answered")?.querySelector("button")?.focus();
    setSent(null);
  }, [moved]);

  if (access.refused) {
    return (
      <PageStack>
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      </PageStack>
    );
  }

  const owed = (complaints.data ?? []).filter((c) => AWAITING_PROOF.has(c.status));
  const answered = (complaints.data ?? []).filter((c) => !AWAITING_PROOF.has(c.status));
  const closed = answered.filter((c) => c.status === "accepted").length;
  const inFold = [
    answered.length - closed > 0 ? `${answered.length - closed} proof sent` : null,
    closed > 0 ? `${closed} closed` : null,
  ].filter(Boolean);

  return (
    <PageStack>
      {owed.length > 0 ? (
        <QueueList label="Call complaints" before={<TimeToAnswer />}>
          {owed.map((c) => (
            <ComplaintRow key={c.id} complaint={c} now={now} onSent={() => setSent(c.id)} />
          ))}
        </QueueList>
      ) : (
        <Panel className="space-y-3">
          {complaints.isLoading ? (
            <Skeleton rows={4} label="Loading complaints" />
          ) : complaints.data ? (
            <EmptyState message={answered.length > 0 ? "No complaint needs proof." : "No complaints."} />
          ) : (
            <ProblemNotice error={complaints.error} what="Complaints did not load." onRetry={() => void complaints.refetch()} />
          )}
          <TimeToAnswer />
        </Panel>
      )}

      {answered.length > 0 || setUp.allowed ? (
        <div className={OPEN_ALL_UNDER}>
          <FoldGroup rows className={EVEN_ROWS}>
            {answered.length > 0 && (
              <FoldSection id="answered" title="Answered" tone="settings" icon={CheckCheck} value={inFold.join(", ")}>
                <ul aria-label="Answered complaints" className="-mx-(--panel-x) -my-(--panel-y) divide-y divide-line">
                  {answered.map((c) => (
                    <ComplaintRow key={c.id} complaint={c} now={now} />
                  ))}
                </ul>
              </FoldSection>
            )}
            {setUp.allowed && <CallbackAddress />}
          </FoldGroup>
        </div>
      ) : null}
    </PageStack>
  );
}

/** TRAI's limit, in sight on every state of the page: the days run whether or not anybody opened it. */
function TimeToAnswer() {
  return (
    <p className="text-meta text-ink-muted">
      We have 5 working days to send proof that they agreed to be called.
      <InfoTip label="call complaints" afterWords>
        A person complained to their phone company about a client&apos;s call.
      </InfoTip>
    </p>
  );
}

function ComplaintRow({
  complaint,
  now,
  onSent,
}: {
  complaint: AdminComplaint;
  now: number;
  onSent?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const state = rowState(complaint, now);
  const owed = AWAITING_PROOF.has(complaint.status);
  const detailId = `complaint-${complaint.id}`;
  return (
    <QueueRow
      name={
        <Link href={`/admin/tenants/${complaint.tenant_id}`} className={NAME_LINK}>
          {complaint.tenant_name ?? complaint.tenant_id}
        </Link>
      }
      about={
        <>
          Call from <span className="whitespace-nowrap tabular-nums">{formatPhone(complaint.from_number)}</span> to{" "}
          <span className="whitespace-nowrap tabular-nums">
            {complaint.to_number ? formatPhone(complaint.to_number) : "a deleted number"}
          </span>
          {complaint.call_date ? ` on ${formatISTDate(complaint.call_date) ?? complaint.call_date}` : ""}
          {complaint.rejection_reason && (
            <span className="block text-meta text-ink">Proof refused: {complaint.rejection_reason}</span>
          )}
        </>
      }
      state={<StatusPill tone={state.tone} wrap>{state.label}</StatusPill>}
      action={
        <button
          ref={opener}
          type="button"
          className={owed && !open ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM}
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((was) => !was)}
        >
          {open ? "Hide" : owed ? "Answer" : "Show"}
        </button>
      }
    >
      {open && (
        <div id={detailId} className="mt-3 space-y-5 border-t border-line pb-1.5 pt-4">
          <ComplaintDetail
            complaint={complaint}
            onSent={() => {
              setOpen(false);
              opener.current?.focus();
              onSent?.();
            }}
          />
        </div>
      )}
    </QueueRow>
  );
}

function ComplaintDetail({ complaint, onSent }: { complaint: AdminComplaint; onSent: () => void }) {
  const detail = useAdminComplaint(complaint.id);
  if (detail.isLoading) return <Skeleton rows={3} label="Reading the consent on file" />;
  if (!detail.data) return <ProblemNotice error={detail.error} what="This complaint did not load." onRetry={() => void detail.refetch()} />;
  const consent = detail.data.consent;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 text-meta text-ink-muted">
        <span>Reference</span>
        {/* One piece, so the copy button never drops to a line of its own. */}
        <span className="flex min-w-0 items-center gap-x-2">
          <span className="min-w-0 font-mono text-ink [overflow-wrap:anywhere]">{complaint.reference_id}</span>
          <CopyButton value={complaint.reference_id} label="Copy the reference" />
        </span>
      </div>
      <div>
        <h3 className="text-body font-semibold text-ink">Consent on file for this number</h3>
        {complaint.category && <p className="mt-0.5 text-meta text-ink-muted">Complaint: {complaint.category}</p>}
        {!complaint.to_number ? (
          <p className="mt-2 text-meta text-ink-muted">The number is deleted, so its consent is not shown.</p>
        ) : consent.length === 0 ? (
          <p className="mt-2 text-meta text-ink-muted">
            Nothing recorded here. Ask the client for their own record of the opt-in.
          </p>
        ) : (
          <ul aria-label="Consent on file" className="mt-2 divide-y divide-line border-y border-line">
            {consent.map((e, i) => (
              <li key={`${e.captured_at}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-meta">
                <span className="text-ink">{formatIST(e.captured_at)}</span>
                <span className="text-ink-muted">
                  {wordsFor(CONSENT_STATUS, e.status)}, {wordsFor(CONSENT_PURPOSE, e.purpose)}.{" "}
                  {e.source ? `From: ${e.source.replace(/_/g, " ")}` : "Source not recorded"}
                </span>
                {e.in_window && <StatusPill tone="ok">Inside 6 months</StatusPill>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {AWAITING_PROOF.has(complaint.status) && <ProofUpload complaintId={complaint.id} onSent={onSent} />}
    </>
  );
}

function ProofUpload({ complaintId, onSent }: { complaintId: string; onSent: () => void }) {
  const send = useSendComplaintProof();
  const feedback = useActionFeedback(send, { errorDisplay: "inline", successToast: "Proof sent" });
  const [file, setFile] = useState<File | null>(null);
  const sent = useRef(onSent);
  sent.current = onSent;
  // From an effect, so the feedback hook has raised its toast before this closes.
  useEffect(() => {
    if (feedback.status === "success") sent.current();
  }, [feedback.status]);
  return (
    <div className="space-y-3">
      <h3 className="text-body font-semibold text-ink">Proof they agreed</h3>
      <FileDrop
        label="Proof file"
        hint="One PDF, PNG or JPEG, up to 10 MB: the client's logo, the date they agreed, their number."
        accept={PROOF_ACCEPT}
        maxBytes={PROOF_MAX_BYTES}
        disabled={feedback.status === "pending"}
        onFiles={(picked) => setFile(picked[0] ?? null)}
        files={file ? [file] : []}
        onRemove={() => setFile(null)}
      />
      {send.error ? <ProblemNotice error={send.error} what="The proof was not sent." /> : null}
      <div className="flex justify-end">
        <ActionButton
          status={feedback.status}
          disabled={!file}
          pendingLabel="Sending…"
          successLabel="Sent"
          onClick={() => file && feedback.run({ complaintId, file })}
        >
          Send proof
        </ActionButton>
      </div>
    </div>
  );
}

function CallbackAddress() {
  const show = useShowComplaintAddress();
  const feedback = useActionFeedback(show, { errorDisplay: "inline" });
  const address = show.data?.address;
  const copy = useRef<HTMLSpanElement>(null);
  // The button pressed is gone; the copy button in its place is what comes next.
  useEffect(() => {
    if (address) copy.current?.querySelector("button")?.focus();
  }, [address]);
  return (
    <FoldSection
      id="set-up"
      title="Set up"
      tone="settings"
      icon={Webhook}
      value="Where the phone company sends complaints"
      hint="The address the phone company sends complaints to."
    >
      <RowBody>
      {address ? (
        <SettingRows>
          <SettingRow
            label="Callback address"
            info="It holds our callback key. Paste it on the phone company's complaints dashboard as the UCC callback URL, and nowhere else."
            value={<MonoValue>{address}</MonoValue>}
            action={
              <span ref={copy}>
                <CopyButton value={address} label="Copy callback address" />
              </span>
            }
          />
        </SettingRows>
      ) : (
        <div className="space-y-3">
          <ActionButton
            variant="secondary"
            status={feedback.status}
            pendingLabel="Showing…"
            successLabel="Shown"
            errorLabel="Show the callback address"
            onClick={() => feedback.run()}
          >
            Show the callback address
          </ActionButton>
          {show.error ? <ProblemNotice error={show.error} what="The address could not be shown." /> : null}
        </div>
      )}
      </RowBody>
    </FoldSection>
  );
}
