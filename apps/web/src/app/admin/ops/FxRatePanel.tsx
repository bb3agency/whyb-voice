"use client";

import {
  WithheldPanel,
  forbiddenReason,
  isForbidden,
} from "@/app/admin/withheld";
import { Facts } from "@/app/admin/ops/Facts";
import { MonoValue, fxSourceCopy } from "@/app/admin/ops/opsLanguage";
import { Section } from "@/components/console/section";
import {
  NoticeBox,
  ProblemNotice,
  Skeleton,
  formatIST,
  formatISTDate,
} from "@/components/ui";
import { useFxRate, type FxRate } from "@/lib/api/opsFxRate";

/**
 * The exchange rate every dollar of vendor cost is converted at — what is in force, why,
 * and how fresh it is.
 *
 * ## Why an operator needs this screen at all
 *
 * Cartesia and Google invoice this business in dollars; every figure the platform records is
 * rupees. One multiplier stands between the two. It is pulled automatically, so the ways
 * to be wrong are a feed that stops publishing and a puller that stops running, and this
 * panel keeps them apart: "Published for" is the SOURCE's date and moves once a business
 * day; "Last checked" is the puller's own last completed tick and moves every five
 * minutes. A daily publication polled every five minutes is stored once, so the time a
 * publication was first stored is not evidence the puller is alive.
 *
 * ## This panel computes nothing
 *
 * No arithmetic, no age, no staleness verdict. `basis`, `state`, `last_checked_label` and
 * every rate are the server's, printed as they arrive (`lib/api/opsFxRate.ts` carries the
 * argument). The one thing decided here is which sentence to show, and it is decided from
 * the server's own `basis` rather than by re-testing a threshold this bundle would then
 * own a stale copy of.
 *
 * ## Which source is on each row, and why the raw string stays
 *
 * The pull walks a ladder of published sources (`apps/workers/fx_pull.LADDER`: FBIL
 * directly, then FBIL through Frankfurter, then Frankfurter's own rate). Every source it
 * fetched is stored, so "Recent publications" is a list of DIFFERENT SOURCES and not a
 * list of the same one over time. The source is printed verbatim AND glossed
 * (`fxSourceCopy`, opsLanguage §7): verbatim because it is the string stamped on every
 * `usage_events` row the rate converted (hard rule 4), glossed because the string alone
 * does not say whether the platform is billing off the Indian benchmark. A source this
 * bundle does not recognise prints raw with no gloss rather than being called something
 * wrong.
 */

const CONFIG_ROLE = "Your admin role cannot manage platform configuration.";

/**
 * One thing to say about the rate in force, chosen from the SERVER's `basis` and never worked
 * out again here. `warn` is drawn as a notice; the healthy case is one plain line.
 */
export function fxHeadline(rate: FxRate): { tone: "ok" | "warn"; title: string; body: string } {
  const day = rate.published_as_of ? ` for ${formatISTDate(rate.published_as_of)}` : "";
  switch (rate.basis) {
    case "published":
      return { tone: "ok", title: `The published rate${day}, in force now.`, body: "" };
    case "stale_published":
      return {
        tone: "warn",
        title: "The published rate is out of date",
        body: `Still using the last one${day}, over ${rate.max_age_days} days old. If the last check below is old, the rate pull is not running.`,
      };
    case "manual_override":
      return {
        tone: "warn",
        title: "Costs are converting at your manual rate",
        body: "The override is on. Switch it off in the settings of this section to use the published rate.",
      };
    case "manual_no_quote":
      return {
        tone: "warn",
        title: "No rate has been published yet",
        body: "Using your manual rate. Normal just after a deploy; if it lasts, the rate pull is not running.",
      };
  }
}

