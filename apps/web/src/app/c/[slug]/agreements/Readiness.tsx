"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { InOrder, PageColumns, PageStack } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { NoticeBox, PRIMARY_BUTTON, SECONDARY_BUTTON, type NoticeTone } from "@/components/ui";
import { needsAction, type LegalReadiness, type ReadinessBlocker } from "@/lib/api/agreements";
import { useClientRealm } from "@/lib/api/session";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useBackToGoLive } from "@/lib/useBackToGoLive";

import { GO_LIVE } from "../_ui/copy";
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

type NextAction = { href: string; label: string; internal: boolean };

/**
 * The whole screen, over an answer that has already arrived.
 *
 * Top: a status chip, the server's verdict and the first thing the owner can do. Beside the
 * agreements, while anything is left, a short "Before calls can start" list: one row per
 * blocker with whose move it is, the server's reason behind its ⓘ, and the owner's way to it.
 * With nothing left the list is not drawn: the head already says so.
 *
 * Inbound is said once, under the list, in one line: it is the reassurance a blocked owner
 * needs, so it is not behind a tap.
 */
export function Readiness({ readiness }: { readiness: LegalReadiness }) {
  const { href, session } = useClientRealm();
  const blocking = readiness.documents.filter((doc) => doc.blocking);
  const readable = readiness.documents.filter((doc) => !doc.blocking);
  const agreements = readiness.blockers.find((row) => row.rule === AGREEMENTS_RULE);
  const others = readiness.blockers.filter((row) => row !== agreements);
  const outstanding = blocking.some(needsAction);

  const sectionTitle = outstanding ? COPY.sectionTitle : COPY.acceptedTitle;
  const { ref: agreementsPanel, arrive } = useArrivalFocus<HTMLDivElement>();
  const backToGoLive = useBackToGoLive();

  const actionFor = (row: ReadinessBlocker): NextAction | null => {
    if (row.actor !== "client") return null;
    if (row.rule === AGREEMENTS_RULE) {
      return { href: "#accept", label: COPY.reviewAndAccept, internal: true };
    }
    if (VERIFY_BUSINESS_RULES.has(row.rule)) {
      return { href: href(`/c/${session.orgSlug}/verify-business`), label: COPY.verifyBusiness, internal: false };
    }
    if (PLEDGE_RULES.has(row.rule)) {
      return {
        href: `${href(`/c/${session.orgSlug}/verify-business`)}#step-pledge`,
        label: COPY.acceptPledge,
        internal: false,
      };
    }
    if (CALLING_NUMBER_RULES.has(row.rule) && row.rule !== "a2p_declaration_not_yet_effective") {
      return {
        // The fragment after the realm query, so a view-as session keeps both.
        href: `${href(`/c/${session.orgSlug}/verify-business`)}#calling-numbers`,
        label: COPY.confirmNumbers,
        internal: false,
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
        back={backToGoLive}
        status={
          <StatusPill tone={readiness.may_operate ? "ok" : "stop"}>
            {readiness.may_operate ? COPY.ready : COPY.blocked}
          </StatusPill>
        }
        summary={readiness.verdict}
        // A jump on this page stays quiet: the filled button it leads to is the act.
        actions={
          !outstanding && backToGoLive ? (
            <Link href={backToGoLive.href} className={PRIMARY_BUTTON}>
              {GO_LIVE.onward}
            </Link>
          ) : primary && (readiness.can_accept || !primary.internal) ? (
            <ActionLink
              action={primary}
              // Beside each other the agreements are already in view, so the jump goes.
              className={primary.internal ? `${SECONDARY_BUTTON} page-lg:hidden` : outstanding ? SECONDARY_BUTTON : PRIMARY_BUTTON}
            />
          ) : undefined
        }
      />

      <PageColumns
        mixed
        // What stops calls is read before the documents, as it stands first on a phone.
        sideFirst
        side={
          <>
            {left.length + readiness.upcoming.length > 0 && (
              <InOrder place={1}>
                <Section panel title={COPY.todoHeading}>
                  <ul className="divide-y divide-line">
                    {rows(left, false)}
                    {rows(readiness.upcoming, true)}
                  </ul>
                  {!readiness.may_operate && (
                    <p className="mt-2 border-t border-line pt-3 text-meta text-ink-muted">{COPY.inboundFine}</p>
                  )}
                </Section>
              </InOrder>
            )}
            {readable.length > 0 && (
              <InOrder place={3}>
                <Section panel title={COPY.alsoTitle} description={COPY.alsoNote}>
                  <DocumentRows docs={readable} />
                </Section>
              </InOrder>
            )}
          </>
        }
      >
        <InOrder place={2}>
          {/* The jump target of "Review and accept". */}
          <div
            ref={agreementsPanel}
            id="accept"
            tabIndex={-1}
            role="group"
            aria-label={sectionTitle}
            className="scroll-mt-4 focus:outline-none"
          >
            <Section
              panel
              title={sectionTitle}
            >
              {/* In the open rather than as the panel's description, which a phone folds away. */}
              {(!outstanding || readiness.can_accept) && (
                <p className="mb-3 text-body text-ink-muted">
                  {outstanding ? COPY.sectionAccept : COPY.sectionReadAgain}
                </p>
              )}
              {readiness.provisional_notice && (
                <NoticeBox tone="warn" className="mb-4">
                  {readiness.provisional_notice}
                </NoticeBox>
              )}
              <DocumentRows docs={blocking} />
              <AcceptPanel readiness={readiness} onAccepted={arrive} />
              {readiness.may_operate && <p className="mt-1 text-meta text-ink-muted">{COPY.campaignChecks}</p>}
            </Section>
          </div>
        </InOrder>
      </PageColumns>
    </PageStack>
  );
}

/**
 * What it is on the left, whose move on the right, and the way to it underneath when it is the
 * owner's. The ⓘ holds the server's two sentences, the reason first; the step is dropped when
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
  return (
    <li className="py-1">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-0.5">
          <span className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">{row.title}</span>
          <InfoTip label={row.title} className="shrink-0">
            <p>{row.reason}</p>
            {step && <p className="mt-1 text-ink">{step}</p>}
          </InfoTip>
        </span>
        <StatusPill tone={status.tone}>{status.label}</StatusPill>
      </div>
      {action && canAct ? (
        // In one column the same jump is the page's own button, just above.
        <ActionLink action={action} className={`${TEXT_ACTION} -mt-1.5 ${action.internal ? "max-lg:hidden" : ""}`} />
      ) : null}
    </li>
  );
}

function ActionLink({ action, className }: { action: NextAction; className: string }) {
  return action.internal ? (
    <a href={action.href} className={className}>
      {action.label}
    </a>
  ) : (
    <Link href={action.href} className={className}>
      {action.label}
      <ArrowRight aria-hidden className="h-4 w-4 shrink-0" />
    </Link>
  );
}
