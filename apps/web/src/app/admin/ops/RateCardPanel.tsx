"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode, type RefObject } from "react";

import { RUPEES_PER_MIN } from "@/app/admin/ops/EngineMinutePricePanel";
import { FormFoot } from "@/app/admin/ops/FormFoot";
import { configHref } from "@/app/admin/ops/config/configSections";
import { LockedReason, fxSourceCopy } from "@/app/admin/ops/opsLanguage";
import { useInlineForm } from "@/app/admin/ops/useInlineForm";
import { useLanded } from "@/app/admin/useLanded";
import { WriteFailure } from "@/app/admin/writeFailure";
import { StatusPill, sentenceCase } from "@/components/admin/kit";
import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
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
  ScrollRegion,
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
  useCancelRateCard,
  useOpsRateCard,
  useRecordRateCard,
  type CartesiaVolume,
  type PendingCard,
  type RateCard,
  type RateCardCell,
  type RateDelta,
  type SpeakingRate,
} from "@/lib/api/opsRateCard";
import { VOICE_TIERS, unpricedTier, type VoiceTier } from "@/lib/api/rateCard";
import { lookup } from "@/lib/lookup";
import {
  formatINRExact,
  formatPayableINR,
  formatRupeeRateExact,
  roundDecimalString,
  withoutPadding,
} from "@/lib/numberDisplay";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** A link to where something is recorded, inside a sentence. */
const PLACE = "font-semibold text-ink underline underline-offset-2";

type Access = { allowed: boolean; reason: string | null };

/** Rupees a minute as the server sent them, without its column's padding: "4.5000" is ₹4.50. */
function rate(value: string): string {
  const figure = withoutPadding(value);
  return figure.includes(".") ? formatRupeeRateExact(figure) : formatINRExact(figure);
}

/** The packs and the voice vendor's plans are served as code names ("starter", "pro"). */
const named = (id: string): string => sentenceCase(id);

/**
 * THE RATE CARD: the price of a minute on each voice, the cards already scheduled, and the form
 * that records the next one (D-547, D-550). Every pack sells a minute at the same price (D-1182).
 *
 * A new card changes nothing already sold: the rates of bought credit were fixed when the money
 * arrived (`billing/list_rates.record_card`). The panel says so, because an operator who thinks
 * he is about to change what everyone pays will not press the button at all.
 *
 * Two facts stand beside that button and neither is worked out here: how many clients get an
 * email (`RateCardOut.notice_recipients`), and the first day the server accepts
 * (`earliest_effective_from`), so the picker's floor and the save's floor are one answer.
 *
 * A thin margin is a mark, never a refusal: Clear is under the target and above cost on purpose.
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
      description="What a minute sells for on each voice. Every pack has the same price."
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
        {!query.isLoading && (query.error || card === null) && (
          // No price is shown in place of one that was not read.
          <ProblemNotice
            error={query.error ?? new Error("The rate card did not arrive.")}
            what="The rate card did not load."
            note={
              card === null
                ? "The card in force is unaffected. No card can be recorded until this reads."
                : "The card below is the last one we read."
            }
            onRetry={() => void query.refetch()}
          />
        )}
        {card !== null && (
          <>
            {!access.allowed && (
              <LockedReason
                reason={access.reason ?? "Your admin account cannot change platform configuration."}
              />
            )}
            {form.open && (
              <RecordCardForm
                card={card}
                formRef={form.form}
                onCancel={form.cancel}
                onRecorded={() => {
                  // The new card is listed under "Scheduled changes", below the prices.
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

type Sold = {
  cell: RateCardCell;
  /** Said only where a voice has more than one price: a card dated before D-1182. */
  pack: string | null;
  id: string;
};

/** One entry for each distinct result, so a card of one price a voice is one Clear and one Studio. */
function soldAt(card: RateCard): Sold[] {
  const groups = rowGroups(card);
  return groups.flatMap((group) =>
    group.cells.map((cell) => ({
      cell,
      pack:
        groups.filter((other) => other.cells.some((held) => held.voice_tier === cell.voice_tier)).length > 1
          ? group.packs.map((pack) => `${formatPayableINR(pack.amount_inr)} (${named(pack.pack_id)})`).join(", ")
          : null,
      id: `${group.packs[0]?.pack_id ?? ""}:${cell.voice_tier}`,
    })),
  );
}

