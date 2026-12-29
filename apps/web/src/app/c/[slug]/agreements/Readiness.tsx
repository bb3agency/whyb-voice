"use client";

import Link from "next/link";
import { ArrowRight, FileText, ListChecks, Phone, ShieldCheck, type LucideIcon } from "lucide-react";

import { ListCard, RowInfo, SentenceList, SentenceRow } from "@/components/callSentence";
import { PageTop } from "@/components/console/pageTop";
import { PageStack } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { NoticeBox, PRIMARY_BUTTON, type NoticeTone } from "@/components/ui";
import { needsAction, type LegalReadiness, type ReadinessBlocker } from "@/lib/api/agreements";
import { useClientRealm } from "@/lib/api/session";
import { useShellWallet } from "@/lib/api/wallet";
import type { Place } from "@/lib/places";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useFromHere, useWayBack } from "@/lib/useWayBack";

import { AcceptPanel } from "./AcceptPanel";
import { AGREEMENTS_COPY as COPY } from "./copy";
import { DocumentRows } from "./documents";

/** Whose move a blocker is, in the words its status says. */
const ACTOR_STATUS: Record<ReadinessBlocker["actor"], { label: string; tone: NoticeTone }> = {
  client: { label: COPY.yourMove, tone: "warn" },
  whyb: { label: COPY.oursToDo, tone: "neutral" },
  outside: { label: COPY.notYet, tone: "neutral" },
};

/** The server's rule name for the blocker this screen can clear itself. */
const AGREEMENTS_RULE = "agreements_not_accepted";

/** D-692's outbound conditions, each cleared on Verify your business. */
const VERIFY_BUSINESS_RULES = new Set(["kyc_missing", "kyc_not_verified", "kyc_digilocker_required"]);
const PLEDGE_RULES = new Set(["outbound_pledge_missing", "outbound_pledge_outdated"]);

/** D-941's calling-number rules, cleared in the Calling numbers card on Verify your business. */
const CALLING_NUMBER_RULES = new Set([
  "a2p_declaration_missing",
  "a2p_declaration_not_yet_effective",
  "a2p_number_undeclared",
]);

/** Each blocker's mark: what it is about. */
function markOf(rule: string): { icon: LucideIcon; place: Place } {
  if (rule === AGREEMENTS_RULE) return { icon: FileText, place: "festival" };
  if (VERIFY_BUSINESS_RULES.has(rule)) return { icon: ShieldCheck, place: "sea" };
  if (CALLING_NUMBER_RULES.has(rule)) return { icon: Phone, place: "garden" };
  return { icon: ListChecks, place: "evening" };
}

type NextAction = { href: string; label: string };

/**
 * The whole screen, over an answer that has already arrived.
 *
 * Top: a status chip, the server's verdict and the first thing the owner can do elsewhere. Then,
 * while anything is left, a short "Before calls can start" list: one row per blocker with the
 * server's reason behind its ⓘ, and the owner's way to it or whose move it is.
 * With nothing left the list is not drawn: the head already says so.
 *
 * Inbound is said once, under the list, in one line: it is the reassurance a blocked owner
 * needs, so it is not behind a tap.
 */
