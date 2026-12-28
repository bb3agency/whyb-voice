"use client";

import { useEffect, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Section } from "@/components/console/section";
import { CopyButton } from "@/components/interior/copy-button";
import { PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON, Skeleton, formatISTDate, formatPhone } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { whatsAppHref } from "@/lib/api/helpContact";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import {
  useMakePipWhatsAppCode,
  usePipWhatsApp,
  useUnlinkPipWhatsApp,
  type PipWhatsApp as Link,
  type PipWhatsAppCode,
} from "@/lib/copilot/whatsapp";

/**
 * Pip on WhatsApp, for the person looking (D-1320). Each member links their own number, by
 * sending a one-time code from it: the message itself proves whose it is, so none is typed.
 */
export function PipWhatsApp({ session }: { session: Session }) {
  const make = useMakePipWhatsAppCode(session);
  const makeFeedback = useActionFeedback(make, { errorDisplay: "inline" });
  // The code is on the screen only while this page is: nothing can read it back.
  const code = make.data ?? null;
  const forget = make.reset;
  const ranOut = useRanOut(code);
  const link = usePipWhatsApp(session, code !== null && !ranOut);
  const status = link.data?.status;

  useEffect(() => {
    if (status !== undefined && status !== "not_linked") forget();
  }, [status, forget]);

  return (
    <Section title={`${ASSISTANT_NAME} on WhatsApp`}>
      {link.error != null && !link.data ? (
        <ProblemNotice what="We could not check your WhatsApp link." error={link.error} onRetry={() => void link.refetch()} />
      ) : !link.data ? (
        <Skeleton rows={2} label="Reading your WhatsApp link" />
      ) : link.data.status === "not_available" ? (
        <p className="text-body text-ink-muted">Not available yet.</p>
      ) : link.data.status === "pip_off" ? (
        <p className="text-body text-ink-muted">Turn {ASSISTANT_NAME} on for this account first.</p>
      ) : link.data.status === "linked" ? (
        <Linked session={session} link={link.data} />
      ) : (
        <div className="space-y-3">
          {code === null || ranOut ? (
            <>
              <p className="text-body text-ink">
                {ranOut
                  ? "That code ran out. Get a new one."
                  : `Ask ${ASSISTANT_NAME} from your own WhatsApp. Only you can link your number.`}
              </p>
              <ActionButton
                variant="secondary"
                status={makeFeedback.status}
                pendingLabel="Getting a code…"
                onClick={() => makeFeedback.run(undefined)}
              >
                {ranOut ? "Get a new code" : "Link my WhatsApp"}
              </ActionButton>
              {make.error != null && <ProblemNotice what="We could not make a code." error={make.error} />}
            </>
          ) : (
            <SendCode code={code} />
          )}
          {!ranOut && code === null && (
            <p className="text-meta text-ink-muted">WhatsApp is run by Meta, so your messages there pass through it.</p>
          )}
        </div>
      )}
    </Section>
  );
}

/** The code, and the one thing to do with it. */
function SendCode({ code }: { code: PipWhatsAppCode }) {
  return (
    <div className="space-y-3">
      <p className="text-body text-ink">
        Send this code to {formatPhone(code.our_number)} from the WhatsApp you want to link.
      </p>
      <p className="flex items-center gap-2">
        <span className="text-figure tabular-nums tracking-wide text-ink">{code.code}</span>
        <CopyButton value={code.code} label="Copy code" about="code" />
      </p>
      <a href={code.open_url} target="_blank" rel="noopener noreferrer" className={PRIMARY_BUTTON}>
        Open WhatsApp
      </a>
      <p role="status" className="text-meta text-ink-muted">
        Waiting for your message. The code works once, for 10 minutes.
      </p>
    </div>
  );
}

function Linked({ session, link }: { session: Session; link: Link }) {
  const unlink = useUnlinkPipWhatsApp(session);
  const feedback = useActionFeedback(unlink, { errorDisplay: "inline" });
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="space-y-3">
      <div role="status">
        <p className="text-body text-ink">
          Linked to your number <span className="whitespace-nowrap tabular-nums">{link.number}</span>.
        </p>
        {link.our_number && (
          <p className="text-body text-ink-muted">
            Write to {formatPhone(link.our_number)}
            {link.voice_notes ? ", or send a voice note" : ""}.
          </p>
        )}
        {link.ends_at && (
          <p className="text-meta text-ink-muted">Works until {formatISTDate(link.ends_at)}. Then link it again.</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {link.our_number && (
          <a href={whatsAppHref(link.our_number)} target="_blank" rel="noopener noreferrer" className={SECONDARY_BUTTON}>
            Open WhatsApp
          </a>
        )}
        <button type="button" className={SECONDARY_BUTTON} onClick={() => setConfirming(true)}>
          Unlink
        </button>
      </div>
      <p className="text-meta text-ink-muted">Lost your phone? Unlink it here.</p>
      {confirming && (
        <ConfirmDialog
          title="Unlink this number?"
          confirmLabel="Unlink"
          pendingLabel="Unlinking…"
          status={feedback.status}
          error={unlink.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => unlink.mutate(undefined, { onSuccess: () => setConfirming(false) })}
        >
          <p>
            {ASSISTANT_NAME} stops answering {link.number} and forgets that chat. You can link it again any time.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Whether the shown code's ten minutes are over. */
function useRanOut(code: PipWhatsAppCode | null): boolean {
  const [over, setOver] = useState<string | null>(null);
  useEffect(() => {
    if (code === null) return;
    const left = Date.parse(code.expires_at) - Date.now();
    const timer = window.setTimeout(() => setOver(code.code), Math.max(left, 0));
    return () => window.clearTimeout(timer);
  }, [code]);
  return code !== null && over === code.code;
}