/** The packs that share one result, where the card says there are several. */
function sharedPacks(card: RateCard): string | null {
  const group = rowGroups(card).find((held) => held.packs.length > 1);
  const first = group?.packs[0];
  const last = group?.packs[group.packs.length - 1];
  if (!group || !first || !last) return null;
  return (
    `The ${group.packs.length} packs from ${formatPayableINR(first.amount_inr)} to ` +
    `${formatPayableINR(last.amount_inr)} (${group.packs.map((pack) => named(pack.pack_id)).join(", ")})`
  );
}

function RateCardTable({ card }: { card: RateCard }) {
  const sold = soldAt(card);
  const packs = sharedPacks(card);
  // Required on the wire, and an API older than this console sends neither. A cost with no
  // volume beside it is never shown: a Studio minute's cost is a function of the month's minutes.
  const volume: CartesiaVolume | null = card.cartesia_volume ?? null;
  const speakingRate: SpeakingRate | null = card.speaking_rate ?? null;
  if (volume === null) {
    return (
      <NoticeBox tone="warn" title="The Studio volume did not arrive, so no cost is shown">
        <p>
          The rates are unaffected; the server needs its latest release. A Studio minute is billed as a monthly
          plan, so its cost depends on how many minutes were spoken: without that it would be a guess.
        </p>
      </NoticeBox>
    );
  }
  const thin = sold.filter(({ cell }) => cell.below_target);
  // At this month's pace the voice's monthly plan fee counts too, so more prices can be thin.
  const thinAtVolume = sold.filter(({ cell }) => cell.below_target_at_volume || cell.below_floor_at_volume);
  const under = sold.filter(({ cell }) => cell.below_floor);
  const underAtVolume = sold.filter(({ cell }) => cell.below_floor_at_volume);
  const inputs = card.floor_inputs;
  const unrecorded = inputs?.unattested ?? [];

  return (
    <div className="space-y-4">
      <PriceTable card={card} sold={sold} volume={volume} />

      {/* Below cost the server refuses the card, so an operator learns it here and not from a
          failed save. */}
      {under.length > 0 && (
        <Finding tone="stop" title="Some prices sell a minute for less than it costs">
          The server refuses to record a card in this state. Raise{" "}
          {under.map(({ cell, pack }) => (pack ? `${cell.tier_label}, ${pack}` : cell.tier_label)).join("; ")}{" "}
          above cost to save.
        </Finding>
      )}
      {thin.length > 0 && under.length === 0 && (
        <Finding
          tone="warn"
          title={
            thinAtVolume.length > thin.length
              ? `${thinAtVolume.length} of ${sold.length} prices earn less than ` +
                `${card.target_gross_margin_pct}% at this month's pace (${thin.length} on each extra minute)`
              : `${thin.length} of ${sold.length} prices earn less than ${card.target_gross_margin_pct}%`
          }
        >
          Each still covers what each extra minute costs. Nothing is blocked.
        </Finding>
      )}
      {/* Each extra minute is covered, the month's plan fee is not yet: usually answered by more
          minutes and not by a higher price, so a warning. */}
      {underAtVolume.length > 0 && (
        <Finding
          tone="warn"
          title={
            `${underAtVolume.length} ${underAtVolume.length === 1 ? "price loses" : "prices lose"} money ` +
            "at this month's pace once the plan fee is shared out"
          }
        >
          Nothing is blocked. The table says how many Studio minutes a month cover it.
        </Finding>
      )}
      {unrecorded.length > 0 && (
        <Finding
          tone="warn"
          title={`Not recorded, so left out of every floor: ${unrecorded.map((subject) => lookup(UNATTESTED_LABELS, subject) ?? subject).join(", ")}`}
        >
          The margins read better than they are by that much. Record it under{" "}
          <Link href={configHref("voice-engine", { panel: "engine_minute_price" })} className={PLACE}>
            Per-minute rates
          </Link>
          .
        </Finding>
      )}
      {!volume.plan_bill_attested && (
        <Finding tone="warn" title="The Studio plan fee is the list price, not this month's invoice">
          Record the invoice under{" "}
          <Link href={configHref("billing", { panel: "tts_plan_fee" })} className={PLACE}>
            Voice plan fee
          </Link>
          .
        </Finding>
      )}
      {volume.fx_as_of === null && (
        <Finding
          tone="warn"
          title={`Dollars are converted at ${rate(volume.fx_usd_inr)}: ${fxSourceCopy(volume.fx_source).label}`}
        >
          Used because no published rate is current. These costs are as old as that setting.
        </Finding>
      )}

      <Disclosure variant="inline" headingLevel={3} title="How these costs are worked out">
        <div className="max-w-prose space-y-3 pb-2 text-meta text-ink-muted">
          <p>
            {card.effective_from
              ? `The card in force was dated ${formatIST(card.effective_from, { year: true })}.`
              : "No card has been dated yet."}{" "}
            Margins are the server&apos;s own, struck against the cost each minute carries.
          </p>
          {packs !== null && (
            <p>
              {packs} sell at the same prices. The payment fee is a share of the price, so a bigger
              pack earns the same margin.
            </p>
          )}
          <StudioVolume volume={volume} />
          {speakingRate !== null && <SpeakingRateNote rate={speakingRate} engine={card.engine} />}
          {inputs && (
            <p>
              Cost floors count {inputs.chars_per_call_minute} characters a call minute
              {speakingRate === null ? ` (${inputs.speaking_rate_basis})` : ""} and{" "}
              {rate(inputs.usd_inr)} to the dollar ({fxSourceCopy(inputs.usd_inr_source).label}), with
              the payment gateway&apos;s fee{" "}
              {inputs.gateway_fee_percent === null
                ? "not recorded yet."
                : `at ${inputs.gateway_fee_percent}% of the minute's price.`}
            </p>
          )}
          {card.own_model_prompt_basis && (
            <p>
              Calls answer on our own model, so every cost floor adds the model&apos;s cost per
              minute at {card.own_model_prompt_basis}.
            </p>
          )}
        </div>
      </Disclosure>
    </div>
  );
}

