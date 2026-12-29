"use client";

import { useDeferredValue, useState } from "react";
import { CalendarCheck } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { WriteFailure } from "@/app/admin/writeFailure";
import { RupeeInput } from "@/components/admin/rupeeInput";
import { FormEnd } from "@/components/admin/writeEnd";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { StatusPill } from "@/components/console/statusPill";
import {
  FIELD,
  NoticeBox,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatINRExact,
  formatIST,
  formatISTDate,
  formatISTDayShort,
} from "@/components/ui";
import { Why } from "@/components/why";
import { comparePrices, priceTyped } from "@/lib/api/clientPrice";
import {
  useCommitment,
  useCommitmentCheck,
  useEndCommitment,
  useSendOffer,
  useWithdrawOffer,
  type AdminCommitment,
  type Commitment,
  type CommitmentCheck,
  type CommitmentStep,
} from "@/lib/api/commitment";
import { formatPayableINR } from "@/lib/numberDisplay";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ClientRow } from "../clientRows";
import { ROW } from "../tenantSections";
import { Field, describedBy } from "./fields";

const prices = (commitment: Commitment) =>
  commitment.voices.map((voice) => `${voice.label} ${formatINRExact(voice.price_inr_per_min)}`).join(", ");

/** The row's value and its chip: where things stand, in the fewest words. */
function standing(state: AdminCommitment): { value: string; chip?: string; tone?: "ok" | "warn" | "info" } {
  if (state.current && state.state === "active")
    return { value: `${formatPayableINR(state.current.monthly_inr)} a month`, chip: "Active", tone: "ok" };
  if (state.current) return { value: `Offered ${formatPayableINR(state.current.monthly_inr)} a month`, chip: "Waiting for them", tone: "info" };
  if (state.asked_at) return { value: "They want to talk", chip: "Asked", tone: "warn" };
  return { value: "None" };
}

/**
 * COMMITTED USAGE (D-1326): a lower price for a client that commits to a monthly amount. The operator
 * talks to them, sends the offer from here, and is the only one who can end it once it is accepted.
 */
export function CommitmentRow({ tenantId, clientName }: { tenantId: string; clientName: string }) {
  const read = useCommitment(tenantId);
  const write = useAdminAccess("admin:tenants", "offer this client a commitment");
  const [open, setOpen] = useState<"offer" | "end" | null>(null);
  const state = read.isError && open === null ? undefined : read.data;
  const says = state ? standing(state) : null;
  const mayWrite = state !== undefined && !state.not_available && !write.reason;

  return (
    <>
      <ClientRow
        id={ROW.committed}
        title="Committed usage"
        tone="add"
        icon={CalendarCheck}
        failed={read.isError && open === null}
        value={says?.value}
        chip={says?.chip}
        chipTone={says?.tone}
      >
        {read.isError && open === null ? (
          <ProblemNotice what="This client's commitment did not load." error={read.error} onRetry={() => read.refetch()} />
        ) : !state ? (
          <Skeleton rows={2} />
        ) : (
          <div className="space-y-4">
            {state.state === "none" ? (
              <None state={state} mayWrite={mayWrite} onOffer={() => setOpen("offer")} />
            ) : (
              state.current && (
                <Standing
                  tenantId={tenantId}
                  state={state}
                  current={state.current}
                  mayWrite={mayWrite}
                  onEnd={() => setOpen("end")}
                />
              )
            )}
            {state.not_available ? <p className="text-body text-ink-muted">{state.not_available}</p> : <RestrictionNote reason={write.reason} />}
            {state.steps.length > 0 && <Steps steps={state.steps} />}
          </div>
        )}
      </ClientRow>
      {state && (
        <Drawer
          open={open !== null}
          onClose={() => setOpen(null)}
          title={open === "end" ? "End the commitment" : "Offer a commitment"}
          description={clientName}
          width="lg"
        >
          {open === "offer" && <OfferForm tenantId={tenantId} state={state} onClose={() => setOpen(null)} />}
          {open === "end" && <EndForm tenantId={tenantId} onClose={() => setOpen(null)} />}
        </Drawer>
      )}
    </>
  );
}

function None({ state, mayWrite, onOffer }: { state: AdminCommitment; mayWrite: boolean; onOffer: () => void }) {
  return (
    <>
      {state.asked_at ? (
        <NoticeBox tone="warn" title={`Asked on ${formatISTDayShort(state.asked_at)}. Call them first.`}>
          {state.asked_note ? <p className="[overflow-wrap:anywhere]">“{state.asked_note}”</p> : null}
        </NoticeBox>
      ) : (
        <p className="text-body text-ink-muted">A lower price for a client that adds a set amount every month.</p>
      )}
      {mayWrite ? (
        <button type="button" className={state.asked_at ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM} onClick={onOffer}>
          Make an offer
        </button>
      ) : null}
    </>
  );
}

