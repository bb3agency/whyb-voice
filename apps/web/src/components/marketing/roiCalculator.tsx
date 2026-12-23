"use client";

/**
 * The homepage ROI calculator, driven by the buyer. It runs TWO comparisons.
 *
 * ## Why two, and why the second one exists
 *
 * The original — WHYB Voice taking the SAME calls a telecaller would — is honest for a
 * receptionist workload and is still the default, because the default call length here is
 * two minutes and a two-minute call is an enquiry being written down. Run at six minutes
 * it compares two things that were never alternatives: a six-minute call is a sales
 * conversation, and nobody's alternative to their closer is a cheaper closer. It lost
 * there, and it deserved to.
 *
 * The second mode is the like-for-like one at that length, and it is the split every sales
 * organisation already runs: one person qualifies, another closes. WHYB Voice holds the
 * short first call with the WHOLE list; the salespeople hold the full conversation only
 * with the qualified share, so headcount follows the qualified volume rather than the raw
 * one. `lib/roi.ts::computeTwoStage` prices it, and the rupee delta is the smaller half of
 * the answer — the argument is where the team's hours go. `docs/POSITIONING-QUALIFICATION-
 * LAYER.md` records the positioning, the vocabulary and, at length, the conversion
 * statistics that were REFUSED for want of a primary source (hard rule 11).
 *
 * ## Why a price appears here at all, on a page whose rule is "no prices"
 *
 * The landing page deliberately publishes no plan price (see `app/page.tsx` — D-11's
 * managed pricing is per-client and unquotable). This section is the one exception, and
 * it earns it by being a TOOL rather than a tag: it shows WHYB Voice's published self-serve
 * rate (`self_serve_inr_per_min`, read live — see below) as the input to a comparison the
 * prospect runs themselves, with every assumption on both sides exposed and adjustable. A
 * number a buyer can change and check is not the "quote nobody can honour" the page bans;
 * a fixed "₹X/month" would be. `publicLanding.test.tsx` scopes its price/percent bans to
 * exclude this section for exactly that reason, and keeps them in force everywhere else.
 *
 * ## Honesty is the whole design
 *
 * The telecaller side is built to be believed, not to win: the defaults are relayed
 * industry benchmarks (cited in `lib/roi.ts` and in the "How we calculate this"
 * disclosure), labelled illustrative, and every one is a slider the buyer can move. If the
 * running costs come out close at low volume, the delta line SAYS they are close and
 * hands the argument to the row of things a headcount cannot do — it never fakes a gap.
 * The two-stage mode is held to the same rule from the same three branches: set the
 * qualified share to everyone and it prints that the funnel costs MORE, in those words.
 * All money is integer paise (`lib/roi.ts`), formatted from digits, never floated.
 *
 * No borrowed statistic appears anywhere on this surface. Every conversion figure this
 * play is usually sold with traces to a source this sandbox could not read, so the whole
 * argument is arithmetic the buyer drives — which they cannot dispute, because the inputs
 * are theirs.
 *
 * ## Where the price comes from, and which price it DEFAULTS to
 *
 * This component fetches nothing itself. The page that renders it (`/` and `/roi`, both
 * server components) reads `GET /v1/public/rate-card` at request time through
 * `lib/api/rateCard.ts` and hands the card in as a prop. Nothing here is typed (D-545). A
 * minute costs the same with every pack (D-1182), so there is no pack to choose.
 *
 * ## The VOICE is an input (D-547)
 *
 * Which voice an agent speaks with is chosen per agent, and the two are priced apart, so
 * "what does WHYB Voice cost" has two answers and the tool has to ask. It opens on the voice an
 * agent can be put on (`headlineVoice`).
 *
 * **Neither voice is named here.** A client buys a named voice quality; which vendor speaks
 * it is our business and must be able to change without a client-visible rename (founder,
 * 7 Sep 2026). The names live once in `apps/api/billing/rates.py::VOICE_TIER_LABELS` and
 * arrive on the card, so this component reads `tierLabel(card, voice)` and never a string
 * of its own — the same provenance rule the ₹ figures obey.
 *
 * **When the card cannot be loaded the comparison does not run.** `rateCard` is `null`,
 * the section says so in words, and no figure is shown — never a stale or typed rate,
 * because a wrong price on a public page is the one claim hard rule 11 is about.
 */

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { Bot, ChevronDown, Filter, Handshake, TrendingDown, UserRound } from "lucide-react";

import { FOLD_MARK, FOLD_SUMMARY } from "@/components/marketing/fold";
import { SliderTrack } from "@/components/arc/slider";
import { formatINRExact } from "@/lib/numberDisplay";
import { asciiDigits } from "@/lib/phoneNumber";
import { wholeRupees } from "@/lib/workedMonth";
import {
  headlineVoice,
  minuteRate,
  ratePaisePerMin,
  rateToTenThousandths,
  tierLabel,
  voiceNotOffered,
  voiceNotOfferedNotice,
  VOICE_TIERS,
  type PublicRateCard,
  type VoiceTier,
} from "@/lib/api/rateCard";
import {
  COVERAGE,
  computeRoi,
  computeTwoStage,
  formatPaiseINR,
  LEAD_VALUE,
  TELECALLER,
  TWO_STAGE,
  USAGE,
  type Benchmark,
} from "@/lib/roi";

/** Digits grouped the Indian way, with the decimals the step needs. */
function shownNumber(value: number, step: number): string {
  return value.toLocaleString("en-IN", { maximumFractionDigits: Number.isInteger(step) ? 0 : 1 });
}

/**
 * A number box and a slider bound to one value, both labelled.
 *
 * The box is text with the `spinbutton` role rather than `type="number"`, which cannot show
 * "32,000". What is typed reaches the comparison as it is typed; an empty box leaves the
 * figures as they were, and a number past either end is held there and says so.
 */
