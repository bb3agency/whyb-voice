"use client";

import Link from "next/link";
import { Handshake } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { StatusPill } from "@/components/console/statusPill";
import { CopyButton } from "@/components/interior/copy-button";
import { Disclosure, FIELD_HINT, ProblemNotice, formatINR } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { partnerLinkUrl, useMakePartnerLink, usePartnerLink } from "@/lib/api/partners";

/**
 * THE PARTNER LINK (D-1055). A business that signs up through it is recorded as referred by
 * this account, and its first payment earns this account calling credit. The reward is the
 * published one or none; this panel never prints a figure the server did not send.
 */
export function PartnerLinkPanel({ session }: { session: Session }) {
  const link = usePartnerLink(session, true);
  const write = useWriteAccess(session, "org:manage", "make a partner link");
  const make = useMakePartnerLink(session);
  const feedback = useActionFeedback(make, { errorDisplay: "inline" });
  const code = link.data?.code ?? null;
  const reward = link.data?.reward_inr ?? null;

  return (
    <Disclosure
      narrow
      title="Partner link"
      icon={<Handshake className="h-4 w-4" />}
      /* Nothing is claimed before the answer is in: a link may exist. */
      status={link.data ? code ? <StatusPill tone="ok">Made</StatusPill> : <StatusPill>Not made</StatusPill> : undefined}
      subtitle="Refer a business and earn calling credit"
      showLabel="Open"
      hideLabel="Close"
    >
      <div className="settings-enter space-y-3">
        {link.error ? <ProblemNotice what="Your partner link did not load." error={link.error} onRetry={() => void link.refetch()} /> : null}
        <p className="text-body text-ink-muted">
          {reward
            ? `When a business that signed up through your link first pays, ${formatINR(reward)} of calling credit is added here.`
            : "Rewards are being finalised. Businesses that sign up through your link are recorded from now."}{" "}
          <Link href="/partners" className="font-emphasis text-brand-strong underline underline-offset-2 dark:text-brand-bright">
            The programme&apos;s terms
          </Link>
        </p>
        {code ? (
          <div className="flex items-center gap-3">
            <code className="min-w-0 truncate text-body text-ink" title={partnerLinkUrl(code)}>{partnerLinkUrl(code)}</code>
            <CopyButton value={partnerLinkUrl(code)} label="Copy link" variant="text" />
          </div>
        ) : link.data ? (
          <ActionButton
            variant="secondary"
            type="button"
            status={feedback.status}
            disabled={!write.allowed}
            pendingLabel="Making…"
            successLabel="Made"
            onClick={() => feedback.run(undefined)}
          >
            Make my link
          </ActionButton>
        ) : null}
        {link.data && !code && write.reason ? <p className={FIELD_HINT}>{write.reason}</p> : null}
        {make.error ? <ProblemNotice error={make.error} /> : null}
      </div>
    </Disclosure>
  );
}