const UNDER = "block text-meta font-normal text-ink-muted";

/**
 * One column a voice and one line a fact: two prices of a minute side by side keep to any width,
 * where a line a voice ran past the edge of everything narrower than a desktop.
 */
function PriceTable({ card, sold, volume }: { card: RateCard; sold: Sold[]; volume: CartesiaVolume }) {
  const facts: [name: string, value: (cell: RateCardCell) => ReactNode][] = [
    ["Price a minute", (cell) => <span className="font-semibold">{rate(cell.inr_per_min)}</span>],
    ["Each extra minute costs us", (cell) => rate(cell.cost_floor_inr_per_min)],
    [
      "Average minute costs us",
      (cell) => (
        <>
          {/* Words when nothing was spoken: a zero would say this voice is free. */}
          {cell.cost_inr_per_min_at_volume === null ? (
            <span className="text-ink-muted">No minutes yet</span>
          ) : (
            <span className={cell.below_floor_at_volume ? "font-semibold text-danger" : undefined}>
              {rate(cell.cost_inr_per_min_at_volume)}
            </span>
          )}
          {cell.voice_tier === "studio" && volume.projected_call_minutes !== null && (
            <span className={UNDER}>at about {formatWholeCount(volume.projected_call_minutes)} min a month</span>
          )}
        </>
      ),
    ],
    [
      "Margin",
      // The server's percentages, never a division done here.
      (cell) => (
        <>
          {cell.gross_margin_pct === null ? "Not known" : `${cell.gross_margin_pct}%`}
          {cell.gross_margin_pct_at_volume !== null &&
            cell.gross_margin_pct_at_volume !== cell.gross_margin_pct && (
              <span className={cell.below_floor_at_volume ? "block text-meta font-semibold text-danger" : UNDER}>
                {cell.gross_margin_pct_at_volume}% after the plan fee
              </span>
            )}
        </>
      ),
    ],
    [
      "Breaks even at",
      (cell) => (
        <>
          {breakevenText(cell) || <span className="text-ink-muted">No monthly fee</span>}
          {cell.voice_tier === "studio" && cell.breakeven_call_minutes !== null && (
            <span className={UNDER}>Studio min a month</span>
          )}
        </>
      ),
    ],
    [
      "Verdict",
      (cell) => {
        const verdict = cellVerdict(cell, card.target_gross_margin_pct);
        return (
          <span title={verdict.sentence}>
            <StatusPill wrap tone={cell.below_floor ? "stop" : verdict.tone === "thin" ? "warn" : "ok"}>
              {cell.below_floor ? "Below cost" : verdict.label}
            </StatusPill>
          </span>
        );
      },
    ],
  ];
  return (
    <ScrollRegion label="The rate card, by voice">
      <table className="w-full text-body">
        <caption className="sr-only">The rate card, by voice</caption>
        <thead>
          <tr className="border-b border-line align-bottom">
            <th scope="col" className="py-2 text-left text-meta font-normal text-ink-muted">
              A minute on
            </th>
            {/* The voice as clients read it: which company speaks it is a setting, and this card
                prices the voice. */}
            {sold.map(({ cell, pack, id }) => (
              <th key={id} scope="col" className="min-w-28 py-2 pl-3 text-right font-semibold text-ink">
                {cell.tier_label}
                {pack && <span className={UNDER}>{pack}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {facts.map(([name, value]) => (
            <tr key={name} className="align-top">
              <th scope="row" className="py-2.5 text-left font-normal text-ink-muted">
                {name}
              </th>
              {sold.map(({ cell, id }) => (
                <td key={id} className="py-2.5 pl-3 text-right tabular-nums text-ink">
                  {value(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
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
        Studio&apos;s voice (Cartesia) is a monthly plan, so what a minute costs depends on how
        many Studio minutes all clients use. So far this month:{" "}
        {formatWholeCount(volume.measured_call_minutes)} Studio minutes (
        {formatWholeCount(volume.measured_characters)} characters) in{" "}
        {roundDecimalString(volume.month_days_elapsed, 2)} of {volume.month_days} days.{" "}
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
              <th scope="row" className="py-1 pr-3 text-left font-normal">{formatWholeCount(point.call_minutes)}</th>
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
        : "Clear is priced per character, so what a minute costs depends on how much the agent talks."}{" "}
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
  const starts = formatIST(pending.effective_from, { year: true });
  return (
    <>
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className="text-body font-emphasis text-ink">Starts {starts}</p>
          <ul className="mt-1 space-y-1 text-meta text-ink-muted">
            {voicesOf(pending).map((cell) => {
              const before = rateOf(inForce, cell.pack_id, cell.voice_tier);
              return (
                <li key={cell.voice_tier}>
                  {cell.tier_label}: {rate(cell.inr_per_min)} a minute{" "}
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
        <span className={FIELD_HINT}>
          Saved with the withdrawal, like &ldquo;superseded by the October card&rdquo;. The card stays in the history.
        </span>
      </label>
      <TypedConfirmation
        match="exact"
        id={`withdraw-card-${pending.effective_from}`}
        phrase="WITHDRAW"
        value={confirm}
        onChange={setConfirm}
        hint="Every client we told of it is emailed that it is called off."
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

/** One cell per voice, in the server's order: every pack sells a voice at one price (D-1182). */
function voicesOf(card: { cells: readonly RateCardCell[] }): RateCardCell[] {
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

/**
 * One price for each voice, a day, a reason and a typed word. No box per pack: every pack sells a
 * minute at the same price (D-1182).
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
  // Filled from the card in force, so changing one price never means retyping the other.
  const [filled] = useState<Record<string, string>>(() =>
    Object.fromEntries(voices.map((voice) => [voice.voice_tier, voice.inr_per_min])),
  );
  const [draft, setDraft] = useState(filled);
  const [day, setDay] = useState("");
  const [dayMissing, setDayMissing] = useState(false);
  const dayBox = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");

  const save = useRecordRateCard();
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const valid = useFormValidation();
  useUnsavedGuard(
    day !== "" ||
      reason.trim() !== "" ||
      confirm !== "" ||
      Object.keys(draft).some((voice) => draft[voice] !== filled[voice]),
  );
  const ready = confirmationMatches(confirm, "RECORD", "exact");

  const earliestDay = earliestPickableDate(card.earliest_effective_from);
  const earliest = formatISTDate(earliestDay);
  const days = noticeDays(card);
  const recipients = noticeRecipients(card);
  const refusal = cardRefusal(save.error, earliest);

  // The same day a second time is refused as "already scheduled", which sends the operator to
  // withdraw the very card that went through.
  const sent = save.variables;
  useLanded(
    save.error,
    sent !== undefined &&
      pendingCards(card).some(
        (pending) =>
          Date.parse(pending.effective_from) === Date.parse(sent.effectiveFrom) &&
          voicesOf(pending).every(
            (cell) =>
              rateDelta(cell.inr_per_min, cell.voice_tier === "studio" ? sent.studio : sent.clear)?.direction === "same",
          ),
      ),
    onRecorded,
  );

  const send = () => {
    if (!ready || save.isPending) return;
    // Null for a day that could not be read: nothing is sent for an instant nobody picked.
    const effectiveFrom = cardInstant(day);
    if (effectiveFrom === null) return;
    save.mutate(
      {
        effectiveFrom,
        reason: reason.trim(),
        clear: (draft.clear ?? "").trim(),
        studio: (draft.studio ?? "").trim(),
      },
      { onSuccess: onRecorded },
    );
  };

  return (
    <form
      ref={formRef}
      className="space-y-4 border-y border-line py-4"
      noValidate
      onSubmit={(event) => {
        let refused = true;
        valid.onSubmit(() => {
          refused = false;
          send();
        })(event);
        if (day) return;
        // The picker is a button, which the form's own check cannot see, so the day is asked for
        // here and takes focus, unless that check already put it on an empty box above.
        setDayMissing(true);
        const box = dayBox.current;
        const at = document.activeElement;
        if (refused && box && at && box.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_PRECEDING) return;
        // After the message is drawn, so it is read out with the button it belongs to.
        requestAnimationFrame(() => box?.querySelector("button")?.focus());
      }}
    >
      <h3 className="text-body font-semibold text-ink">A new card</h3>
      <div>
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
          {voices.map((voice) => {
            const typed = draft[voice.voice_tier] ?? "";
            return (
              <label key={voice.voice_tier} className="block">
                <span className={FIELD_LABEL}>{voice.tier_label}, ₹ a minute</span>
                <input
                  {...valid.field(voice.voice_tier, `Enter the price of a ${voice.tier_label} minute, in figures like 4.50.`)}
                  required
                  // The server reads "5e1" as fifty rupees, and the email to every client goes out at once.
                  pattern={RUPEES_PER_MIN}
                  value={typed}
                  onChange={(e) => setDraft((held) => ({ ...held, [voice.voice_tier]: e.target.value }))}
                  inputMode="decimal"
                  className={`${FIELD} font-mono`}
                />
                {valid.error(voice.voice_tier)}
                <span className="mt-1 block text-meta">
                  <DeltaNote delta={rateDelta(voice.inr_per_min, typed)} />
                </span>
              </label>
            );
          })}
        </div>
        <p className="mt-1 text-meta text-ink-muted">The same price applies to every pack.</p>
      </div>

      <div ref={dayBox} className="scroll-my-24">
        <DatePicker
          label="The day the new rates start (IST)"
          value={day || null}
          min={earliestDay ?? undefined}
          error={dayMissing ? "Pick the day these rates start." : null}
          onChange={(picked) => {
            setDay(picked ?? "");
            setDayMissing(false);
          }}
          hint={
            earliest === null
              ? "Clients get notice first, so a card cannot start today."
              : `Clients are given ${days === null ? "notice" : `${days} days' notice`}, so the earliest day is ${earliest}. Starts at midnight IST.`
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
        <span className={FIELD_HINT}>
          Saved on the card for later readers, like &ldquo;Cartesia raised its per-character price&rdquo;.
        </span>
      </label>

      <NoticeBox
        tone="warn"
        title={
          recipients === null
            ? "We do not know how many clients would be emailed"
            : `Up to ${recipients} client${recipients === 1 ? "" : "s"} will be emailed as soon as you record this`
        }
      >
        <p className="mt-1">
          {recipients === null
            ? "Count not sent, so no number is shown rather than a guessed one. Every affected client is still emailed."
            : "They hear the new rates and the day they start. A client on a special price that stays the same is not emailed."}{" "}
          Credit already bought is not repriced.
        </p>
      </NoticeBox>

      <TypedConfirmation
        match="exact"
        id="record-rate-card"
        phrase="RECORD"
        value={confirm}
        onChange={setConfirm}
        hint="A recorded card cannot be edited, only withdrawn before its date. The email goes out at once."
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
