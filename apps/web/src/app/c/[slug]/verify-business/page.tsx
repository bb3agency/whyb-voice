"use client";

import Link from "next/link";

import { PhoneOutgoing } from "lucide-react";
import type { ReactNode } from "react";

import { SentenceCard } from "@/components/callSentence";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import { usePeRegistration } from "@/lib/api/dltRegistration";
import { useCallingNumbers, type CallingNumberDeclaration } from "@/lib/api/autodialerNotice";
import { useActAccess, useWriteAccess, type WriteAccess } from "@/lib/api/hooks";
import { useCheckNeedsCredit, useKycRecord, type KycRecord } from "@/lib/api/kyc";
import { useOwnNumbersStatus } from "@/lib/api/ownNumbers";
import { useClientSession } from "@/lib/api/session";
import { outboundSteps, useOutboundPledge, type OutboundPledge } from "@/lib/api/verifyBusiness";
import { useShellWallet } from "@/lib/api/wallet";
import type { Place } from "@/lib/places";
import { useScrollToHash } from "@/lib/scrollToHash";
import { useWayBack } from "@/lib/useWayBack";

import { AboutVerification } from "./About";
import { CallingNumbers } from "./CallingNumbers";
import { UNNAMED_STATUS, describeVerification, verdictCopy } from "./copy";
import { useVerifyBusinessCopilot } from "./copilot";
import { DltRow } from "./DltRegistration";
import { PhoneNumbersNext } from "./PhoneNumbersNext";
import { DigiLockerReturn, VerificationSteps, inReview, stepStatuses, type Access, type StepStatus } from "./Steps";
import { TRIAL_LOCK_COPY, TrialLockNotice } from "../TrialLockNotice";

/**
 * Verify your business (D-692, one screen since D-875) — the page somebody opens because
 * their outgoing calls stopped, and the page that starts them again.
 *
 * `check_dispatch` refuses a self-serve account's outbound with `kyc_missing` /
 * `kyc_not_verified` or a missing pledge, `launch_blockers` previews the same names, and
 * `POST /v1/numbers/purchase` refuses every tier on the same fact; this is where they all
 * send the client. It used to be two screens, one doing and one explaining, and a client
 * whose calls had stopped had to guess which to open (founder, 24 Oct 2026). Now: the
 * verdict and the one next thing at the top, the four steps with their forms, the DLT
 * registration where one is on file, and the explanations folded at the foot.
 *
 * WHY THERE IS NO "BUY A NUMBER" CONTROL ON THIS PAGE: a number is bought on the
 * phone-number screen, in the business's own name once it is verified (D-693), naming no
 * provider (white label, founder 6 Oct 2026), and rented by our own carrier adapter, never from
 * this page: `campaigns.provisioning.PROVISIONING_IMPLEMENTED = True`.
 *
 * That sentence is also load-bearing for a guard. `scripts/check_docs_drift.py` §5
 * compares prose that STATES a capability constant's value against the constant itself,
 * across three prose kinds — markdown, Python docstrings, and the console's JSDoc — and
 * this file is the console's only such claim, so `tests/capability_claim_guard_test.py`
 * uses it to prove the TSX scanner still works, BY THIS EXACT PATH. Moving it to a sibling
 * module fails that test; deleting it leaves that arm of the scanner unproven.
 *
 * What the page has to get right, each a decision the API already made:
 *
 * 1. **Inbound is unaffected, and it is said before anything else.** The gate lives in
 *    `compliance.service.check_dispatch`, which an inbound call never enters. A client
 *    reading "verification required" will otherwise assume their receptionist is down.
 * 2. **The client cannot self-verify.** They supply details, documents and the pledge; our
 *    review or a DigiLocker result decides the status (Telecom Act 2023 s.3(7)).
 * 3. **The green state comes from `is_verified`, never from `status`.** The server computes
 *    the predicate every gate asks, and a screen that re-derived it would disagree with the
 *    gate on the day it matters (`copy.verdictCopy`).
 * 4. **A failed read is a refusal, never a state.** The KYC record, the pledge and the DLT
 *    registration are three reads; each failure is its own notice with a retry and none
 *    blanks the others, and "outgoing calls are open" is said only when every record it
 *    rests on arrived.
 * 5. **Client-facing text names no telecom or voice vendor.** DigiLocker is named because
 *    it is the government service the owner signs in to, not a supplier of ours.
 */
