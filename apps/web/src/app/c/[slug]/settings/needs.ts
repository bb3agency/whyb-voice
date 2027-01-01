import type { LucideIcon } from "lucide-react";
import { BadgeCheck, CircleAlert, FileSignature, Mail, ScrollText, Store, TriangleAlert } from "lucide-react";

import { formatCount, formatCountOf } from "@/components/ui";
import { useAgreementsReadiness, type LegalReadiness, type ReadinessBlocker } from "@/lib/api/agreements";
import { BILLING_ADDRESS_ANCHOR, useBillingAddress, useOwnsBillingAddress } from "@/lib/api/billingAddress";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import { AWAITING_PROOF, useOwnComplaints } from "@/lib/api/callComplaints";
import { useRightsDesk, type RightsDesk } from "@/lib/api/compliancePack";
import { useDeletionRequests, type DeletionRequestSummary } from "@/lib/api/dataRights";
import { useActAccess, useWriteAccess } from "@/lib/api/hooks";
import { useCheckNeedsCredit, useKycRecord, type KycRecord } from "@/lib/api/kyc";
import { useClientRealm } from "@/lib/api/session";
import { useOutboundPledge, type OutboundPledge } from "@/lib/api/verifyBusiness";
import { formatISTDate } from "@/lib/istTime";
import type { Place } from "@/lib/places";
import { serverNow } from "@/lib/serverClock";

import { stepStatuses, type StepStatus } from "../verify-business/Steps";
import { isRefusal } from "./cards";
import { WHY_STOPPED } from "./alerts/EmailBouncing";

/** One thing only this person can do next, and the button that opens it. */
export interface Need {
  key: string;
  icon: LucideIcon;
  place: Place;
  title: string;
  about: string;
  button: string;
  href: string;
}

/** How one of the papers stands, said while nothing waits on this person. */
export interface Standing {
  key: string;
  says: string;
  /** False where something is still left, for somebody else to do. */
  done: boolean;
  href: string;
}

export interface Needs {
  /** `waiting` and `unknown` say nothing of what is needed: a check has not answered, or could not. */
  state: "waiting" | "unknown" | "known";
  needs: Need[];
  standings: Standing[];
  /** What the server says of outgoing calls: its own verdict, or what holds them up. */
  calls: string | null;
  /** Nothing about the business has been answered yet, and this person may answer it. */
  firstDay: boolean;
  /** The checks that failed, as the page names them. */
  failed: string[];
  retry: () => void;
}

const AGREEMENTS_RULE = "agreements_not_accepted";
/** Blockers the verification steps already say, in the steps' own words. */
const STEP_RULES: ReadonlySet<string> = new Set([
  "kyc_missing",
  "kyc_not_verified",
  "kyc_digilocker_required",
  "outbound_pledge_missing",
  "outbound_pledge_outdated",
]);
/** A date to wait for, with nothing to do. */
const ONLY_A_DATE = "a2p_declaration_not_yet_effective";
const MONEY_RULES: ReadonlySet<string> = new Set(["no_credits", "spend_cap", "platform_fee_overdue"]);

/**
 * WHAT NEEDS THIS PERSON, from the checks the server already makes: agreements, the verification steps,
 * data requests, complaints that wait for proof, a billing address our emails do not reach, and
 * anything else that stops outgoing calls and is the business's to put right. A need is listed only
 * for somebody who may act on it, and "nothing" is known only once every check has answered.
 */
