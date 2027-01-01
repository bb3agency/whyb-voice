"use client";

import { useClientSession } from "@/lib/api/session";
import { AskUs } from "@/components/askUs/AskUs";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { BadgeCheck, Building2, Check, Clock3, FileBadge, FileSignature, type LucideIcon } from "lucide-react";

import { ActionButton, useActionFeedback, useAsyncAction } from "@/components/arc/feedback";
import { RadioGroup } from "@/components/arc/radio-group";
import { LightBand, PlainCard, TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { FileDrop, FileSummary } from "@/components/fileDrop";
import { INLINE_LINK } from "@/components/contactUs";
import { FieldMessage } from "@/components/formValidation";
import {
  Disclosure,
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  Fact,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  formatIST,
  type NoticeTone,
} from "@/components/ui";
import type { WriteAccess } from "@/lib/api/hooks";
import { ENTITY_TYPES, entityTypeLabel, type KycRecord } from "@/lib/api/kyc";
import { isAcceptanceStale } from "@/lib/api/agreements";
import { formatISTDayShort } from "@/lib/istTime";
import { ApiProblem, type Session, type UploadProgress } from "@/lib/api/client";
import { ViewerBlockedError } from "@/lib/api/protectedFile";
import {
  ACCEPT_ATTRIBUTE,
  KYC_FILE_HINT,
  BUSINESS_DOCUMENT_KINDS,
  type BusinessDocumentKind,
  DIGILOCKER_ENDED,
  DIGILOCKER_OUTCOME,
  GSTIN_PATTERN,
  OWNER_ID_KIND,
  fileProblem,
  forgetPendingRun,
  openOwnCertificate,
  panProblem,
  readPendingRun,
  rememberPendingRun,
  useAcceptPledge,
  useCompleteDigiLocker,
  useOutboundPledge,
  useSaveBusinessDetails,
  useStartDigiLocker,
  useSubmitForReview,
  useUploadKycDocument,
  type CompleteVerificationOut,
  type DigiLockerBack,
  type OutboundPledge,
} from "@/lib/api/verifyBusiness";
import { takeDigiLockerReturn } from "@/lib/digilockerReturn";
import { lookup } from "@/lib/lookup";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useNamedPart } from "@/lib/useNamedPart";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** Who may change what, as the server will rule it. Uploads and the pledge are the
 *  business's own acts: a view-as operator is refused those even holding `org:manage`. */
export type Access = { write: WriteAccess; upload: WriteAccess; digilocker: WriteAccess; pledge: WriteAccess };

export type StepId = "details" | "certificate" | "owner" | "pledge";
type StepState = "done" | "todo" | "waiting" | "locked";
export type StepStatus = { id: StepId; number: number; title: string; state: StepState; word: string };

const STEP_TITLES: Record<StepId, string> = {
  details: "Business details",
  certificate: "Business certificate",
  owner: "The owner's identity",
  pledge: "No-cold-calls pledge and calling disclosure",
};

export function inReview(record: KycRecord): boolean {
  return record.status === "submitted" || record.status === "in_review";
}

function detailsSaved(record: KycRecord): boolean {
  return Boolean(record.legal_business_name && record.entity_type && record.gst_registered !== null);
}

function businessDocument(record: KycRecord) {
  return record.documents.find((document) => document.slot === "business");
}

const NAMES_CERTIFICATE = /\b(certificate|udyam|incorporation|gst|gstin)\b/i;
const NAMES_OWNER_ID = /\b(pan|aadhaar|owner|signatory|id)\b/i;

/**
 * The one paper we turned down, as our reviewer's own sentence names it: the only thing a
 * refusal carries. A sentence that names both papers, or neither, points at no step; the
 * sentence itself stands at the top of the page either way.
 */
export function refusedPaper(record: Pick<KycRecord, "status" | "rejection_reason">): "certificate" | "owner" | null {
  if (record.status !== "rejected") return null;
  const said = record.rejection_reason ?? "";
  const certificate = NAMES_CERTIFICATE.test(said);
  const owner = NAMES_OWNER_ID.test(said);
  if (certificate === owner) return null;
  return certificate ? "certificate" : "owner";
}

/**
 * We sent the file back, and it is still the file we sent back. One uploaded since is an answer
 * to the refusal, though the record stays refused until it is sent for review again.
 */
function certificateRefused(record: KycRecord): boolean {
  const current = businessDocument(record);
  if (refusedPaper(record) !== "certificate" || !current) return false;
  return record.submitted_at === null || Date.parse(current.uploaded_at) <= Date.parse(record.submitted_at);
}

/**
 * Each step's state in a word, from the records the server returned. The KYC verdict comes
 * from `is_verified`, never from `status`: the gate asks the first, and a step painted done
 * off the second would disagree with it on the day a verification lapses.
 *
 * `pledge` undefined means its read failed; that step is then "not loaded", never "to do".
 */
export function stepStatuses(record: KycRecord, pledge: OutboundPledge | undefined): StepStatus[] {
  const verified = record.is_verified;
  const reviewing = inReview(record);
  const saved = detailsSaved(record);
  const certificate = businessDocument(record);
  const step = (id: StepId, number: number, state: StepState, word: string): StepStatus => ({
    id,
    number,
    title: STEP_TITLES[id],
    state,
    word,
  });
  return [
    verified || reviewing
      ? step("details", 1, "done", verified ? "Done" : "Sent")
      : saved
        ? step("details", 1, "done", "Saved")
        : step("details", 1, "todo", "To do"),
    verified
      ? step("certificate", 2, "done", "Done")
      : certificateRefused(record)
        ? step("certificate", 2, "todo", "Needs another")
      : certificate
        ? step("certificate", 2, "done", reviewing ? "Sent" : "Uploaded")
        : saved
          ? step("certificate", 2, "todo", "To do")
          : step("certificate", 2, "locked", "After step 1"),
    record.digilocker_outstanding
      ? step("owner", 3, "todo", "DigiLocker check needed")
      : verified
        ? step("owner", 3, "done", "Verified")
        : reviewing
          ? step("owner", 3, "waiting", "In review")
          : saved && certificate
            ? // Whichever paper was refused, the ID went with the review: its file is deleted then.
              step("owner", 3, "todo", refusedPaper(record) === "owner" ? "Send again" : "To do")
            : step("owner", 3, "locked", "After steps 1 and 2"),
    pledge === undefined
      ? step("pledge", 4, "locked", "Not loaded")
      : pledge.is_current
        ? step("pledge", 4, "done", "Accepted")
        : step("pledge", 4, "todo", pledge.accepted_version === null ? "To do" : "Accept the new version"),
  ];
}

