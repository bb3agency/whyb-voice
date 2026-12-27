"use client";

import { formatBillingMonth } from "@/lib/billingMonth";
import Link from "next/link";
import { AudioLines } from "lucide-react";

import { configHref } from "@/app/admin/ops/config/configSections";
import { FoldSection, NOT_LOADED } from "@/app/c/[slug]/campaigns/FoldSection";
import { InfoTip } from "@/components/console/infoTip";
import { RowBody } from "@/components/console/rowValue";
import {
  ProblemNotice,
  Skeleton,
  formatCount,
  formatCountOf,
  formatINRExact,
  formatRupeeRateExact,
} from "@/components/ui";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { Why } from "@/components/why";
import { formatDay } from "@/lib/api/replyTimes";
import {
  useTtsSpeakingRate,
  type FleetSpend,
  type KoyalUsageDay,
  type SpeakingRatePoint,
  type TtsSpeakingRate,
} from "@/lib/api/spend";

import { vendorName, type SpeakingRateByProvider, type TtsPlanSpend } from "./ttsCost";

/** Where a voice's price per 1,000 characters is typed. */
function ModelPricesLink({ children }: { children: string }) {
  return (
    <Link
      href={configHref("language-models", { panel: "model_pricing" })}
      className="font-semibold text-ink underline underline-offset-2"
    >
      {children}
    </Link>
  );
}

/**
 * THE PLATFORM'S VOICE COST MODEL — a different question from the client table above
 * ("what does a minute of speech cost us" rather than "which client is losing money"), so it
 * is a row beneath the board with its headline fact on the folded line.
 *
 * Two reads, kept apart: the vendors' monthly bills (inside the board's month, because a plan
 * fee IS a month) and the measured speaking rate (the whole transcript archive, its own read,
 * so a failed fleet walk does not hide it nor the reverse).
 */
export function VoiceCostModel({ board }: { board: FleetSpend | undefined }) {
  const query = useTtsSpeakingRate();
  const rate = query.data;
  const headline = query.error
    ? NOT_LOADED()
    : !rate
      ? <span className="text-shimmer">Reading every client&apos;s transcripts…</span>
      : rate.measured
        ? `Speaking rate measured from ${formatCountOf(rate.calls, "call")} across ${formatCountOf(rate.clients, "client")}`
        : `Speaking rate not measured yet: ${formatCount(rate.calls)} of ${formatCount(rate.minimum_calls)} calls needed`;

  return (
    <FoldSection id="voice-cost" title="Voice cost model" tone="materials" icon={AudioLines} value={headline} aside={warning(board, rate)}>
      <RowBody className="space-y-6">
        <TtsPlanSection board={board} />
        <KoyalUsageSection days={board?.koyal_usage ?? []} />
        <section className="space-y-3">
          <h3 className="text-body font-semibold text-ink">How fast agents speak</h3>
          {query.error ? (
            <ProblemNotice error={query.error} what="The speaking rate did not load." onRetry={() => void query.refetch()} />
          ) : !rate ? (
            <Skeleton rows={3} label="Reading every client's transcripts" />
          ) : (
            <SpeakingRate rate={rate} />
          )}
        </section>
      </RowBody>
    </FoldSection>
  );
}

/** The first thing inside that makes a price wrong, said on the row: folded, nobody would see it. */
function warning(board: FleetSpend | undefined, rate: TtsSpeakingRate | undefined): string | undefined {
  if (rate?.fleet?.floor_above_refusal) return "Prices may lose money";
  if (board?.tts_plan?.some((row) => !row.inr_per_1k_chars) || rate?.by_provider.some((row) => !row.price_attested || row.inr_per_1k_chars === null))
    return "A price is missing";
  const latest = (board?.koyal_usage ?? []).reduce<KoyalUsageDay | null>((last, day) => (last && last.day > day.day ? last : day), null);
  if (latest?.apart) return "Counts differ";
  return undefined;
}

/**
 * PLAN SPEND vs ATTRIBUTED. Under BYOK a Cartesia call's cost is the attested ₹ per 1,000
 * characters times the characters our transcripts say the agent spoke — ATTRIBUTED, the
 * figure the client table is built from. The vendor meanwhile bills a monthly PLAN whether
 * or not anybody speaks; it belongs to the platform, and folding it into the fleet margin
 * would add cost with no matching revenue. The gap is the SERVER's subtraction.
 */