export function useNeeds(): Needs {
  const { session, href } = useClientRealm();
  const page = (path: string) => href(`/c/${session.orgSlug}${path}`);
  const write = useWriteAccess(session, "org:manage", "act for this business");
  const upload = useActAccess(session, "org:manage", "compliance.kyc_documents", "upload verification documents").allowed;
  const digilocker = useActAccess(session, "org:manage", "compliance.digilocker", "verify the owner").allowed;
  const mayPledge = useActAccess(session, "org:manage", "compliance.outbound_pledge", "accept the pledge").allowed;
  const ownsBilling = useOwnsBillingAddress(session);
  const checkWaitsForCredit = useCheckNeedsCredit(session);

  const profile = useBusinessProfile(session);
  const papers = useAgreementsReadiness(session);
  const kyc = useKycRecord(session);
  const pledge = useOutboundPledge(session);
  const desk = useRightsDesk(session);
  const erasures = useDeletionRequests(session);
  const complaints = useOwnComplaints(session);
  const billing = useBillingAddress(session, ownsBilling);

  const reads = [
    { name: "your business details", read: profile },
    { name: "your agreements", read: papers },
    { name: "your verification", read: kyc },
    { name: "the pledge", read: pledge },
    { name: "your data requests", read: desk },
    { name: "your data requests", read: erasures },
    { name: "your complaints", read: complaints },
    ...(ownsBilling ? [{ name: "your billing address", read: billing }] : []),
  ];
  const broken = reads.filter(({ read }) => read.isError && !read.data && !isRefusal(read.error));

  // `/v1/me` failed: nobody knows which of these are this person's to do.
  const failed = [...new Set([...(write.unknown && write.reason !== null ? ["what you may change"] : []), ...broken.map(({ name }) => name)])];

  const may = (step: StepStatus) =>
    step.id === "pledge" ? mayPledge : !checkWaitsForCredit && { details: write.allowed, certificate: upload, owner: digilocker }[step.id];
  // Without the pledge its step reads "not loaded", which is not a step left to do.
  const steps = kyc.data && pledge.data ? stepStatuses(kyc.data, pledge.data) : undefined;
  const firstDay = write.allowed && profile.data !== undefined && profile.data.setup.steps.every((step) => step.state !== "done");

  const needs: Need[] = [];
  if (firstDay) {
    needs.push({
      key: "business",
      icon: Store,
      place: "garden",
      title: "Tell us about your business",
      about: `${formatCountOf(profile.data.setup.steps.length, "short question")} your agents answer with`,
      button: "Start",
      href: page("/settings/business"),
    });
  }
  if (papers.data?.can_accept && papers.data.outstanding_documents > 0) needs.push(agreementsNeed(papers.data, page("/agreements")));
  const next = steps?.find((step) => step.state === "todo" && may(step));
  if (kyc.data && steps && next) needs.push(stepsNeed(steps, next, kyc.data, pledge.data, page("/verify-business"), checkWaitsForCredit));
  const mine = desk.data ? requestsToAnswer(desk.data, erasures.data) : null;
  if (mine && mine.open > 0 && write.allowed) needs.push(requestsNeed(mine, page("/data-rights")));
  const owed = complaints.data?.filter((complaint) => AWAITING_PROOF.has(complaint.status)) ?? [];
  if (owed.length > 0 && write.allowed) needs.push(proofNeed(owed.map((complaint) => complaint.proof_due_at).sort()[0]!, owed.length, page("/do-not-call")));
  if (ownsBilling && billing.data?.address && billing.data.problem) {
    needs.push({
      key: "billing",
      icon: Mail,
      place: "festival",
      title: "Billing emails do not arrive",
      about: WHY_STOPPED[billing.data.problem].replace(/\.$/, ""),
      button: "See it",
      href: `#${BILLING_ADDRESS_ANCHOR}`,
    });
  }
  if (papers.data?.can_accept) {
    for (const row of [...papers.data.blockers, ...papers.data.upcoming]) {
      if (row.actor !== "client" || row.rule === AGREEMENTS_RULE || STEP_RULES.has(row.rule) || row.rule === ONLY_A_DATE) continue;
      needs.push(blockerNeed(row, page));
    }
  }

  return {
    state: failed.length > 0 ? "unknown" : write.unknown || reads.some(({ read }) => read.isPending) ? "waiting" : "known",
    needs,
    standings: [
      ...(papers.data ? [agreementsStanding(papers.data, page("/agreements"))] : []),
      ...(steps ? [stepsStanding(steps, page("/verify-business"))] : []),
      ...(desk.data
        ? [{ key: "requests", says: desk.data.open === 0 ? "No data requests open" : `${formatCountOf(desk.data.open, "data request")} open`, done: desk.data.open === 0, href: page("/data-rights") }]
        : []),
    ],
    calls: !papers.data ? null : papers.data.may_operate ? papers.data.verdict : (papers.data.blockers[0]?.title ?? null),
    firstDay,
    failed,
    retry: () => broken.forEach(({ read }) => void read.refetch()),
  };
}