function Control({
  label,
  bounds,
  value,
  onChange,
  unit,
  hint,
}: {
  label: string;
  bounds: Benchmark;
  value: number;
  onChange: (next: number) => void;
  /** A short suffix beside the number box, e.g. "calls" or "min". */
  unit?: string;
  hint?: string;
}) {
  const id = useId();
  // What is in the box while somebody types; `null` shows the value itself.
  const [draft, setDraft] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { min, max, step } = bounds;

  /** The number as this box will show it, so the sums are never of a figure nobody can see. */
  const parse = (raw: string): number | null => {
    const digits = raw.replace(/\p{Nd}/gu, asciiDigits).replace(/[,\s₹]/g, "");
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(digits)) return null;
    return Number(Number(digits).toFixed(Number.isInteger(step) ? 0 : 1));
  };
  const most = `The most this box takes is ${shownNumber(max, step)}.`;
  const type = (raw: string) => {
    setDraft(raw);
    const typed = parse(raw);
    // Under the least it may only be half typed ("2" on the way to "25,000"), so that is
    // settled when the person leaves the box.
    if (typed === null || typed < min) return setNote(null);
    setNote(typed > max ? most : null);
    onChange(Math.min(max, typed));
  };
  const leave = () => {
    const typed = draft === null ? null : parse(draft);
    if (typed === null && draft?.trim()) setNote("Use numbers only.");
    if (typed !== null && typed < min) {
      setNote(`The least this box takes is ${shownNumber(min, step)}.`);
      onChange(min);
    }
    setDraft(null);
  };
  const move = (next: number) => {
    setDraft(null);
    setNote(null);
    onChange(Math.min(max, Math.max(min, next)));
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-1.5">
        <label htmlFor={id} className="text-base font-emphasis text-ink">
          {label}
        </label>
        <div className="flex shrink-0 items-center gap-1.5">
          <input
            id={id}
            type="text"
            inputMode={Number.isInteger(step) ? "numeric" : "decimal"}
            autoComplete="off"
            role="spinbutton"
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={value}
            aria-valuetext={unit ? `${shownNumber(value, step)} ${unit}` : shownNumber(value, step)}
            aria-describedby={note ? `${id}-note` : undefined}
            value={draft ?? shownNumber(value, step)}
            onChange={(e) => type(e.target.value)}
            onBlur={leave}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              move(value + (e.key === "ArrowUp" ? step : -step));
            }}
            className="w-28 rounded-md border border-line bg-app px-3 py-2 text-right text-base font-semibold tabular-nums text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11"
          />
          {unit && <span className="w-12 text-sm text-ink-muted">{unit}</span>}
        </div>
      </div>
      <p id={`${id}-note`} role="status" className="mt-1 text-sm text-ink empty:hidden sm:text-right">
        {note}
      </p>
      {/* The exact path to the same value is the labelled number box above. */}
      <SliderTrack
        min={min}
        max={max}
        step={step}
        value={value}
        onValueChange={move}
        aria-label={label}
        aria-valuetext={unit ? `${shownNumber(value, step)} ${unit}` : shownNumber(value, step)}
        className="mt-3 touch:mt-0 print:hidden"
      />
      {/* The touch slider is 44px tall around the same thin line, so the words close up to it. */}
      {hint && <p className="mt-2 text-sm text-ink-muted touch:-mt-1.5">{hint}</p>}
    </div>
  );
}

/**
 * A small group of named choices, as cards. Buttons in a `radiogroup` rather than native
 * radios because each option carries a heading and a caption, and there are exactly two
 * such groups on this surface (which comparison to run, and how many hours to cover) — a
 * second hand-rolled copy is where the keyboard semantics of one of them would drift.
 */