export function Readiness({ readiness }: { readiness: LegalReadiness }) {
  const { href, session } = useClientRealm();
  // A free trial has no number of its own for anybody to ring.
  const onTrial = useShellWallet(session)?.trial?.test_calls_only === true;
  const blocking = readiness.documents.filter((doc) => doc.blocking);
  const readable = readiness.documents.filter((doc) => !doc.blocking);
  const agreements = readiness.blockers.find((row) => row.rule === AGREEMENTS_RULE);
  const others = readiness.blockers.filter((row) => row !== agreements);
  const outstanding = blocking.some(needsAction);

  const sectionTitle = outstanding ? COPY.sectionTitle : COPY.acceptedTitle;
  const { ref: agreementsPanel, arrive } = useArrivalFocus<HTMLDivElement>();
  const wayBack = useWayBack();
  const from = useFromHere();

  const actionFor = (row: ReadinessBlocker): NextAction | null => {
    // The agreements themselves stand right under the list, so their row needs no way to them.
    if (row.actor !== "client" || row.rule === AGREEMENTS_RULE) return null;
    if (VERIFY_BUSINESS_RULES.has(row.rule)) {
      return { href: from(href(`/c/${session.orgSlug}/verify-business`)), label: COPY.verifyBusiness };
    }
    if (PLEDGE_RULES.has(row.rule)) {
      return {
        href: from(`${href(`/c/${session.orgSlug}/verify-business`)}#step-pledge`),
        label: COPY.acceptPledge,
      };
    }
    if (CALLING_NUMBER_RULES.has(row.rule) && row.rule !== "a2p_declaration_not_yet_effective") {
      return {
        // The fragment after the realm query, so a view-as session keeps both.
        href: from(`${href(`/c/${session.orgSlug}/verify-business`)}#calling-numbers`),
        label: COPY.confirmNumbers,
      };
    }
    return null;
  };
  // An upcoming item comes after every blocker: it does not stop calls yet.
  const left = [...(agreements ? [agreements] : []), ...others];
  const primary = [...left, ...readiness.upcoming].map(actionFor).find((action) => action !== null);
  const rows = (list: ReadinessBlocker[], upcoming: boolean) =>
    list.map((row) => (
      <BlockerRow
        key={`${upcoming}-${row.rule}`}
        row={row}
        upcoming={upcoming}
        action={actionFor(row)}
        canAct={readiness.can_accept}
      />
    ));

  return (
    <PageStack>
      <PageTop
        back={wayBack}
        status={
          <StatusPill tone={readiness.may_operate ? "ok" : "stop"}>
            {readiness.may_operate ? COPY.ready : COPY.blocked}
          </StatusPill>
        }
        summary={readiness.verdict}
        // A jump on this page stays quiet: the filled button it leads to is the act.
        actions={
          !outstanding && wayBack ? (
            <Link href={wayBack.href} className={PRIMARY_BUTTON}>
              {wayBack.onward}
            </Link>
          ) : primary && !outstanding ? (
            <ActionLink action={primary} className={PRIMARY_BUTTON} />
          ) : undefined
        }
      />

      {/* What stops calls is read before the documents. */}
      {left.length + readiness.upcoming.length > 0 && (
        <ListCard heading="h2" title={COPY.todoHeading}>
          <SentenceList
            bare
            label={COPY.todoHeading}
            foot={
              readiness.may_operate || onTrial ? null : (
                <p className="border-t border-line py-3 text-meta text-ink-muted">{COPY.inboundFine}</p>
              )
            }
          >
            {rows(left, false)}
            {rows(readiness.upcoming, true)}
          </SentenceList>
        </ListCard>
      )}

      {/* What other pages link to, and where the focus lands after accepting. */}
      <div
        ref={agreementsPanel}
        id="accept"
        tabIndex={-1}
        role="group"
        aria-label={sectionTitle}
        className="scroll-mt-4 focus:outline-none"
      >
        <ListCard
          heading="h2"
          title={sectionTitle}
          info={outstanding && !readiness.can_accept ? undefined : <p>{outstanding ? COPY.sectionAccept : COPY.sectionReadAgain}</p>}
        >
          {readiness.provisional_notice && (
            <NoticeBox tone="warn" className="my-3">
              {readiness.provisional_notice}
            </NoticeBox>
          )}
          <DocumentRows docs={blocking} label={sectionTitle} />
          <AcceptPanel readiness={readiness} onAccepted={arrive} />
          {readiness.may_operate && <p className="-mt-2 pb-3 text-meta text-ink-muted">{COPY.campaignChecks}</p>}
        </ListCard>
      </div>

      {readable.length > 0 && (
        <ListCard heading="h2" title={COPY.alsoTitle} info={<p>{COPY.alsoNote}</p>}>
          <DocumentRows docs={readable} label={COPY.alsoTitle} />
        </ListCard>
      )}
    </PageStack>
  );
}

/**
 * What it is, and at its end the way to it when it is the owner's move and elsewhere, or else whose
 * move it is: the agreements themselves stand right under the list. The ⓘ holds the server's two sentences, the reason first; the step is dropped when
 * the server sent the same sentence twice, so the tip never repeats itself.
 */
function BlockerRow({
  row,
  upcoming,
  action,
  canAct,
}: {
  row: ReadinessBlocker;
  upcoming: boolean;
  action: NextAction | null;
  /** False for somebody who may not act for the business: the same row is then the owner's. */
  canAct: boolean;
}) {
  // An upcoming item does not stop calls yet, so its pill does not say "Your move" in the
  // blocking tone; its title carries the date.
  const status = upcoming
    ? { label: COPY.comingUp, tone: "neutral" as const }
    : row.actor === "client" && !canAct
      ? { label: COPY.ownersMove, tone: "neutral" as const }
      : ACTOR_STATUS[row.actor];
  const step = row.next_step.trim() === row.reason.trim() ? null : row.next_step;
  const mark = markOf(row.rule);
  return (
    <SentenceRow
      icon={mark.icon}
      place={mark.place}
      plain
      endBelow={action !== null && canAct}
      end={
        action && canAct ? (
          <ActionLink action={action} className={`${TEXT_ACTION} mx-0 max-sm:-ml-2 sm:-mr-2`} />
        ) : (
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
        )
      }
    >
      {row.title}
      {/* With a way to it at the end, only its title says that it does not stop calls yet. */}
      {upcoming && action && canAct ? (
        <StatusPill tone="neutral" className="ml-2.5 align-middle">
          {status.label}
        </StatusPill>
      ) : null}
      <RowInfo about={row.title}>
        <p>{row.reason}</p>
        {step && <p className="text-ink">{step}</p>}
      </RowInfo>
    </SentenceRow>
  );
}

function ActionLink({ action, className }: { action: NextAction; className: string }) {
  return (
    <Link href={action.href} className={className}>
      {action.label}
      <ArrowRight aria-hidden className="h-4 w-4 shrink-0" />
    </Link>
  );
}