function agreementsNeed(papers: LegalReadiness, href: string): Need {
  const many = papers.outstanding_documents > 1;
  const stops = papers.blockers.some((row) => row.rule === AGREEMENTS_RULE);
  const by = papers.documents.flatMap((doc) => doc.accept_by ?? []).sort()[0];
  const them = many ? "them" : "it";
  return {
    key: "agreements",
    icon: FileSignature,
    place: "rose",
    title: `${formatCountOf(papers.outstanding_documents, "agreement")} to accept`,
    // A new version stops nothing until its notice runs out.
    about: stops || !by ? `No outgoing calls until you accept ${them}` : `Accept ${them} by ${formatISTDate(by)}`,
    button: `Read ${them}`,
    href: `${href}#accept`,
  };
}

const STEPS_NEED = { key: "verify", icon: BadgeCheck, place: "sea" } as const;

function stepsNeed(steps: StepStatus[], next: StepStatus, record: KycRecord, pledge: OutboundPledge | undefined, href: string, onlyPledge: boolean): Need {
  if (onlyPledge && next.id === "pledge") {
    // On a trial the other steps open with credit, and the pledge can be accepted before that.
    return { ...STEPS_NEED, title: "Accept the no-cold-calls pledge", about: `One of ${formatCount(steps.length)} steps to outgoing calls`, button: "Read it", href: `${href}#step-pledge` };
  }
  const begun = steps.some((step) => step.state === "done");
  const left = steps.filter((step) => step.state === "todo" || step.state === "locked").length;
  return {
    ...STEPS_NEED,
    title: begun ? `${formatCountOf(left, "step")} left to verify` : "Verify your business",
    about: begun ? nextStep(next, record, pledge) : `${formatCountOf(steps.length, "step")}, so your agents can call people`,
    button: begun ? "Go on" : "Open",
    href: `${href}#step-${next.id}`,
  };
}

function nextStep(step: StepStatus, record: KycRecord, pledge: OutboundPledge | undefined): string {
  if (record.status === "rejected" && step.id !== "details" && step.id !== "pledge" && !record.digilocker_outstanding) {
    return "Next: fix what we said and send again";
  }
  switch (step.id) {
    case "details":
      return "Next: add your business details";
    case "certificate":
      return "Next: upload the business certificate";
    case "owner":
      return record.digilocker_outstanding ? "Next: finish the DigiLocker check" : "Next: verify the owner's identity";
    case "pledge":
      return pledge?.accepted_version != null ? "Next: accept the updated no-cold-calls pledge" : "Next: accept the no-cold-calls pledge";
  }
}

interface Requests {
  open: number;
  overdue: number;
  responseDays: number;
  /** The soonest due, of the ones the server sent. */
  soonest: { dueAt: string; daysLeft: number | null } | null;
}

/** The open requests, less those whose erasure is running: the server answers those itself. */
function requestsToAnswer(desk: RightsDesk, erasures: readonly DeletionRequestSummary[] | undefined): Requests {
  const running = new Set(erasures?.filter((each) => each.status === "pending").map((each) => each.subject_ref));
  const open = desk.items.filter((item) => item.status === "open");
  const erasing = open.filter((item) => item.kind === "erasure" && running.has(item.subject_ref));
  const mine = open.filter((item) => !erasing.includes(item)).sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
  return {
    open: desk.open - erasing.length,
    overdue: desk.overdue - erasing.filter((item) => item.overdue).length,
    responseDays: desk.response_days,
    soonest: mine[0] ? { dueAt: mine[0].due_at, daysLeft: mine[0].days_left } : null,
  };
}

