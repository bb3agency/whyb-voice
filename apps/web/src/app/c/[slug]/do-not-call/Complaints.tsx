"use client";

import { TriangleAlert } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { TintCard } from "@/components/console/lightCards";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import {
  type NoticeTone,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  formatISTDate,
  formatPhone,
} from "@/components/ui";
import { AWAITING_PROOF, useOwnComplaints } from "@/lib/api/callComplaints";
import { type Session } from "@/lib/api/client";
import { useSupportContact, whatsAppHref } from "@/lib/api/helpContact";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";

const STATUS: Record<string, { label: string; tone: NoticeTone }> = {
  open: { label: "Proof needed", tone: "warn" },
  rejected: { label: "Proof not accepted", tone: "stop" },
  proof_submitted: { label: "Proof sent", tone: "info" },
  accepted: { label: "Closed", tone: "ok" },
};

/**
 * Where the proof goes: our WhatsApp line when one is set up, otherwise our support inbox. Proof
 * is owed by a deadline, so a complaint never shows without a way to send it, even when the
 * WhatsApp line is off or its read failed.
 */
function proofHref(phone: string | null, complaintId: string): string {
  if (phone) return whatsAppHref(phone);
  // The complaint's id, not the person's number: a mail subject is not where a number belongs.
  const subject = encodeURIComponent(`Proof of consent, complaint ${complaintId}`);
  return `mailto:${SUPPORT_EMAIL}?subject=${subject}`;
}

/**
 * Complaints the phone company forwarded about this business's calls. Shown only when there
 * is one: each row is the person, a chip, the date proof is due and one button to send our team
 * the record that they agreed. The number is already on the list below, so nothing here asks the
 * owner to suppress it.
 */
export function Complaints({ session }: { session: Session }) {
  const complaints = useOwnComplaints(session);
  const owed = (complaints.data ?? []).some((c) => AWAITING_PROOF.has(c.status));
  const support = useSupportContact(session, owed);
  if (complaints.error != null) {
    return (
      <Panel>
        <ProblemNotice error={complaints.error} what="Complaints about your calls did not load." onRetry={() => void complaints.refetch()} />
      </Panel>
    );
  }
  if (!complaints.data || complaints.data.length === 0) return null;
  const phone = support.data?.available ? support.data.phone : null;

  return (
    <TintCard
      icon={TriangleAlert}
      place="sunrise"
      title="Complaints about your calls"
      end={
        <InfoTip label="complaints about your calls" align="end">
          <p>
            Someone told their phone company they did not agree to your call. We stopped calling
            them. Send proof they agreed by the date shown, or your calls can be stopped.
          </p>
        </InfoTip>
      }
    >
      <ul aria-label="Complaints" className="mt-3 divide-y divide-(--place)/20">
        {complaints.data.map((c) => {
          const status = lookup(STATUS, c.status) ?? { label: plainWords(c.status), tone: "neutral" as const };
          const due = formatISTDate(c.proof_due_at);
          return (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0 text-body text-ink">
                <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="font-semibold whitespace-nowrap tabular-nums">{c.to_number ? formatPhone(c.to_number) : "Number deleted"}</span>
                  <StatusPill tone={status.tone} className="bg-surface!">
                    {status.label}
                  </StatusPill>
                </p>
                {AWAITING_PROOF.has(c.status) && due ? <p className="mt-0.5 text-meta">Send it by {due}</p> : null}
              </div>
              {AWAITING_PROOF.has(c.status) && !support.isLoading ? (
                <a href={proofHref(phone, c.id)} target="_blank" rel="noopener noreferrer" className={SECONDARY_BUTTON_SM}>
                  Send proof
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
    </TintCard>
  );
}
