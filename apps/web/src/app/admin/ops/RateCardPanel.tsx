"use client";

import { TriangleAlert } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { FormFoot } from "@/app/admin/ops/FormFoot";
import { LockedReason, fxSourceCopy } from "@/app/admin/ops/opsLanguage";
import { useInlineForm } from "@/app/admin/ops/useInlineForm";
import { WriteFailure } from "@/app/admin/writeFailure";
import { StatusPill, sentenceCase } from "@/components/admin/kit";
import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { SavedTick } from "@/components/console/savedTick";
import { Section } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import {
  Disclosure,
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  formatIST,
  formatISTDate,
  formatWholeCount,
} from "@/components/ui";
import {
  cardInstant,
  cardRefusal,
  cellVerdict,
  earliestPickableDate,
  noticeDays,
  noticeRecipients,
  pendingCards,
  rateDelta,
  rateOf,
  rowGroups,
  rungs,
  useCancelRateCard,
  useOpsRateCard,
  useRecordRateCard,
  type CartesiaVolume,
  type CellDraft,
  type PendingCard,
  type RateCard,
  type RateCardCell,
  type RateCardRowGroup,
  type RateDelta,
  type SpeakingRate,
} from "@/lib/api/opsRateCard";
import { VOICE_TIERS, unpricedTier, type VoiceTier } from "@/lib/api/rateCard";
import { lookup } from "@/lib/lookup";
import { formatINRExact, formatPayableINR, formatRupeeRateExact, withoutPadding } from "@/lib/numberDisplay";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

type Access = { allowed: boolean; reason: string | null };

/** Rupees a minute as the server sent them, at two decimals or more: "5.0000" is ₹5.00. */
function rate(value: string): string {
  const figure = withoutPadding(value);
  return figure.includes(".") ? formatRupeeRateExact(figure) : formatINRExact(figure);
}

/** The packs and the plans are served as code names ("starter", "pro"). */
const named = (id: string): string => sentenceCase(id.replace(/_/g, " "));

/**
 * THE RATE CARD: the prices in force, the cards already scheduled, and the form that records the
 * next one (D-547, D-550).
 *
 * A new card changes nothing already sold: the rates of bought credit were fixed when the money
 * arrived (`billing/list_rates.record_card`). The panel says so, because an operator who thinks
 * he is about to change what everyone pays will not press the button at all.
 *
 * Two facts stand beside that button and neither is worked out here: how many clients get an
 * e-mail (`RateCardOut.notice_recipients`), and the first day the server accepts
 * (`earliest_effective_from`), so the picker's floor and the save's floor are one answer.
 *
 * A thin margin is a mark, never a refusal: Clear is under the target and above cost on purpose.
 *
 * A card is recorded whole. The server checks each price against its cost and against the packs on
 * either side of it, so the form sends every price it shows, filled from the card in force.
 */
