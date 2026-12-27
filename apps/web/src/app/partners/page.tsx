import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { INLINE_LINK } from "@/components/marketing/classes";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { ReferScene } from "@/components/marketing/scenes/referenceScenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPartnerTerms, type PartnerTerms } from "@/lib/api/partners";
import { formatPayableINR } from "@/lib/numberDisplay";
import { publicPageMetadata } from "@/lib/seo/metadata";

/**
 * `/partners` — the partner programme and its published terms (master plan W11.4, D-1055).
 *
 * THE REWARD IS THE FOUNDER'S FIGURE AND THIS PAGE TYPES NONE. It is read at request time
 * from `GET /v1/public/partner-terms`, which carries `Settings.partner_referral_reward_inr`
 * (no default). Null, and the page says the reward is being finalised; unreadable, that it could not
 * be loaded. Neither prints an amount anywhere; `tests/estatePages.test.tsx` holds both directions.
 *
 * Every rule below is what the code does: attribution only at signup
 * (`tenancy/signup.create_self_serve_tenant`), one reward per referred business on its first
 * payment (`billing/first_payment` + the `referral-<id>` grant reference), never for your own
 * business (`referrals.resolve_partner_code`), credit at list rates with no cash value
 * (`credit_routes.record_grant`, `/legal/refunds` §3), the amount in force when it is credited
 * (`platform_config` rule for the setting). No sub-accounts or white-label exist, so the page
 * offers the team invitation that does.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/partners",
  title: "Partner programme — WHYB Voice",
  description:
    "Refer a business to WHYB Voice and receive calling credit when it first pays. How the " +
    "link works, what counts, and the programme’s terms.",
});

/** The reward: the API's figure with what it is for, or the sentence for when there is none or none could be read. */
function Reward({ terms }: { terms: PartnerTerms | null }) {
  if (terms?.reward_inr) {
    return (
      <p className={`${HOME.contentGap} max-w-lg ${HOME.body} text-pretty text-ink`}>
        <span className="mb-2 block text-[length:min(3rem,14vw)] leading-none tracking-[-0.03em] tabular-nums sm:text-6xl">
          {formatPayableINR(terms.reward_inr)}
        </span>{" "}
        of calling credit on your account for each business you refer, when it makes its first
        payment.
      </p>
    );
  }
  if (terms === null) {
    return (
      <p role="status" className={`mt-6 max-w-2xl ${HOME.body} text-pretty text-ink`}>
        The reward could not be loaded just now. Reload in a moment.
      </p>
    );
  }
  return (
    <p className={`mt-6 max-w-2xl ${HOME.body} text-pretty text-ink`}>
      Rewards are being finalised. Referrals made through a link are recorded from today; the
      amount will be published here before any is credited.
    </p>
  );
}

const HOW: readonly { title: string; body: string }[] = [
  {
    title: "Make your link",
    body:
      "The account owner makes it in Billing. It carries a code for your business " +
      "that never changes.",
  },
  {
    title: "Share it",
    body:
      "A business that signs up through your link, or types your code at signup, is recorded as " +
      "referred by you. It cannot be added later.",
  },
  {
    title: "Help them set up",
    body:
      "To have you build its agents, the business invites you to its account as a team member. " +
      "There are no sub-accounts or white-label accounts.",
  },
];

export default async function PartnersPage() {
  const terms = await fetchPartnerTerms();
  const minimum = terms ? formatPayableINR(terms.min_first_payment_inr) : null;
  /** The programme's terms: each sentence is the term itself, folded under what it is about. */
  const TERMS: readonly { name: string; term: string }[] = [
    {
      name: "Who may take part",
      term: "Anyone with a WHYB Voice business account may take part. The account’s owner makes the link.",
    },
    {
      name: "What counts as a referral",
      term: "A business counts as referred only if it signs up through your link or gives your code at signup.",
    },
    {
      name: "When the reward is earned",
      term: minimum
        ? `The reward is earned once per referred business, once it has paid at least ${minimum}, in one payment or several.`
        : "The reward is earned once per referred business, once it has paid at least the smallest top-up, in one payment or several.",
    },
    {
      name: "What is not a payment",
      term: "Credit we give free, or a business made paid without a payment, does not count as a payment.",
    },
    {
      name: "Your own business",
      term: "A business cannot refer itself, nor one its signing-up person already belongs to.",
    },
    {
      name: "What the reward is",
      term: "The reward is calling credit on your own account, spent at the list rates. It is not cash, has no cash value and is not refundable, as the refund policy says of credit we grant.",
    },
    {
      name: "If the amount changes",
      term: "The reward is the amount published here when it is credited. A change applies to rewards credited after it.",
    },
    {
      name: "When we may refuse it",
      term: "We may refuse or reverse a reward earned through a payment that was refunded, disputed or made to game the programme.",
    },
  ];
  const rows = TERMS.map(({ name, term }): Detail => ({ key: name, name, words: <p>{term}</p> }));

  return (
    <MarketingPage>
      <PageHero
        title="Refer a business, earn calling credit"
        lede="For agencies, consultants and anyone who sets up phone agents for other businesses."
        scene={<ReferScene />}
        light="festival"
      />

      <Chapter>
        <div className="-mx-4 grid grid-cols-1 divide-y divide-line px-4 sm:-mx-8 sm:px-8 lg:grid-cols-2 lg:gap-x-10 lg:divide-y-0">
          <Band id="reward" title="The reward" className="lg:mx-0 lg:px-0">
            <Reward terms={terms} />
          </Band>
          <Band id="how" title="How it works" className="lg:mx-0 lg:px-0">
            <Details
              className="mt-6"
              items={HOW.map(({ title, body }): Detail => ({ key: title, name: title, words: <p>{body}</p> }))}
            />
          </Band>
        </div>
        <Band id="terms" title="Programme terms">
          <div className="mt-6 grid grid-cols-1 gap-x-10 lg:grid-cols-2 lg:items-start">
            <Details items={rows.slice(0, 4)} />
            <Details items={rows.slice(4)} className="border-dashed border-ink/20 max-lg:border-t" />
          </div>
          <p className={`mt-6 max-w-3xl text-pretty text-ink-muted ${HOME.bodySm}`}>
            Everything else about your account is in the{" "}
            <Link href="/legal/terms" className={INLINE_LINK}>
              terms of service
            </Link>{" "}
            and the{" "}
            <Link href="/legal/refunds" className={INLINE_LINK}>
              refund policy
            </Link>
            .
          </p>
        </Band>
      </Chapter>

      <ClosingCta
        line="Get your link"
        body="It is in your business account, under Billing."
      />
    </MarketingPage>
  );
}
