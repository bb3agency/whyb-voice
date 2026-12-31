"use client";

import Link from "next/link";

import { StatsBand, type StatItem } from "@/components/arc/stats-band";
import { UsageMeter } from "@/components/arc/usage-meter";
import { Section } from "@/components/console/section";
import { MonthField } from "@/components/monthField";
import {
  Disclosure,
  NOTICE_BAR,
  NOTICE_BASE,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatDecimal,
  formatINR,
  hasNonZeroDigit,
} from "@/components/ui";
import { isPrepaid } from "@/lib/api/billing";
import { useClientRealm } from "@/lib/api/session";
import { useUsage, type UsagePanel } from "@/lib/api/hooks";
import { formatBillingMonth } from "@/lib/billingMonth";
import { formatINRExact } from "@/lib/numberDisplay";
import type { Session } from "@/lib/api/client";

import { openFold } from "../campaigns/FoldSection";
import { NEAR, SPEND_LIMIT_ID } from "./SpendLimit";
import { SpendPanel } from "./SpendPanel";
import { Why } from "@/components/why";
import { say, sayCount, sayWith } from "@/lib/words/say";
import { voiceUsage } from "./lots";

/** Said wherever a staff session meets the owner's spending figures. */
export const OWNER_ONLY_SPENDING = () => say("Only an account owner can see spending.");


/**
 * USAGE — what this month has cost, which agent spent it, and the limit that stops it: the
 * parts of the Overview's "Where it went" row that read `GET /v1/usage` and
 * `GET /v1/billing/spend`, and the "Spending limit" row (`UsageView` puts them together).
 *
 * ## Deliberately absent: our supplier cost
 *
 * `unit_cost_paid` sits on every usage row so per-client margin is a query (D-12), and it
 * is commercially ours — the margin panel in the admin console is where it belongs, and
 * `UsagePanelOut` does not carry it here.
 *
 * ## Money
 *
 * Every money field is an exact decimal STRING and stays one all the way to the DOM.
 * `formatINR` formats the DIGITS — it never parses them — because `Number("10159.00")` is
 * how ₹10,159.00 becomes ₹10,158.999999999998 on the screen a client checks against their
 * own books. Amounts read under the client display rule (at most one decimal,
 * `lib/numberDisplay.ts`) and a price per minute to the paisa; the paisa-exact figures are on the statement, which is
 * the tax document.
 *
 * ## THE PERMISSION IS THE ROWS', NOT THE SCREEN'S
 *
 * `GET /v1/usage`, `GET /v1/billing/caps` and `GET /v1/billing/spend` all require
 * `billing:read`, which `staff` does not hold — spend is an owner's business
 * (SEC-COMP §5). The hub itself reads on `wallet:read`, which staff DO hold, so the
 * refusal is one sentence over the rows (`UsageView`): a staff member keeps the balance, the
 * runway and the reason their dialling stopped, and none of what follows is drawn for them.
 */

/** Outgoing calls have stopped at the month's limit. Nothing while they have not. */
export function CappedNotice({ session }: { session: Session }) {
  const usage = useUsage(session);
  if (!usage.data?.capped) return null;
  return (
    <div role="alert" className={`${NOTICE_BASE} ${NOTICE_BAR.warn}`}>
      {/* The cap is a safety rail the client chose; explaining it beats a silent
          stop, which reads as an outage. Inbound is unaffected — the gate is
          outbound-only — and saying so prevents a needless support call. */}
      <p className="font-semibold">{say("Outgoing calls paused. Spending limit reached.")}</p>
      <p className="text-ink-muted">{say("People calling you still get through.")}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
        <a href={`#${SPEND_LIMIT_ID}`} onClick={() => openFold(SPEND_LIMIT_ID)} className={`${SECONDARY_BUTTON} w-full justify-center sm:w-auto`}>
          {say("Raise my limit")}
        </a>
        <Why>
          <p>
            {say("This month's limit is reached. If it is your plan's limit, talk to us.")}
          </p>
        </Why>
      </div>
    </div>
  );
}

/** How near the plan's own minutes are to used up, in the meter's words, for the folded row. */
export function planMinutesState(data: UsagePanel | undefined): string | null {
  if (!data || !(data.included_minutes > 0)) return null;
  const share = Number(data.minutes_used) / data.included_minutes;
  return share > 1 ? say("Extra minutes") : share >= NEAR ? say("Plan nearly used") : null;
}

