"use client";

/**
 * What WHYB Voice may and may not do with the client's WhatsApp, and what stays in the client's
 * hands: ownership, payment, and everything sent so far.
 *
 * Each line of `CAN` and `CANNOT` is held to the two permissions Meta's window asks for,
 * `whatsapp_business_management` and `whatsapp_business_messaging`
 * (`runbooks/whatsapp-tech-provider.md` step 4), and to what our code does with them. Change a
 * line only with the code it describes.
 */

import { Check, CreditCard, Lock, MessageSquareText, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { RowInfo, SentenceRow } from "@/components/callSentence";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatIST, type NoticeTone } from "@/components/ui";
import { Why } from "@/components/why";
import type { Session } from "@/lib/api/client";
import { notSentWords } from "@/lib/api/callerMessages";
import { PURPOSE_LABELS, useNewWhatsAppPin, useWhatsAppHistory, type WhatsAppAccount, type WhatsAppSent } from "@/lib/api/whatsapp";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";

const CAN = [
  "Send the messages you switch on.",
  "Create messages for Meta to approve.",
  "Change your WhatsApp profile when you save it here.",
  "Know when someone replies. We don't keep what they write.",
];
const CANNOT = [
  "See your Facebook password or posts.",
  "Own your number or your WhatsApp account.",
  "See or use your UPI or card.",
];

