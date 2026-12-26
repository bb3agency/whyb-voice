"use client";

import { useState } from "react";

import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { addDays, formatDateShort, todayIST } from "@/components/arc/ist-dates";
import { ChoiceCards } from "@/components/console/choiceCards";
import { InfoTip } from "@/components/console/infoTip";
import { FieldMessage } from "@/components/formValidation";
import { ProblemNotice, RestrictionNote } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import {
  consentCollectedAt,
  useDeclareConsentProvenance,
  type CampaignProgress,
  type ConsentSource,
} from "@/lib/api/campaigns";

import { CONSENT_SOURCES } from "./choices";
import { Why } from "@/components/why";

/** The answer form's element id, so the launch checklist's "Answer" button can jump to it. */
export function listSourceId(campaignId: string): string {
  return `list-source-${campaignId}`;
}

/**
 * Who requires the answer. TRAI's TCCCPR 2018 lets a commercial call reach only a person who
 * gave consent (explicit, or inferred from an existing relationship), and the DPDP Act 2023
 * s.6(10) puts the burden of proving consent on the business (trai.gov.in Regulation_12022025,
 * the TCCCPR Second Amendment of 12 Feb 2025; DPDP s.6(10) as reported by dpdpa.com, not
 * read from the gazette).
 */
export const MANDATORY_NOTE = "Mandatory under TRAI's TCCCPR 2018 and the DPDP Act 2023";
/** The two laws by their full names, behind the ⓘ beside the short note. */
export const MANDATORY_LAWS =
  "TRAI's Telecom Commercial Communications Customer Preference Regulations, 2018, and the Digital Personal Data Protection Act, 2023.";

/**
 * WHERE THIS LIST CAME FROM — the consent-provenance question, and the two places that
 * ask it.
 *
 * Every sentence here is a compliance artefact (SEC-COMP §3): the client is stating on the
 * record where a list came from, and that statement is what a complaint would later be
 * answered with. "This goes on the record" stays visible; only the reason it matters sits
 * behind "Why?".
 *
 * The fields are shared rather than written twice because the two callers (the create
 * flow, and a blocked draft) must ask IDENTICALLY: two copies would drift, and the drift
 * would show up as two different records of the same declaration.
 */
export function ConsentProvenanceFields({
  idPrefix,
  source,
  collectedAt,
  onSource,
  onCollectedAt,
  sourceError,
  dateError,
  mandatory = false,
  disabled = false,
  after,
}: {
  idPrefix: string;
  source: ConsentSource | "";
  collectedAt: string;
  onSource: (value: ConsentSource) => void;
  onCollectedAt: (value: string) => void;
  sourceError?: string | null;
  dateError?: string | null;
  /** Says beside the question that the law requires it (the launch gate's copy). */
  mandatory?: boolean;
  /** Shown as answered, unchangeable: a started campaign's record. */
  disabled?: boolean;
  /**
   * Confirming again on a started campaign: the day on record, which the new one must follow.
   * A bought list is not offered, because the server refuses to go on calling one.
   */
  after?: string;
}) {
  return (
    <div className="space-y-4">
      <div>
        <ChoiceCards
          legend={
            mandatory ? (
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="block">Where did this list come from?</span>
                <span className="flex items-center gap-1 text-meta font-emphasis text-warn">
                  <span className="block">{MANDATORY_NOTE}</span>
                  <InfoTip label="the laws" align="start">
                    {MANDATORY_LAWS}
                  </InfoTip>
                </span>
              </span>
            ) : (
              "Where did this list come from?"
            )
          }
          legendClassName="block text-body font-emphasis text-ink"
          description={
            <>
              This goes on the record. Pick the true one.{" "}
              <Why inline>It is how we show, later, that these people agreed to hear from you.</Why>
            </>
          }
          name={`${idPrefix}-consent-source`}
          value={source}
          options={after ? CONSENT_SOURCES.filter((choice) => choice.value !== "purchased_list") : CONSENT_SOURCES}
          onChange={onSource}
          columns="sm:grid-cols-2"
          disabled={disabled}
        />
        {sourceError ? <FieldMessage id={`${idPrefix}-source-error`}>{sourceError}</FieldMessage> : null}
      </div>

      {/* Days after today are not offered: an agreement cannot have been given tomorrow. */}
      <DatePicker
        label="When did they agree?"
        hint="Date on the form, bill or enquiry. Use the newest one."
        value={collectedAt || null}
        onChange={(day) => onCollectedAt(day ?? "")}
        min={after ? addDays(after, 1) : undefined}
        max={todayIST()}
        error={dateError}
        disabled={disabled}
      />
    </div>
  );
}

