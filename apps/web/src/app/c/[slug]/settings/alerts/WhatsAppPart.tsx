import Link from "next/link";
import type { ReactNode } from "react";

import type { FeedbackStatus } from "@/components/arc/feedback";
import { NoticeBox, ProblemNotice, SECONDARY_BUTTON, Skeleton, formatIST } from "@/components/ui";
import type { AlertOptIn } from "@/lib/api/whatsappAlerts";

import { GrantControl, WithdrawControl } from "./consentControls";

/** Where WhatsApp stands for the person reading: only what the server said of their own consent. */
export type WhatsAppState =
  | { kind: "loading" }
  | { kind: "failed"; error: unknown; onRetry: () => void }
  /** The read refuses while the login holds no mobile number: a state, not a fault. */
  | { kind: "needs-number"; href: string }
  /** The account's WhatsApp is the owner's phone, and the read says nothing of it to anybody else. */
  | { kind: "not-yours" }
  | {
      kind: "off" | "on";
      optIn: AlertOptIn;
      allowed: boolean;
      error: unknown;
      granting: FeedbackStatus;
      withdrawing: FeedbackStatus;
      onGrant: () => void;
      onWithdraw: () => void;
    };

/**
 * The WhatsApp card. Its pills stand there only once the owner has agreed: pressed ones over an
 * agreement nobody gave would promise messages that never come.
 */
export function WhatsAppPart({ state, pills, sample }: { state: WhatsAppState; pills: ReactNode; sample: ReactNode }) {
  switch (state.kind) {
    case "loading":
      return (
        <div className="mt-3.5">
          <Skeleton rows={2} label="Checking your WhatsApp alerts" />
        </div>
      );
    case "failed":
      return (
        <div className="mt-3.5">
          <ProblemNotice error={state.error} what="Your WhatsApp alerts did not load." onRetry={state.onRetry} />
        </div>
      );
    case "needs-number":
      return (
        <>
          <p className="mt-3.5 text-body text-ink">It needs your mobile number.</p>
          <div className="mt-auto pt-4">
            <Link className={`${SECONDARY_BUTTON} max-sm:w-full`} href={state.href}>
              Add your mobile number
            </Link>
          </div>
        </>
      );
    case "not-yours":
      return (
        <>
          {pills}
          <p className="mt-auto pt-4 text-meta text-ink-muted">Sent only to an owner who agreed to it.</p>
        </>
      );
    case "off":
      return (
        <div className="mt-3.5 flex flex-1 flex-col gap-3">
          {state.optIn.delivery_available ? null : (
            <NoticeBox tone="warn" title="WhatsApp is not ready yet">
              <p>Our side, not yours. Email still works.</p>
            </NoticeBox>
          )}
          {/* The agreement is the server's own sentence and a button that means it, never a switch
              that records consent without the notice on screen. */}
          <GrantControl
            notice={state.optIn.current_notice_text}
            allowed={state.allowed && state.optIn.delivery_available}
            reason={state.optIn.delivery_available ? null : "Opens once WhatsApp is ready."}
            status={state.granting}
            onGrant={state.onGrant}
          />
          {state.error != null ? <ProblemNotice error={state.error} /> : null}
        </div>
      );
    case "on":
      return (
        <>
          {pills}
          <div className="mt-auto space-y-2 pt-4">
            <WithdrawControl
              since={state.optIn.captured_at ? `On since ${formatIST(state.optIn.captured_at)}.` : null}
              beside={sample}
              allowed={state.allowed}
              status={state.withdrawing}
              onWithdraw={state.onWithdraw}
            />
            {state.error != null ? <ProblemNotice error={state.error} /> : null}
          </div>
        </>
      );
  }
}