export function RateCardPanel({ access }: { access: Access }) {
  const query = useOpsRateCard();
  const card = query.data ?? null;
  const form = useInlineForm();
  const scheduled = useRef<HTMLHeadingElement>(null);
  const [done, setDone] = useState({ at: 0, label: "" });

  return (
    <Section
      title="Rate card"
      description="What a minute sells for on each voice, per pack."
      info={
        <p>
          A new card takes effect on a date you choose at least a month out, every client on a
          wallet is emailed when you record it, and credit already bought keeps the rates it was
          bought at.
        </p>
      }
      action={
        card !== null && !form.open ? (
          <ActionButton
            ref={form.opener}
            variant="secondary-sm"
            disabled={!access.allowed}
            title={access.reason ?? undefined}
            onClick={form.show}
          >
            Record a new card
          </ActionButton>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {/* A line and not a `Skeleton`: that is a status region, and one more would speak over
            the answer to a save on the same screen. */}
        {query.isLoading && <p className="text-meta text-ink-muted">Reading the rate card…</p>}
        {!query.isLoading && card === null && (
          <ProblemNotice
            error={query.error ?? new Error("The rate card did not arrive.")}
            what="We could not load the rate card"
            note="The card in force is unaffected. No new card can be recorded until this loads."
            onRetry={() => void query.refetch()}
          />
        )}
        {card !== null && (
          <>
            {!access.allowed && <LockedReason reason={access.reason} />}
            {form.open && (
              <RecordCardForm
                card={card}
                formRef={form.form}
                onCancel={form.cancel}
                onRecorded={() => {
                  // The new card is under "Scheduled changes", a screen away from the form.
                  form.landing.current = scheduled.current;
                  setDone({ at: Date.now(), label: "Recorded" });
                  form.saved();
                }}
              />
            )}
            <RateCardTable card={card} />
            <ScheduledCards card={card} access={access} heading={scheduled} done={done} onDone={setDone} />
          </>
        )}
      </div>
    </Section>
  );
}

type Row = { cell: RateCardCell; packs: string; id: string };

/** How a row group names its packs: one by its amount and name, several by their range. */
function packsLabel(group: RateCardRowGroup): string {
  const first = group.packs[0];
  const last = group.packs[group.packs.length - 1];
  if (first === undefined || last === undefined) return "";
  if (group.packs.length === 1) return `${formatPayableINR(first.amount_inr)} (${named(first.pack_id)})`;
  return `${formatPayableINR(first.amount_inr)} to ${formatPayableINR(last.amount_inr)} (${group.packs.length} packs)`;
}

function RateCardTable({ card }: { card: RateCard }) {
  // One row per distinct result: packs that sell and cost a voice the same are one row, so a flat
  // card reads as one Clear and one Studio line and not the same two once per pack.
  const groups = rowGroups(card);
  const rows: Row[] = groups.flatMap((group) =>
    group.cells.map((cell) => ({
      cell,
      packs: packsLabel(group),
      id: `${group.packs[0]?.pack_id ?? ""}:${cell.voice_tier}`,
    })),
  );
  // Required on the wire, and an API older than this console sends neither.
  const volume: CartesiaVolume | null = card.cartesia_volume ?? null;
  const speakingRate: SpeakingRate | null = card.speaking_rate ?? null;
  if (volume === null) {
    return (
      <NoticeBox tone="warn" title="The server did not send the Studio volume, so no cost is shown">
        <p>
          The rates are unaffected; the API needs deploying. A Studio minute is billed as a monthly
          plan, so its cost depends on how many minutes were spoken: without that it would be a guess.
        </p>
      </NoticeBox>
    );
  }
  const under = rows.filter(({ cell }) => cell.below_floor);
  const underAtVolume = rows.filter(({ cell }) => cell.below_floor_at_volume && !cell.below_floor);
  const inputs = card.floor_inputs;
  const unrecorded = inputs?.unattested ?? [];

  return (
    <div className="space-y-4">
      <DataTable
        label="The rate card, by voice and pack"
        rows={rows}
        columns={columnsFor(card)}
        getRowId={(row) => row.id}
      />

      {/* Below cost the server refuses the card, so an operator learns it here and not from a
          failed save. */}
      {under.length > 0 && (
        <Finding tone="stop" title="Some rates sell a minute for less than it costs">
          The server refuses to record a card in this state. Raise {listed(under)} above cost to save.
        </Finding>
      )}
      {/* Each extra minute is covered, the month's plan fee is not yet: usually an answer of more
          minutes and not of a higher price, so a warning. */}
      {underAtVolume.map(({ cell, packs, id }) => (
        <Finding
          key={id}
          tone="warn"
          title={`${cell.tier_label}, ${packs}: loses money at this month's pace once the plan fee is shared out`}
        >
          {cell.breakeven_call_minutes === null
            ? "No volume makes this rate profitable. Nothing is blocked."
            : `It breaks even at ${formatWholeCount(cell.breakeven_call_minutes)} Studio minutes a month. Nothing is blocked.`}
        </Finding>
      ))}
      {unrecorded.length > 0 && (
        <Finding
          tone="warn"
          title={`Not recorded, so left out of every cost: ${unrecorded.map((subject) => lookup(UNATTESTED_LABELS, subject) ?? subject).join(", ")}`}
        >
          The margins read better than they are by that much. Record it under Per-minute rates.
        </Finding>
      )}
      {!volume.plan_bill_attested && volume.plan_bill_inr !== null && (
        <Finding tone="warn" title="The Studio plan fee is the list price, not this month's invoice">
          Record the invoice under Voice plan fee.
        </Finding>
      )}
      {volume.fx_as_of === null && (
        <Finding tone="warn" title="Dollars are converted at your manual rate">
          No published rate is current, so these costs are as old as that setting.
        </Finding>
      )}

      <Disclosure variant="inline" headingLevel={3} title="How these costs are worked out">
        <div className="max-w-prose space-y-3 text-meta text-ink-muted">
          <p>
            {card.effective_from
              ? `The card in force is dated ${formatIST(card.effective_from)}.`
              : "No card has been dated here yet."}{" "}
            Margins are the server&apos;s own, against the cost each minute carries; the target is{" "}
            {card.target_gross_margin_pct}%, and a rate under it still covers what each extra
            minute costs. Nothing is blocked for a thin margin.
            {groups.length < rungs(card).length &&
              " Packs with the same rates are shown once: every pack sells a minute at the same price, and the payment fee is a share of that price, so a bigger pack earns the same margin."}
          </p>
          <StudioVolume volume={volume} />
          {speakingRate !== null && <SpeakingRateNote rate={speakingRate} engine={card.engine} />}
          {inputs && (
            <p>
              Costs count {inputs.chars_per_call_minute} characters a call minute
              {speakingRate === null ? ` (${inputs.speaking_rate_basis})` : ""} and{" "}
              {rate(inputs.usd_inr)} to the dollar ({fxSourceCopy(inputs.usd_inr_source).label})
              {inputs.gateway_fee_percent === null
                ? "."
                : `, with the payment gateway's fee at ${inputs.gateway_fee_percent}% of the minute's price.`}
            </p>
          )}
          {card.own_model_prompt_basis && (
            <p>
              Calls answer on our own model, so every cost adds the model&apos;s cost per minute
              at {card.own_model_prompt_basis}.
            </p>
          )}
        </div>
      </Disclosure>
    </div>
  );
}

const listed = (rows: readonly Row[]): string =>
  rows.map(({ cell, packs }) => `${cell.tier_label}, ${packs}`).join("; ");

/** Two words over a third, so eight columns of figures keep to one screen. */
const wrapped = (words: string) =>
  function Head() {
    return <span className="inline-block max-w-28 whitespace-normal text-balance">{words}</span>;
  };

function columnsFor(card: RateCard): DataColumn<Row>[] {
  return [
    {
      id: "voice",
      header: "Voice and pack",
      cell: ({ cell, packs }) => (
        <>
          {/* The voice as clients read it, not the company behind it: which company speaks it
              is a setting, and this card prices the voice. */}
          <span className="font-emphasis text-ink">{cell.tier_label}</span>
          <span className="block text-meta font-normal text-ink-muted">{packs}</span>
        </>
      ),
    },
    {
      id: "price",
      header: "Price a minute",
      renderHeader: wrapped("Price a minute"),
      align: "right",
      cell: ({ cell }) => rate(cell.inr_per_min),
    },
    {
      id: "extra",
      header: "Each extra minute costs us",
      renderHeader: wrapped("Each extra minute costs us"),
      align: "right",
      cell: ({ cell }) => rate(cell.cost_floor_inr_per_min),
    },
    {
      id: "average",
      header: "Average minute costs us",
      renderHeader: wrapped("Average minute costs us"),
      align: "right",
      // Words when nothing was spoken: a zero would say this voice is free.
      cell: ({ cell }) =>
        cell.cost_inr_per_min_at_volume === null ? (
          <span className="text-ink-muted">No minutes yet</span>
        ) : (
          <span className={cell.below_floor_at_volume ? "font-semibold text-danger" : undefined}>
            {rate(cell.cost_inr_per_min_at_volume)}
          </span>
        ),
    },
    {
      id: "margin",
      header: "Margin",
      align: "right",
      // The server's percentages, never a division done here.
      cell: ({ cell }) => (
        <span>
          {cell.gross_margin_pct === null ? "Not known" : `${cell.gross_margin_pct}%`}
          {cell.gross_margin_pct_at_volume !== null &&
            cell.gross_margin_pct_at_volume !== cell.gross_margin_pct && (
              <span
                className={`block text-meta ${cell.below_floor_at_volume ? "font-semibold text-danger" : "text-ink-muted"}`}
              >
                {cell.gross_margin_pct_at_volume}% after the plan fee
              </span>
            )}
        </span>
      ),
    },
    {
      id: "breakeven",
      header: "Breaks even at, Studio minutes a month",
      renderHeader: wrapped("Breaks even at, Studio minutes a month"),
      align: "right",
      cell: ({ cell }) => breakevenText(cell),
    },
    {
      id: "verdict",
      header: "Verdict",
      cell: ({ cell }) => {
        const verdict = cellVerdict(cell, card.target_gross_margin_pct);
        return (
          <StatusPill tone={cell.below_floor ? "stop" : verdict.tone === "thin" ? "warn" : "ok"}>
            {verdict.label}
          </StatusPill>
        );
      },
    },
  ];
}

/** Something to know about the card in force: a title, one line, and a mark in its tone. */
function Finding({ tone, title, children }: { tone: "warn" | "stop"; title: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-meta text-ink-muted">
      <TriangleAlert
        aria-hidden
        className={`mt-0.5 size-3.5 shrink-0 ${tone === "stop" ? "text-danger" : "text-warn"}`}
      />
      <div className="min-w-0 max-w-prose">
        <p className={`font-semibold ${tone === "stop" ? "text-danger" : "text-ink"}`}>{title}</p>
        <p>{children}</p>
      </div>
    </div>
  );
}

/**
 * What the Studio columns count. Its voice is bought on a monthly plan, a fixed fee for so many
 * characters and a price for each one past them, so a Studio minute has two costs: one more
 * minute, and the average minute once the fee is shared out over the month. Every figure is the
 * server's.
 */
function StudioVolume({ volume }: { volume: CartesiaVolume }) {
  const best = volume.plans[volume.plans.length - 1];
  return (
    <>
      <p>
        Studio&apos;s voice (Cartesia) is a monthly plan, so its cost per minute depends on how
        many Studio minutes all clients use. So far this month:{" "}
        {formatWholeCount(volume.measured_call_minutes)} Studio minutes (
        {formatWholeCount(volume.measured_characters)} characters) in {volume.month_days_elapsed} of{" "}
        {volume.month_days} days.{" "}
        {volume.projected_call_minutes === null ? (
          "Nothing was spoken yet. The plan is still owed."
        ) : (
          <>
            At that pace the month comes to about {formatWholeCount(volume.projected_call_minutes)}{" "}
            minutes
            {volume.plan_bill_inr === null
              ? ""
              : `, and the ${volume.plan_id ? `${named(volume.plan_id)} plan` : "plan"} bills ${formatINRExact(volume.plan_bill_inr)} for it`}
            {volume.cost_inr_per_min === null
              ? "."
              : `, so an average Studio minute costs ${rate(volume.cost_inr_per_min)} before the payment fee.`}
          </>
        )}{" "}
        {volume.plan_bill_attested && "The plan bill is the invoice recorded for this month."}
      </p>
      <p>
        Converted at {rate(volume.fx_usd_inr)} to the dollar ({fxSourceCopy(volume.fx_source).label}
        {volume.fx_as_of === null ? "" : `, published ${formatISTDate(volume.fx_as_of) ?? volume.fx_as_of}`}).
      </p>
      <p>
        Once the plan&apos;s characters are used up, one more Studio minute costs{" "}
        {rate(volume.floor_inr_per_min)}, falling to {rate(volume.best_marginal_cost_inr_per_min)}{" "}
        once a month passes {formatWholeCount(volume.plan_crossover_call_minutes)} minutes and the{" "}
        {best ? `${named(best.plan_id)} plan` : "next plan"} becomes the cheaper one (both before the
        payment fee). A card is refused below {rate(volume.refusal_floor_inr_per_min)}
        {volume.refusal_floor_frozen
          ? `, held at ${rate(volume.refusal_usd_inr)} to the dollar so a change in the currency never stops the card on sale from being recorded.`
          : " plus the payment fee: the same live figure."}
      </p>
      <table className="w-full text-left tabular-nums">
        <caption className="pb-1 text-left font-semibold text-ink">
          What a Studio minute costs at each volume
        </caption>
        <thead>
          <tr className="border-b border-line align-bottom">
            <th scope="col" className="py-1 pr-3 font-normal">Studio minutes a month</th>
            <th scope="col" className="py-1 pr-3 font-normal">Cheapest plan</th>
            <th scope="col" className="py-1 text-right font-normal">Average minute costs us</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line text-ink">
          {volume.ladder.map((point: CartesiaVolume["ladder"][number]) => (
            <tr key={point.call_minutes}>
              <td className="py-1 pr-3">{formatWholeCount(point.call_minutes)}</td>
              <td className="py-1 pr-3">{named(point.plan_id)}</td>
              <td className="py-1 text-right">{rate(point.cost_inr_per_min)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Each volume counts {volume.modelled_chars_per_call_minute} characters a call minute, before
        the payment fee. The figures above the table use the characters our meter counted this month.
      </p>
    </>
  );
}

/** The engines whose calls run on our own provider keys (`whyb_shared.config`). */
const OWN_KEY_ENGINES: ReadonlySet<string> = new Set(["bolna", "pipecat"]);

/**
 * How much an agent talks turns a price per character into a cost per minute (D-557). On the
 * engines that run on our own keys it prices both voices.
 */
function SpeakingRateNote({ rate: speaking, engine }: { rate: SpeakingRate; engine: string }) {
  const own = OWN_KEY_ENGINES.has(engine);
  return (
    <p>
      {own
        ? "How much an agent talks sets what both voices cost a minute."
        : "Clear is priced per character, so its cost per minute depends on how much the agent talks."}{" "}
      {speaking.measured
        ? `Measured across ${speaking.calls} calls (${speaking.window}): ${speaking.chars_per_call_minute} characters a call minute.`
        : `Nobody has measured it yet (${speaking.calls} of ${speaking.minimum_calls} calls with a transcript), so the costs assume ${speaking.chars_per_call_minute} characters a call minute.`}
      {!own && (
        <>
          {speaking.measured && ` That puts a Clear minute at ${rate(speaking.cost_floor_inr_per_min)}.`}{" "}
          A card is refused below {rate(speaking.refusal_floor_inr_per_min)} a minute.
          {speaking.floor_above_refusal && (
            <span className="font-semibold text-danger">
              {" "}
              The measured cost is above that: some rates may lose money.
            </span>
          )}
        </>
      )}
    </p>
  );
}

/** The subject words of `billing/cost_attestations`, as an operator reads them. */
const UNATTESTED_LABELS: Record<string, string> = {
  razorpay_topup_fee: "the payment gateway's fee on a client's top-up",
};

/* -- the cards already scheduled, and the one act that can take one back -------------- */

/**
 * Cards recorded whose day has not come. None is said in words: it is what an operator checks
 * before recording another.
 *
 * Withdrawing is an entry of its own, not a delete: rate history only grows, so both facts stay
 * readable, which is why the button says Withdraw.
 */
function ScheduledCards({
  card,
  access,
  heading,
  done,
  onDone,
}: {
  card: RateCard;
  access: Access;
  /** Takes focus after a card is recorded or withdrawn. */
  heading: RefObject<HTMLHeadingElement | null>;
  done: { at: number; label: string };
  onDone: (done: { at: number; label: string }) => void;
}) {
  const scheduled = pendingCards(card);
  return (
    <section className="border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3
          ref={heading}
          tabIndex={-1}
          className="scroll-mt-20 rounded-sm text-body font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4"
        >
          Scheduled changes
        </h3>
        <SavedTick at={done.at} label={done.label} />
      </div>
      {scheduled.length === 0 ? (
        <p className="mt-1 text-meta text-ink-muted">
          Nothing is scheduled. The card above prices every new purchase.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {scheduled.map((pending) => (
            <li key={pending.effective_from} className="py-3 last:pb-0">
              <ScheduledCard
                pending={pending}
                inForce={card}
                access={access}
                heading={heading}
                onWithdrawn={() => onDone({ at: Date.now(), label: "Withdrawn" })}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ScheduledCard({
  pending,
  inForce,
  access,
  heading,
  onWithdrawn,
}: {
  pending: PendingCard;
  inForce: RateCard;
  access: Access;
  heading: RefObject<HTMLHeadingElement | null>;
  onWithdrawn: () => void;
}) {
  const inline = useInlineForm();
  const starts = formatIST(pending.effective_from);
  return (
    <>
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className="text-body font-emphasis text-ink">Starts {starts}</p>
          <ul className="mt-1 space-y-1 text-meta text-ink-muted">
            {pending.cells.map((cell) => {
              const before = rateOf(inForce, cell.pack_id, cell.voice_tier);
              return (
                <li key={`${cell.pack_id}:${cell.voice_tier}`}>
                  {named(cell.pack_id)} on {cell.tier_label}: {rate(cell.inr_per_min)} a minute{" "}
                  {before !== null && <DeltaNote delta={rateDelta(before, cell.inr_per_min)} />}
                </li>
              );
            })}
          </ul>
        </div>
        {access.allowed && !inline.open && (
          <ActionButton
            ref={inline.opener}
            variant="secondary-sm"
            aria-label={`Withdraw the card that starts ${starts}`}
            onClick={inline.show}
          >
            Withdraw
          </ActionButton>
        )}
      </div>
      {inline.open && (
        <WithdrawForm
          pending={pending}
          formRef={inline.form}
          onCancel={inline.cancel}
          onWithdrawn={() => {
            // This row leaves the list with the card.
            inline.landing.current = heading.current;
            onWithdrawn();
            inline.saved();
          }}
        />
      )}
    </>
  );
}

function WithdrawForm({
  pending,
  formRef,
  onCancel,
  onWithdrawn,
}: {
  pending: PendingCard;
  formRef: RefObject<HTMLFormElement | null>;
  onCancel: () => void;
  onWithdrawn: () => void;
}) {
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const withdraw = useCancelRateCard();
  const feedback = useActionFeedback(withdraw, { errorDisplay: "inline" });
  const valid = useFormValidation();
  useUnsavedGuard(reason.trim() !== "" || confirm !== "");
  const ready = confirmationMatches(confirm, "WITHDRAW", "exact");
  // The first day a card may start is not part of a withdrawal's refusals.
  const refusal = cardRefusal(withdraw.error, null);

  return (
    <form
      ref={formRef}
      className="mt-3 space-y-4 border-t border-line pt-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (!ready || withdraw.isPending) return;
        withdraw.mutate(
          // The server's own instant, sent back as it came: the step-up header is built from it.
          { effectiveFrom: pending.effective_from, reason: reason.trim() },
          { onSuccess: onWithdrawn },
        );
      })}
    >
      <label className="block">
        <span className={FIELD_LABEL}>Why are you withdrawing it?</span>
        <input
          {...valid.field("withdrawReason", "Say why this card is being withdrawn.")}
          required
          minLength={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={FIELD}
        />
        {valid.error("withdrawReason")}
        <span className={FIELD_HINT}>Saved with the withdrawal. The card stays in the history.</span>
      </label>
      <TypedConfirmation
        match="exact"
        id={`withdraw-card-${pending.effective_from}`}
        phrase="WITHDRAW"
        value={confirm}
        onChange={setConfirm}
        hint="Clients already told are not told again. Tell them yourself."
      />
      <FormFoot
        problem={
          refusal ? (
            <CardRefusalNotice refusal={refusal} />
          ) : withdraw.error ? (
            <WriteFailure error={withdraw.error} actionLabel="Withdraw" />
          ) : null
        }
        note={ready ? null : "Type WITHDRAW to go on."}
        onCancel={onCancel}
      >
        <ActionButton
          type="submit"
          disabled={!ready}
          status={feedback.status}
          pendingLabel="Withdrawing…"
          successLabel="Withdrawn"
        >
          Withdraw
        </ActionButton>
      </FormFoot>
    </form>
  );
}

/* -- recording the next card ---------------------------------------------------------- */

/** The distinct voices this card carries, in the order the server sent them. */
function voicesOf(card: RateCard): RateCardCell[] {
  const seen: RateCardCell[] = [];
  for (const cell of card.cells) {
    if (!seen.some((held) => held.voice_tier === cell.voice_tier)) seen.push(cell);
  }
  return seen;
}

/**
 * The break-even column for one cell — EXHAUSTIVE over the rungs, never a ternary.
 *
 * NEVER `cell.voice_tier !== "studio" ? "" : …`: `voice_tier` is a plain `string` on the
 * wire (`RateCardCellOut`), so that shape is total over every string there is and a third
 * rung renders BLANK under a column headed "break-even" — which reads as "this rung's cost
 * does not move with volume", a claim about a vendor's pricing model made by a comparison
 * that never looked at the vendor. `unpricedTier` is the `never` arm below, the same fix as
 * the per-rung accessors in `lib/api/rateCard.ts`: a rung this build cannot describe says
 * so rather than resolving to one of the two it knows.
 */
export function breakevenText(cell: RateCardCell): string {
  const tier = cell.voice_tier;
  if (!isVoiceTier(tier)) return "unknown rung";
  switch (tier) {
    // Clear carries no monthly fee, so there is nothing to break even against.
    case "clear":
      return "";
    // Studio is a monthly subscription with an included allotment, so its per-minute cost
    // IS a function of volume. `null` means no volume rescues the rate — a different fact
    // from a big number, and said as itself.
    case "studio":
      return cell.breakeven_call_minutes === null
        ? "never"
        : formatWholeCount(cell.breakeven_call_minutes);
    default:
      return unpricedTier(tier);
  }
}

/**
 * Is this wire string one of the rungs this build prices?
 *
 * The guard is what lets the switch above be exhaustive without THROWING on a value that
 * merely arrived from a newer server: `unpricedTier` raises, which is right for an
 * accessor that would otherwise return a wrong price, and wrong inside a render that would
 * take the whole ops screen down with it. So an unknown rung fails VISIBLE in its own cell
 * and the `never` arm stays as the compile-time half.
 */
function isVoiceTier(value: string): value is VoiceTier {
  return (VOICE_TIERS as readonly string[]).includes(value);
}

/** The draft's key for one cell. One spelling, so the grid and the POST cannot disagree. */
function cellKey(packId: string, voiceTier: string): string {
  return `${packId} ${voiceTier}`;
}

/**
 * Every price, a day, a reason and a typed word.
 *
 * The prices are text boxes: a number box hands JavaScript a float, which the API refuses. What is
 * typed is what is sent. The day is sent as midnight in India (`cardInstant`).
 */
function RecordCardForm({
  card,
  formRef,
  onCancel,
  onRecorded,
}: {
  card: RateCard;
  formRef: RefObject<HTMLFormElement | null>;
  onCancel: () => void;
  onRecorded: () => void;
}) {
  const voices = voicesOf(card);
  // Filled from the card in force: changing two prices, not typing twelve again.
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(card.cells.map((cell) => [cellKey(cell.pack_id, cell.voice_tier), cell.inr_per_min])),
  );
  const [edited, setEdited] = useState(false);
  const [day, setDay] = useState("");
  const [dayMissing, setDayMissing] = useState(false);
  const dayBox = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");

  const save = useRecordRateCard();
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const valid = useFormValidation();
  useUnsavedGuard(edited || day !== "" || reason.trim() !== "" || confirm !== "");
  const ready = confirmationMatches(confirm, "RECORD", "exact");

  const earliestDay = earliestPickableDate(card.earliest_effective_from);
  const days = noticeDays(card);
  const recipients = noticeRecipients(card);
  const refusal = cardRefusal(save.error, earliestDay);

  const cells: CellDraft[] = useMemo(
    () =>
      card.cells.map((cell) => ({
        pack_id: cell.pack_id,
        voice_tier: cell.voice_tier,
        inr_per_min: (draft[cellKey(cell.pack_id, cell.voice_tier)] ?? "").trim(),
      })),
    [card.cells, draft],
  );

  const submit = valid.onSubmit(() => {
    if (!ready || save.isPending) return;
    // Null for a day that could not be read: nothing is sent for an instant nobody picked.
    const effectiveFrom = cardInstant(day);
    if (effectiveFrom === null) return;
    save.mutate({ effectiveFrom, reason: reason.trim(), cells }, { onSuccess: onRecorded });
  });

  return (
    <form
      ref={formRef}
      className="space-y-4 rounded-card border border-line p-4"
      noValidate
      onSubmit={(event) => {
        const form = event.currentTarget;
        submit(event);
        if (day) return;
        // The picker is a button, which the form's own check cannot see, so it is asked for here,
        // and reached unless an empty box stands before it.
        setDayMissing(true);
        const box = dayBox.current;
        const first = form.querySelector("input:invalid");
        const before = first && box && box.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_PRECEDING;
        if (!before) requestAnimationFrame(() => box?.querySelector("button")?.focus());
      }}
    >
      <h3 className="text-body font-semibold text-ink">A new card</h3>
      <table className="w-full table-fixed text-body">
        <caption className="sr-only">
          The rate to sell a minute at, for every pack on every voice. Each box shows how it
          compares with the card in force.
        </caption>
        <thead>
          <tr className="border-b border-line text-left align-bottom text-meta text-ink-muted">
            <th scope="col" className="py-2 pr-3 font-normal max-sm:w-20">Pack</th>
            {voices.map((voice) => (
              <th key={voice.voice_tier} scope="col" className="py-2 pr-3 font-normal last:pr-0">
                {voice.tier_label}, ₹ a minute
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rungs(card).map((rung) => (
            <tr key={rung.pack_id} className="align-top">
              <th scope="row" className="py-3 pr-3 text-left font-normal">
                <span className="block font-emphasis text-ink">{formatPayableINR(rung.amount_inr)}</span>
                <span className="block text-meta text-ink-muted">{named(rung.pack_id)}</span>
              </th>
              {voices.map((voice) => {
                const key = cellKey(rung.pack_id, voice.voice_tier);
                const before = rateOf(card, rung.pack_id, voice.voice_tier);
                const typed = draft[key] ?? "";
                return (
                  <td key={voice.voice_tier} className="py-2 pr-3 last:pr-0">
                    <input
                      {...valid.field(
                        key,
                        `Enter the rate for the ${named(rung.pack_id)} pack on the ${voice.tier_label} voice.`,
                      )}
                      // Which pack and which voice: twelve boxes of one name are no use.
                      aria-label={`Rupees per minute, ${named(rung.pack_id)} pack on ${voice.tier_label}`}
                      required
                      value={typed}
                      onChange={(e) => {
                        setEdited(true);
                        setDraft((held) => ({ ...held, [key]: e.target.value }));
                      }}
                      inputMode="decimal"
                      className={`${FIELD} mt-0! font-mono max-sm:px-2!`}
                    />
                    {valid.error(key)}
                    {before !== null && (
                      <span className="mt-1 block text-meta">
                        <DeltaNote delta={rateDelta(before, typed)} />
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <div ref={dayBox} className="scroll-my-24">
        <DatePicker
          label="The day the new rates start"
          value={day || null}
          min={earliestDay ?? undefined}
          error={dayMissing ? "Pick the day these rates start." : null}
          onChange={(picked) => {
            setDay(picked ?? "");
            setDayMissing(false);
          }}
          hint={
            earliestDay === null
              ? "Clients get notice first, so a card cannot start today."
              : `Clients get ${days === null ? "notice" : `${days} days' notice`}, so the earliest day is ${formatISTDate(earliestDay) ?? earliestDay}. Starts at midnight, India time.`
          }
        />
      </div>

      <label className="block">
        <span className={FIELD_LABEL}>Why are these rates changing?</span>
        <input
          {...valid.field("reason", "Say why the rates are changing.")}
          required
          minLength={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={FIELD}
        />
        {valid.error("reason")}
        <span className={FIELD_HINT}>Saved on the card for later readers.</span>
      </label>

      <NoticeBox
        tone="warn"
        title={
          recipients === null
            ? "We do not know how many clients would be emailed"
            : `${recipients} client${recipients === 1 ? "" : "s"} will be emailed as soon as you record this`
        }
      >
        <p className="mt-1">
          {recipients === null
            ? "The server sent no count. Every affected client is still emailed."
            : "They hear the new rates and the day they start."}{" "}
          Credit already bought is not repriced.
        </p>
      </NoticeBox>

      <TypedConfirmation
        match="exact"
        id="record-rate-card"
        phrase="RECORD"
        value={confirm}
        onChange={setConfirm}
        hint="A recorded card can't be edited, only withdrawn before its day. The email goes out at once."
      />

      <FormFoot
        problem={
          refusal ? (
            <CardRefusalNotice refusal={refusal} />
          ) : save.error ? (
            <WriteFailure error={save.error} actionLabel="Record card" />
          ) : null
        }
        note={ready ? null : "Type RECORD to go on."}
        onCancel={onCancel}
      >
        <ActionButton
          type="submit"
          disabled={!ready}
          status={feedback.status}
          pendingLabel="Recording…"
          successLabel="Recorded"
        >
          Record card
        </ActionButton>
      </FormFoot>
    </form>
  );
}

/** The refusal, in the server's sentences under this console's advice. */
function CardRefusalNotice({
  refusal,
}: {
  refusal: { code: string; title: string; advice: string; sentences: string[] };
}) {
  return (
    <div role="alert">
      <NoticeBox tone="stop" title={refusal.title}>
        <p className="mt-1">{refusal.advice}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {refusal.sentences.map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
      </NoticeBox>
    </div>
  );
}

/**
 * How far one rate moved, in rupees and as a percentage — or nothing at all.
 *
 * NOTHING, deliberately, while a box is empty or half-typed: "unchanged" and "we cannot
 * tell yet" are different statements, and the first would be a claim about a value nobody
 * has finished typing. The arrow is decoration beside the words and is hidden from
 * assistive technology, which reads "up 10.00%" rather than a glyph.
 */
function DeltaNote({ delta }: { delta: RateDelta | null }) {
  if (delta === null) return null;
  if (delta.direction === "same") return <span className="text-ink-muted">unchanged</span>;
  const up = delta.direction === "up";
  return (
    <span className={up ? "text-warn" : "text-ink-muted"}>
      <span aria-hidden>{up ? "↑" : "↓"}</span> {up ? "up" : "down"}{" "}
      {rate(delta.amount)}
      {delta.percent === null ? "" : ` (${delta.percent}%)`}
    </span>
  );
}
