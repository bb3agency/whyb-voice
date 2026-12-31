"use client";

import Link from "next/link";
import { Handshake } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { CopyButton } from "@/components/interior/copy-button";
import { OpenUnder, RowCards, SentenceCard, SentenceRow } from "@/components/callSentence";
import { ProblemNotice } from "@/components/ui";
import { formatPayableINR } from "@/lib/numberDisplay";
import type { Session } from "@/lib/api/client";
import { useOwnAccess } from "@/lib/api/hooks";
import { partnerLinkUrl, useMakePartnerLink, usePartnerLink } from "@/lib/api/partners";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { RowValue } from "@/components/console/rowValue";
import { say, sayWith } from "@/lib/words/say";

/**
 * THE PARTNER LINK (D-1055). A business that signs up through it is recorded as referred by
 * this account, and its first payment earns this account calling credit. The reward is the
 * published one or none; this panel never prints a figure the server did not send.
 */
export function PartnerLinkPanel({ session }: { session: Session }) {
  const link = usePartnerLink(session, true);
  const write = useOwnAccess(session, "org:manage", "make a partner link");
  const make = useMakePartnerLink(session);
  const feedback = useActionFeedback(make, { errorDisplay: "inline" });
  const code = link.data?.code ?? null;
  const reward = link.data?.reward_inr ?? null;

  return (
    <FoldSection
      id="partner-link"
      title={say("Partner link")}
      tone="settings"
      icon={Handshake}
      /* Nothing is claimed before the answer is in: a link may exist. */
      value={<RowValue>{link.error && !link.data ? NOT_LOADED() : say("Refer a business, earn calling credit")}</RowValue>}
      done={code !== null}
    >
      <RowCards>
        <SentenceCard title={say("Partner link")}>
          <SentenceRow
            icon={Handshake}
            place="green"
            plain
            endBelow
            end={
              code ? (
                <CopyButton value={partnerLinkUrl(code)} label={say("Copy link")} variant="text" />
              ) : link.data ? (
                <ActionButton
                  variant="secondary-sm"
                  type="button"
                  status={feedback.status}
                  disabled={!write.allowed}
                  pendingLabel="Making…"
                  successLabel="Made"
                  onClick={() => feedback.run(undefined)}
                >
                  {say("Make my link")}
                </ActionButton>
              ) : null
            }
          >
            {reward ? (
              sayWith("Earn {amount} of credit when a business you refer first pays", {
                amount: <span className="font-semibold tabular-nums">{formatPayableINR(reward)}</span>,
              })
            ) : (
              "Sign-ups through your link are recorded from now"
            )}
            <span className="mt-0.5 block text-meta text-ink-muted">
              {code ? <>{partnerLinkUrl(code).replace(/^https?:\/\//, "")} </> : null}
              {link.data && !reward ? "Rewards are being finalised. " : null}
              <Link href="/partners" className="font-emphasis text-brand-strong underline underline-offset-2 dark:text-brand-bright">
                {say("The terms")}
              </Link>
            </span>
            {link.data && !code && write.reason ? (
              <span className="mt-0.5 block text-meta text-ink-muted">{write.reason}</span>
            ) : null}
            <OpenUnder open={link.error != null || make.error != null}>
              {link.error ? (
                <ProblemNotice what="Your partner link did not load." error={link.error} onRetry={() => void link.refetch()} />
              ) : null}
              {make.error ? <ProblemNotice error={make.error} /> : null}
            </OpenUnder>
          </SentenceRow>
        </SentenceCard>
      </RowCards>
    </FoldSection>
  );
}
