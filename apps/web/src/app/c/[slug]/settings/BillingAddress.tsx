"use client";

import { useEffect, useRef, useState } from "react";
import { Mail, TriangleAlert } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { CodeField, CodeResent, ResendCode, useCodeEntry } from "@/components/authn/codeEntry";
import { TintCard } from "@/components/console/lightCards";
import { StatusPill } from "@/components/console/statusPill";
import { useFormValidation } from "@/components/formValidation";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatIST,
} from "@/components/ui";
import { WrapAddress } from "@/components/wrapAddress";
import {
  BILLING_ADDRESS_ANCHOR,
  useAskBillingAddress,
  useBillingAddress,
  useConfirmBillingAddress,
  useOwnsBillingAddress,
  useResendBillingCode,
  type BillingAddress,
  type PendingBillingAddress,
} from "@/lib/api/billingAddress";
import { useRetryEmail } from "@/lib/api/emailHealth";
import { useClientSession } from "@/lib/api/session";
import { codeOf } from "@/lib/authn/problems";
import { useCountdown } from "@/lib/authn/useCountdown";
import { useScrollToHash } from "@/lib/scrollToHash";

import { WHY_STOPPED } from "./alerts/EmailBouncing";
import { CardFoot } from "./cards";

/** `RESEND_WAIT` in `apps/api/tenancy/billing_address.py`: one email a minute, to whichever address. */
const RESEND_WAIT_MS = 60_000;

/** The change is over: its half hour passed, or too many wrong codes were entered. */
const CHANGE_OVER = new Set(["billing_code_expired", "billing_code_used_up"]);

/**
 * WHERE THE ACCOUNT'S BILLING GOES, AND AN OWNER CHANGING IT (D-1232), on its own card of Settings. Drawn for an
 * owner only: the server refuses the read itself to anybody else.
 *
 * Two codes: one from the owner's own login, for the act (`withAccountCode`), then one from the new
 * mailbox. Nothing changes before the second, and a change waiting for it is held by the server, so
 * it is still here when the page is opened again.
 */
export function BillingAddressCard() {
  const session = useClientSession();
  const owner = useOwnsBillingAddress(session);
  const read = useBillingAddress(session, owner);
  const held = read.data;
  // A link that names it (`#billing-address`) lands before the card is drawn.
  useScrollToHash(held !== undefined);
  if (!owner) return null;
  const waiting = held ? waitingOn(held) : null;
  return (
    <div id={BILLING_ADDRESS_ANCHOR} className="grid scroll-mt-24">
      <TintCard
        icon={Mail}
        place="festival"
        title="Billing address"
        end={waiting ? <StatusPill tone="warn" className="bg-surface!">{waiting}</StatusPill> : null}
      >
        {held ? (
          <Billing held={held} reread={async () => (await read.refetch()).data} />
        ) : (
          <div className="mt-3.5">
            {read.isError ? (
              <ProblemNotice error={read.error} what="Your billing address did not load." onRetry={() => void read.refetch()} />
            ) : (
              <Skeleton rows={2} label="Reading your billing address" />
            )}
          </div>
        )}
      </TintCard>
    </div>
  );
}

function waitingOn(held: BillingAddress): string | null {
  if (held.pending) return "Code to enter";
  if (held.problem) return "Not arriving";
  if (held.left_the_team) return "Left your team";
  return null;
}

/** When the server lets another code go. Its clock and this one may differ, so never more than a minute off. */
function nextCodeAt(sentAt: string): number {
  return Math.min(Date.parse(sentAt), Date.now()) + RESEND_WAIT_MS;
}

type Step = "shown" | "address" | "code";
type Changed = { address: string; oldAddressTold: boolean };

