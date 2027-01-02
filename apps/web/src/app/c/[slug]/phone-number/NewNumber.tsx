"use client";

/**
 * YOUR NEW NUMBER (D-1117): the one thing this business has to do next on the way to a number in
 * its own name, or that there is nothing to do. One sentence and one button a step; the server
 * says which step, and who is checking what is never named here (D-679).
 */

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Section } from "@/components/console/section";
import { FileDrop } from "@/components/fileDrop";
import { FIELD, NoticeBox, PRIMARY_BUTTON, ProblemNotice, RestrictionNote, formatPhone } from "@/components/ui";
import { useCampaignNumbers } from "@/lib/api/campaigns";
import { useActAccess, useWriteAccess } from "@/lib/api/hooks";
import { useInboundLines } from "@/lib/api/inboundLines";
import {
  useAskForNumber,
  type CertificateKind,
  type NewNumber,
} from "@/lib/api/newNumbers";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere } from "@/lib/useWayBack";
import {
  ACCEPT_ATTRIBUTE,
  KYC_FILE_HINT,
  fileProblem,
  useUploadKycDocument,
} from "@/lib/api/verifyBusiness";

import { useVoiceOff } from "../inbound/lineStatus";

const FULL = "w-full justify-center sm:w-auto";

/** Steps as the business counts them: its papers, the approval, the number. */
const PLACE: Record<Exclude<NewNumber["step"], "not_started" | "done" | "waiting">, number> = {
  business: 1,
  certificate: 1,
  choose: 3,
  confirm: 3,
  line: 3,
};

const PLACE_NAMES = ["your papers", "the approval", "your number"];

export function NewNumberTask({ task }: { task: NewNumber }) {
  if (task.step === "not_started" || task.step === "done") return null;
  const place = task.step === "waiting" ? (task.e164 ? 3 : 2) : PLACE[task.step];
  return (
    <Section panel title="Your new number">
      <div className="space-y-4">
        <p className="text-meta tabular-nums text-ink-muted">Step {place} of 3: {PLACE_NAMES[place - 1]}</p>
        {/* First: it says why we ask, which the form below it does not. */}
        <FromUs note={task.note} tone={task.step === "waiting" ? "neutral" : "warn"} />
        <Body task={task} />
      </div>
    </Section>
  );
}

/** What we wrote to this business about its step. */
function FromUs({ note, tone = "neutral" }: { note: string | null; /** `warn` when this step waits on the business. */ tone?: "neutral" | "warn" }) {
  if (!note) return null;
  return (
    <NoticeBox tone={tone} title="From us">
      <p className="mt-1 whitespace-pre-line">{note}</p>
    </NoticeBox>
  );
}

/** The task's words for the screen that does it itself: our note. */
export function NewNumberWords({ task }: { task: NewNumber }) {
  return <FromUs note={task.note} />;
}

/**
 * Is getting the number done on the buying screen (`OwnNumbersJourney`) now? Where a business buys
 * its own, its papers being checked and its choice of number are steps of that screen, so the task
 * is not drawn beside it saying less.
 */
export function doneByBuying(task: NewNumber): boolean {
  return task.e164 === null && (task.step === "waiting" || task.step === "choose");
}

function Body({ task }: { task: NewNumber }) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const verify = `/c/${session.orgSlug}/verify-business`;
  switch (task.step) {
    case "business":
      return (
        <Says
          lead="We rent it in your name, so we check your business first."
          action={
            <Link href={from(href(verify))} className={`${PRIMARY_BUTTON} ${FULL}`}>
              Verify your business
            </Link>
          }
        />
      );
    case "certificate":
      return <Certificate wanted={task.certificate ?? "registration"} />;
    case "confirm":
      return (
        <Says
          number={task.e164}
          lead="Confirm it, so your agents can call from it."
          action={
            <Link href={from(href(`${verify}#calling-numbers`))} className={`${PRIMARY_BUTTON} ${FULL}`}>
              Confirm it
            </Link>
          }
        />
      );
    case "line":
      return (
        <NobodyAnswers number={task.e164} />
      );
    default:
      return task.e164 ? (
        <Says number={task.e164} lead="It is yours. We will write when it starts answering." />
      ) : (
        <Says lead="We are getting it for you. Nothing to do now." />
      );
  }
}

/**
 * A number bought in the first run already has the line that run drafted, with its agent and its
 * script: what is left is to put that line live, and "choose who answers" sent the owner to a list
 * to look for something chosen already. With the line live and its agent not yet switched on, the
 * switch is what is left.
 */
