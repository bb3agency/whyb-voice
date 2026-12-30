import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { LightTray } from "@/components/marketing/lightStage";
import { MockStage } from "@/components/marketing/home/mockups/stage";
import { CTA_SECONDARY, INLINE_LINK, PILL_LINK } from "@/components/marketing/classes";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { LowCreditNoticeMock, SpendingLimitMock } from "@/components/marketing/pricing/billingMockups";
import { RateCard } from "@/components/marketing/rateCard";
import { MinutesScene } from "@/components/marketing/scenes/scenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import {
  fetchPublicRateCard,
  headlineVoice,
  minuteRate,
  openVoices,
  rateToTenThousandths,
  tierLabel,
  type PublicRateCard,
  type VoiceTier,
} from "@/lib/api/rateCard";
import { stepExample, stepPhrase } from "@/lib/billingStep";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { GST_STATUS_SENTENCE } from "@/lib/gstStatus";
import { formatINRExact, formatPayableINR } from "@/lib/numberDisplay";
import { callCost } from "@/lib/sampleCall";
import { publicPageMetadata } from "@/lib/seo/metadata";
import { WORKED_MONTH_CAVEAT, WORKED_MONTH_TITLE, wholeRupees, workedMonthRows } from "@/lib/workedMonth";

/**
 * `/pricing` — one pricing model for every client (D-707), and every figure from the API.
 *
 * - **Prepaid credit** at a published card: a static six-rung credit-pack card
 *   (`apps/api/billing/credit_packs.py::PACK_CATALOGUE`), whose every rate is checked in CI
 *   against its own voice's cost floor, served at `GET /v1/public/rate-card` and fetched
 *   here at request time. **Nothing on this page is typed** — every ₹ figure below is a
 *   string that arrived in that response, and `apps/web/tests/marketingPages.test.tsx`
 *   fails the build if one is not.
 * - **An optional monthly platform fee**, the same for every client, switched on or off in
 *   the ops console. The page quotes it only from `platform_fee_inr_per_month` on the same
 *   response, and says there is none while that is null. There is no setup fee.
 * - **A lower price for a monthly amount** (D-1326), by agreement: the page names the amount we
 *   talk from, off the same response, and never a price.
 *
 * There are two prices of a minute, one for each voice an agent can speak with, and they are
 * the same with every pack (D-1182): a pack changes how many minutes there are, never what one
 * costs. Which voice prices a call is a property of the AGENT that took it. The two prices are
 * the switch above the packs; `components/marketing/rateCard.tsx` is the whole of that.
 *
 * Every other charge is a row of one folded list whose NAME carries the fact (the number's fee,
 * the platform fee, the step), so a reader who opens nothing has still met it.
 *
 * **The columns are named by the API, not here.** No client-facing surface names a vendor
 * as a product tier: the names live once in `apps/api/billing/rates.py::VOICE_TIER_LABELS`
 * and travel on the card, so a client meets one name for a voice and we can change the
 * vendor under it without a rename. Never type a tier name into this file.
 *
 * **The console mockups draw no rupee figure.** "Every ₹ on this page came from the rate
 * card" is a test, not a guideline, so the billing screens under `#controls` mask their
 * amounts and carry their sample data in minutes
 * (`components/marketing/pricing/billingMockups.tsx`). The one figure worked out here, the
 * hero's sample call, is the served rate times whole minutes, in whole paise.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/pricing",
  title: "AI calling agent price per minute — WHYB Voice",
  description:
    "What an AI calling agent costs in India: prepaid credit, a published rate per minute, a " +
    "phone number’s fee and a month worked out. Unanswered calls are free.",
});

/** The sample call in the hero. Whole minutes, so no billing step changes what it costs. */
const SAMPLE_MINUTES = 3;

/** What a campaign that plays a recorded message costs, from the card; undefined until it says so. */
function recordedMessages(card: PublicRateCard | null): string | undefined {
  const price = card?.played_message_step_inr;
  const step = card?.played_message_step_seconds;
  return price && step ? `Recorded messages: ${formatINRExact(price)} for each started ${step} seconds.` : undefined;
}

