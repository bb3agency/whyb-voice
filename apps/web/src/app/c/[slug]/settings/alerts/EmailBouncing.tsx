"use client";

import { AskUs } from "@/components/askUs/AskUs";
import { ApiProblem } from "@/lib/api/client";
import Link from "next/link";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { NoticeBox, ProblemNotice, formatCount } from "@/components/ui";
import { INLINE_LINK } from "@/components/contactUs";
import { BILLING_ADDRESS_ANCHOR, useOwnsBillingAddress } from "@/lib/api/billingAddress";
import { useMe } from "@/lib/api/hooks";
import { clientAccountPath } from "@/lib/authn/clientAuthn";
import { useEmailHealth, useRetryEmail, type BouncingAddress } from "@/lib/api/emailHealth";
import { useClientRealm, useClientSession } from "@/lib/api/session";

export const WHY_STOPPED: Record<BouncingAddress["reason"], string> = {
  bounced: "The mailbox refused our emails, so we stopped sending to it.",
  spam: "Our emails there were marked as spam, so we stopped.",
  blocked: "Earlier emails to it failed, so we stopped sending to it.",
};

/**
 * The addresses of this account that our email service stopped delivering to (D-1130), in one
 * notice, each with one button: try again once the mailbox works. Nothing while none bounce or
 * the read is loading; a failed read says so, because silence here means every address is fine.
 */
export function EmailBouncing({ canWrite, reason }: { canWrite: boolean; reason: string | null }) {
  const { session, href } = useClientRealm();
  const health = useEmailHealth(session);
  const ownsBilling = useOwnsBillingAddress(session);
  const me = useMe(session);
  if (health.isError && !health.data) {
    return <ProblemNotice what="We could not check your email addresses." error={health.error} onRetry={() => void health.refetch()} />;
  }
  if (!health.data || health.data.bouncing.length === 0) return null;
  const { bouncing } = health.data;
  const mine = me.data?.email?.trim().toLowerCase();
  const signsIn = me.data?.impersonating !== true && bouncing.some((entry) => entry.address.toLowerCase() === mine);
  const only = bouncing.length === 1 ? bouncing[0] : undefined;
  return (
    <NoticeBox
      tone="warn"
      role="status"
      title={
        <span className="[overflow-wrap:anywhere]">
          {only ? `Emails to ${only.address} are bouncing` : `${formatCount(bouncing.length)} email addresses are bouncing`}
        </span>
      }
    >
      <ul className="mt-1 divide-y divide-line">
        {bouncing.map((entry) => (
          <BouncingRow key={entry.address} entry={entry} named={!only} canWrite={canWrite} reason={reason} />
        ))}
      </ul>
      <p className="mt-1 text-meta text-ink-muted">
        Check that inbox can receive email, then press Try again.
      </p>
      <p className="text-meta text-ink-muted">
        {ownsBilling ? (
          <>
            To use a different billing address, go to{" "}
            <Link href={`${href(`/c/${session.orgSlug}/settings`)}#${BILLING_ADDRESS_ANCHOR}`} className={INLINE_LINK}>
              Settings
            </Link>
          </>
        ) : (
          "An owner can change the billing address in Settings"
        )}
        .{" "}
        {signsIn ? (
          <>
            You sign in with one of these: change it on{" "}
            <Link href={href(clientAccountPath(session.orgSlug))} className={INLINE_LINK}>
              Your account
            </Link>
            .{" "}
          </>
        ) : null}
        <AskUs session={session} kind="change_email">
          Ask us to change any other
        </AskUs>
      </p>
    </NoticeBox>
  );
}

function BouncingRow({
  entry,
  named,
  canWrite,
  reason,
}: {
  entry: BouncingAddress;
  /** More than one address is listed, so each row says which it is. */
  named: boolean;
  canWrite: boolean;
  reason: string | null;
}) {
  const session = useClientSession();
  const retry = useRetryEmail(session);
  const feedback = useActionFeedback(retry, { errorDisplay: "inline", successToast: `We'll send to ${entry.address} again` });
  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="min-w-0 flex-1 basis-60 text-ink-muted">
          {named ? <span className="block font-semibold text-ink [overflow-wrap:anywhere]">{entry.address}</span> : null}
          {WHY_STOPPED[entry.reason]}
        </span>
        <ActionButton
          variant="secondary-sm"
          status={feedback.status}
          pendingLabel="Trying…"
          aria-label={named ? `Try ${entry.address} again` : undefined}
          successLabel="Trying again"
          disabled={!canWrite}
          title={reason ?? undefined}
          onClick={() => feedback.run(entry.address)}
        >
          Try again
        </ActionButton>
      </div>
      {retry.error != null ? <ProblemNotice error={retry.error} /> : null}
      {/* Only we can start sending to an address nobody here has confirmed. */}
      {retry.error instanceof ApiProblem && retry.error.code === "email_address_not_confirmed" ? (
        <p className="mt-1 text-meta text-ink-muted">
          <AskUs session={session} kind="email_block" subject={entry.address}>
            Ask us to look at this address
          </AskUs>
        </p>
      ) : null}
    </li>
  );
}