function TtsPlanSection({ board }: { board: FleetSpend | undefined }) {
  if (board === undefined) return null;
  // An empty list and a missing field are ONE absence: the API omits a vendor's row rather
  // than sending a zero fee, and an API older than Phase D.3 sends no `tts_plan` at all.
  const rows = board.tts_plan?.length ? board.tts_plan : null;
  return (
    <section className="space-y-3">
      <h3 className="text-body font-semibold text-ink">
        Voice companies: what we paid and what calls used
      </h3>
      {rows === null ? (
        // "No plan spend was published" is not "the voices cost us nothing".
        <div>
          <p className="text-body text-ink-muted">Vendor bills not published yet.</p>
          <Why>
            <p>
              Nothing is shown rather than a zero. The client figures above are
              unaffected: they are what the calls were charged. This card is what
              we paid the vendor for the month.
            </p>
          </Why>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((row) => (
            <li key={row.provider} className="py-3 first:pt-0 last:pb-0">
              <TtsPlanRow row={row} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const KOYAL_COLUMNS: DataColumn<KoyalUsageDay>[] = [
  { id: "day", header: "Read on", cell: (day) => formatDay(day.day) },
  { id: "billed", header: "Plivo billed", align: "right", cell: (day) => <Count of={day.billed} /> },
  { id: "ours", header: "We recorded", align: "right", cell: (day) => <Count of={day.ours} /> },
  {
    id: "gap",
    header: "Gap",
    align: "right",
    cell: (day) =>
      day.gap_pct === null ? (
        <span className="text-ink-muted">
          {day.restarted ? "Plivo's count started again" : "First reading"}
        </span>
      ) : (
        <span className={`tabular-nums ${day.apart ? "font-semibold text-danger" : ""}`}>
          {day.gap_pct}%{day.apart && ", too far apart"}
        </span>
      ),
  },
];

function Count({ of }: { of: number | null }) {
  return <span className="tabular-nums">{of === null ? "—" : formatCount(of)}</span>;
}

/**
 * WHAT PLIVO COUNTED vs WHAT WE COUNTED, a day a row. Absent until a speech account is saved:
 * an empty table would read as a bill of nothing.
 */
function KoyalUsageSection({ days }: { days: KoyalUsageDay[] }) {
  if (days.length === 0) return null;
  return (
    <section className="space-y-3">
      <h3 className="text-body font-semibold text-ink">
        Koyal characters: Plivo&apos;s count and ours
      </h3>
      <DataTable
        rows={days}
        columns={KOYAL_COLUMNS}
        getRowId={(day) => day.day}
        label="Koyal characters by day"
        maxRows={7}
      />
      <Why>
        <p>
          Read once a day, early in the morning, so a row covers the 24 hours before it. The delay
          measure&apos;s own lines are in Plivo&apos;s count and not in ours. The gap that alarms is
          set in Platform configuration.
        </p>
      </Why>
    </section>
  );
}

function TtsPlanRow({ row }: { row: TtsPlanSpend }) {
  return (
    <div>
      {/* VENDOR FIRST: an operator reconciling this holds an invoice with the vendor's name
          at the top of it. */}
      <p className="text-body font-semibold text-ink">
        {vendorName(row.provider)} · {row.tier_label} · {formatBillingMonth(row.month)}
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-meta sm:grid-cols-4">
        <div>
          <dt className="text-ink-muted">Monthly plan</dt>
          <dd className="tabular-nums text-ink">{formatINRExact(row.plan_inr)}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Used by calls</dt>
          <dd className="tabular-nums text-ink">{formatINRExact(row.attributed_inr)}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Paid for, not used</dt>
          {/* The SERVER's subtraction; "—" where it sent none. */}
          <dd className="tabular-nums text-ink-muted">
            {row.unused_inr === null ? "—" : formatINRExact(row.unused_inr)}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">Characters spoken</dt>
          <dd className="tabular-nums text-ink-muted">{row.chars}</dd>
        </div>
      </dl>
      <p className="mt-2 text-meta text-ink-muted">
        {row.inr_per_1k_chars ? (
          `Counted from our own transcripts, at the confirmed ${formatRupeeRateExact(row.inr_per_1k_chars)} per 1,000 characters.`
        ) : (
          <>
            No confirmed price, so these calls count as ₹0. Confirm it under{" "}
            <ModelPricesLink>Model prices</ModelPricesLink>.
          </>
        )}
      </p>
    </div>
  );
}

/** A chars-per-minute figure as the server spelled it, trailing zeros dropped — string
 * surgery, never `Number()`, the digits are the server's. */
function trimRate(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

function RatePoint({ point }: { point: SpeakingRatePoint }) {
  return (
    <>
      <span className="font-semibold tabular-nums text-ink">
        {trimRate(point.chars_per_minute)}
      </span>{" "}
      characters a minute, {formatRupeeRateExact(point.tts_inr_per_minute)} a minute
    </>
  );
}

/**
 * THE TTS SPEAKING RATE (pilot gate 12, TRD §10.1). TRD §10.1 prices the TTS leg from an
 * ASSUMED 360–540 chars per call-minute; this is the measurement. BELOW THE THRESHOLD THERE
 * IS NO FIGURE: the server sends `measured: false` with the sample size, and a rate from
 * three calls printed as "measured" would be a hard-rule-11 failure. The assumed band is
 * printed in both states, labelled as what it is.
 */
function SpeakingRate({ rate }: { rate: TtsSpeakingRate }) {
  if (rate.measured && rate.p50 && rate.p95 && rate.pooled) {
    return (
      <div className="space-y-3 text-body text-ink-muted">
        <p>
          <span className="font-semibold text-ink">{formatCountOf(rate.calls, "call")}</span> with a transcript across{" "}
          <span className="font-semibold text-ink">{formatCountOf(rate.clients, "client")}</span>, priced at{" "}
          {formatRupeeRateExact(rate.tts_inr_per_10k_chars)} per 10,000 characters.
        </p>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3">
          <div>
            <dt className="flex items-center gap-1 text-meta">
              All calls together
              <InfoTip label="all calls together">Every character spoken, divided by every minute (the pooled rate).</InfoTip>
            </dt>
            <dd>
              <RatePoint point={rate.pooled} />
            </dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-meta">
              Middle call
              <InfoTip label="middle call">Half the calls are slower than this, half faster (p50).</InfoTip>
            </dt>
            <dd>
              <RatePoint point={rate.p50} />
            </dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-meta">
              Fastest 1 in 20
              <InfoTip label="fastest 1 in 20">One call in twenty speaks at least this fast (p95).</InfoTip>
            </dt>
            <dd>
              <RatePoint point={rate.p95} />
            </dd>
          </div>
        </dl>
        <SpeakingRateByVendor rate={rate} />
        <p>
          Replaces the assumed {trimRate(rate.assumed_low.chars_per_minute)}–
          {trimRate(rate.assumed_high.chars_per_minute)} characters a minute (
          {formatRupeeRateExact(rate.assumed_low.tts_inr_per_minute)}–
          {formatRupeeRateExact(rate.assumed_high.tts_inr_per_minute)} a minute) used in the cost model.
        </p>
        <FleetFloorLine rate={rate} />
      </div>
    );
  }
  return (
    <div className="space-y-3 text-body text-ink-muted">
      <p>
        <span className="font-semibold text-ink">Not enough calls to measure yet:</span>{" "}
        {formatCount(rate.calls)} of {formatCount(rate.minimum_calls)} needed
        {rate.clients > 0
          ? ` (across ${formatCountOf(rate.clients, "client")})`
          : ""}
        .
      </p>
      {rate.reason && <p>{rate.reason}</p>}
      {/* Whether a voice has a confirmed price is not a measurement and does not wait on one. */}
      <SpeakingRateByVendor rate={rate} />
      <p>
        Until then we assume{" "}
        {trimRate(rate.assumed_low.chars_per_minute)}–
        {trimRate(rate.assumed_high.chars_per_minute)} characters a minute (
        {formatRupeeRateExact(rate.assumed_low.tts_inr_per_minute)}–
        {formatRupeeRateExact(rate.assumed_high.tts_inr_per_minute)} a minute).
      </p>
      <FleetFloorLine rate={rate} />
    </div>
  );
}

/**
 * THE FIGURE THE COST MODEL ACTUALLY DIVIDES BY, AND THE FLOOR IT PRODUCED (D-557): the
 * platform counter the post-call meter moves, the only speaking rate any rupee is struck at.
 */
function FleetFloorLine({ rate }: { rate: TtsSpeakingRate }) {
  // `?? null`: an API older than 9 Sep 2026 sends no block.
  const fleet = rate.fleet ?? null;
  if (fleet === null) return null;
  return (
    <p>
      <span className="font-semibold text-ink">What the cost model uses:</span>{" "}
      {fleet.basis}. A Clear call-minute costs{" "}
      {formatRupeeRateExact(fleet.cost_floor_inr_per_min)} at that rate; a rate card
      is refused below {formatRupeeRateExact(fleet.refusal_floor_inr_per_min)}.{" "}
      {fleet.floor_above_refusal ? (
        <span className="font-semibold text-danger">
          Measured cost is above that floor: some prices may lose money.
        </span>
      ) : null}
    </p>
  );
}

/** The same characters, priced at each vendor's attested figure — or plainly unpriced. */
function SpeakingRateByVendor({ rate }: { rate: TtsSpeakingRate }) {
  const rows = rate.by_provider;
  if (rows.length === 0) return null;
  return (
    <div className="border-t border-line pt-3">
      <p className="text-meta font-semibold text-ink">What that rate costs on each voice</p>
      <ul className="mt-1 space-y-1 text-body text-ink-muted">
        {rows.map((row) => (
          <li key={row.provider}>
            <VendorRateLine row={row} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function VendorRateLine({ row }: { row: SpeakingRateByProvider }) {
  const vendor = `${vendorName(row.provider)} (${row.tier_label})`;
  if (!row.price_attested || row.inr_per_1k_chars === null) {
    return (
      <>
        <span className="font-semibold text-ink">{vendor}</span>: no confirmed
        price, so it cannot be sold. Confirm it under <ModelPricesLink>Model prices</ModelPricesLink>.
      </>
    );
  }
  return (
    <>
      <span className="font-semibold text-ink">{vendor}</span>:{" "}
      {formatRupeeRateExact(row.inr_per_1k_chars)} per 1,000 characters
      {/* The server's own multiplication or nothing: the browser does not multiply money. */}
      {row.pooled_inr_per_minute !== null
        ? `, which is ${formatRupeeRateExact(row.pooled_inr_per_minute)} a minute for all calls together.`
        : "."}
    </>
  );
}