function requestsNeed({ open, overdue, responseDays, soonest }: Requests, href: string): Need {
  const many = (overdue || open) > 1;
  const late = soonest?.daysLeft == null ? 0 : -soonest.daysLeft;
  const days = formatCount(responseDays);
  return {
    key: "requests",
    icon: ScrollText,
    place: "sunrise",
    title: overdue > 0 ? `${formatCountOf(overdue, "data request")} ${many ? "are" : "is"} overdue` : `${formatCountOf(open, "data request")} to answer`,
    about:
      overdue > 0
        ? late > 0
          ? `${many ? "The first one's" : "Its"} ${days} days ended ${formatCountOf(late, "day")} ago`
          : `The law gives you ${days} days to answer`
        : soonest
          ? `Answer ${many ? "the first" : "it"} by ${formatISTDate(soonest.dueAt)}`
          : `The law gives you ${days} days to answer`,
    button: many ? "Answer them" : "Answer it",
    href,
  };
}

function proofNeed(firstDue: string, count: number, href: string): Need {
  const passed = Date.parse(firstDue) < serverNow();
  return {
    key: "complaints",
    icon: TriangleAlert,
    place: "sunrise",
    title: `${formatCountOf(count, "complaint")} about your calls`,
    about: passed ? `Proof was due ${formatISTDate(firstDue)}` : `Send ${count > 1 ? "the first " : ""}proof by ${formatISTDate(firstDue)}`,
    button: "Send proof",
    href,
  };
}

function blockerNeed(row: ReadinessBlocker, page: (path: string) => string): Need {
  const where = MONEY_RULES.has(row.rule) ? "/billing" : row.rule.startsWith("a2p_") ? "/verify-business#calling-numbers" : "/agreements";
  const [path, part] = where.split("#") as [string, string | undefined];
  return {
    key: row.rule,
    icon: CircleAlert,
    place: "festival",
    title: row.title,
    about: row.next_step,
    button: "Open",
    href: part ? `${page(path)}#${part}` : page(path),
  };
}

function agreementsStanding(papers: LegalReadiness, href: string): Standing {
  const left = papers.outstanding_documents;
  return {
    key: "agreements",
    says: left === 0 ? "Agreements accepted" : `${formatCountOf(left, "agreement")} ${left === 1 ? "waits" : "wait"} for the owner`,
    done: left === 0,
    href,
  };
}

function stepsStanding(steps: StepStatus[], href: string): Standing {
  const done = steps.filter((step) => step.state === "done").length;
  const checking = steps.some((step) => step.state === "waiting") && !steps.some((step) => step.state === "todo");
  return {
    key: "verify",
    says: done === steps.length ? "Business verified" : checking ? "We are checking your business" : `${formatCount(done)} of ${formatCount(steps.length)} verification steps done`,
    done: done === steps.length,
    href,
  };
}

/** How the verification stands on its own card: done, with us, or how many steps are left. */
export function verificationState(record: KycRecord, pledge: OutboundPledge): { says: string; tone: "done" | "warn" | "neutral" } {
  const steps = stepStatuses(record, pledge);
  const left = steps.filter((step) => step.state === "todo" || step.state === "locked").length;
  if (steps.every((step) => step.state === "done")) return { says: "Verified", tone: "done" };
  if (left === 0) return { says: "In review", tone: "neutral" };
  return { says: left === steps.length ? `${formatCountOf(left, "step")} left` : `${formatCount(left)} of ${formatCountOf(steps.length, "step")} left`, tone: "warn" };
}