/** The month's figures, and how much of the plan's minutes they are. */
export function MonthSoFar({ session }: { session: Session }) {
  const usage = useUsage(session);
  const data = usage.data;
  return (
    <Section headingLevel={3} title={data ? say("{month} so far (IST)", { month: formatBillingMonth(data.month) }) : say("This month's usage")}>
      {usage.error && <ProblemNotice what={say("This month's usage did not load.")} error={usage.error} onRetry={() => void usage.refetch()} />}

      {/* A skeleton is not a number and a failure is not a zero: when the request has
          not landed, the row shows neither figures nor a reassuring blank. */}
      {!data ? (
        usage.error ? null : <Skeleton rows={6} label={say("Loading this month's usage")} />
      ) : (
        <div className="space-y-5">
          {data.minutes_left !== null && !isPrepaid(data.plan_tier) && (
            /* Runway framing: "about N minutes left" is what an owner plans around; a
               rupee balance makes them do the division at the counter.

               NOT FOR A PREPAID ACCOUNT, and that is a correction rather than a
               restriction. `UsagePanelOut.minutes_left` is one field with two meanings
               (`billing/service.py::usage_summary`): what is left of a monthly CAP for a
               plan that has one, and — for a prepaid wallet — `prepaid_minutes_left`,
               which divides the balance by the LIST rate. Under D-547 that second figure
               is not true of anybody: credit is spent at the rates frozen on each
               purchase and the answer differs by voice quality besides. The honest pair
               is on the calling credit card, from the lot queue; here a prepaid account gets
               nothing rather than a minute count nobody is charged at. */
            <p className="text-body text-ink-muted">
              {sayWith("About {bold} of calling left this month.", { bold: <strong className="font-semibold tabular-nums text-ink">
                {sayCount(data.minutes_left, "{n} minute", "{n} minutes", { n: formatCount(data.minutes_left) })}
              </strong> })}
            </p>
          )}

          {/* Minutes arrive as the invoice's decimal strings and are shown under the display
              rule (at most one decimal). The extra-charges figure carries its rate,
              so an owner can check how it was arrived at and what the next minute costs. */}
          <StatsBand label={say("This month so far")} items={monthTiles(data)} />

          {/* `Number()` sizes the bar only; every figure read is the server's string. The bar of
              the minutes LIMIT stands with the limit itself (`SpendLimit`). */}
          {data.included_minutes > 0 ? (
            <UsageMeter
              label={say("Minutes in your plan")}
              used={Number(data.minutes_used)}
              limit={data.included_minutes}
              usedText={say("{minutesUsed} min", { minutesUsed: formatDecimal(data.minutes_used) })}
              limitText={say("{includedMinutes} min", { includedMinutes: formatCount(data.included_minutes) })}
              overTone="warn"
              stateWords={{ near: say("Nearly used"), over: say("Extra minutes") }}
              hint={
                hasNonZeroDigit(data.overage_minutes)
                  ? say("Minutes past your plan are charged at {overageRate} each.", { overageRate: formatINRExact(data.overage_rate_inr) })
                  : undefined
              }
            />
          ) : null}
        </div>
      )}
    </Section>
  );
}