/** Everything a bill can hold beside talk time, and how the time is counted. */
function otherCharges(card: PublicRateCard | null): readonly Detail[] {
  const step = card?.billing_step_seconds ?? null;
  // D-707: the platform fee, and D-665: a number's fee, each quoted only from the live card.
  const fee = card?.platform_fee_inr_per_month ?? null;
  const numberPrice = card?.number_inr_per_month ?? null;
  const example = stepExample(step);
  const months = card?.credit_expiry_months ?? null;
  const life = months ? `${months} ${months === 1 ? "month" : "months"}` : null;
  return [
    {
      key: "number",
      name:
        numberPrice === null
          ? "Phone numbers have a monthly fee"
          : `Each phone number is ${formatPayableINR(numberPrice)} a month`,
      words: (
        <p>
          You pay this for each number you rent through us. It is shown before you buy and taken from your credit.
        </p>
      ),
    },
    {
      key: "platform-fee",
      // "None" is a figure too: only a card that was read may say it.
      name:
        card === null
          ? "The platform fee"
          : fee === null
            ? "No platform fee"
            : `The platform fee is ${formatPayableINR(fee)} a month`,
      words: (
        <div id="platform-fee" className="scroll-mt-28 space-y-3">
          {card === null ? (
            <p>
              Whether there is a monthly platform fee could not be loaded just now. If there is one, it is shown
              here, is the same for every client and is never taken from your calling credit.
            </p>
          ) : fee === null ? (
            <p>
              There is no monthly platform fee today. If we charge one later, it will be shown here and be the
              same for every client. It will be a separate payment, never taken from your calling credit.
            </p>
          ) : (
            <p>
              {formatPayableINR(fee)} a month, the same for every client. You pay it in Billing, and
              it is never taken from your calling credit. Free-trial accounts do not pay it. If it is unpaid seven
              days after it is due, outgoing calls pause until you pay, and incoming calls keep being answered.
            </p>
          )}
          <p>There is no setup fee, and no charge per seat or per agent.</p>
        </div>
      ),
    },
    {
      key: "step",
      name: `Calls are counted ${stepPhrase(step)}`,
      words: (
        <p>
          The time is rounded up{example ? `: ${example}.` : "."} A call nobody answers costs nothing.
        </p>
      ),
    },
    ...(card === null
      ? []
      : [
          {
            key: "credit",
            name: life === null ? "Credit does not expire" : `Credit lasts ${life}`,
            words: (
              <p>
                {life === null ? "" : `Credit you buy lasts ${life} from the day it is added. `}
                It is spent oldest purchase first. The rates you bought at stay with that credit until it is
                spent.
              </p>
            ),
          },
        ]),
    {
      key: "voice",
      name: "Each agent has its own voice",
      words: (
        // The client picks the voice themselves: `PATCH /v1/agents/{agent_id}/voice` (D-586).
        // Never route the buyer to a person for it.
        <p>
          A voice is set per agent, and you choose it yourself on the agent’s own screen. Changing it costs nothing
          and leaves your credit as it is. Each call is priced by the voice it used.
        </p>
      ),
    },
    {
      key: "model",
      name: "The standard AI model is included",
      words: (
        <p>
          Every agent starts on it at no extra cost. If you pick a dearer model, the difference is added to each
          minute that uses it.
        </p>
      ),
    },
    {
      key: "same-product",
      name: "Every pack gets the whole product",
      words: (
        <p>
          <Link href="/solutions" className={INLINE_LINK}>
            Every job on the Solutions page
          </Link>{" "}
          is open to every account, and the calling rules are the same for everyone.
        </p>
      ),
    },
    { key: "gst", name: "No GST is added", words: <p>{GST_STATUS_SENTENCE}</p> },
  ];
}

const CONTROLS: readonly Detail[] = [
  {
    key: "prepaid",
    name: "When credit runs out, calls stop",
    // `compliance.service.credits_exhausted` decides both directions (D-551): the dial gate
    // refuses outbound and `reconcile_inbound_answering` silences answering. The warning email
    // is `apps/workers/wallet_alerts.py`.
    words: (
      <p>
        Nothing goes out, and your agents stop answering incoming calls until you top up. We email the account
        owner before it happens.
      </p>
    ),
  },
  {
    key: "limits",
    name: "Two spending limits",
    // `plans.hard_cap_*` are ours and `client_cap_*` the client's; the stricter is derived in
    // `apps/api/billing/caps.py`.
    words: (
      <p>
        Your plan has one that your staff cannot raise. You can set another yourself, as low as zero. The stricter
        one applies: outgoing calls stop at it, and incoming calls are still answered.
      </p>
    ),
  },
  {
    key: "statement",
    name: "A statement for each month",
    // `apps/api/billing/invoice.py` derives a statement from the usage ledger at the plan in
    // effect for that period.
    words: (
      <p>
        It adds up the month’s calls at the plan you were on then, and it reads the same next year as it does today.
      </p>
    ),
  },
];