export default function VerifyBusinessPage() {
  const session = useClientSession();
  const kyc = useKycRecord(session);
  const pledge = useOutboundPledge(session);
  const wayBack = useWayBack();
  const dlt = usePeRegistration(session);
  const ownNumbers = useOwnNumbersStatus(session);
  // A free trial may accept the pledge. Where its business check waits for credit every write is
  // refused (`trial_kyc_unavailable`), so the forms are shut rather than offered and then refused.
  const trialLocked = useCheckNeedsCredit(session);
  const onTrial = useShellWallet(session)?.trial?.test_calls_only === true;
  const write = useWriteAccess(session, "org:manage", "verify the business");
  const upload = useActAccess(session, "org:manage", "compliance.kyc_documents", "upload verification documents");
  const digilocker = useActAccess(session, "org:manage", "compliance.digilocker", "verify the owner");
  const access: Access = {
    write: trialLocked ? TRIAL_SHUT : write,
    upload: trialLocked ? TRIAL_SHUT : upload,
    digilocker: trialLocked ? TRIAL_SHUT : digilocker,
    pledge: useActAccess(session, "org:manage", "compliance.outbound_pledge", "accept the pledge"),
  };
  const record = kyc.data;
  const declaration = useCallingNumbers(session);
  const outgoingOpen = record ? outgoingState(record, pledge.data, declaration.data) : null;
  const pageFacts = useVerifyBusinessCopilot(kyc, pledge, dlt, outgoingOpen, declaration);

  // "Confirm it" and "Accept the pledge" elsewhere name a section further down this page.
  useScrollToHash(!kyc.isLoading && !pledge.isLoading && !declaration.isLoading);

  if (kyc.isLoading || pledge.isLoading)
    return (
      <Panel>
        <Skeleton rows={8} />
      </Panel>
    );

  const statuses = record ? stepStatuses(record, pledge.data) : [];
  const next = statuses.find((step) => step.state === "todo");
  const checking = next === undefined && statuses.some((step) => step.state === "waiting");
  // Calls are stopped until the numbers are confirmed: that is the first thing to do, so it
  // leads the main column instead of standing beside it.
  const numbersStopCalls =
    declaration.data?.enforced === true &&
    declaration.data.blocker != null &&
    declaration.data.blocker.rule !== "a2p_declaration_not_yet_effective";
  const callingNumbers = (
    <CallingNumbers
      pageFacts={pageFacts}
      leads={numbersStopCalls}
      // While the steps are open they say who may change this account's verification.
      sayWhy={access.write.allowed || !record || record.is_verified || inReview(record)}
    />
  );

  const jump =
    next && (next.id === "pledge" ? access.pledge : access.write).allowed ? (
      <a href={`#step-${next.id}`} className={`${TEXT_ACTION} mx-0 max-sm:-ml-2 sm:-mr-2`}>
        Go to step {next.number}
      </a>
    ) : null;
  // Where numbers are not bought that way, and while the answer is unknown, there is no row: the
  // journey's own screen reports a failed read.
  const numbersRow = ownNumbers.data?.available ? <PhoneNumbersNext status={ownNumbers.data} /> : null;
  // Only a registration somebody filed: since D-692 none is needed to call.
  const dltRow = dlt.data?.recorded ? <DltRow registration={dlt.data} /> : null;

  return (
    <PageStack>
      <PageTop
        back={wayBack}
        // What is left to do, and what is done, is on the steps; only that nothing is asked is not.
        summary={checking ? "We are checking your details." : undefined}
        // The jump to the next step stands beside where outgoing calls stand, once that is known.
        actions={
          jump && outgoingOpen === null ? (
            jump
          ) : wayBack && !next ? (
            <Link href={wayBack.href} className={numbersStopCalls ? SECONDARY_BUTTON : PRIMARY_BUTTON}>
              {wayBack.onward}
            </Link>
          ) : undefined
        }
      />
      <Panel className="space-y-3 empty:hidden">
        <DigiLockerReturn session={session} />
        {kyc.error || !record ? (
          <ProblemNotice
            what="Your verification did not load."
            error={kyc.error ?? new Error("Try again in a moment.")}
            onRetry={() => void kyc.refetch()}
          />
        ) : null}
        {trialLocked ? (
          <TrialLockNotice
            lock="kyc"
            body={pledge.data?.is_current === false ? TRIAL_LOCK_COPY.kyc.pledgeDueBody : undefined}
          />
        ) : null}
      </Panel>
      {/* "Incoming calls still work" is read before the steps. */}
      {record ? (
        <OutgoingSummary
          record={record}
          pledge={pledge.data}
          open={outgoingOpen}
          numbers={declaration.data?.enforced ? declaration.data.blocker : null}
          jump={jump}
          answersCalls={!onTrial}
        />
      ) : null}
      {numbersStopCalls ? callingNumbers : null}
      {record && (
        <VerificationSteps
          session={session}
          record={record}
          pledge={pledge.data}
          pledgeError={pledge.error}
          onPledgeRetry={() => void pledge.refetch()}
          access={access}
          leads={!numbersStopCalls}
        />
      )}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:gap-4 [&>:only-child]:col-span-full">
        {/* One failed read is one notice: with no record there is nothing for the rest to add to. */}
        {numbersStopCalls || (!record && declaration.error) ? null : callingNumbers}
        <AboutVerification record={record} outgoingOpen={outgoingOpen === true} />
      </div>
      {numbersRow || dltRow ? (
        <SentenceCard heading="h2" title="Your numbers and registration">
          {numbersRow}
          {dltRow}
        </SentenceCard>
      ) : null}
      {dlt.error && !dlt.data && record ? (
        <Panel>
          <ProblemNotice what="Your DLT registration did not load." error={dlt.error} onRetry={() => void dlt.refetch()} />
        </Panel>
      ) : null}
    </PageStack>
  );
}