/** What the month's total is made of. */
export function MonthCharges({ session, slug }: { session: Session; slug: string }) {
  const usage = useUsage(session);
  /* THE TWO VOICE QUALITIES' SHARE OF THE MONTH, off the typed read: the six fields are
     generated and required on `UsagePanelOut`. Named by the SERVER — a client reads the
     quality's name, never the vendor's. */
  const voices = voiceUsage(usage.data);
  const data = usage.data;
  if (!data) return null;
  return (
    // The breakdown behind the figures above, closed: the closed state states the total, and
    // the rows are the working (UX-DOCTRINE §3 — a disclosure carries the fact, the click buys
    // the detail).
    <Disclosure
      variant="inline"
      headingLevel={3}
      // On credit this is the calls alone: a number's rent and extra AI help leave the same
      // credit and are not in it, so "charges" would be less than the statement says.
      title={isPrepaid(data.plan_tier) ? say("Spent on calls this month") : say("This month's charges")}
      subtitle={say("Total so far {monthCharges}", { monthCharges: formatINR(data.month_charges_inr) })}
    >
      <dl className="-mt-2 divide-y divide-line text-body">
        {/* A plan fee and extra usage exist only on an invoiced plan; a prepaid wallet
            has neither, and a ₹0 row of each read as "calls are free" (OB-4). */}
        {!isPrepaid(data.plan_tier) && (
          <>
            <Row label={say("Plan fee")} value={formatINR(data.monthly_fee_inr)} />
            {/* During a trial the overage is what the trial absorbs, not a charge:
                the statement and "Total so far" leave it out, so this does too. */}
            {!data.trial.active && (
              <Row
                label={say("Extra usage ({overageMinutes} min × {overageRate})", { overageMinutes: formatDecimal(data.overage_minutes), overageRate: formatINRExact(data.overage_rate_inr) })}
                value={formatINR(data.overage_cost_inr)}
              />
            )}
          </>
        )}
        {/* WHAT EACH VOICE QUALITY COST THIS MONTH (D-547), replacing the plan's
            "standard rate / reduced rate" pair that was NULL on every plan and
            therefore never rendered for anybody. These two are real: the minutes are
            a part of `minutes_used` and the charges are the rupees the LOT SPLITS
            took off the wallet, so this panel and the credit history cannot disagree
            about a month. NO TOTAL IS TAKEN HERE (D-458) — "Total so far" below is
            the server's own `month_charges_inr`, and adding two rupee strings in a
            browser is the arithmetic that ends with the screen and the statement a
            paisa apart.

            A QUALITY WITH NO MINUTES GETS NO ROW. The six fields are required on the
            wire now, so every month carries both qualities and a quiet one arrives as
            `"0.0000"` — and a ₹0.00 row invites a question about nothing, which is
            the rule the overage and surcharge rows above already follow. What is NOT
            done is hiding a row for want of a CHARGE: minutes a trial absorbed are
            minutes the client spoke, and they belong on the screen at ₹0.00. */}
        {voices?.map((voice) =>
          hasNonZeroDigit(voice.minutes) ? (
            <Row
              key={voice.provider}
              label={say("{label} voice ({minutes} min)", { label: voice.label, minutes: formatDecimal(voice.minutes) })}
              value={formatINR(voice.charges_inr)}
            />
          ) : null,
        )}
        {/* Charged by the step and not the minute (D-1335), so no voice above holds it. */}
        {hasNonZeroDigit(data.played_charges_inr) && (
          <Row label={say("Calls that played a message")} value={formatINR(data.played_charges_inr)} />
        )}
        {/* THE MODEL UPGRADE (D-455), on the screen because it is on the statement.
            A client whose bill grew because they moved their agents onto a dearer
            AI model has to be able to see WHICH decision did it — the line names the
            tier (never the model behind it, D-680), exactly as `build_invoice` does, and multiplies out against the
            rate beside it. Absent when the plan quotes no surcharge or nothing was
            upgraded, which is every account today: a ₹0.00 row invites a question
            about nothing, and is the same rule the overage rows follow. */}
        {!data.trial.active && hasNonZeroDigit(data.llm_surcharge_inr) && (
          <Row
            label={`AI model upgrade${
              data.llm_surcharge_tiers.length > 0
                ? `, ${data.llm_surcharge_tiers.join(", ")}`
                : ""
            }${
              /* ⚠ THIS WAS `formatINR(data.llm_surcharge_rate_inr ?? "0")`,
                 WHICH PRINTED A RATE OF ₹0.00 BESIDE A NON-ZERO CHARGE. `?? "0"` is
                 a manufactured money figure: `llm_surcharge_rate_inr` is `string |
                 null` on the wire and the null means the plan quotes NO surcharge
                 rate (`billing/service.py:2883`), not a rate of zero. Rendered
                 inside this branch — which only runs on a non-zero charge — it
                 produced the one line a client cannot reconcile: "40.00 min × ₹0.00"
                 beside a real rupee amount, on the screen they check their statement
                 against.

                 `billing/invoice.py:515` is the standard this now matches: the
                 invoice omits the multiplication unless `surcharge_rate is not
                 None`. The minutes and the amount are both still shown, so nothing
                 checkable is withheld — what is dropped is the arithmetic we cannot
                 state. */
              data.llm_surcharge_rate_inr === null
                ? ` (${formatDecimal(data.llm_surcharge_minutes)} min)`
                : ` (${formatDecimal(data.llm_surcharge_minutes)} min × ${formatINRExact(
                    data.llm_surcharge_rate_inr,
                  )})`
            }`}
            value={formatINR(data.llm_surcharge_inr)}
          />
        )}
        <Row
          label={say("Total so far")}
          /* THE SERVER'S OWN TOTAL, not a sum taken here. It carries the retainer,
             the overage and the model surcharge, and it is the same expression the
             admin margin panel books as revenue — so "what this costs me" and "what
             we earn" cannot disagree about one month. */
          value={formatINR(data.month_charges_inr)}
          emphasis
        />
      </dl>
      {/* THE CONTROL THAT CAUSED THE CHARGE, FROM THE CHARGE. An owner reading a
          line they did not expect needs the setting that produced it, not a support
          ticket — and the model choice is theirs to change (D-454). Rendered only
          when the charge exists: a pointer to a setting nobody is being charged for
          is a suggestion to spend money. */}
      {hasNonZeroDigit(data.llm_surcharge_inr) && <ModelUpgradeLink slug={slug} />}
      <p className="mt-3 text-meta text-ink-muted">
        {say("Each call shows a few minutes after it ends.")}
      </p>
    </Disclosure>
  );
}