function Standing({
  tenantId,
  state,
  current,
  mayWrite,
  onEnd,
}: {
  tenantId: string;
  state: AdminCommitment;
  current: Commitment;
  mayWrite: boolean;
  onEnd: () => void;
}) {
  const back = useWithdrawOffer(tenantId);
  const feedback = useActionFeedback(back, { errorDisplay: "inline", successToast: "Offer taken back." });
  const active = state.state === "active";
  return (
    <div>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Fact name="Every month">{formatPayableINR(current.monthly_inr)}</Fact>
        <Fact name="A minute">{prices(current)}</Fact>
        {active ? (
          <Fact name={`Added by ${formatISTDate(current.month_last)}`}>{formatPayableINR(current.added_inr)}</Fact>
        ) : (
          <Fact name="Open until">{formatISTDate(current.open_until)}</Fact>
        )}
      </dl>
      {mayWrite ? (
        <div className="mt-4">
          {active ? (
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={onEnd}>
              End the commitment
            </button>
          ) : (
            <ActionButton variant="secondary-sm" status={feedback.status} pendingLabel="Taking it back…" successLabel="Taken back" onClick={() => feedback.run(undefined)}>
              Take the offer back
            </ActionButton>
          )}
        </div>
      ) : null}
      {back.error ? (
        <div className="mt-3">
          <WriteFailure error={back.error} actionLabel="Take the offer back" />
        </div>
      ) : null}
    </div>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-meta text-ink-muted">{name}</dt>
      <dd className="text-body font-semibold tabular-nums text-ink">{children}</dd>
    </div>
  );
}

const DID: Record<CommitmentStep["event"], string> = {
  offered: "Offer sent",
  accepted: "Accepted",
  declined: "They said no",
  withdrawn: "Offer taken back",
  ended: "Ended",
};