export function FxRatePanel() {
  const query = useFxRate();

  if (isForbidden(query.error)) {
    return (
      <WithheldPanel
        title="Published dollar rate"
        reason={forbiddenReason(query.error) ?? CONFIG_ROLE}
        subject="The US dollar to rupee rate vendor costs are converted at, and how fresh it is."
      />
    );
  }

  return (
    <Section
      title="Published dollar rate"
      description="The US dollar to rupee rate for vendor costs, checked every five minutes."
      info={
        <p>
          Your voice and model vendors bill in US dollars; everything you charge
          and record is in rupees. This is the rate in between. It is checked
          automatically every five minutes against a published reference rate,
          which itself changes once each business day. If no new rate has been
          published, the last published one stays in force. The manual rate
          under <MonoValue>usd_inr_rate</MonoValue> is used only before any rate
          has been published, or while you have the override switched on.
        </p>
      }
    >
      {query.data ? (
        <FxRateBody rate={query.data} />
      ) : query.error ? (
        <ProblemNotice
          error={query.error}
          what="The exchange rate did not load."
          note="Billing keeps the last rate it had."
          onRetry={() => query.refetch()}
        />
      ) : (
        <Skeleton rows={3} label="Reading the exchange rate" />
      )}
    </Section>
  );
}

/**
 * One source, in words and as the ledger holds it. The words say whether this is the Indian
 * benchmark; the string is what is matched against a `usage_events` row later. A source this
 * build does not know prints as itself.
 */
function FxSource({ source }: { source: string }) {
  const copy = fxSourceCopy(source);
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span>{copy.label}</span>
      {copy.label !== source && <MonoValue>{source}</MonoValue>}
    </span>
  );
}

function FxRateBody({ rate }: { rate: FxRate }) {
  const said = fxHeadline(rate);
  const manualInUse = rate.basis === "manual_override" || rate.basis === "manual_no_quote";
  return (
    <div className="space-y-4">
      <div>
        <p className="text-heading text-ink tabular-nums">
          1 {rate.base_currency} = <span>{rate.effective_rate}</span> {rate.quote_currency}
        </p>
        {said.tone === "ok" && <p className="mt-1 text-body text-ink-muted">{said.title}</p>}
      </div>

      {said.tone === "warn" && (
        <NoticeBox tone="warn" title={said.title}>
          <p className="mt-1">{said.body}</p>
        </NoticeBox>
      )}

      <Facts
        rows={[
          [
            "Last checked",
            rate.last_checked_at
              ? formatIST(rate.last_checked_at) + (rate.last_checked_label ? ` (${rate.last_checked_label})` : "")
              : "Not yet",
          ],
          // Only while the figure at the top is another one.
          ["Last published rate", manualInUse ? rate.published_rate : null],
          [
            "Published for",
            manualInUse && rate.published_as_of ? formatISTDate(rate.published_as_of) : null,
          ],
          ["Source", rate.published_source ? <FxSource key="source" source={rate.published_source} /> : null],
          ["Manual rate", `${rate.manual_rate} (${manualInUse ? "in use" : "not in use"})`],
        ]}
      />

      {rate.history.length > 0 && (
        <div className="space-y-2">
          <div>
            <h3 className="text-body font-semibold text-ink">Recent publications</h3>
            <p className="text-meta text-ink-muted">First seen is when the rate first reached us, not when it was last checked.</p>
          </div>
          <table className="w-full text-left text-meta text-ink">
            <caption className="sr-only">Recent publications</caption>
            <thead className="text-[0.75rem] text-ink-faint">
              <tr className="border-b border-line">
                <th scope="col" className="py-1.5 pr-3">Rate for</th>
                <th scope="col" className="py-1.5 pr-3 text-right">Rupees</th>
                <th scope="col" className="py-1.5 text-right">First seen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line align-top tabular-nums">
              {rate.history.map((row) => (
                <tr key={`${row.source}-${row.as_of}-${row.rate}`}>
                  <th scope="row" className="py-2 pr-3 text-left font-normal break-words">
                    {formatISTDate(row.as_of)}
                    <span className="block text-ink-muted">
                      <FxSource source={row.source} />
                    </span>
                  </th>
                  <td className="py-2 pr-3 text-right">{row.rate}</td>
                  <td className="py-2 text-right text-ink-muted">{formatIST(row.observed_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