function Billing({ held, reread }: { held: BillingAddress; reread: () => Promise<BillingAddress | undefined> }) {
  const [step, setStep] = useState<Step>("shown");
  const [waiting, setWaiting] = useState<PendingBillingAddress | null>(null);
  const [changed, setChanged] = useState<Changed | null>(null);
  // Why the last change ended, said over the address it has to be started from again.
  const [over, setOver] = useState<unknown>(null);

  const retry = useRetryEmail(useClientSession());
  const retryFeedback = useActionFeedback(retry, {
    errorDisplay: "inline",
    successToast: (_, address) => `We'll send to ${address} again`,
  });
  const stopped = held.address ? held.problem : null;

  const change = useRef<HTMLButtonElement>(null);
  const news = useRef<HTMLDivElement>(null);
  const before = useRef<Step>(step);
  useEffect(() => {
    if (step === "shown" && before.current !== "shown") (news.current ?? change.current)?.focus();
    before.current = step;
  }, [step]);

  const startOver = () => {
    setChanged(null);
    setOver(null);
    setStep("address");
  };
  const typeCode = (pending: PendingBillingAddress) => {
    setWaiting(pending);
    setChanged(null);
    setOver(null);
    setStep("code");
  };
  const used = (now: BillingAddress) => {
    // To an address that refuses our emails that one would not arrive either, so it is not said.
    const told = held.address !== null && held.problem === null && held.address !== now.address;
    setChanged({ address: now.address ?? "", oldAddressTold: told });
    setWaiting(null);
    setStep("shown");
  };

  if (step === "address") {
    const sent = held.pending ?? waiting;
    return (
      <NewAddress
        current={held.address}
        typed={over != null && waiting ? waiting.address : ""}
        over={over}
        lastSentAt={sent?.sent_at ?? null}
        onSent={typeCode}
        onCancel={() => setStep("shown")}
      />
    );
  }
  if (step === "code" && waiting) {
    return (
      <EnterCode
        waiting={waiting}
        onResent={setWaiting}
        onUsed={used}
        onOver={async (refusal) => {
          // The answer to an earlier press may have been lost after the address was changed.
          const now = await reread();
          if (now?.address && now.address.toLowerCase() === waiting.address.toLowerCase()) {
            used(now);
            return;
          }
          setOver(refusal);
          setStep("address");
        }}
        onStartOver={startOver}
      />
    );
  }
  return (
    <div className="mt-3 flex flex-1 flex-col gap-3">
      {changed ? (
        <div ref={news} tabIndex={-1} className="outline-none">
          <NoticeBox tone="ok" role="status" title="Billing address changed">
            <p>
              Your invoices and account emails now go to <WrapAddress>{changed.address}</WrapAddress>.
            </p>
            {changed.oldAddressTold ? <p>We are emailing the old address to say so.</p> : null}
            <p>Invoices already issued stay as they are.</p>
          </NoticeBox>
        </div>
      ) : (
        <div>
          <p className="text-heading text-ink">{held.address ? <WrapAddress>{held.address}</WrapAddress> : "None yet"}</p>
          {/* An address we stopped sending to gets none of them. */}
          {stopped ? null : (
            <p className="text-meta text-ink-muted">
              {held.address ? "Invoices, receipts and account emails go here." : "Add the address your invoices should go to."}
            </p>
          )}
        </div>
      )}
      {held.left_the_team ? (
        <NoticeBox tone="warn" title="This address belongs to someone who left your team." />
      ) : null}
      {stopped ? (
        <div className="flex items-start gap-2 text-ink">
          <TriangleAlert aria-hidden className="mt-0.5 size-4.5 shrink-0 text-(--place)" />
          <div>
            <p className="text-body font-semibold">Our emails to this address do not arrive.</p>
            <p className="text-meta">{WHY_STOPPED[stopped]}</p>
          </div>
        </div>
      ) : null}
      {retry.error != null ? <ProblemNotice error={retry.error} /> : null}
      {held.pending ? (
        <NoticeBox tone="info" title="A new address waits for its code">
          <p>
            We sent a code to <WrapAddress>{held.pending.address}</WrapAddress>.
          </p>
          <p>Enter it by {formatIST(held.pending.expires_at)}.</p>
        </NoticeBox>
      ) : null}
      <CardFoot>
        <div className="flex flex-wrap gap-2">
          {held.address && stopped ? (
            <ActionButton
              variant="secondary-sm"
              status={retryFeedback.status}
              pendingLabel="Trying…"
              successLabel="Trying again"
              onClick={() => held.address && retryFeedback.run(held.address)}
            >
              Try again
            </ActionButton>
          ) : null}
          {held.pending ? (
            <ActionButton variant="primary-sm" onClick={() => held.pending && typeCode(held.pending)}>
              Enter the code
            </ActionButton>
          ) : null}
          <button ref={change} type="button" className={SECONDARY_BUTTON_SM} onClick={startOver}>
            {held.pending ? "Use another address" : held.address ? "Change" : "Add an address"}
          </button>
        </div>
      </CardFoot>
    </div>
  );
}