/** Every step, kept for good, with the exact words the owner accepted. */
function Steps({ steps }: { steps: CommitmentStep[] }) {
  return (
    <ul aria-label="Every step" className="divide-y divide-line border-t border-line">
      {steps.map((step) => (
        <li key={`${step.commitment_id}-${step.event}`} className="py-2.5 text-body">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="text-ink">
              {DID[step.event]}
              {step.by_name ? ` by ${step.by_name}` : ""}
            </span>
            <span className="text-meta text-ink-muted">{formatIST(step.at, { year: true })}</span>
          </div>
          {step.reason ? <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">“{step.reason}”</p> : null}
          {step.shown ? (
            <Why label="What they saw" className="mt-1">
              <p className="whitespace-pre-line">{step.shown}</p>
            </Why>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The two prices suggested for an amount: the highest step it reaches. */
function suggestedFor(state: AdminCommitment, monthly: string | null) {
  if (monthly === null) return null;
  return [...state.suggestions].reverse().find((step) => comparePrices(monthly, step.from_inr) >= 0) ?? null;
}

const VERDICT = {
  good: { tone: "ok", words: "" },
  thin: { tone: "warn", words: ", thin" },
  below_cost: { tone: "stop", words: "" },
} as const;

function OfferForm({ tenantId, state, onClose }: { tenantId: string; state: AdminCommitment; onClose: () => void }) {
  const send = useSendOffer(tenantId);
  const feedback = useActionFeedback(send, { errorDisplay: "inline", successToast: "Offer sent. They are emailed." });
  const write = useAdminAccess("admin:tenants", "offer this client a commitment");
  const [amount, setAmount] = useState("");
  const [typed, setTyped] = useState<{ clear?: string; studio?: string }>({});
  useUnsavedGuard(!send.data && (amount !== "" || typed.clear !== undefined || typed.studio !== undefined));
  const monthly = priceTyped(amount);
  const suggestion = suggestedFor(state, monthly);
  const paise = (price: string | undefined) => (price === undefined ? null : priceTyped(price.replace(/00$/, "")));
  // The suggested price stands until something else is typed over it.
  const shown = {
    clear: typed.clear ?? paise(suggestion?.clear_inr_per_min) ?? "",
    studio: typed.studio ?? paise(suggestion?.studio_inr_per_min) ?? "",
  };
  const clear = priceTyped(shown.clear);
  const studio = priceTyped(shown.studio);
  const check = useCommitmentCheck(tenantId, useDeferredValue(clear), useDeferredValue(studio));
  const judged = clear !== null && studio !== null ? check.data : undefined;
  const losing = judged?.voices.some((voice) => voice.verdict === "below_cost") ?? false;
  const ready = write.allowed && monthly !== null && clear !== null && studio !== null && !losing;

  if (send.data)
    return (
      <NoticeBox tone="ok" title="Offer sent">
        <p>They are emailed, and a Commitment tab is on their Billing page. You are told when they answer.</p>
        <button type="button" className={`${SECONDARY_BUTTON_SM} mt-3`} onClick={onClose}>
          Close
        </button>
      </NoticeBox>
    );

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) feedback.run({ monthly, clear, studio });
      }}
    >
      <Field label="Every month" id="commitment-amount" hint="What they agree to add. The prices below follow it." error={amount.trim() !== "" && monthly === null ? "Type an amount in rupees, such as 100000." : null}>
        <RupeeInput
          commas
          id="commitment-amount"
          value={amount}
          disabled={!write.allowed}
          onChange={(event) => setAmount(event.target.value)}
          aria-describedby={describedBy("commitment-amount", amount.trim() !== "" && monthly === null)}
          aria-invalid={amount.trim() !== "" && monthly === null}
        />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {state.pays.map((voice) => {
          const key = voice.voice as "clear" | "studio";
          const id = `commitment-${key}`;
          const wrong = shown[key].trim() !== "" && priceTyped(shown[key]) === null;
          return (
            <Field key={key} id={id} label={`${voice.label}, a minute`} hint={`They pay ${formatINRExact(voice.price_inr_per_min)} now.`} error={wrong ? "Type a price in rupees, such as 3.75." : null}>
              <RupeeInput
                id={id}
                value={shown[key]}
                disabled={!write.allowed}
                onChange={(event) => {
                  const next = event.target.value;
                  setTyped((was) => ({ ...was, [key]: next }));
                }}
                aria-describedby={describedBy(id, wrong)}
                aria-invalid={wrong}
              />
            </Field>
          );
        })}
      </div>
      <Kept check={judged} failed={check.isError} />
      <FormEnd error={send.error} failure={<WriteFailure error={send.error} actionLabel="Send the offer" />}>
        <ActionButton
          type="submit"
          status={feedback.status}
          pendingLabel="Sending…"
          successLabel="Sent"
          disabled={!ready}
          waitingFor={
            !write.allowed
              ? null
              : monthly === null
                ? "Type the monthly amount."
                : clear === null || studio === null
                  ? "Type both prices."
                  : losing
                    ? "A price below cost cannot be sent."
                    : null
          }
        >
          Send the offer
        </ActionButton>
        <RestrictionNote reason={write.reason} />
      </FormEnd>
      <p className="text-meta text-ink-muted">Open for {state.offer_days} days. Nothing changes until they accept.</p>
    </form>
  );
}

/** What each price leaves us, as the server works it out. */
function Kept({ check, failed }: { check: CommitmentCheck | undefined; failed: boolean }) {
  if (failed) return <p className="text-meta text-ink-muted">What we would keep could not be worked out. Sending checks it again.</p>;
  if (!check) return null;
  return (
    <ul aria-label="What we keep" className="divide-y divide-line rounded-lg border border-line px-4">
      {check.voices.map((voice) => {
        const { tone, words } = VERDICT[voice.verdict];
        const loss = voice.verdict === "below_cost";
        return (
          <li key={voice.voice} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-body text-ink">
            <span className="tabular-nums">
              {voice.label} costs us {formatINRExact(voice.cost_inr_per_min)},{" "}
              {loss ? `we lose ${formatINRExact(voice.keep_inr_per_min.replace(/^-/, ""))}` : `we keep ${formatINRExact(voice.keep_inr_per_min)}`}
            </span>
            <StatusPill tone={tone}>{loss ? "Below cost" : `${voice.margin_pct ?? "0"}%${words}`}</StatusPill>
          </li>
        );
      })}
    </ul>
  );
}

function EndForm({ tenantId, onClose }: { tenantId: string; onClose: () => void }) {
  const end = useEndCommitment(tenantId);
  const feedback = useActionFeedback(end, { errorDisplay: "inline", successToast: "Commitment ended. They are emailed." });
  const write = useAdminAccess("admin:tenants", "end this client's commitment");
  const [reason, setReason] = useState("");
  const said = reason.trim().length >= 3;
  useUnsavedGuard(!end.data && reason.trim() !== "");
  if (end.data)
    return (
      <NoticeBox tone="ok" title="The commitment has ended">
        <p>New credit is at the standard price. Credit they already bought keeps its price. They are emailed.</p>
        <button type="button" className={`${SECONDARY_BUTTON_SM} mt-3`} onClick={onClose}>
          Close
        </button>
      </NoticeBox>
    );
  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (write.allowed && said) feedback.run(reason.trim());
      }}
    >
      <p className="text-body text-ink">New credit goes back to the standard price. Credit they already bought keeps its price.</p>
      <Field label="Why" id="commitment-end" hint="Kept for our records. They do not see it." error={null}>
        <input
          id="commitment-end"
          value={reason}
          maxLength={500}
          disabled={!write.allowed}
          onChange={(event) => setReason(event.target.value)}
          aria-describedby={describedBy("commitment-end", false)}
          className={FIELD}
        />
      </Field>
      <FormEnd error={end.error} failure={<WriteFailure error={end.error} actionLabel="End the commitment" />}>
        <ActionButton
          type="submit"
          status={feedback.status}
          pendingLabel="Ending…"
          successLabel="Ended"
          disabled={!write.allowed || !said}
          waitingFor={!write.allowed || said ? null : "Say why."}
        >
          End the commitment
        </ActionButton>
        <RestrictionNote reason={write.reason} />
      </FormEnd>
    </form>
  );
}