function RadioCards<T extends string | number>({
  legend,
  options,
  value,
  onChange,
  columns,
}: {
  legend: string;
  options: readonly { id: T; label: string; caption: string; chip?: string }[];
  value: T;
  onChange: (next: T) => void;
  columns: 2 | 3;
}) {
  return (
    <fieldset className="border-0 p-0">
      <legend className="text-base font-emphasis text-ink">{legend}</legend>
      <div
        role="radiogroup"
        aria-label={legend}
        className={
          // THREE COLUMNS ONLY WHERE THREE COLUMNS FIT. Unprefixed `grid-cols-3` gave each
          // option about 75px inside this panel on a 360px phone, and the options are
          // "Business hours" / "Into the evening" / "Around the clock" with a caption under
          // each — every one of them broke to three or four lines, at three different
          // heights. Stacked below `sm` they are three full-width rows, which is also the
          // shape the two-option group above already uses.
          "mt-3 grid gap-2 " +
          (columns === 3
            ? "grid-cols-1 sm:grid-cols-3"
            : "grid-cols-1 sm:grid-cols-2")
        }
      >
        {options.map((option) => {
          const selected = option.id === value;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(option.id)}
              className={
                (columns === 2 ? "sm:last:odd:col-span-2 " : "") +
                "flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors duration-(--duration-fast) ease-out touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong " +
                (selected
                  ? "border-brand-strong bg-brand-soft/60 text-ink dark:bg-brand-strong/15 forced-colors:border-4"
                  : "border-line bg-app text-ink-muted hover:border-brand/50")
              }
            >
              <span className="block text-base font-semibold text-ink">
                {option.label}
              </span>
              {option.chip ? (
                <span className="mt-1.5 rounded-md bg-surface-muted px-2 py-0.5 text-xs font-semibold text-ink-muted ring-1 ring-line">
                  {option.chip}
                </span>
              ) : null}
              <span className="mt-1 block text-sm text-ink-muted">
                {option.caption}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** One line in the telecaller cost breakdown. */
function CostLine({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={
        "flex items-baseline justify-between gap-4 " +
        (strong ? "border-t border-line pt-3 text-ink" : "text-ink-muted")
      }
    >
      <span className={strong ? "text-base font-semibold" : "text-base"}>
        {label}
      </span>
      <span
        className={
          "tabular-nums " +
          (strong
            ? "text-lg font-bold text-ink"
            : "text-base font-emphasis text-ink")
        }
      >
        {value}
      </span>
    </div>
  );
}

/**
 * What a month costs beside its minutes, in the card's own figures: the comparison is of
 * minutes, and a buyer who budgets from it has to know what comes on top.
 */
function monthlyExtras(card: PublicRateCard): string {
  const number =
    card.number_inr_per_month == null
      ? "each phone number’s monthly fee, shown before you buy it"
      : `${wholeRupees(card.number_inr_per_month)} a month for each phone number`;
  return card.platform_fee_inr_per_month == null
    ? number
    : `${number}, and the ${wholeRupees(card.platform_fee_inr_per_month)} monthly platform fee`;
}

/**
 * The two comparisons this tool can run, and why there are two rather than one.
 *
 * `answers` is the original showdown: WHYB Voice takes the same calls a telecaller would.
 * It is the right comparison for a receptionist workload and it is the default, because
 * the default call length here is two minutes and a two-minute call is not a sale.
 *
 * `qualifies` is the comparison that is honest once the call gets long. A six-minute call
 * is a sales conversation; the alternative to a closer is not a cheaper closer, it is
 * having the closer talk only to people worth talking to. So the second mode compares a
 * team that calls the whole list against a team that calls the qualified share of it,
 * with WHYB Voice holding the first, short call with everyone.
 *
 * Two modes rather than one merged screen because they answer different questions and a
 * merged one would have to average them into a number that is true of neither.
 */
const MODES: readonly {
  id: "answers" | "qualifies";
  label: string;
  caption: string;
}[] = [
  {
    id: "answers",
    label: "WHYB Voice answers the calls",
    caption: "It handles the call end to end",
  },
  {
    id: "qualifies",
    label: "WHYB Voice calls first, your team closes",
    caption: "A short first call, then a real conversation",
  },
];

type Mode = (typeof MODES)[number]["id"];

/** Whole hours, for the released-selling-time line. Minutes are already an integer. */
function hoursFromMinutes(minutes: number): number {
  return Math.round(minutes / 60);
}

/**
 * The voice picker's two options, named and priced BY THE API. The label is the card's
 * `*_tier_label` (a client never reads a vendor's name — founder, 7 Sep 2026), with what a
 * minute on it costs.
 */
function voiceOptions(
  card: PublicRateCard,
): readonly { id: VoiceTier; label: string; caption: string; chip?: string }[] {
  const [first, second] = VOICE_TIERS;
  const dearer =
    rateToTenThousandths(minuteRate(card, first)) > rateToTenThousandths(minuteRate(card, second)) ? first : second;
  return VOICE_TIERS.map((voice) => {
    return {
      id: voice,
      label: `${tierLabel(card, voice)} voice — ${formatINRExact(minuteRate(card, voice))}/min`,
      ...(voice === voiceNotOffered(card) ? { chip: "Not open yet" } : {}),
      caption:
        // No agent can start on or be moved to this rung on this deployment (the server's
        // `voice_not_offered`: a rung whose minute is not attested, D-631). The RATE is real
        // and stays on the label — it is frozen on any credit bought today — so what the
        // caption has to say is that the voice is not on offer, and the notice is the one
        // place that sentence is written.
        voice === voiceNotOffered(card)
          ? (voiceNotOfferedNotice(card) ?? "")
          : // Per-agent is the load-bearing half — it is why this calculator prices one
            // voice at a time — and the client sets it themselves: `PATCH /v1/agents/
            // {agent_id}/voice` is a client-realm door carrying `agents:write` for `owner`
            // and `staff` (D-586), with the picker at
            // `app/c/[slug]/agents/panels/delivery.tsx`.
            voice === dearer
            ? "Costs more per minute because it costs us more, and it is set per agent rather than for the whole account."
            : "Set per agent rather than for the whole account.",
    };
  });
}

export function RoiCalculator({
  rateCard,
}: {
  rateCard: PublicRateCard | null;
}) {
  if (rateCard === null) {
    // THE HONEST STATE. The marker stays so `publicLanding.test.tsx` still scopes its
    // bans the same way, and there is no rupee figure anywhere in it to scope off.
    return (
      <div
        data-roi-calculator
        role="status"
        className="mt-10 rounded-2xl border border-line bg-surface p-5 sm:mt-12 sm:p-8"
      >
        <h3 className="text-xl font-semibold text-ink sm:text-2xl">
          The comparison cannot run right now
        </h3>
        <p className="mt-3 max-w-2xl text-base text-pretty text-ink-muted">
          Our live rate card could not be loaded, so there is no honest
          per-minute figure to price WHYB Voice at — and we would rather show
          nothing than a figure that may be out of date. Reload in a moment, or{" "}
          <Link
            href="/pricing"
            className="font-emphasis text-brand-strong underline-offset-4 hover:underline dark:text-brand-bright"
          >
            read how the bill is shaped
          </Link>{" "}
          while you wait.
        </p>
      </div>
    );
  }
  return <PricedCalculator card={rateCard} />;
}

function PricedCalculator({ card }: { card: PublicRateCard }) {
  const [mode, setMode] = useState<Mode>("answers");
  // OPENS ON THE VOICE AN AGENT CAN ACTUALLY BE PUT ON, as the server says per deployment
  // (`headlineVoice`, from `voice_not_offered`). Which rung is held back is whichever has
  // no attested minute (D-629), so a hard-coded default could open on the wrong one, and
  // price the comparison at a rate the buyer cannot run at. The held-back voice keeps its
  // rate, its radio and the notice saying why it cannot be chosen.
  const [voice, setVoice] = useState<VoiceTier>(() => headlineVoice(card));
  // The voice the working below explains, and the other one beside it.
  const openedVoice = headlineVoice(card);
  const otherVoice: VoiceTier = openedVoice === "studio" ? "clear" : "studio";
  const selectedRate = minuteRate(card, voice);
  const whybPaisePerMin = ratePaisePerMin(selectedRate);
  const [callsPerDay, setCallsPerDay] = useState(USAGE.callsPerDay.default);
  const [avgMinutes, setAvgMinutes] = useState(USAGE.avgMinutes.default);
  const [workingDays, setWorkingDays] = useState(USAGE.workingDays.default);
  // Default to business hours — one shift — so the everyday comparison never overstates the
  // human side. The advantage widens only when the buyer says they need the line answered
  // beyond a single shift, which is the honest place for "always on" to show up in rupees.
  const [coverageHours, setCoverageHours] = useState(COVERAGE[0].hours);

  const [callsPerAgentPerDay, setCallsPerAgent] = useState(
    TELECALLER.callsPerAgentPerDay.default,
  );
  const [talkHoursPerDay, setTalkHours] = useState(
    TELECALLER.talkHoursPerDay.default,
  );
  const [basePerAgentInr, setBase] = useState(
    TELECALLER.basePerAgentInr.default,
  );
  const [loadedPerAgentInr, setLoaded] = useState(
    TELECALLER.loadedPerAgentInr.default,
  );

  const [qualifiedPct, setQualifiedPct] = useState(
    TWO_STAGE.qualifiedPct.default,
  );
  const [qualifyMinutes, setQualifyMinutes] = useState(
    TWO_STAGE.qualifyMinutes.default,
  );

  const [leadOpen, setLeadOpen] = useState(false);
  const [convertedLeadInr, setLeadInr] = useState(
    LEAD_VALUE.convertedLeadInr.default,
  );
  const [conversionPct, setConversion] = useState(
    LEAD_VALUE.conversionPct.default,
  );

  const result = useMemo(
    () =>
      computeRoi({
        callsPerDay,
        avgMinutes,
        workingDays,
        coverageHours,
        whybPaisePerMin,
        callsPerAgentPerDay,
        talkHoursPerDay,
        basePerAgentInr,
        loadedPerAgentInr,
        leadValue: { enabled: leadOpen, convertedLeadInr, conversionPct },
      }),
    [
      callsPerDay,
      avgMinutes,
      workingDays,
      coverageHours,
      whybPaisePerMin,
      callsPerAgentPerDay,
      talkHoursPerDay,
      basePerAgentInr,
      loadedPerAgentInr,
      leadOpen,
      convertedLeadInr,
      conversionPct,
    ],
  );

  // The two-stage funnel, computed from the same inputs. Always computed, not gated on the
  // mode: it is one pure call over numbers already in state, and a `useMemo` that changed
  // shape with the mode would recompute on every toggle for no gain.
  const twoStage = useMemo(
    () =>
      computeTwoStage({
        callsPerDay,
        avgMinutes,
        workingDays,
        coverageHours,
        whybPaisePerMin,
        callsPerAgentPerDay,
        talkHoursPerDay,
        basePerAgentInr,
        loadedPerAgentInr,
        qualifiedPct,
        qualifyMinutes,
      }),
    [
      callsPerDay,
      avgMinutes,
      workingDays,
      coverageHours,
      whybPaisePerMin,
      callsPerAgentPerDay,
      talkHoursPerDay,
      basePerAgentInr,
      loadedPerAgentInr,
      qualifiedPct,
      qualifyMinutes,
    ],
  );

  const twoStageMode = mode === "qualifies";

  // The verdict is computed off whichever comparison is on screen, so the honest-close and
  // honest-loss branches below are the same three branches in both modes rather than two
  // sets of rules that could disagree about what "close" means.
  const baseline = twoStageMode
    ? twoStage.allHuman.humanTotalPaise
    : result.humanTotalPaise;
  const delta = twoStageMode ? twoStage.deltaPaise : result.deltaPaise;
  const cheaper = delta > 0;
  const close = baseline > 0 && Math.abs(delta) * 10 < baseline; // within ~10%

  const monthlyCalls = result.callsPerMonth.toLocaleString("en-IN");
  const coverage =
    COVERAGE.find((c) => c.hours === coverageHours) ?? COVERAGE[0];
  const singleShift = result.shifts <= 1;

  // The nudge that fixes the thing this whole mode exists for: at four minutes and up the
  // call is a conversation, not an enquiry being written down, and comparing it head-to-head
  // with a per-minute agent compares two things that were never alternatives. Shown only
  // while the buyer is in the head-to-head mode, so it points at the switch rather than
  // arguing with them.
  const longCall =
    !twoStageMode && avgMinutes >= 4 && result.humanTotalPaise > 0;

  return (
    // `data-roi-calculator`: the marker `publicLanding.test.tsx` uses to scope its
    // price/percent bans off this deliberately-priced section while keeping them in force
    // over the rest of the page.
    <div
      data-roi-calculator
      className="mt-12 grid gap-8 sm:mt-16 lg:grid-cols-[1fr_1.15fr] lg:gap-12 print:block print:space-y-6"
    >
      {/* --- Inputs -------------------------------------------------------------- */}
      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-8 lg:self-start print:break-inside-avoid">
        <h3 className="text-xl font-semibold text-ink sm:text-2xl">
          Your numbers
        </h3>
        <div className="mt-6">
          {/* Which comparison to run. First, because it changes what every number below
              means: in the second mode the call length is your salesperson's conversation,
              not the agent's. */}
          <RadioCards
            legend="What you want WHYB Voice to do"
            options={MODES}
            value={mode}
            onChange={setMode}
            columns={2}
          />
        </div>

        {/* The line of totals at the foot travels inside this box, so it never lies over the
            choice above it. */}
        <div className="mt-6">
          <div className="space-y-6">
            <Control
              label="Calls a day"
              bounds={USAGE.callsPerDay}
              value={callsPerDay}
              onChange={setCallsPerDay}
              unit="calls"
            />
            <Control
              label={
                twoStageMode
                  ? "How long a real sales conversation runs"
                  : "Average call length"
              }
              bounds={USAGE.avgMinutes}
              value={avgMinutes}
              onChange={setAvgMinutes}
              unit="min"
              hint={
                twoStageMode
                  ? "The conversation your salesperson has with someone worth talking to — not the first call."
                  : undefined
              }
            />

            {twoStageMode && (
              <>
                <Control
                  label="Leads worth a real conversation"
                  bounds={TWO_STAGE.qualifiedPct}
                  value={qualifiedPct}
                  onChange={setQualifiedPct}
                  unit="%"
                  hint="Out of everyone on the list, the share that turns out to be interested. Only these reach a person."
                />
                <Control
                  label="WHYB Voice’s first call"
                  bounds={TWO_STAGE.qualifyMinutes}
                  value={qualifyMinutes}
                  onChange={setQualifyMinutes}
                  unit="min"
                  hint="Long enough to find out what they want and whether they are interested — the call every lead gets."
                />
              </>
            )}

            {/* THE THIRD PRIMARY INPUT, promoted out of the assumptions disclosure.
                The founder's decision of 5 Sep 2026 is that the everyday buyer answers three
                questions — how many calls, how long they run, and what a telecaller costs
                them today — and meets nothing else unless they ask for it. THE MODEL IS
                UNCHANGED: this is the same `loadedPerAgentInr` the comparison has always been
                driven by, in the same place in the same arithmetic. Only where it renders
                moved, which is the whole point of the instruction. */}
            <Control
              label="What one telecaller costs you a month"
              bounds={TELECALLER.loadedPerAgentInr}
              value={loadedPerAgentInr}
              onChange={setLoaded}
              unit="/mo"
              hint="Everything they cost you, not the figure in the job ad: base plus PF/ESI, incentives, a share of a supervisor, desk and power, and ramp-up."
            />
          </div>

          <div className="mt-8 border-t border-line pt-6">
            <label className="flex cursor-pointer items-start gap-2.5 text-base font-emphasis text-ink">
              <input
                type="checkbox"
                checked={leadOpen}
                onChange={(e) => setLeadOpen(e.target.checked)}
                className="mt-1 touch:mt-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
              />
              Also weigh the value of the leads at stake (optional)
            </label>
            {leadOpen && (
              <div className="mt-6 space-y-6">
                <Control
                  label="What a new customer is worth"
                  bounds={LEAD_VALUE.convertedLeadInr}
                  value={convertedLeadInr}
                  onChange={setLeadInr}
                  unit="₹"
                  hint="What one won customer is worth to you, on average."
                />
                <Control
                  label="Calls that become a customer"
                  bounds={LEAD_VALUE.conversionPct}
                  value={conversionPct}
                  onChange={setConversion}
                  unit="%"
                  hint="Out of every hundred answered calls."
                />
              </div>
            )}
          </div>

          <details className="group/fold mt-6 border-t border-line pt-6">
            {/* The summary carries an <h3>, matching the FAQ and the "How we calculate"
                disclosure below — every disclosure on the page shares that shape, which the
                landing tests assert across all of them. */}
            <summary className={`${FOLD_SUMMARY} flex w-full justify-between`}>
              <h3 className="text-base font-semibold text-ink sm:text-lg">
                Adjust assumptions: the voice, hours covered, working days, and the
                rest of the model
              </h3>
              <ChevronDown aria-hidden className={`${FOLD_MARK} text-ink-muted`} />
            </summary>
            <p className="mt-3 text-base text-ink-muted">
              Pre-filled with illustrative benchmarks for the role in Andhra
              Pradesh and Telangana. You don’t need to touch these — open
              them only to run the comparison on your own numbers.
            </p>
            <div className="mt-6 space-y-6">
              {/* The one assumption on the WHYB Voice side. Both labels come from the card. */}
              <RadioCards
                legend="Which voice your agents use"
                options={voiceOptions(card)}
                value={voice}
                onChange={setVoice}
                columns={2}
              />
              {/* Coverage — the honest "always on" lever, and an ASSUMPTION rather than one
                  of the three questions a buyer arrives with. A person works one shift; to
                  keep a line answered longer you staff more shifts, and that is where an
                  agent answering every hour at the same price pulls ahead. Radios, not a
                  slider: three named windows, keyboard-operable as one group. */}
              <RadioCards
                legend="Hours you need the line answered"
                options={COVERAGE.map((c) => ({
                  id: c.hours,
                  label: c.label,
                  caption: c.caption,
                }))}
                value={coverageHours}
                onChange={setCoverageHours}
                columns={3}
              />
              <Control
                label="Working days a month"
                bounds={USAGE.workingDays}
                value={workingDays}
                onChange={setWorkingDays}
                unit="days"
              />
              <Control
                label="Calls one telecaller handles a day"
                bounds={TELECALLER.callsPerAgentPerDay}
                value={callsPerAgentPerDay}
                onChange={setCallsPerAgent}
                unit="calls"
                hint="The most calls one person starts in a day: roughly 80–120 in a 5.5–6.5 hour shift. On longer calls the talk hours below are the real limit."
              />
              <Control
                label="Productive talk hours a day"
                bounds={TELECALLER.talkHoursPerDay}
                value={talkHoursPerDay}
                onChange={setTalkHours}
                unit="hrs"
                hint="Actual talk time in a shift, after dialling, ringing, no-answers and wrap-up — usually 3–5 hours. This is why longer calls mean fewer calls for each person, and more people."
              />
              <Control
                label="Advertised base pay"
                bounds={TELECALLER.basePerAgentInr}
                value={basePerAgentInr}
                onChange={setBase}
                unit="/mo"
                hint="The figure a job ad shows — around ₹18k–₹25k for the role. It is counted inside the monthly cost above, never on top of it."
              />
            </div>
          </details>

          {/* Below `lg` the results come after every input, so while the inputs are on screen
              their two totals stay in one line at its foot. Hidden from a screen reader, which
              reads the same figures in the results. */}
          <p
            aria-hidden
            className="sticky bottom-3 z-raised mt-6 flex flex-wrap items-baseline justify-between gap-x-4 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink-muted lg:hidden print:hidden"
          >
            <span>
              {twoStageMode ? "Team alone" : "Hiring"}{" "}
              <span className="font-semibold text-ink tabular-nums">{formatPaiseINR(baseline)}</span>
            </span>
            <span>
              {twoStageMode ? "With WHYB Voice" : "WHYB Voice"}{" "}
              <span className="font-semibold text-ink tabular-nums">
                {formatPaiseINR(twoStageMode ? twoStage.blendedTotalPaise : result.whybPaise)}
              </span>
            </span>
          </p>
        </div>
      </div>

      {/* --- Results ------------------------------------------------------------- */}
      {/* From `lg` the results stay beside the inputs however far those are opened: held by
          their foot, so a column taller than the window still shows its verdict. */}
      <div className="space-y-6 lg:sticky lg:bottom-6 lg:self-end">
        {twoStageMode ? (
          <>
            {/* Option A — the whole list, by people, at the full conversation length. */}
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-8 print:break-inside-avoid">
              <p className="text-base text-ink-muted">
                If your people work the whole list — all{" "}
                <span className="font-semibold text-ink tabular-nums">
                  {monthlyCalls}
                </span>{" "}
                conversations a month — you’d hire
              </p>
              <p className="mt-2 flex items-center gap-2.5 text-4xl font-bold tracking-tight text-ink sm:text-5xl">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft dark:bg-brand-strong/20 text-brand-strong dark:text-brand-bright">
                  <UserRound aria-hidden className="h-5 w-5" />
                </span>
                <span className="tabular-nums">
                  {twoStage.allHuman.headcount.toLocaleString("en-IN")}
                </span>
                <span className="text-xl font-semibold text-ink-muted sm:text-2xl">
                  {twoStage.allHuman.headcount === 1
                    ? "salesperson"
                    : "salespeople"}
                </span>
              </p>
              <p className="mt-2 text-base text-ink-muted">
                At {avgMinutes}-min conversations one person manages about{" "}
                <span className="font-semibold text-ink tabular-nums">
                  {twoStage.allHuman.effectiveCallsPerAgentPerDay}
                </span>{" "}
                a day — every one a full conversation, whether or not the person
                turns out to be interested.
              </p>
              {!singleShift && (
                <p className="mt-2 text-base text-ink-muted">
                  Answering {coverage.label.toLowerCase()} means staffing{" "}
                  <span className="font-semibold text-ink tabular-nums">
                    {twoStage.allHuman.shifts}
                  </span>{" "}
                  shifts, on both sides of this comparison — every shift needs
                  somebody on the phone. WHYB Voice’s first call costs the
                  same at every hour.
                </p>
              )}
              <div className="mt-6 space-y-3">
                <CostLine
                  label="Base pay"
                  value={formatPaiseINR(twoStage.allHuman.humanBasePaise)}
                />
                <CostLine
                  label="Incentives, PF/ESI, supervisor, desk & overhead"
                  value={formatPaiseINR(twoStage.allHuman.humanUpliftPaise)}
                />
                <CostLine
                  label="Your team on the whole list, a month"
                  value={formatPaiseINR(twoStage.allHuman.humanTotalPaise)}
                  strong
                />
              </div>
            </div>

            {/* Option B — triage by WHYB Voice, closing by people. */}
            <div className="rounded-2xl border border-brand/40 bg-brand-soft/40 p-5 sm:p-8 dark:bg-brand-strong/10 print:break-inside-avoid">
              <p className="flex items-center gap-2.5 text-base font-emphasis text-brand-strong dark:text-brand-bright">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-strong text-white">
                  <Filter aria-hidden className="h-5 w-5" />
                </span>
                WHYB Voice calls first, your team closes
              </p>
              <p className="mt-3 text-4xl font-bold tracking-tight tabular-nums text-ink sm:text-5xl">
                {formatPaiseINR(twoStage.blendedTotalPaise)}
              </p>
              <p className="mt-2 text-base text-ink-muted">
                WHYB Voice holds a {qualifyMinutes}-min first call with every one
                of the{" "}
                <span className="font-semibold text-ink tabular-nums">
                  {monthlyCalls}
                </span>
                , sorts them, and writes each one down. Your{" "}
                <span className="font-semibold text-ink tabular-nums">
                  {twoStage.humans.headcount.toLocaleString("en-IN")}
                </span>{" "}
                {twoStage.humans.headcount === 1
                  ? "salesperson"
                  : "salespeople"}{" "}
                then {twoStage.humans.headcount === 1 ? "holds" : "hold"} the{" "}
                <span className="font-semibold text-ink tabular-nums">
                  {twoStage.qualifiedCallsPerMonth.toLocaleString("en-IN")}
                </span>{" "}
                conversations that are worth having.
              </p>
              <div className="mt-6 space-y-3">
                <CostLine
                  label="WHYB Voice, first call to everyone"
                  value={formatPaiseINR(twoStage.qualificationPaise)}
                />
                <CostLine
                  label="Your team, on the interested leads only"
                  value={formatPaiseINR(twoStage.humans.humanTotalPaise)}
                />
                <CostLine
                  label="Together, a month"
                  value={formatPaiseINR(twoStage.blendedTotalPaise)}
                  strong
                />
              </div>
              <p className="mt-3 text-sm text-ink-muted">Not counted here: {monthlyExtras(card)}.</p>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-8 print:break-inside-avoid">
              <p className="text-base text-ink-muted">
                To take{" "}
                <span className="font-semibold text-ink tabular-nums">
                  {monthlyCalls}
                </span>{" "}
                calls a month you’d hire
              </p>
              <p className="mt-2 flex items-center gap-2.5 text-4xl font-bold tracking-tight text-ink sm:text-5xl">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft dark:bg-brand-strong/20 text-brand-strong dark:text-brand-bright">
                  <UserRound aria-hidden className="h-5 w-5" />
                </span>
                <span className="tabular-nums">{result.headcount.toLocaleString("en-IN")}</span>
                <span className="text-xl font-semibold text-ink-muted sm:text-2xl">
                  telecaller{result.headcount === 1 ? "" : "s"}
                </span>
              </p>
              <p className="mt-2 text-base text-ink-muted">
                At {avgMinutes}-min calls, one person handles about{" "}
                <span className="font-semibold text-ink tabular-nums">
                  {result.effectiveCallsPerAgentPerDay}
                </span>{" "}
                a day. Once calls run long, the limit is hours of talking,
                not how many calls can be started.
              </p>
              {!singleShift && (
                <p className="mt-2 text-base text-ink-muted">
                  To answer {coverage.label.toLowerCase()} you staff{" "}
                  <span className="font-semibold text-ink tabular-nums">
                    {result.shifts}
                  </span>{" "}
                  shifts — every shift needs someone on the phone even when it
                  is quiet. WHYB Voice answers all{" "}
                  {coverageHours === 24 ? "24 hours" : `${coverageHours} hours`}{" "}
                  at the very same per-minute price.
                </p>
              )}

              <div className="mt-6 space-y-3">
                <CostLine
                  label="Base pay"
                  value={formatPaiseINR(result.humanBasePaise)}
                />
                <CostLine
                  label="Incentives, PF/ESI, supervisor, desk & overhead"
                  value={formatPaiseINR(result.humanUpliftPaise)}
                />
                <CostLine
                  label="Telecallers, a month"
                  value={formatPaiseINR(result.humanTotalPaise)}
                  strong
                />
              </div>
            </div>

            <div className="rounded-2xl border border-brand/40 bg-brand-soft/40 p-5 sm:p-8 dark:bg-brand-strong/10 print:break-inside-avoid">
              <p className="flex items-center gap-2.5 text-base font-emphasis text-brand-strong dark:text-brand-bright">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-strong text-white">
                  <Bot aria-hidden className="h-5 w-5" />
                </span>
                WHYB Voice, a month
              </p>
              <p className="mt-3 text-4xl font-bold tracking-tight tabular-nums text-ink sm:text-5xl">
                {formatPaiseINR(result.whybPaise)}
              </p>
              <p className="mt-2 text-base text-ink-muted">
                You pay for minutes used, at {formatINRExact(selectedRate)}/min
                on the {tierLabel(card, voice)} voice: it rises with your calls and falls to zero on a quiet day. No
                salaries to carry between the busy months.
              </p>
              {/* `-muted`: this panel has its own brand tint, and `--text-faint` is only held
                  to 4.5:1 against `--surface` and `--app`. */}
              <p className="mt-3 text-sm text-ink-muted">
                A minute costs this with every pack. Not counted here: {monthlyExtras(card)}. See the{" "}
                <Link
                  href="/pricing#self-serve"
                  className="font-emphasis text-brand-strong underline-offset-4 hover:underline dark:text-brand-bright"
                >
                  full rate card
                </Link>
                .
              </p>
            </div>
          </>
        )}

        {/* The honest verdict line: a real gap is stated, a close one is admitted. Both
            modes run the same three branches over `delta` and `baseline`, so neither can
            grow a friendlier rule than the other. */}
        <div
          className={
            "rounded-2xl border p-5 sm:p-8 print:break-inside-avoid " +
            (cheaper && !close
              ? "border-brand/40 bg-surface"
              : "border-line bg-surface")
          }
        >
          {baseline === 0 ? (
            <p className="text-base text-ink-muted">
              Set a call volume above to compare the two.
            </p>
          ) : cheaper && !close ? (
            <p className="flex items-start gap-2.5 text-lg text-ink-muted">
              <TrendingDown
                aria-hidden
                className="mt-1 h-5 w-5 shrink-0 text-brand-strong dark:text-brand-bright"
              />
              <span>
                <span className="font-semibold text-ink">
                  About {formatPaiseINR(delta)} less a month
                </span>{" "}
                {twoStageMode
                  ? "— and your people spend that month closing rather than finding out who is interested."
                  : "with WHYB Voice — and that is only the part a spreadsheet can see."}
              </span>
            </p>
          ) : cheaper ? (
            <p className="text-base text-ink-muted">
              At this volume the running costs come out close: WHYB Voice costs about{" "}
              <span className="font-semibold text-ink">
                {formatPaiseINR(delta)} less a month
              </span>
              .{" "}
              {twoStageMode
                ? "The difference that matters is below — the same team, spending its hours on people who are actually interested."
                : "The difference that matters is not in the price: WHYB Voice answers at any hour and takes several callers at once."}
            </p>
          ) : twoStageMode ? (
            <p className="text-base text-ink-muted">
              On these numbers a first call to everyone costs{" "}
              <span className="font-semibold text-ink">
                {formatPaiseINR(-delta)}
              </span>{" "}
              more a month, not less — at this share of interested leads there is
              little for a first call to filter out, so it is mostly an extra
              call on top. Said plainly rather than hidden: if that is really
              your list, your team should keep calling it.
            </p>
          ) : (
            <p className="text-base text-ink-muted">
              {delta === 0 ? (
                "At this volume the two cost the same. "
              ) : (
                <>
                  At this volume hiring costs{" "}
                  <span className="font-semibold text-ink">{formatPaiseINR(-delta)}</span> less a
                  month.{" "}
                </>
              )}
              What a small team cannot do is answer at any hour or take several callers at
              once — so the case for WHYB Voice here is what it can do, not the price.
            </p>
          )}

          {/* The capacity line, which is the actual argument. Rupees are the smaller half:
              what moves is where your salespeople's hours go. Pure arithmetic off the
              buyer's own inputs — no borrowed conversion statistic, because none of the
              ones in circulation could be verified to a primary source. */}
          {twoStageMode && baseline > 0 && twoStage.triagedAwayPerMonth > 0 && (
            <p className="mt-4 flex items-start gap-2.5 border-t border-line pt-4 text-base text-ink-muted">
              <Handshake
                aria-hidden
                className="mt-0.5 h-5 w-5 shrink-0 text-brand-strong dark:text-brand-bright"
              />
              <span>
                <span className="font-semibold text-ink tabular-nums">
                  {twoStage.triagedAwayPerMonth.toLocaleString("en-IN")}
                </span>{" "}
                of those calls never reach a person — about{" "}
                <span className="font-semibold text-ink tabular-nums">
                  {hoursFromMinutes(
                    twoStage.humanMinutesReleased,
                  ).toLocaleString("en-IN")}
                </span>{" "}
                hours a month your team is not spending on someone who was never
                going to buy. Each of them still lands as a filled-in row you
                can read.
              </span>
            </p>
          )}

          {/* The nudge out of a comparison that stopped being like-for-like. See `longCall`. */}
          {longCall && (
            <p className="mt-4 border-t border-line pt-4 text-base text-ink-muted">
              A {avgMinutes}-minute call is a{" "}
              <span className="font-emphasis text-ink">sales conversation</span>,
              not an enquiry being written down — and the answer to an expensive
              conversation is not a cheaper one, it is having fewer of them with
              the wrong people. Switch the choice above to{" "}
              <span className="font-emphasis text-ink">
                WHYB Voice calls first, your team closes
              </span>{" "}
              to compare that instead.
            </p>
          )}

          {/* The coverage reveal: when the buyer is comparing a single business-hours shift
              and the running costs are close, the honest lever is the hours themselves —
              a human team is priced per shift, WHYB Voice is not. This nudges without faking
              a gap; extend the hours above and the numbers move on their own. */}
          {!twoStageMode &&
            result.humanTotalPaise > 0 &&
            singleShift &&
            !(cheaper && !close) && (
              <p className="mt-4 border-t border-line pt-4 text-base text-ink-muted">
                This is a{" "}
                <span className="font-emphasis text-ink">business-hours</span>{" "}
                comparison — one human shift. If your line should be answered
                into the evening or overnight, set the hours under &ldquo;Adjust
                assumptions&rdquo;: a human team is paid per shift, so the cost
                climbs, while WHYB Voice answers around the clock at the same rate.
              </p>
            )}

          {leadOpen && result.pipelineValuePaise !== null && (
            <p className="mt-4 border-t border-line pt-4 text-base text-ink-muted">
              For context, at the figures you set these calls carry
              about{" "}
              <span className="font-semibold text-ink">
                {formatPaiseINR(result.pipelineValuePaise)}
              </span>{" "}
              a month in customers you could win. A line that answers at any hour
              and takes several callers at once is how more of that value is reached —
              it is not credited to either option above.
            </p>
          )}
        </div>
      </div>

      {/* --- Assumptions disclosure --------------------------------------------- */}
      <div className="lg:col-span-2">
        {/* Native <details>, matching the FAQ: keyboard-operable and announced with no
            script at all, and closed by default so it never renders as a wall of text.
            The summary carries an <h3> and the body a <p>, the shape the landing tests
            require of every disclosure on the page. */}
        <details className="group/fold rounded-2xl border border-line bg-surface p-5 sm:p-8">
          <summary className={`${FOLD_SUMMARY} flex w-full justify-between`}>
            <h3 className="text-base font-semibold text-ink sm:text-lg">
              How we calculate this, and where the numbers come from
            </h3>
            <ChevronDown aria-hidden className={`${FOLD_MARK} text-ink-muted`} />
          </summary>
          <div className="mt-5 space-y-3.5 text-base text-ink-muted">
            <p>
              These figures are{" "}
              <span className="font-semibold text-ink">
                illustrative and fully adjustable
              </span>{" "}
              — the starting figures are general industry figures for the
              telecalling job, not measurements we have taken or promises we make. Move any
              slider to your own numbers and everything recalculates.
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <span className="font-emphasis text-ink">WHYB Voice</span> = calls a
                day × average length × {formatINRExact(selectedRate)}/min ×
                working days.{" "}
                {/* The bullet leads with the voice this opened on, then the other with why
                    it is not selectable: leading with a rate the sum above did not use would
                    explain it wrongly. */}
                {formatINRExact(minuteRate(card, openedVoice))}/min is what a minute on the{" "}
                {tierLabel(card, openedVoice)} voice costs with every pack, read from our own
                rate card when this page loaded. The {tierLabel(card, otherVoice)} voice is{" "}
                {formatINRExact(minuteRate(card, otherVoice))}/min on the same card and{" "}
                {voiceNotOffered(card) === otherVoice ? (
                  <>
                    cannot be chosen at the moment, for the reason printed beside it above,
                    which is why the comparison opens on the {tierLabel(card, openedVoice)}{" "}
                    voice.
                  </>
                ) : (
                  "can be picked above."
                )}
              </li>
              <li>
                <span className="font-emphasis text-ink">Telecallers needed</span>{" "}
                = calls a day ÷ calls one person handles a day, rounded up. The
                ~100/day default assumes 80–120 calls started in a 5.5–6.5 hour
                productive shift.
              </li>
              <li>
                <span className="font-emphasis text-ink">Hours covered</span>: a
                person works one ~9-hour shift, so answering into the evening
                (≈15h) or around the clock (24h) means staffing two or three
                shifts — and every staffed shift needs at least one person on
                the phone, even a quiet night one. We spread your call volume
                evenly across the shifts you choose, which is the assumption
                kindest to the human side. WHYB Voice answers at every hour for
                the same per-minute rate, so widening the hours never changes
                its figure.
              </li>
              <li>
                <span className="font-emphasis text-ink">
                  WHYB Voice calls first, your team closes
                </span>
                : the other comparison. One side is your people working the
                whole list, every lead at the full conversation length. The
                other is WHYB Voice holding a short first call with everyone, and
                your people holding the full conversation only with the share
                that came back interested — so how many people you need follows the interested
                leads, not the whole list. The two figures you set for it — how much
                of your list is worth a real conversation, and how long the
                first call runs — are assumptions about your list, not
                benchmarks. Nobody can tell you those from outside, which is
                exactly why they are sliders. Set that share to
                everyone and the arithmetic turns against us; the verdict says
                so.
              </li>
              <li>
                <span className="font-emphasis text-ink">Loaded vs. base</span>:
                the advertised base (~₹21,240) is what an ad shows; the loaded
                figure (~₹32,000 default) adds PF/ESI, on-target incentives
                (often 30–80% of base), a share of a supervisor,
                desk/power/phone/software, and ramp-up. The whole point is that
                the base hides the real cost.
              </li>
              <li>
                <span className="font-emphasis text-ink">
                  What this deliberately leaves out
                </span>
                : turnover and the cost of replacing someone. Both are real, and
                neither is what a business owner here is weighing while deciding
                — so counting them would be arguing a case you are not making.
                Leaving them out makes the human side of this comparison
                smaller, not larger.
              </li>
            </ul>
            <p>
              All amounts are computed in whole paise and rounded once, so the
              rupee figures add up exactly. This is a planning estimate, not a
              quote — your actual WHYB Voice cost is your minutes used at the rate
              above, and {monthlyExtras(card)}.
            </p>
          </div>
        </details>
      </div>
    </div>
  );
}