const TRIAL_SHUT: WriteAccess = {
  allowed: false,
  reason: "Verification opens once you add credit.",
  unknown: false,
};

/**
 * `true` when outgoing calls are open, `false` when something is left, `null` when the
 * answer rests on a record that did not load (the pledge, the calling numbers): never "open"
 * on a failed read.
 */
function outgoingState(
  record: KycRecord,
  pledge: OutboundPledge | undefined,
  numbers: CallingNumberDeclaration | undefined,
): boolean | null {
  if (outboundSteps(record, pledge).length > 0) return false;
  if (numbers?.enforced && numbers.blocker) return false;
  return pledge === undefined || numbers === undefined ? null : true;
}

/** The sentence for the one next thing, in the owner's words. */
function nextSentence(step: StepStatus, record: KycRecord, pledge: OutboundPledge | undefined): string {
  // What we said stands right above, so the next thing is that and not a paper guessed from it.
  if (record.status === "rejected" && (step.id === "certificate" || (step.id === "owner" && !record.digilocker_outstanding)))
    return "Next: fix what we said and send again.";
  switch (step.id) {
    case "details":
      return "Next: add your business details.";
    case "certificate":
      return "Next: upload the business certificate.";
    case "owner":
      return record.digilocker_outstanding ? "Next: finish the DigiLocker check." : "Next: verify the owner's identity.";
    case "pledge":
      return pledge?.accepted_version != null
        ? "Next: accept the updated no-cold-calls pledge."
        : "Next: accept the no-cold-calls pledge.";
  }
}

