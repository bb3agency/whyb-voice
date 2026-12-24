import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { TRAY } from "@/components/marketing/home/frame";
import { MockStage } from "@/components/marketing/home/mockups/stage";
import { ClosingCta, INLINE_LINK, MarketingPage, PILL_LINK } from "@/components/marketing/pageShell";
import { LowCreditNoticeMock, SpendingLimitMock } from "@/components/marketing/pricing/billingMockups";
import { RateCard } from "@/components/marketing/rateCard";
import { MinutesScene } from "@/components/marketing/scenes/scenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import {
  fetchPublicRateCard,
  headlineVoice,
  minuteRate,
  rateToTenThousandths,
  tierLabel,
  type PublicRateCard,
  type VoiceTier,
} from "@/lib/api/rateCard";
import { stepExample, stepPhrase } from "@/lib/billingStep";
import { GST_STATUS_SENTENCE } from "@/lib/gstStatus";
import { formatINRExact, formatPayableINR } from "@/lib/numberDisplay";
import { publicPageMetadata } from "@/lib/seo/metadata";
import { WORKED_MONTH_CAVEAT, wholeRupees, workedMonthRows, workedMonthTitle } from "@/lib/workedMonth";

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
 *   response, and says there is none while that is null. There is no setup fee and no
 *   negotiated plan.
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