function NewAddress({
  current,
  typed: first,
  over,
  lastSentAt,
  onSent,
  onCancel,
}: {
  current: string | null;
  typed: string;
  over: unknown;
  lastSentAt: string | null;
  onSent: (pending: PendingBillingAddress) => void;
  onCancel: () => void;
}) {
  const session = useClientSession();
  const ask = useAskBillingAddress(session);
  const feedback = useActionFeedback(ask, { errorDisplay: "inline" });
  const [address, setAddress] = useState(first);
  const [same, setSame] = useState(false);
  const [nextAt] = useState(() => (lastSentAt ? nextCodeAt(lastSentAt) : null));
  const wait = useCountdown(nextAt);
  const valid = useFormValidation();
  const hint = `${BILLING_ADDRESS_ANCHOR}-hint`;
  const field = valid.field("address", "Enter the new email address.", hint);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector("input")?.focus(), []);

  return (
    <form
      ref={form}
      noValidate
      aria-label="New billing address"
      className="mt-3 space-y-3.5"
      onSubmit={valid.onSubmit(() => {
        const next = address.trim();
        // The server says the same, but only after the owner's code is spent on it.
        const unchanged = current !== null && next.toLowerCase() === current.toLowerCase();
        setSame(unchanged);
        if (unchanged || wait > 0 || ask.isPending) return;
        ask.mutate(next, { onSuccess: (now) => now.pending && onSent(now.pending) });
      })}
    >
      {ask.error == null && over != null ? <ProblemNotice error={over} /> : null}
      <div>
        <label htmlFor={field.id} className={FIELD_LABEL}>
          New billing address
        </label>
        <input
          {...field}
          required
          type="email"
          autoComplete="email"
          maxLength={254}
          value={address}
          readOnly={ask.isPending}
          onChange={(event) => {
            setAddress(event.target.value);
            setSame(false);
          }}
          className={FIELD}
        />
        {valid.error("address")}
        <span id={hint} className={FIELD_HINT}>
          We check it is you, then email a code to this address.
        </span>
      </div>
      {same ? <NoticeBox tone="stop" role="alert" title="Your billing emails already go to this address." /> : null}
      {ask.error != null && !same ? <ProblemNotice error={ask.error} /> : null}
      {/* Why it must wait stands under both buttons, not between them. */}
      <div className="flex flex-wrap items-center gap-2 [&>p]:order-last [&>p]:basis-full">
        <ActionButton
          type="submit"
          variant="primary-sm"
          status={feedback.status}
          pendingLabel="Sending…"
          waitingFor={wait > 0 ? `You can send another code in ${wait}s.` : null}
        >
          Send code
        </ActionButton>
        <ActionButton variant="secondary-sm" disabled={ask.isPending} onClick={onCancel}>
          Cancel
        </ActionButton>
      </div>
    </form>
  );
}

function EnterCode({
  waiting,
  onResent,
  onUsed,
  onOver,
  onStartOver,
}: {
  waiting: PendingBillingAddress;
  onResent: (pending: PendingBillingAddress) => void;
  onUsed: (now: BillingAddress) => void;
  onOver: (refusal: unknown) => Promise<void>;
  onStartOver: () => void;
}) {
  const session = useClientSession();
  const confirm = useConfirmBillingAddress(session);
  const resend = useResendBillingCode(session);
  const confirmFeedback = useActionFeedback(confirm, { errorDisplay: "inline" });
  const resendFeedback = useActionFeedback(resend, { errorDisplay: "inline" });
  const entry = useCodeEntry();
  const [nextAt, setNextAt] = useState(() => nextCodeAt(waiting.sent_at));
  const cooldown = useCountdown(nextAt);
  // The last digit sends the code, and an Enter in the same moment must not send it twice.
  const sending = useRef(false);

  const refused = (refusal: unknown) => {
    if (CHANGE_OVER.has(codeOf(refusal))) void onOver(refusal);
    else if (codeOf(refusal) === "billing_code_wrong") entry.refuse();
  };
  const submit = (code: string) => {
    if (sending.current || !entry.isWhole(code)) return;
    sending.current = true;
    resend.reset();
    confirm.mutate(code, {
      onSuccess: onUsed,
      onError: refused,
      onSettled: () => {
        sending.current = false;
      },
    });
  };
  const error = confirm.error ?? resend.error;

  return (
    <form
      noValidate
      aria-label="The code we sent"
      className="mt-3 space-y-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        submit(entry.code);
      }}
    >
      <div className="text-body text-ink">
        <p>
          We sent a code to{" "}
          <b className="font-semibold">
            <WrapAddress>{waiting.address}</WrapAddress>
          </b>
          .
        </p>
        <p className="text-ink-muted">Enter it by {formatIST(waiting.expires_at)} to use this address.</p>
      </div>
      <CodeField entry={entry} onComplete={submit} checking={confirm.isPending} />
      {error != null && !entry.short ? <ProblemNotice error={error} /> : null}
      <CodeResent resent={resend.isSuccess && entry.code === "" && confirm.isIdle} />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <ActionButton type="submit" variant="primary-sm" status={confirmFeedback.status} pendingLabel="Checking…">
          Use this address
        </ActionButton>
        <ResendCode
          cooldown={cooldown}
          status={resendFeedback.status}
          onSend={() => {
            confirm.reset();
            resend.mutate(undefined, {
              onSuccess: (now) => {
                entry.restart();
                setNextAt(Date.now() + RESEND_WAIT_MS);
                if (now.pending) onResent(now.pending);
              },
              onError: refused,
            });
          }}
        />
        <ActionButton variant="text" disabled={confirm.isPending} onClick={onStartOver}>
          Use another address
        </ActionButton>
      </div>
    </form>
  );
}