/** The day on record, as the date picker writes days. */
export function consentDay(collectedAt: string): string {
  return new Date(collectedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

const GOES_ON: Partial<Record<CampaignProgress["status"], string>> = {
  running: "Confirmed. It goes on calling by itself.",
  paused: "Confirmed. Press Start campaign to go on.",
};

/**
 * A started campaign's consent, confirmed with a newer date (D-1219): the one way on for a
 * campaign whose consent has grown too old, without making its list again.
 */
export function ConfirmConsentAgain({ campaignId, progress }: { campaignId: string; progress: CampaignProgress }) {
  const session = useClientSession();
  const write = useWriteAccess(session, "leads:dispatch", "confirm this list's consent");
  const declare = useDeclareConsentProvenance(session, campaignId);
  const feedback = useActionFeedback(declare, {
    errorDisplay: "inline",
    successToast: lookup(GOES_ON, progress.status) ?? "Confirmed",
  });
  const held = CONSENT_SOURCES.find((choice) => choice.value === progress.consent_source);
  const heldDay = progress.consent_collected_at ? consentDay(progress.consent_collected_at) : "";
  const [source, setSource] = useState<ConsentSource | "">(held?.value ?? "");
  const [collectedAt, setCollectedAt] = useState("");
  const [tried, setTried] = useState(false);
  const iso = consentCollectedAt(collectedAt);

  return (
    <form
      id={listSourceId(campaignId)}
      aria-labelledby={`${listSourceId(campaignId)}-name`}
      className="scroll-mt-24 space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (!source || !iso) return;
        feedback.run({ source, collected_at: iso });
      }}
    >
      <div>
        <h3 id={`${listSourceId(campaignId)}-name`} className="text-body font-semibold text-ink">
          Confirm their consent again
        </h3>
        <p className="text-body text-ink-muted">
          {held && heldDay ? `On record: ${held.label}, ${formatDateShort(heldDay)}. ` : null}
          Choose a newer date, the day you asked them again.
        </p>
      </div>
      <ConsentProvenanceFields
        idPrefix={`again-${campaignId}`}
        source={source}
        collectedAt={collectedAt}
        onSource={setSource}
        onCollectedAt={setCollectedAt}
        sourceError={tried && !source ? "Choose where the list came from." : null}
        dateError={tried && !iso ? "Choose the day they agreed." : null}
        mandatory
        after={heldDay}
      />
      <RestrictionNote reason={write.reason} />
      {feedback.error != null && <ProblemNotice error={feedback.error} />}
      <ActionButton
        type="submit"
        title={write.allowed ? undefined : (write.reason ?? undefined)}
        disabled={!write.allowed}
        status={feedback.status}
        pendingLabel="Confirming"
        successLabel="Confirmed"
      >
        Confirm
      </ActionButton>
    </form>
  );
}

/**
 * The answer path for a draft that is already blocked: the form is rendered where the
 * blocker is read, so a client never has to rebuild a five-thousand-row list on the create
 * page just to record a date.
 *
 * Also a campaign stopped before its first start: the server's `consent_step` says `record`
 * for both, and a started campaign confirms again instead (`ConfirmConsentAgain`).
 */
export function ConsentProvenanceAnswer({
  campaignId,
  problem,
}: {
  campaignId: string;
  /** Why an answer on file is not enough (a bought list, consent too old); none while unanswered. */
  problem?: string;
}) {
  const session = useClientSession();
  const write = useWriteAccess(
    session,
    "leads:dispatch",
    "record where a list came from",
  );
  const declare = useDeclareConsentProvenance(session, campaignId);
  // This form goes with the check it answers, so the record is said in a toast. It says only
  // that the answer was taken: whether the campaign may start is the launch check's to say.
  const feedback = useActionFeedback(declare, { errorDisplay: "inline", successToast: "Consent recorded" });
  const [source, setSource] = useState<ConsentSource | "">("");
  const [collectedAt, setCollectedAt] = useState("");
  const [tried, setTried] = useState(false);

  const iso = consentCollectedAt(collectedAt);

  return (
    <form
      id={listSourceId(campaignId)}
      className="scroll-mt-24 space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (!source || !iso) return;
        feedback.run({ source, collected_at: iso });
      }}
    >
      {problem && (
        <p role="alert" className="text-meta font-emphasis text-danger">
          {problem}
        </p>
      )}

      <ConsentProvenanceFields
        idPrefix={`answer-${campaignId}`}
        source={source}
        collectedAt={collectedAt}
        onSource={setSource}
        onCollectedAt={setCollectedAt}
        sourceError={tried && !source ? "Choose where the list came from." : null}
        dateError={tried && !iso ? "Choose the day they agreed." : null}
        mandatory
      />

      {/* Said before the click rather than discovered as a 403: `leads:dispatch` is a
          MUTATING permission, so an impersonating operator and a `staff` user are both
          refused it server-side. */}
      <RestrictionNote reason={write.reason} />
      {feedback.error != null && <ProblemNotice error={feedback.error} />}

      <ActionButton
        type="submit"
        title={write.allowed ? undefined : (write.reason ?? undefined)}
        disabled={!write.allowed}
        status={feedback.status}
        pendingLabel="Recording"
        successLabel="Recorded"
      >
        Record this
      </ActionButton>
    </form>
  );
}