export default async function PricingPage() {
  // The one request this page makes. `fetchPublicRateCard` never throws — it logs and
  // returns null — so there is no `try` here and no figure to fall back to: a page that
  // fell back to a typed constant would look identical to a working one while quoting a
  // rate nobody set.
  const rateCard = await fetchPublicRateCard();
  // The headline quotes every voice somebody can be put on today. A held-back one is on the
  // switch below, with the server's notice saying why.
  const lead = rateCard === null ? null : headlineVoice(rateCard);
  const prices =
    rateCard === null
      ? []
      : openVoices(rateCard).map((voice) =>
          formatINRExact(minuteRate(rateCard, voice)),
        );
  const month = rateCard?.worked_month ?? null;
  return (
    <MarketingPage>
      {rateCard === null || lead === null ? (
        <PageHero
          title="Pay by the minute"
          lede="Our prices could not be loaded just now. Reload in a moment."
        />
      ) : (
        <PageHero
          title={`${prices.join(" or ")} a minute`}
          lede="Pay for talk time. Unanswered calls are free."
          light="sunrise"
          scene={
            <MinutesScene
              minutes={SAMPLE_MINUTES}
              amount={callCost(rateCard, lead, SAMPLE_MINUTES)}
              voice={tierLabel(rateCard, lead)}
            />
          }
        />
      )}

      <Chapter>
        <Band
          id="self-serve"
          title={rateCard === null ? "Our prices" : "Choose a voice"}
          // Nothing here says every client pays it: one may have agreed a lower price (D-1183).
          lede={
            rateCard === null
              ? undefined
              : "Our published price is the same with every pack. There is no minimum."
          }
        >
          {rateCard === null ? (
            <p role="status" className={`${HOME.ledeGap} max-w-xl text-pretty text-ink-muted ${HOME.bodySm}`}>
              Our price list could not be loaded, so no price is shown here.
            </p>
          ) : (
            <RateCard card={rateCard} />
          )}
        </Band>
        {rateCard?.commitment_from_inr ? (
          <Band
            id="commitment"
            title={`Spending ${formatPayableINR(rateCard.commitment_from_inr)} or more a month?`}
            lede="Commit to a monthly amount and pay less for each minute."
          >
            <a
              href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("A lower price for a monthly amount")}`}
              className={`${CTA_SECONDARY} mt-6 w-fit print:hidden`}
            >
              Talk to us
            </a>
          </Band>
        ) : null}
        <Band id="metered" title="Other charges" lede={recordedMessages(rateCard)}>
          <Details className="mt-6 max-w-4xl" items={otherCharges(rateCard)} />
        </Band>
      </Chapter>

      {/* Priced on the server from the card in force (`payment_routes.worked_month_out`): talk
          time, one phone number at its attested price and the platform fee when one is charged. */}
      {rateCard !== null && month !== null ? (
        <Chapter>
          <Band id="worked-month" title={WORKED_MONTH_TITLE} lede={`${WORKED_MONTH_CAVEAT} There is no GST on top.`}>
            <dl
              className={`${HOME.contentGap} grid grid-cols-1 border-y border-line max-lg:divide-y lg:divide-x divide-line ${
                month.voices.length > 1 ? "lg:grid-cols-2" : ""
              }`}
            >
              {workedMonthRows(
                month,
                lead,
                { clear: tierLabel(rateCard, "clear"), studio: tierLabel(rateCard, "studio") },
                "priced above",
              ).map((row) => (
                <div key={row.voice} className="py-6 lg:py-8 lg:not-first:pl-10 lg:not-last:pr-10">
                  <dt className="text-2xl leading-8 text-pretty text-ink tabular-nums">{row.headline}</dt>
                  <dd className={`mt-2 text-pretty text-ink-muted tabular-nums ${HOME.bodySm}`}>{row.breakdown}</dd>
                </div>
              ))}
            </dl>
            <Details
              className="mt-2 max-w-4xl"
              items={[
                {
                  key: "registered",
                  name: "If you are registered for GST",
                  words: <p>{month.registered_buyer_note}</p>,
                },
              ]}
            />
            <Link href="/roi" className={`${PILL_LINK} mt-6`}>
              Compare with hiring
            </Link>
          </Band>
        </Chapter>
      ) : null}

      <Chapter>
        <Band id="controls" title="You control the spend">
          <div className={`${HOME.contentGap} grid gap-x-10 gap-y-6 lg:grid-cols-2 lg:items-start`}>
            <LightTray light="sea" className="flex justify-center p-4 sm:p-8 lg:order-last">
              <MockStage
                className="flex w-full max-w-md flex-col gap-3"
                label="Illustration: the warning that credit is running low, above the spending limit: outgoing calls pause after 3,000 minutes or an amount in a month, incoming calls still work, and 1,284 minutes are used."
              >
                <LowCreditNoticeMock />
                <SpendingLimitMock />
              </MockStage>
            </LightTray>
            <Details items={CONTROLS} />
          </div>
        </Band>
      </Chapter>

      <ClosingCta
        line="Get a price for your calls"
        body="Tell us how many calls you handle in a day."
      />
    </MarketingPage>
  );
}