/** A finished step's card is opened from its tile, by the one thing there is to do with it. */
function openWord(id: StepId, locked: boolean): string {
  if (id === "pledge") return "Read it";
  return locked || id === "owner" ? "See it" : "Change";
}

const STEP_ICON: Record<StepId, LucideIcon> = {
  details: Building2,
  certificate: FileBadge,
  owner: BadgeCheck,
  pledge: FileSignature,
};

/**
 * The four steps that open outgoing calls: a tile each on the light with its state in a word, and
 * under them a card for each one there is something to do in, the next of them on its tint. A
 * finished step keeps its content (a saved certificate stays viewable) behind its tile.
 */
export function VerificationSteps({
  session,
  record,
  pledge,
  pledgeError,
  onPledgeRetry,
  access,
  leads,
}: {
  session: Session;
  record: KycRecord;
  pledge: OutboundPledge | undefined;
  pledgeError: unknown;
  onPledgeRetry: () => void;
  access: Access;
  /** False while something above the steps must be done first and holds the filled button. */
  leads: boolean;
}) {
  const statuses = stepStatuses(record, pledge);
  const nextId = statuses.find((status) => status.state === "todo")?.id;
  const fill = (id: StepId) => (leads && id === nextId ? "primary" : "secondary");
  const done = statuses.filter((status) => status.state === "done").length;
  const locked = record.is_verified || inReview(record);
  const arrivals: Record<StepId, Arrival> = {
    details: useArrivalFocus<HTMLParagraphElement>(),
    certificate: useArrivalFocus<HTMLParagraphElement>(),
    owner: useArrivalFocus<HTMLParagraphElement>(),
    pledge: useArrivalFocus<HTMLParagraphElement>(),
  };
  const [opened, setOpened] = useState<ReadonlySet<StepId>>(new Set());
  const toggle = (id: StepId, on: boolean) =>
    setOpened((was) => {
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  useNamedPart(true, (named) => {
    const id = statuses.find((status) => named === `step-${status.id}`)?.id;
    if (id) toggle(id, true);
  });

  const parts: Record<StepId, { needed: string; body: ReactNode }> = {
    details: {
      needed: "Legal name, business type, and GSTIN if any.",
      body: locked ? <SavedDetails record={record} /> : <DetailsForm session={session} record={record} access={access.write} fill={fill("details")} />,
    },
    certificate: {
      needed:
        record.gst_registered === null
          ? "GST, Incorporation or Udyam certificate."
          : record.gst_registered
            ? "Your GST registration certificate."
            : "Your Incorporation or Udyam certificate.",
      body: <BusinessDocument session={session} record={record} access={access.upload} />,
    },
    owner: {
      needed: ownerNeeds(record),
      body: <OwnerStep session={session} record={record} access={access} fill={fill("owner")} />,
    },
    pledge: {
      needed: "Read it and accept for your business.",
      body: pledge ? (
        <PledgeBody
          session={session}
          pledge={pledge}
          access={access.pledge}
          // Someone who may change nothing here is told so once, above the steps.
          sayWhy={locked || access.write.allowed || !access.write.reason}
          fill={fill("pledge")}
        />
      ) : (
        <ProblemNotice what="The pledge did not load." error={pledgeError ?? new Error("Try again in a moment.")} onRetry={onPledgeRetry} />
      ),
    },
  };
  // A step that waits for an earlier one has nothing to show; the pledge that did not load has.
  const stands = (status: StepStatus) =>
    status.state === "todo" || status.state === "waiting" || (status.state === "done" ? opened.has(status.id) : status.id === "pledge");
  const standing = statuses.filter(stands);

  return (
    <section aria-labelledby="steps-to-open" className="space-y-3 lg:space-y-4">
      <h2 id="steps-to-open" className="sr-only">
        <span>Steps to open outgoing calls</span>: <span>{done === statuses.length ? "All done" : `${done} of ${statuses.length} done`}</span>
      </h2>
      {!locked && (access.write.reason ?? access.upload.reason) ? <RestrictionNote reason={access.write.reason ?? access.upload.reason} /> : null}
      <LightBand light="green">
        <ol className="grid grid-cols-1 gap-2 md:grid-cols-4">
          {statuses.map((status) => (
            <StepTile
              key={status.id}
              status={status}
              next={status.id === nextId}
              // The card takes the name while it stands, so a link to the step lands on it.
              named={!stands(status)}
              open={opened.has(status.id)}
              openWord={openWord(status.id, locked)}
              onOpen={(on) => toggle(status.id, on)}
              arrival={arrivals[status.id]}
            />
          ))}
        </ol>
      </LightBand>
      {standing.length > 0 ? (
        <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 lg:gap-4 [&>:only-child]:col-span-full">
          {standing.map((status) => (
            <StepCard key={status.id} status={status} next={status.id === nextId} needed={parts[status.id].needed}>
              <StepArrival.Provider value={arrivals[status.id].arrive}>{parts[status.id].body}</StepArrival.Provider>
            </StepCard>
          ))}
        </div>
      ) : null}
    </section>
  );
}

const PILL_TONE: Record<StepState, NoticeTone> = {
  done: "ok",
  todo: "warn",
  waiting: "neutral",
  locked: "neutral",
};

/** Called when a step's own save succeeds: its tile takes the focus if the form it was in goes. */
const StepArrival = createContext<() => void>(() => undefined);

type Arrival = ReturnType<typeof useArrivalFocus<HTMLParagraphElement>>;

/** One step on the light: its number or its tick, its name, and its state in a word. */
function StepTile({
  status,
  next,
  named,
  open,
  openWord: word,
  onOpen,
  arrival,
}: {
  status: StepStatus;
  next: boolean;
  named: boolean;
  open: boolean;
  openWord: string;
  onOpen: (open: boolean) => void;
  arrival: Arrival;
}) {
  // While its card stands, the card's name is the heading.
  const Name = named ? "h3" : "p";
  return (
    <li id={named ? `step-${status.id}` : undefined} className="flex min-w-0 scroll-mt-24 items-center gap-3 rounded-[0.9375rem] bg-surface px-4 py-3 md:flex-col md:items-start md:py-4">
      <Marker status={status} next={next} />
      <Name ref={arrival.ref} tabIndex={-1} className={`min-w-0 flex-1 scroll-mt-24 text-body font-semibold focus:outline-none ${status.state === "locked" ? "text-ink-muted" : "text-ink"}`}>
        <span className="sr-only">Step {status.number}: </span>
        {status.title}
      </Name>
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 max-md:flex-col max-md:items-end md:w-full md:justify-between">
        <StatusPill tone={next ? "warn" : PILL_TONE[status.state]}>{next && status.word === "To do" ? "Next" : status.word}</StatusPill>
        {status.state === "done" ? (
          <button type="button" aria-expanded={open} className={`${TEXT_ACTION_SM} -mr-2`} onClick={() => onOpen(!open)}>
            {open ? "Close" : word}
            <span className="sr-only">: {status.title.charAt(0).toLowerCase() + status.title.slice(1)}</span>
          </button>
        ) : null}
      </div>
    </li>
  );
}

/** One step with something in it: what we need, and the form. The next one stands on its tint. */
function StepCard({ status, next, needed, children }: { status: StepStatus; next: boolean; needed: string; children: ReactNode }) {
  const title = `Step ${status.number}: ${status.title}`;
  const body = (
    <>
      {status.state === "done" ? null : <p className="mt-2.5 max-w-prose text-body text-ink-muted">{needed}</p>}
      <div className="mt-3 empty:hidden">{children}</div>
    </>
  );
  return (
    <div id={`step-${status.id}`} className="grid min-w-0 scroll-mt-24">
      {next ? (
        <TintCard icon={STEP_ICON[status.id]} place="sea" title={title}>
          {body}
        </TintCard>
      ) : (
        <PlainCard icon={STEP_ICON[status.id]} place="green" heading="h3" title={title}>
          {body}
        </PlainCard>
      )}
    </div>
  );
}

function Marker({ status, next }: { status: StepStatus; next: boolean }) {
  const base = "flex size-8 shrink-0 items-center justify-center rounded-full text-meta font-semibold tabular-nums";
  if (status.state === "done") {
    return (
      <span aria-hidden className={`${base} bg-brand-strong text-white`}>
        <Check className="h-4 w-4" strokeWidth={2.5} />
      </span>
    );
  }
  if (status.state === "waiting") {
    return (
      <span aria-hidden className={`${base} bg-ink/[0.06] text-ink-muted`}>
        <Clock3 className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={`${base} ${next ? "bg-action text-on-action" : "border-[1.5px] border-ink/25 text-ink-muted"}`}
    >
      {status.number}
    </span>
  );
}

/** The details as saved, once they can no longer be changed (with us, or verified). */
function SavedDetails({ record }: { record: KycRecord }) {
  const name = [record.legal_business_name, entityTypeLabel(record.entity_type)?.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase())].filter(Boolean).join(", ");
  const said = [
    name,
    record.gst_registered ? record.gstin && `GSTIN ${record.gstin}` : record.gst_registered === false ? "Not registered for GST" : null,
    record.signatory_name && `Owner or signatory: ${record.signatory_name}`,
  ].filter(Boolean);
  if (said.length === 0) return <p className="text-meta text-ink-muted">Checked by our team.</p>;
  return <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{said.join(". ")}.</p>;
}

/** The one filled button on the page belongs to the step that comes next. */
type Fill = "primary" | "secondary";

/** What proves the owner here now: DigiLocker is named only where it can be used. */
function ownerNeeds(record: KycRecord): string {
  if (record.digilocker_outstanding) return "DigiLocker, by the owner.";
  return record.self_verification_available ? "DigiLocker, or the owner's PAN card." : "The owner's PAN card.";
}

/** What each box of the details form still needs, in the order they stand. */
type DetailsProblems = Partial<Record<"name" | "entity" | "gst" | "gstin" | "owner", string>>;

function DetailsForm({
  session,
  record,
  access,
  fill,
}: {
  session: Session;
  record: KycRecord;
  access: WriteAccess;
  fill: Fill;
}) {
  const arrive = useContext(StepArrival);
  const save = useSaveBusinessDetails(session);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [entityType, setEntityType] = useState(record.entity_type ?? "");
  const [name, setName] = useState(record.legal_business_name ?? "");
  const [gst, setGst] = useState<boolean | null>(record.gst_registered ?? null);
  const [gstin, setGstin] = useState(record.gstin ?? "");
  const [gstinTouched, setGstinTouched] = useState(false);
  const [owner, setOwner] = useState(record.signatory_name ?? "");
  // Marked once Save is pressed, then kept true to what is typed.
  const [pressed, setPressed] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useUnsavedGuard(
    name.trim() !== (record.legal_business_name ?? "") ||
      entityType !== (record.entity_type ?? "") ||
      gst !== (record.gst_registered ?? null) ||
      (gst === true && gstin.trim().toUpperCase() !== (record.gstin ?? "")) ||
      owner.trim() !== (record.signatory_name ?? ""),
  );
  const gstinBad = gst === true && !GSTIN_PATTERN.test(gstin.trim().toUpperCase());
  const missing: DetailsProblems = {
    ...(name.trim().length < 2 ? { name: "Enter the legal name." } : {}),
    ...(entityType ? {} : { entity: "Choose how it is registered." }),
    ...(gst === null ? { gst: "Choose Yes or No." } : {}),
    ...(gstinBad ? { gstin: "A GSTIN is 15 characters, like 36AABCT1234C1Z5." } : {}),
    ...(owner.trim().length < 2 ? { owner: "Enter the owner's name." } : {}),
  };
  const shown: DetailsProblems = pressed
    ? missing
    // Said once the field is left, not on every keystroke of a 15-character code.
    : { gstin: gstin !== "" && gstinTouched ? missing.gstin : undefined };
  const id = useId();
  const mark = (field: keyof DetailsProblems) =>
    shown[field] ? { "aria-invalid": true as const, "aria-describedby": `${id}-${field}` } : {};
  const said = (field: keyof DetailsProblems) =>
    shown[field] ? <FieldMessage id={`${id}-${field}`}>{shown[field]}</FieldMessage> : null;

  return (
    <form
      ref={form}
      noValidate
      className="max-w-xl space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setPressed(true);
        const first = (Object.keys(missing) as (keyof DetailsProblems)[])[0];
        if (first) {
          form.current?.querySelector<HTMLElement>(`[data-field="${first}"] :is(input, select)`)?.focus();
          return;
        }
        if (gst === null) return;
        save.mutate(
          {
            entity_type: entityType,
            legal_business_name: name.trim(),
            gst_registered: gst,
            gstin: gst ? gstin.trim().toUpperCase() : null,
            owner_name: owner.trim(),
          },
          { onSuccess: arrive },
        );
      }}
    >
      {/* A saved form gives way to the saved details, so nothing typed after the press may be lost with it. */}
      <fieldset disabled={save.isPending} className="space-y-4">
      <div data-field="name">
        <label className="block">
          <span className={FIELD_LABEL}>Legal name, as on the certificate</span>
          <input
            className={FIELD}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            autoComplete="organization"
            {...mark("name")}
          />
        </label>
        {said("name")}
      </div>
      <div data-field="entity">
        <label className="block">
          <span className={FIELD_LABEL}>How the business is registered</span>
          <select
            className={FIELD}
            value={entityType}
            onChange={(event) => setEntityType(event.target.value)}
            {...mark("entity")}
          >
            <option value="">Choose…</option>
            {Object.entries(ENTITY_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {said("entity")}
      </div>
      <div data-field="gst">
        <RadioGroup
          label="Registered for GST?"
          name="gst"
          inline
          options={[
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]}
          value={gst === null ? null : gst ? "yes" : "no"}
          onChange={(value) => setGst(value === "yes")}
        />
        {said("gst")}
      </div>
      {gst && (
        <div data-field="gstin">
          <label className="block">
            <span className={FIELD_LABEL}>GSTIN</span>
            <input
              className={`${FIELD} font-mono uppercase`}
              value={gstin}
              onChange={(event) => setGstin(event.target.value)}
              onBlur={() => setGstinTouched(true)}
              maxLength={15}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              {...mark("gstin")}
            />
          </label>
          {said("gstin")}
        </div>
      )}
      <div data-field="owner">
        <label className="block">
          <span className={FIELD_LABEL}>Owner or authorised signatory, as on their ID</span>
          <input
            className={FIELD}
            value={owner}
            onChange={(event) => setOwner(event.target.value)}
            maxLength={120}
            autoComplete="name"
            {...mark("owner")}
          />
        </label>
        {said("owner")}
      </div>
      </fieldset>
      <div className="space-y-3">
        <ProblemNotice error={save.error} />
        <ActionButton
          type="submit"
          variant={fill}
          status={saveFeedback.status}
          disabled={!access.allowed}
          title={access.reason ?? undefined}
          className={PHONE_WIDE}
          pendingLabel="Saving…"
          successLabel="Saved"
        >
          Save details
        </ActionButton>
      </div>
    </form>
  );
}

/** A button and, under it, what it still waits for: one gap in every step. */
function WithReason({ children }: { children: ReactNode }) {
  return <div className="space-y-2">{children}</div>;
}

/** A step's one button spans a phone's width, where the thumb reaches it; natural from `sm`. */
const PHONE_WIDE = "w-full justify-center sm:w-auto";

/**
 * A KYC file control: the kit's `FileDrop` with this page's rules (`fileProblem`, the
 * preview of the server's), sending on pick with real progress.
 */
function KycFileDrop({
  label,
  disabled,
  compact = false,
  onPick,
}: {
  label: string;
  /** A file is already on record: replacing it is one row, not a second full drop area. */
  compact?: boolean;
  disabled: boolean;
  onPick: (file: File, onProgress: (progress: UploadProgress) => void) => Promise<unknown>;
}) {
  const [sending, setSending] = useState<{ file: File; percent: number | null } | null>(null);
  return (
    <FileDrop
      label={label}
      hint={KYC_FILE_HINT}
      accept={ACCEPT_ATTRIBUTE}
      validate={fileProblem}
      disabled={disabled || sending !== null}
      sending={sending}
      compact={compact}
      onFiles={([file]) => {
        setSending({ file, percent: 0 });
        // Cleared on both outcomes: a bar left at 100% under a refusal says the file arrived.
        void onPick(file, ({ loaded, total }) =>
          setSending({ file, percent: total ? Math.min(100, Math.round((loaded / total) * 100)) : null }),
        )
          .catch(() => undefined)
          .finally(() => setSending(null));
      }}
    />
  );
}

/** The review state, in the client's words, for the certificate on file. */
function certificateStatus(record: KycRecord): string {
  if (record.is_verified) return "Verified";
  if (inReview(record)) return "With our review team";
  if (certificateRefused(record)) return "Not accepted";
  return "Not sent for review yet";
}

/** Companies and LLPs alone are given a Certificate of Incorporation, so it stands first for them only. */
const INCORPORATED: ReadonlySet<string> = new Set(["private_limited", "public_limited", "llp"]);

function certificatesFor(record: KycRecord): readonly [BusinessDocumentKind, ...BusinessDocumentKind[]] {
  if (record.gst_registered) return ["gst"];
  return INCORPORATED.has(record.entity_type ?? "") ? ["incorporation", "udyam"] : ["udyam", "incorporation"];
}

function BusinessDocument({ session, record, access }: { session: Session; record: KycRecord; access: WriteAccess }) {
  const arrive = useContext(StepArrival);
  const upload = useUploadKycDocument(session);
  // The drop zone shows the upload's progress, and the notice under it any refusal.
  useActionFeedback(upload, { errorDisplay: "inline" });
  const current = businessDocument(record);
  const options = certificatesFor(record);
  const [picked, setPicked] = useState<string>(options[0]);
  // Re-derived on every render: the GST answer in step 1 can change while this step stays
  // mounted, and a choice made under the other answer must not be sent as this one's.
  const kind = (options as readonly string[]).includes(picked) ? picked : options[0];
  const view = useAsyncAction((id: string) => openOwnCertificate(session, id), { errorDisplay: "inline" });
  const openError = view.status === "error" ? view.error : null;
  // The server's own lock: replaceable until the review starts, and never once verified.
  const reviewing = inReview(record);
  const replaceable = !record.is_verified && !reviewing;

  if (!current && record.is_verified) return <p className="text-meta text-ink-muted">Checked by our team.</p>;
  // The step's own chip says what comes first.
  if (!current && record.gst_registered === null) return null;

  return (
    <div className="space-y-3">
      {current ? (
        <FileSummary
          name={current.filename}
          type={current.content_type}
          size={current.size_bytes}
          meta={
            <>
              {lookup(BUSINESS_DOCUMENT_KINDS, current.kind) ?? "Certificate"} · uploaded {formatIST(current.uploaded_at)}
              <span className="mt-1 block font-semibold text-ink">{certificateStatus(record)}</span>
            </>
          }
          action={
            current.held && (
              <ActionButton
                variant="secondary-sm"
                status={view.status}
                onClick={() => view.run(current.id)}
                pendingLabel="Opening…"
                successLabel="Opened"
              >
                Open
              </ActionButton>
            )
          }
        />
      ) : null}
      {certificateRefused(record) && record.rejection_reason ? (
        <p className="text-body text-ink">
          <span className="font-semibold">What we said:</span> {record.rejection_reason}
        </p>
      ) : null}
      {openError instanceof ViewerBlockedError ? (
        <p role="alert" className="text-body text-danger">
          {openError.message}
        </p>
      ) : (
        openError != null && <ProblemNotice error={openError} />
      )}
      {record.is_verified && current && (
        <p className={FIELD_HINT}>Verified. It can no longer be changed.</p>
      )}
      {reviewing && current && (
        <p className={FIELD_HINT}>In review. It cannot be changed for now.</p>
      )}
      {replaceable && record.gst_registered !== null && (
        <div className="max-w-md space-y-3">
          {!record.gst_registered && (
            <label className="block">
              <span className={FIELD_LABEL}>Which certificate</span>
              <select className={FIELD} value={kind} onChange={(event) => setPicked(event.target.value)}>
                {options.map((value) => (
                  <option key={value} value={value}>
                    {BUSINESS_DOCUMENT_KINDS[value]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!record.gst_registered && !current && (
            // Free and paperless on the government's own site, for a proprietor too
            // (udyamregistration.gov.in, as quoted by a search of it, 27 Dec 2026).
            <p className={FIELD_HINT}>
              Have neither? A Udyam certificate is free at{" "}
              <a href="https://udyamregistration.gov.in" target="_blank" rel="noreferrer" className={INLINE_LINK}>
                udyamregistration.gov.in
              </a>
              .
            </p>
          )}
          <KycFileDrop
            disabled={!access.allowed || upload.isPending}
            label={current ? "Replace the certificate" : "Choose the certificate"}
            compact={Boolean(current)}
            onPick={(file, onProgress) =>
              upload.mutateAsync({ slot: "business", kind, file, onProgress }).then(arrive)
            }
          />
          <ProblemNotice error={upload.error} />
        </div>
      )}
    </div>
  );
}

type OwnerChoice = "aadhaar" | "pan" | "manual";

/**
 * The owner's identity: one choice, and under it what that choice needs. Nothing is chosen for
 * them, because sharing an Aadhaar is theirs to offer; somebody who has begun with the PAN card
 * goes on with it.
 */
function OwnerStep({
  session,
  record,
  access,
  fill,
}: {
  session: Session;
  record: KycRecord;
  access: Access;
  fill: Fill;
}) {
  const locked = record.is_verified || inReview(record);
  const ready = detailsSaved(record) && Boolean(businessDocument(record));
  const begun = record.kyc_path === "manual" || record.documents.some((document) => document.slot === "owner_id" && document.held);
  const [picked, setPicked] = useState<OwnerChoice | null>(begun ? "manual" : null);

  if (locked && !record.digilocker_outstanding) {
    return (
      <p className="text-meta text-ink-muted">
        {record.is_verified ? "Your business is verified." : "In review. We will tell you when it is done."}
        {record.owner_id_masked
          ? ` Owner ID on record: ${record.owner_id_type === "pan" ? "PAN" : "Aadhaar"} ${record.owner_id_masked}`
          : null}
      </p>
    );
  }
  if (!record.digilocker_outstanding && !ready) return null;
  const offered = record.self_verification_available && record.digilocker_consent !== null;
  if (!offered) {
    return (
      <div className="max-w-xl space-y-4">
        {record.digilocker_outstanding ? (
          <>
            <WhyAsked record={record} />
            <DigiLockerDown />
          </>
        ) : (
          <ManualPath session={session} record={record} access={access} fill={fill} />
        )}
      </div>
    );
  }
  const choice = record.digilocker_outstanding && picked === "manual" ? null : picked;
  return (
    <div className="max-w-xl space-y-4">
      {record.digilocker_outstanding && <WhyAsked record={record} />}
      <RadioGroup
        label={record.digilocker_outstanding ? "What will the owner share?" : "How will the owner verify?"}
        name="owner-proof"
        options={[
          { value: "aadhaar", label: "Aadhaar, with DigiLocker" },
          { value: "pan", label: "PAN, with DigiLocker" },
          ...(record.digilocker_outstanding
            ? []
            : [{ value: "manual", label: "Upload the PAN card", hint: "We check it ourselves." }]),
        ]}
        value={choice}
        onChange={(value) => setPicked(value as OwnerChoice)}
        // Each on a white card of the step's tint, the chosen one in its colour.
        className="[&_label]:rounded-xl [&_label]:bg-surface [&_label]:px-4 [&_label]:py-3 [&_label]:ring-1 [&_label]:ring-line [&_label]:ring-inset [&_label:has(:checked)]:ring-2 [&_label:has(:checked)]:ring-(--place) [&>div]:gap-2"
      />
      {locked && <RestrictionNote reason={access.digilocker.reason} />}
      {choice === "manual" ? (
        <ManualPath session={session} record={record} access={access} fill={fill} />
      ) : (
        choice !== null && (
          // Keyed: the box is ticked for one record's words, never carried to the other's.
          <DigiLockerPath
            key={choice}
            session={session}
            record={record}
            choice={choice}
            access={access.digilocker}
            fill={fill}
          />
        )
      )}
    </div>
  );
}

function WhyAsked({ record }: { record: KycRecord }) {
  if (!record.digilocker_required_reason) return null;
  return (
    <p className="text-body text-ink">
      <span className="font-semibold">Why we asked:</span> {record.digilocker_required_reason}
    </p>
  );
}

/**
 * We asked for DigiLocker on this account, and only a DigiLocker run clears that request
 * (`kyc.KycState.digilocker_outstanding`): an uploaded ID cannot, so pointing the client at the
 * upload would send them round in a circle.
 */
function DigiLockerDown() {
  const session = useClientSession();
  return (
    <div className="space-y-1 text-body text-ink">
      <p>DigiLocker is down for now.</p>
      <p className="text-ink-muted">A PAN upload cannot replace this check.</p>
      <AskUs session={session} kind="identity_check" look="button" className="mt-2 block">
        Ask us for another way
      </AskUs>
    </div>
  );
}

function ManualPath({
  session,
  record,
  access,
  fill,
}: {
  session: Session;
  record: KycRecord;
  access: Access;
  fill: Fill;
}) {
  const arrive = useContext(StepArrival);
  const upload = useUploadKycDocument(session);
  useActionFeedback(upload, { errorDisplay: "inline" });
  const submit = useSubmitForReview(session);
  const submitFeedback = useActionFeedback(submit, { errorDisplay: "inline" });
  const owner = record.documents.find((document) => document.slot === "owner_id" && document.held);
  const [number, setNumber] = useState("");
  const [numberTouched, setNumberTouched] = useState(false);
  const numberProblem = number ? panProblem(number) : null;
  const panErrorId = useId();
  const panHintId = useId();
  const showProblem = numberProblem !== null && numberTouched;

  return (
    <div className="space-y-4">
      {/* What we collect and why stays in view at the point of collection, in short lines;
          the full wording is one tap away. */}
      <div>
        <div className="space-y-1 text-body text-ink">
          <p>A clear photo or scan of the PAN card. No Aadhaar.</p>
          <p>We check it with the Income Tax Department.</p>
        </div>
        <Disclosure variant="inline" headingLevel={4} title="How we use it">
          <p className="pt-2 text-body text-ink-muted">
            We check the PAN, the name and the date of birth with the Income Tax Department. We
            keep only a masked form, like XXXXX1234X. The PAN card file is deleted as soon as our
            review is done, and after 30 days if it is not reviewed.
          </p>
        </Disclosure>
      </div>
      {owner && <FileSummary name={owner.filename} type={owner.content_type} size={owner.size_bytes} />}
      <KycFileDrop
        disabled={!access.upload.allowed || upload.isPending}
        label={owner ? "Replace the PAN card" : "Choose the PAN card"}
        compact={Boolean(owner)}
        onPick={(file, onProgress) => upload.mutateAsync({ slot: "owner_id", kind: OWNER_ID_KIND, file, onProgress })}
      />
      <ProblemNotice error={upload.error} />
      <div>
        <label className="block">
          <span className={FIELD_LABEL}>PAN</span>
          <input
            className={`${FIELD} font-mono uppercase`}
            value={number}
            onChange={(event) => setNumber(event.target.value)}
            onBlur={() => setNumberTouched(true)}
            maxLength={10}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={showProblem}
            aria-describedby={showProblem ? `${panErrorId} ${panHintId}` : panHintId}
          />
        </label>
        {showProblem && <FieldMessage id={panErrorId}>{numberProblem}</FieldMessage>}
        <span id={panHintId} className={FIELD_HINT}>
          <span className="block">We keep only a masked PAN, like XXXXX1234X.</span>
          <span className="block">The file is deleted after review, or after 30 days.</span>
        </span>
      </div>
      <ProblemNotice error={submit.error} />
      <WithReason>
      <ActionButton
        variant={fill}
        status={submitFeedback.status}
        disabled={!access.write.allowed}
        waitingFor={
          !access.write.allowed
            ? null
            : upload.isPending
              ? "Wait for the file to be sent."
              : !owner
              ? "Add the PAN card file first."
              : !number
                ? "Enter the PAN."
                : numberProblem
                  ? "Check the PAN above."
                  : null
        }
        onClick={() =>
          submit.mutate(
            { owner_id_type: "pan", owner_id_number: number.trim().toUpperCase() },
            { onSuccess: arrive },
          )
        }
        className={PHONE_WIDE}
        pendingLabel="Sending…"
        successLabel="Sent"
      >
        Send for review
      </ActionButton>
      </WithReason>
    </div>
  );
}

/**
 * What we will see and keep, the owner's own yes, and the way to DigiLocker. The words come from
 * the server, which records the version agreed to (`compliance/kyc_consent.py`).
 */
function DigiLockerPath({
  session,
  record,
  choice,
  access,
  fill,
}: {
  session: Session;
  record: KycRecord;
  choice: "aadhaar" | "pan";
  access: WriteAccess;
  fill: Fill;
}) {
  const start = useStartDigiLocker(session);
  const startFeedback = useActionFeedback(start, { errorDisplay: "inline" });
  const [agreed, setAgreed] = useState(false);
  // A business verified before we asked how it is registered has none on file, and its details
  // are locked by then, so it is asked here.
  const [chosenType, setChosenType] = useState("");
  const entityType = record.entity_type || chosenType;
  const { reset } = start;
  useEffect(() => {
    // Pressing Back on DigiLocker's page can bring this one back as it was left, its button
    // still saying it is on the way there.
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [reset]);
  const consent = record.digilocker_consent;
  const words = consent?.records.find((one) => one.id_document === choice);
  if (!consent || !words) return null;
  return (
    <div className="space-y-4">
      <dl className="space-y-3">
        <Fact label="What we see">{words.sees}</Fact>
        <Fact label="What we keep">{words.keeps}</Fact>
      </dl>
      {!record.entity_type && (
        <label className="block">
          <span className={FIELD_LABEL}>How the business is registered</span>
          <select className={FIELD} value={chosenType} disabled={!access.allowed} onChange={(event) => setChosenType(event.target.value)}>
            <option value="">Choose…</option>
            {Object.entries(ENTITY_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex items-start gap-3 text-body text-ink touch:min-h-11">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={agreed}
          disabled={!access.allowed}
          onChange={(event) => setAgreed(event.target.checked)}
        />
        <span>{words.agree}</span>
      </label>
      <ProblemNotice error={start.error} />
      <WithReason>
        <ActionButton
          variant={fill}
          // Success hands the page to DigiLocker, so the tick reads as the redirect starting.
          status={startFeedback.status}
          disabled={!access.allowed}
          title={access.reason ?? undefined}
          waitingFor={
            !access.allowed
              ? null
              : !entityType
                ? "Choose how your business is registered."
                : !agreed
                  ? "Tick the box above first."
                  : null
          }
          className={PHONE_WIDE}
          pendingLabel="Opening DigiLocker…"
          successLabel="Opening DigiLocker…"
          onClick={() =>
            start.mutate(
              { entity_type: entityType, id_document: choice, consent_version: consent.version },
              {
                onSuccess: (run) => {
                  if (!run.returns_code) rememberPendingRun(session.orgSlug, run.provider_ref);
                  window.location.assign(run.redirect_url);
                },
                onError: (error) => {
                  // The words changed since this page was read; the tick was for the old ones.
                  if (error instanceof ApiProblem && error.code === "digilocker_consent_changed") setAgreed(false);
                },
              },
            )
          }
        >
          Continue to DigiLocker
        </ActionButton>
        <p className={FIELD_HINT}>
          You sign in on DigiLocker&apos;s own page.{" "}
          <Link href="/legal/privacy" target="_blank" rel="noopener" className={INLINE_LINK}>
            How we use your data
          </Link>
        </p>
      </WithReason>
    </div>
  );
}

function PledgeBody({
  session,
  pledge,
  access,
  sayWhy,
  fill,
}: {
  session: Session;
  pledge: OutboundPledge;
  access: WriteAccess;
  sayWhy: boolean;
  fill: Fill;
}) {
  const arrive = useContext(StepArrival);
  const accept = useAcceptPledge(session);
  const { refetch } = useOutboundPledge(session);
  const changed = isAcceptanceStale(accept.error);
  const acceptFeedback = useActionFeedback(accept, { errorDisplay: "inline" });
  const [read, setRead] = useState(false);
  const acceptedOn = pledge.accepted_at ? formatISTDayShort(pledge.accepted_at) : null;
  return (
    <div className="space-y-3">
      {/* The server separates the pledge and the disclosure with a blank line (D-762). A rule
          on the left, not a grey box: a box inside the step adds no level to the hierarchy. */}
      <blockquote className="max-w-prose whitespace-pre-line border-l-2 border-line pl-4 text-body text-ink">
        {pledge.pledge_text}
      </blockquote>
      {pledge.is_current ? (
        <p className="text-body text-ink">{acceptedOn ? `Accepted on ${acceptedOn}.` : "Accepted."}</p>
      ) : (
        <div className="space-y-3">
          {pledge.accepted_version !== null && (
            <p className="text-body text-ink">
              The pledge changed since version {pledge.accepted_version}. Please accept again.
            </p>
          )}
          {sayWhy ? <RestrictionNote reason={access.reason} /> : null}
          <label className="flex items-start gap-3 text-body text-ink touch:min-h-11">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={read}
              disabled={!access.allowed}
              onChange={(event) => setRead(event.target.checked)}
            />
            I have read the pledge and the disclosure, and accept them on behalf of the business.
          </label>
          {changed ? (
            <NoticeBox tone="stop" title="The pledge changed">
              <p role="alert">Read it and tick again.</p>
            </NoticeBox>
          ) : (
            <ProblemNotice error={accept.error} />
          )}
          <WithReason>
          <ActionButton
            variant={fill}
            status={changed ? "idle" : acceptFeedback.status}
            disabled={!access.allowed}
            waitingFor={access.allowed && !read ? "Tick the box above first." : null}
            onClick={() =>
              accept.mutate(pledge, {
                onSuccess: arrive,
                onError: (error) => {
                  if (!isAcceptanceStale(error)) return;
                  // The tick was for the old words.
                  setRead(false);
                  void refetch();
                },
              })
            }
            className={PHONE_WIDE}
            pendingLabel="Accepting…"
            successLabel="Accepted"
          >
            Accept the pledge
          </ActionButton>
          </WithReason>
        </div>
      )}
    </div>
  );
}

/** Finishes a run when the client comes back from DigiLocker, and says how it ended. */
export function DigiLockerReturn({ session }: { session: Session }) {
  const complete = useCompleteDigiLocker(session);
  // Every outcome, a refusal included, renders as this component's own notice.
  const completeFeedback = useActionFeedback(complete, { errorDisplay: "inline-only" });
  const asked = useRef(false);
  const [back, setBack] = useState<DigiLockerBack | null>(null);
  // The ask made on arrival and the one made by "Check again" are one save: only a press is
  // answered on the button.
  const [pressed, setPressed] = useState(false);
  const { ref: answer, arrive } = useArrivalFocus<HTMLDivElement>();

  const org = session.orgSlug;
  const { mutate } = complete;

  // One settle rule for the first ask and for "Check again": a re-check that lands on an
  // outcome must forget the run too, or the outcome greets every later visit.
  const askAbout = useCallback(
    (what: DigiLockerBack) =>
      mutate(what, {
        onSuccess: (result) => {
          // `pending` is the only outcome worth asking about again.
          if (result.status !== "pending") finished(org);
        },
        // A refusal is final for this reference too (another account's run, an unknown one,
        // verification switched off), so it must not greet every later visit to the page.
        // A passing failure (no reply, a retryable 5xx) says nothing about the run, so it is
        // kept for "Try again" and for the next visit.
        onError: (error) => {
          if (!(error instanceof ApiProblem && error.retryable)) forgetPendingRun(org);
        },
      }),
    [mutate, org],
  );

  useEffect(() => {
    // A tick later, so React's development double mount cannot take the one answer there is and
    // ask from the mount it then throws away.
    const soon = window.setTimeout(() => {
      if (asked.current) return;
      asked.current = true;
      const returned = takeDigiLockerReturn(org);
      const run = readPendingRun(org) ?? new URLSearchParams(window.location.search).get("provider_ref");
      const what = returned ?? (run ? { provider_ref: run } : null);
      if (!what) return;
      setBack(what);
      askAbout(what);
    });
    return () => window.clearTimeout(soon);
  }, [askAbout, org]);

  // The last answer stays up while it is asked again, so the notice does not blink away.
  const [last, setLast] = useState<CompleteVerificationOut | null>(null);
  if (complete.data && complete.data !== last) setLast(complete.data);

  if (!back) return null;
  if (complete.error) return <ProblemNotice error={complete.error} onRetry={() => askAbout(back)} />;
  if (last === null) {
    return complete.isPending ? (
      <div role="status">
        <NoticeBox tone="neutral" title="Checking with DigiLocker…">
          Keep this page open.
        </NoticeBox>
      </div>
    ) : null;
  }
  if (last.status === "pending") {
    return (
      <NoticeBox
        tone="warn"
        title="DigiLocker has not finished yet"
        action={
          <ActionButton
            variant="secondary"
            status={pressed ? completeFeedback.status : "idle"}
            onClick={() => {
              setPressed(true);
              arrive();
              askAbout(back);
            }}
            pendingLabel="Checking…"
            successLabel="Checked"
          >
            Check again
          </ActionButton>
        }
      >
        If you completed it, wait a moment and check again.
      </NoticeBox>
    );
  }
  const outcome = returnOutcome(last);
  return (
    <div ref={answer} tabIndex={-1} role="status" className="focus:outline-none">
      <NoticeBox tone={outcome.tone} title={outcome.title}>
        {outcome.body}
      </NoticeBox>
    </div>
  );
}

/** The next step, where we asked for DigiLocker and an upload would not count. */
const REQUIRED_NEXT = "Start again in step 3.";

/** How a finished run reads: what happened, then the one thing to do. */
function returnOutcome(done: CompleteVerificationOut): { tone: NoticeTone; title: string; body: string } {
  const known = lookup(DIGILOCKER_OUTCOME, done.status);
  if (known) return known;
  const why = done.failure_reason ? lookup(DIGILOCKER_ENDED, done.failure_reason) : undefined;
  if (why) {
    return {
      tone: "warn",
      title: why.title,
      body: done.record.digilocker_outstanding ? (why.required ?? REQUIRED_NEXT) : why.next,
    };
  }
  return appliedOutcome(done.record);
}

/**
 * A finished run the server recorded: `applied` covers one that proved nothing too (the owner
 * closed DigiLocker, the record did not match), so the business's own record says which it was.
 */
function appliedOutcome(record: KycRecord): { tone: NoticeTone; title: string; body: string } {
  const confirmed =
    !record.digilocker_outstanding &&
    (record.is_verified || (inReview(record) && record.kyc_path === "digilocker"));
  return confirmed
    ? {
        tone: "ok",
        title: "DigiLocker confirmed you",
        body: record.is_verified
          ? "Your business is verified."
          : record.name_match === false
            ? "The owner's name there is different, so we are checking it."
            : "We are checking the business now.",
      }
    : {
        tone: "warn",
        title: "DigiLocker did not confirm you",
        body: "Nothing changed. You can try again below.",
      };
}

/** The run has an outcome: forget it, and drop the reference from the address so a reload
 *  does not ask about it again. */
function finished(org: string): void {
  forgetPendingRun(org);
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("provider_ref")) return;
    url.searchParams.delete("provider_ref");
    // `null`, so Next's patched `replaceState` syncs its router to the shorter address
    // (a state carrying Next's own marker is passed through unsynced).
    window.history.replaceState(null, "", url.toString());
  } catch {
    // The address keeps the reference; a reload answers "already recorded".
  }
}