/**
 * WHICH AGENT AND WHICH CALL. Its own month picker, because it is the only part of
 * the Overview that can look backwards — `GET /v1/usage` answers for the OPEN month
 * only, and driving both from one picker would silently show a past month's
 * breakdown under this month's totals.
 */
export function ByAgentAndCall({
  session,
  slug,
  month,
  onMonthChange,
}: {
  session: Session;
  slug: string;
  /** The IST billing month the breakdown is showing, `YYYY-MM`. */
  month: string;
  onMonthChange: (month: string) => void;
}) {
  return (
    <Disclosure
      variant="inline"
      headingLevel={3}
      title={say("By agent and by call")}
      subtitle={say("Which agent and which call cost what")}
    >
      <div className="space-y-5 pt-1">
        <MonthField month={month} onChange={onMonthChange} label={say("Billing month for the breakdown")} />
        <SpendPanel session={session} slug={slug} month={month} />
      </div>
    </Disclosure>
  );
}

/**
 * The link out to the account-wide model choice.
 *
 * Its own component so the hook that carries a "view as" session across the click is not
 * called from inside a conditional branch of the tab above.
 */
function ModelUpgradeLink({ slug }: { slug: string }) {
  const { href } = useClientRealm();
  return (
    <div className="mt-3 space-y-2">
      <p className="text-meta text-ink-muted">{say("Charged for the AI model you chose.")}</p>
      <Link href={href(`/c/${slug}/settings/models`)} className={SECONDARY_BUTTON_SM}>
        {say("Change AI model")}
      </Link>
      <Why>
        <p>
          {say("Charged per minute your agents ran on it. You can also change it per agent, in Agents.")}
        </p>
      </Why>
    </div>
  );
}

/**
 * The month's four figures. An invoiced plan counts minutes against what it includes, so it
 * shows the minutes past the plan and what they cost. A prepaid wallet has no plan to go past
 * (e2e audit OB-4: it read "Extra charges ₹0" beside a ₹4.5 minute), so it shows what the
 * month's calls have taken from the wallet — `month_charges_inr`, which holds no number rent — and,
 * during a free trial, says nothing was charged.
 */
export function monthTiles(data: UsagePanel): StatItem[] {
  const minutes: StatItem = {
    label: say("Minutes used"),
    value: formatDecimal(data.minutes_used),
    hint: data.included_minutes > 0 ? say("{includedMinutes} included", { includedMinutes: formatCount(data.included_minutes) }) : say("Pay as you go"),
  };
  const calls: StatItem = { label: say("Calls"), value: formatCount(data.calls), hint: say("Billed this month") };
  if (isPrepaid(data.plan_tier)) {
    return [
      minutes,
      calls,
      {
        label: say("Spent on calls"),
        value: formatINR(data.month_charges_inr),
        hint: data.trial.active ? say("Free trial: nothing charged") : say("Taken from your credit"),
      },
    ];
  }
  return [
    minutes,
    calls,
    {
      label: say("Extra minutes"),
      value: formatDecimal(data.overage_minutes),
      hint: hasNonZeroDigit(data.overage_minutes) ? say("Beyond your plan") : say("Within your plan"),
    },
    {
      label: say("Extra charges"),
      value: formatINR(data.overage_cost_inr),
      hint: say("{overageRate} per extra minute", { overageRate: formatINRExact(data.overage_rate_inr) }),
    },
  ];
}

function Row({ label, value, note, emphasis }: { label: string; value: string; note?: string; emphasis?: boolean }) {
  return (
    <div className="flex justify-between gap-x-4 py-3">
      <dt className="min-w-0 text-ink-muted">{label}</dt>
      <dd
        className={
          emphasis
            ? "text-right font-semibold tabular-nums text-ink"
            : "text-right tabular-nums text-ink-muted"
        }
      >
        {value}
        {note ? <span className="block text-meta">{note}</span> : null}
      </dd>
    </div>
  );
}