/** What the sample call uses on one voice, from the served rate, in whole paise. */
function sampleCallCost(card: PublicRateCard, voice: VoiceTier): string {
  const paise = Math.round((rateToTenThousandths(minuteRate(card, voice)) * SAMPLE_MINUTES) / 100);
  return wholeRupees(`${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`);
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
          ? "Each phone number has a monthly fee, shown before you buy"
          : `Each phone number is ${formatPayableINR(numberPrice)} a month`,
      words: (
        <p>
          The monthly fee of a phone number you rent through us is shown before you buy and taken from your
          credit.
        </p>
      ),
    },
    {
      key: "platform-fee",
      name:
        fee === null
          ? "No platform fee, no setup fee, no charge per seat"
          : `The platform fee is ${formatPayableINR(fee)} a month, and there is no setup fee`,
      words: (
        <div id="platform-fee" className="scroll-mt-28 space-y-3">
          {fee === null ? (
            <p>
              There is no monthly platform fee today. If we ever charge one, it will be the same for every
              client, it will be shown here, and it will always be a separate payment that never comes out of
              your calling credit.
            </p>
          ) : (
            <p>
              {formatPayableINR(fee)} a month, the same for every client. It is a separate payment, never taken
              from your calling credit, and you pay it from Credits &amp; billing each month. Free-trial accounts
              do not pay it. If it stays unpaid seven days after it is due, outgoing calls pause until it is paid,
              and incoming calls keep being answered.
            </p>
          )}
          <p>There is no setup fee, for anyone.</p>
        </div>
      ),
    },
    {
      key: "step",
      name: `Calls are counted ${stepPhrase(step)}`,
      words: (
        <>
          <p>
            The time is rounded up{example ? `: ${example}.` : "."} A call nobody answers costs nothing.
          </p>
          {/* Every call writes an append-only usage_event with the rate that applied to it. */}
          <p>
            Every call writes a usage record of its own, with the rate that applied to it. A correction is a new
            entry rather than an edit, so a bill can be explained line by line months later.
          </p>
        </>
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
          A voice is set per agent rather than for the whole account, and you choose it yourself on each agent’s
          own screen. Moving an agent to the other voice costs nothing and changes none of your credit. Every
          call is stamped with the voice it actually used, so a month is priced from what happened.
        </p>
      ),
    },
    {
      key: "model",
      name: "A dearer AI model costs more, only if you pick one",
      words: (
        <p>
          Every agent starts on our standard AI model, and that costs nothing more. If you pick a dearer one, the
          difference is added to each minute that actually used it.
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
          is available to every account, the calling-hours and do-not-call rules are enforced on every dial for
          everybody, and the honest answer about being an AI is not something a smaller pack turns off.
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
        When the credit is exhausted, calling stops rather than continuing on to a bill you did not agree to:
        nothing goes out, and your agents stop answering incoming calls until you top up. We email the account
        owner before it happens.
      </p>
    ),
  },
  {
    key: "limits",
    name: "Two limits, and the stricter one wins",
    // `plans.hard_cap_*` are ours and `client_cap_*` the client's; the stricter is derived in
    // `apps/api/billing/caps.py`.
    words: (
      <p>
        A spending limit stops calls; it is not a warning email. There is one on your plan that your staff cannot
        raise, and one you set yourself that can be as low as you like, including zero, which stops your outbound
        calling on the spot. Whichever is stricter is the one that applies, and incoming calls are still answered.
      </p>
    ),
  },
  {
    key: "statement",
    name: "A statement you can check",
    // `apps/api/billing/invoice.py` derives a statement from the usage ledger at the plan in
    // effect for that period.
    words: (
      <p>
        A month’s statement is assembled from the usage records at the plan in effect for that month, and it reads
        the same next year as it does today.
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
  // The headline quotes the voice somebody can be put on on this deployment (`headlineVoice`,
  // from the server's `voice_not_offered`). The other one is on the switch below, with the
  // server's notice saying why.
  const lead = rateCard === null ? null : headlineVoice(rateCard);
  const month = rateCard?.worked_month ?? null;
  return (
    <MarketingPage>
      {rateCard === null || lead === null ? (
        <PageHero
          title="You pay for the minutes you talk"
          lede="Our live rate card could not be loaded just now, so there is no figure on this page we can stand behind. Reload in a moment."
        />
      ) : (
        <PageHero
          title={`${formatINRExact(minuteRate(rateCard, lead))} a minute on the ${tierLabel(rateCard, lead)} voice`}
          lede="You pay for the minutes your agents actually talk. Not per seat, and not per agent."
          scene={
            <MinutesScene
              minutes={SAMPLE_MINUTES}
              amount={sampleCallCost(rateCard, lead)}
              voice={tierLabel(rateCard, lead)}
            />
          }
        />
      )}

      <Chapter>
        <Band
          id="self-serve"
          title={rateCard === null ? "Our rate card" : "Two voices, one price each"}
          // Nothing here says every client pays it: one may have agreed a lower price (D-1183).
          lede={
            rateCard === null
              ? undefined
              : "This is our published price, and there is no minimum. A bigger pack buys more minutes at the same price."
          }
        >
          {rateCard === null ? (
            <p role="status" className={`${HOME.ledeGap} max-w-xl text-pretty text-ink-muted ${HOME.bodySm}`}>
              Our live rate card could not be loaded just now. We would rather show nothing than a price that may
              be out of date.
            </p>
          ) : (
            <RateCard card={rateCard} />
          )}
        </Band>
        <Band id="metered" title="Everything else on a bill">
          <Details className="mt-6 max-w-4xl" items={otherCharges(rateCard)} />
        </Band>
      </Chapter>

      {/* Priced on the server from the card in force (`payment_routes.worked_month_out`): talk
          time, one phone number at its attested price and the platform fee when one is charged. */}
      {rateCard !== null && month !== null ? (
        <Chapter>
          <Band id="worked-month" title={workedMonthTitle(month)} lede={`${WORKED_MONTH_CAVEAT} There is no GST on top.`}>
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
                  name: "If your business is registered for GST",
                  words: <p>{month.registered_buyer_note}</p>,
                },
              ]}
            />
            <Link href="/roi" className={`${PILL_LINK} mt-6`}>
              Compare a month with hiring
            </Link>
          </Band>
        </Chapter>
      ) : null}

      <Chapter>
        <Band id="controls" title="A phone bill that cannot surprise you">
          <div className={`${HOME.contentGap} grid gap-x-10 gap-y-6 lg:grid-cols-2 lg:items-start`}>
            <div className={`${TRAY} flex justify-center p-4 sm:p-8 lg:order-last`}>
              <MockStage
                className="flex w-full max-w-md flex-col gap-3"
                label="Illustration: the warning that credit is running low, above the spending limit card. A limit of 3,000 minutes set by the client is in force, below the 5,000-minute limit on the plan."
              >
                <LowCreditNoticeMock />
                <SpendingLimitMock />
              </MockStage>
            </div>
            <Details items={CONTROLS} />
          </div>
        </Band>
      </Chapter>

      <ClosingCta
        line="Ask us what it would cost for your calls"
        body="Tell us how many calls you make or take in a day and how long they last."
      />
    </MarketingPage>
  );
}