function Lines({ heading, lines, mark }: { heading: string; lines: readonly string[]; mark: ReactNode }) {
  return (
    <div>
      <h4 className="text-body font-semibold text-ink">{heading}</h4>
      <ul className="mt-2 space-y-2">
        {lines.map((line) => (
          <li key={line} className="flex items-start gap-2 text-body text-ink">
            <span aria-hidden className="mt-0.5 shrink-0 [&>svg]:h-4 [&>svg]:w-4">
              {mark}
            </span>
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WhatWeCanDo() {
  return (
    <>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Lines heading="We can" lines={CAN} mark={<Check className="text-brand-strong dark:text-brand-bright" />} />
        <Lines heading="We cannot" lines={CANNOT} mark={<X className="text-ink-muted" />} />
      </div>
      <div className="mt-3">
        <Why label="What happens when you connect?">
          We set a 6-digit PIN on your number and show it to you once. Meta asks for it if you move
          the number to another company.
        </Why>
      </div>
    </>
  );
}

type PaymentWords = { pill: string; tone: NoticeTone; line: string; button: string };

/**
 * The payment row's words, and the ONE place they live. The client's own UPI or card in Meta pays for
 * messages (founder, 19 Dec 2026); WHYB credits pay for calls. Meta has no way to ask whether a
 * card is on file, so "working" comes only from a message Meta billed and "problem" only from one
 * it refused over payment (`apps/api/whatsapp/sends.py`).
 */
export function paymentWords(account: WhatsAppAccount): PaymentWords {
  if (account.token_state === "invalid") {
    return {
      pill: "Not known now",
      tone: "neutral",
      line: "We cannot see this until you reconnect.",
      button: "Open Meta",
    };
  }
  if (account.payment === "problem") {
    const at = account.payment_error_at ? ` on ${formatIST(account.payment_error_at)}` : "";
    return {
      pill: "Problem",
      tone: "stop",
      line: `Meta could not charge for a message${at}.`,
      button: "Fix in Meta",
    };
  }
  if (account.payment === "working") {
    return {
      pill: "Working",
      tone: "ok",
      line: `Meta last billed a message on ${formatIST(account.last_charged_at)}.`,
      button: "Open Meta",
    };
  }
  return {
    pill: "Not confirmed",
    tone: "neutral",
    line: "Add UPI or a card in Meta. It pays for messages.",
    button: "Add in Meta",
  };
}

function PaymentRow({ account, url }: { account: WhatsAppAccount; url: string }) {
  const words = paymentWords(account);
  return (
    <SentenceRow
      icon={CreditCard}
      place={words.tone === "stop" ? "sunrise" : "festival"}
      plain
      endBelow
      end={
        <a href={url} target="_blank" rel="noreferrer" className={SECONDARY_BUTTON_SM}>
          {words.button}
          <span className="sr-only">: payment</span>
        </a>
      }
    >
      Meta charges you for messages <StatusPill tone={words.tone}>{words.pill}</StatusPill>
      <RowInfo about="paying for messages">
        {words.tone === "stop" ? null : <p>{words.line}</p>}
        <p>
          Meta charges you for WhatsApp messages, at its own prices. We add nothing. Your calling credit pays for calls.
        </p>
        <p>
          Meta does not tell us if payment is added, so this changes when Meta bills or refuses a message. In WhatsApp
          Manager, open Payment settings, then Add funds.
        </p>
      </RowInfo>
      {words.tone === "stop" ? <span className="mt-0.5 block text-meta text-danger">{words.line}</span> : null}
    </SentenceRow>
  );
}

/** The PIN from connecting is shown once, and lost for good if that answer never arrived. */
function PinRow({ session, account, canWrite, onPin }: {
  session: Session;
  account: WhatsAppAccount;
  canWrite: boolean;
  onPin: (pin: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const set = useNewWhatsAppPin(session);
  const feedback = useActionFeedback(set, { errorDisplay: "inline" });
  return (
    <SentenceRow
      icon={Lock}
      place="sea"
      plain
      end={
        <button
          type="button"
          className={ROW_WORD}
          disabled={!canWrite}
          aria-label="Set a new PIN"
          onClick={() => {
            set.reset();
            setAsking(true);
          }}
        >
          Set a new one
        </button>
      }
    >
      PIN for moving the number
      <RowInfo about="the number's PIN">
        <p>Meta asks for it if you move the number to another company.</p>
      </RowInfo>
      {asking && (
        <ConfirmDialog
          title="Set a new PIN?"
          confirmLabel="Set a new PIN"
          pendingLabel="Setting…"
          status={feedback.status}
          error={set.error}
          onCancel={() => setAsking(false)}
          onConfirm={() =>
            set.mutate(account.id, {
              onSuccess: ({ pin }) => {
                setAsking(false);
                onPin(pin);
              },
            })
          }
        >
          <p>The old PIN stops working. We show the new one once.</p>
        </ConfirmDialog>
      )}
    </SentenceRow>
  );
}

const ROW_WORD = `${TEXT_ACTION} mx-0 -mr-2`;

/** Rows of a `SentenceList`: payment, what was sent, the PIN, and whose the number is. */
export function YourAccount({
  session,
  account,
  canWrite,
  managerUrl,
  onPin,
}: {
  session: Session;
  account: WhatsAppAccount;
  canWrite: boolean;
  managerUrl: string;
  /** A new PIN, to be shown once where the first one was. */
  onPin: (pin: string) => void;
}) {
  const [history, setHistory] = useState(false);
  // A number kept on the WhatsApp Business app has the PIN its owner set on the phone.
  const pinIsOurs = account.registered && account.onboarding !== "business_app" && account.token_state !== "invalid";
  return (
    <>
      <PaymentRow account={account} url={managerUrl} />
      <SentenceRow
        icon={MessageSquareText}
        place="evening"
        plain
        end={
          <button type="button" className={ROW_WORD} aria-label="See the messages sent" onClick={() => setHistory(true)}>
            See them
          </button>
        }
      >
        Messages sent from this number
        <Drawer
          open={history}
          onClose={() => setHistory(false)}
          title="Messages we sent"
          description="The latest 50 from this number."
          initialFocus="container"
        >
          {history && <History session={session} account={account} onOpenLead={() => setHistory(false)} />}
        </Drawer>
      </SentenceRow>
      {pinIsOurs && <PinRow session={session} account={account} canWrite={canWrite} onPin={onPin} />}
      <SentenceRow
        icon={UserRound}
        place="sunrise"
        plain
        end={
          <a href={managerUrl} target="_blank" rel="noreferrer" className={ROW_WORD}>
            Open Meta
          </a>
        }
      >
        You own the number and the account in Meta
        <RowInfo about="what WHYB Voice can do">
          <WhatWeCanDo />
        </RowInfo>
      </SentenceRow>
    </>
  );
}

const SOURCES: Record<WhatsAppSent["source"], string> = {
  lead: "To one person",
  caller: "To a caller",
  call: "From a call",
  team: "To your team",
};
const OUTCOMES: Record<WhatsAppSent["outcome"], { text: string; tone: NoticeTone }> = {
  sent: { text: "Sent", tone: "ok" },
  not_sent: { text: "Not sent", tone: "stop" },
  not_delivered: { text: "Not delivered", tone: "warn" },
  unconfirmed: { text: "Not confirmed", tone: "warn" },
};

/** A template or action name as words: "whyb_payment_link_v1" reads "payment link". */
export function messageName(what: string | null): string {
  const ours = lookup(PURPOSE_LABELS, what);
  if (ours) return ours;
  const words = (what ?? "").replace(/^whyb_/, "").replace(/_v\d+$/, "").replaceAll("_", " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Message";
}

function History({
  session,
  account,
  onOpenLead,
}: {
  session: Session;
  account: WhatsAppAccount;
  onOpenLead: () => void;
}) {
  const { href } = useClientRealm();
  const history = useWhatsAppHistory(session, account.id, true);
  if (history.isPending) return <Skeleton rows={6} />;
  if (history.isError) return <ProblemNotice what="The messages we sent did not load." error={history.error} onRetry={() => void history.refetch()} />;
  if (history.data.length === 0) {
    return (
      <p className="text-body text-ink-muted">
        Nothing sent yet. Each message shows here once it is sent.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-line">
        {history.data.map((row) => {
          const who = row.name ?? (row.phone_last4 ? `Number ending ${row.phone_last4}` : "Number not kept");
          const outcome = lookup(OUTCOMES, row.outcome) ?? OUTCOMES.unconfirmed;
          const from = lookup(SOURCES, row.source);
          return (
            <li key={row.id} className="flex items-start justify-between gap-3 py-3 first:pt-0">
              <div className="min-w-0">
                <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
                  {row.lead_id ? (
                    <Link
                      href={href(`/c/${session.orgSlug}/leads/${row.lead_id}`)}
                      onClick={onOpenLead}
                      className="underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      {who}
                    </Link>
                  ) : (
                    who
                  )}
                </p>
                <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
                  {messageName(row.what)}. {from ? `${from}. ` : null}{formatIST(row.at)}
                </p>
                {row.reason && <p className="text-meta text-ink">{notSentWords(row.reason)}</p>}
              </div>
              <StatusPill tone={outcome.tone}>{outcome.text}</StatusPill>
            </li>
          );
        })}
      </ul>
      <p className="text-meta text-ink-muted">Messages sent on calls stay here for 90 days.</p>
    </div>
  );
}