function NobodyAnswers({ number }: { number: string | null }) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const rows = useCampaignNumbers(session).data;
  const lineId = rows?.find((row) => row.e164 === number)?.inbound_line_id;
  const lines = useInboundLines(session).data;
  const off = useVoiceOff(lines?.find((line) => line.id === lineId));
  if (off) {
    return (
      <Says
        number={number}
        lead={`${off.name} is not switched on, so callers hear nothing.`}
        action={
          <Link href={from(href(`/c/${session.orgSlug}/go-live`))} className={`${PRIMARY_BUTTON} ${FULL}`}>
            Switch it on
          </Link>
        }
      />
    );
  }
  return (
    <Says
      number={number}
      lead={lineId ? "Nobody answers it until its line is live." : "Nobody answers it yet."}
      action={
        <Link
          href={lineId ? from(href(`/c/${session.orgSlug}/inbound/${lineId}`)) : href(`/c/${session.orgSlug}/inbound`)}
          className={`${PRIMARY_BUTTON} ${FULL}`}
        >
          {lineId ? "Open its line" : "Choose who answers"}
        </Link>
      }
    />
  );
}

function Says({
  number,
  lead,
  action,
}: {
  number?: string | null;
  lead: string;
  action?: ReactNode;
}) {
  return (
    <div className="space-y-3">
      {number && <p className="text-heading tabular-nums text-ink">{formatPhone(number)}</p>}
      <p className="max-w-prose text-body text-ink">{lead}</p>
      {action}
    </div>
  );
}

const CERTIFICATE_LEAD: Record<CertificateKind, string> = {
  gst: "We need your GST certificate.",
  registration: "We need your company or Udyam certificate.",
};

export function Certificate({ wanted }: { wanted: CertificateKind }) {
  const { session } = useClientRealm();
  const upload = useUploadKycDocument(session);
  useActionFeedback(upload, { errorDisplay: "inline", successToast: "Certificate sent" });
  const write = useActAccess(session, "org:manage", "compliance.kyc_documents", "send a certificate");
  const [kind, setKind] = useState<"incorporation" | "udyam">("incorporation");
  const [sending, setSending] = useState<{ file: File; percent: number | null } | null>(null);
  return (
    <div className="space-y-3">
      {wanted === "gst" ? (
        <p className="text-body text-ink">{CERTIFICATE_LEAD.gst}</p>
      ) : (
        <label className="block">
          <span className="block text-body text-ink">{CERTIFICATE_LEAD.registration}</span>
          <select
            className={`${FIELD} sm:max-w-80`}
            value={kind}
            onChange={(event) => setKind(event.target.value as typeof kind)}
          >
            <option value="incorporation">Certificate of Incorporation</option>
            <option value="udyam">Udyam certificate</option>
          </select>
        </label>
      )}
      <RestrictionNote reason={write.reason} />
      <FileDrop
        label="Choose the certificate"
        hint={KYC_FILE_HINT}
        accept={ACCEPT_ATTRIBUTE}
        validate={fileProblem}
        disabled={!write.allowed || sending !== null}
        sending={sending}
        onFiles={([file]) => {
          if (!file) return;
          setSending({ file, percent: 0 });
          void upload
            .mutateAsync({
              slot: "business_second",
              kind: wanted === "gst" ? "gst" : kind,
              file,
              onProgress: ({ loaded, total }) =>
                setSending({
                  file,
                  percent: total ? Math.min(100, Math.round((loaded / total) * 100)) : null,
                }),
            })
            .catch(() => undefined)
            .finally(() => setSending(null));
        }}
      />
      <ProblemNotice error={upload.error} />
    </div>
  );
}

/** Where numbers are not picked and paid for on this screen: ask, and the task above starts. */
export function AskForANumber() {
  const { session } = useClientRealm();
  const ask = useAskForNumber(session);
  const feedback = useActionFeedback(ask, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "ask for a number");
  return (
    <Section panel title="Get a number in your business's name">
      <div className="space-y-3">
        <p className="text-body text-ink-muted">We get it for you and show each step here.</p>
        <ProblemNotice error={ask.error} />
        <ActionButton
          className="w-full sm:w-auto"
          status={feedback.status}
          pendingLabel="Asking…"
          successLabel="Asked"
          disabled={!write.allowed}
          onClick={() => feedback.run()}
        >
          Ask for a number
        </ActionButton>
        <RestrictionNote reason={write.reason} />
      </div>
    </Section>
  );
}