/**
 * Whether outgoing calls were open before: a check that was passed (and has since lapsed or
 * been withdrawn), or a pledge accepted in an older version. Only then is "paused" true; a
 * business that never cleared the steps is told they open after them (e2e audit OB-12).
 */
function wasOpen(record: KycRecord, pledge: OutboundPledge | undefined): boolean {
  const checkLapsed = record.status === "verified" || record.status === "expired";
  const pledgeOutdated = pledge !== undefined && pledge.accepted_version !== null && !pledge.is_current;
  return checkLapsed || pledgeOutdated;
}

/**
 * Where outgoing calls stand: open, or paused with the one next thing and the jump to it. Inbound is said before the verdict, because "paused" read alone sounds like
 * the phone line is down.
 */
function OutgoingSummary({
  record,
  pledge,
  open,
  numbers,
  jump,
  answersCalls,
}: {
  record: KycRecord;
  pledge: OutboundPledge | undefined;
  open: boolean | null;
  /** What the calling numbers are refused for, once that rule is in force; null when nothing. */
  numbers: CallingNumberDeclaration["blocker"];
  /** The way to the next step. */
  jump: ReactNode;
  /** False on a free trial, which has no number of its own for anybody to ring. */
  answersCalls: boolean;
}) {
  if (open === null) return null;
  if (open) {
    const checked = describeVerification(record);
    return (
      <OutgoingBanner place="green" title="Outgoing calls are open">
        <p className="text-ink-muted">
          Verified, and the pledge is accepted.{checked ? ` ${checked}` : ""}
        </p>
      </OutgoingBanner>
    );
  }
  const next = stepStatuses(record, pledge).find((step) => step.state === "todo");
  const verdict = record.is_verified ? null : verdictCopy(record);
  const stepsLeft = outboundSteps(record, pledge).length > 0;
  const paused = wasOpen(record, pledge) || !stepsLeft;
  const refused = record.status === "rejected" && !record.is_verified;
  // The row's own words say "paused"; the other two states need a word of their own.
  const state = refused ? "Not accepted" : paused ? null : "Not open yet";
  return (
    <OutgoingBanner
      place={paused || refused ? "rose" : "festival"}
      title={paused ? "Outgoing calls are paused" : "Outgoing calls"}
      pill={
        state ? (
          <StatusPill tone={refused ? "stop" : "warn"} className="bg-surface!">
            {state}
          </StatusPill>
        ) : null
      }
      end={jump}
    >
      {verdict && record.rejection_reason ? (
        <p>
          <span className="font-semibold">What we said:</span> {record.rejection_reason}
        </p>
      ) : null}
      <p>
        {verdict ? <span>{verdict.headline} </span> : null}
        {verdict === UNNAMED_STATUS ? <span>{verdict.next} </span> : null}
        <span>
          {next
            ? nextSentence(next, record, pledge)
            : stepsLeft || numbers === null
              ? "Nothing to do. We will tell you when it is reviewed."
              : numbers.rule === "a2p_declaration_not_yet_effective"
                ? numbers.reason
                : "Next: confirm your calling numbers."}
        </span>{" "}
        {answersCalls ? <span>Incoming calls still work.</span> : null}
      </p>
    </OutgoingBanner>
  );
}

/** Where outgoing calls stand, across the page over the steps. */
function OutgoingBanner({ place, title, pill, end, children }: { place: Place; title: string; pill?: ReactNode; end?: ReactNode; children: ReactNode }) {
  return (
    <section
      data-place={place}
      aria-label="Outgoing calls"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-4.5"
    >
      <span aria-hidden className="grid size-9 shrink-0 place-items-center self-start rounded-[0.5625rem] bg-surface text-(--place) sm:self-center">
        <PhoneOutgoing className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1 basis-52 text-body text-ink [overflow-wrap:anywhere]">
        <h2 className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold">
          {title}
          {pill}
        </h2>
        {children}
      </div>
      {end}
    </section>
  );
}
