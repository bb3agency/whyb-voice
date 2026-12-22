import type { Metadata } from "next";

import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import {
  DialRulesBand,
  NextReads,
  TeluguBand,
  WorkedMonthBand,
  type TeluguCopy,
} from "@/components/marketing/estate/blocks";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { PageHero } from "@/components/marketing/why/pageHero";
import { ExampleCall } from "@/components/marketing/estate/contentPage";
import { PageCards } from "@/components/marketing/estate/contentParts";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { PLACES } from "@/lib/marketing/content";
import { HUBS } from "@/lib/marketing/hubs";
import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";

const HUB = HUBS["/telugu"];

/**
 * `/telugu` — what an agent does in Telugu (master plan W11.3, D-1056).
 *
 * In English, about Telugu. The Telugu section is the founder's to write (memory
 * no-competitor-wording; nothing machine-translated), so `TELUGU` is null and renders
 * nothing until his text is put here. Each English claim rests on code:
 *
 * - the three offered languages, Telugu first: `whyb_shared.languages.OFFERED_LANGUAGE_IDS`;
 * - one agent, several languages, and when it changes: `agents.languages_extra` (D-815) and
 *   `whyb_shared.engine._SWITCH_RULE` (D-988), on both engines (`docs/ENGINE-PARITY.md`);
 * - the truthful answers in the call's language: `compliance/disclosure.py`, keyed by language;
 * - a Telugu booking among the tested calls: `lib/marketing/compliance.TESTED_SCENARIOS`,
 *   backed by `telugu_script_booking` in the golden transcripts;
 * - a business name in Telugu script: signup asks for a web address in English letters
 *   instead of refusing (`app/signup/page.tsx`);
 * - understanding not measured enough to publish: the same sentence `/security` makes.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/telugu",
  title: "Telugu AI voice agent for phone calls — WHYB Voice",
  description: HUB.description,
  image: contentShareImage("/telugu", HUB.heading),
});

/** The founder's Telugu text. Null until written; never machine-translated. */
const TELUGU: TeluguCopy | null = null;

const POINTS: readonly { title: string; body: string }[] = [
  {
    title: "Telugu, Hindi and English",
    body:
      "One agent can have all three, on one phone number. You choose the language it greets in and " +
      "which others it may use. An agent you give only Telugu stays in Telugu.",
  },
  {
    title: "Its honest answers, in the caller’s language",
    body:
      "Asked in a Telugu call whether it is an AI, or whether the call is recorded, it answers in " +
      "Telugu. Those sentences are written for each language, not translated on the call.",
  },
  {
    title: "Your name in Telugu script",
    body:
      "Type your business name as your customers write it. You are then asked for a web address " +
      "in English letters, because a web address cannot hold Telugu script.",
  },
  {
    title: "Tested on a Telugu booking",
    body:
      "Among the calls every change to how a call is read is checked against is a booking made " +
      "in Telugu.",
  },
];

const CHANGING_LANGUAGE = [
  { who: "Agent", says: "(Telugu) Good evening, Sanjeevani Clinic. How can I help?" },
  { who: "Caller", says: "(Telugu) Is the doctor there tomorrow? It is for our watchman. I will give him the phone." },
  { who: "Agent", says: "(Telugu) Yes, from ten in the morning. Please give him the phone." },
  { who: "Caller", says: "(Hindi) Hello. My back has been hurting for a week. Can I come at eleven?" },
  { who: "Agent", says: "(Hindi) I will ask for eleven. May I have your name, please?" },
] as const;

export default async function TeluguPage() {
  const card = await fetchPublicRateCard();
  return (
    <MarketingPage>
      <PageHero
        label="Telugu calls"
        title={HUB.heading}
        lede="WHYB Voice was built for businesses whose callers speak Telugu. Here is what that means on a call, and what we have not yet measured."
      />

      <Chapter tone="app">
        <Band id="on-a-call" eyebrow="On a call" title="What it does in Telugu">
          <dl className={`${HOME.contentGap} grid ${HOME.itemGap} md:grid-cols-2`}>
            {POINTS.map((point) => (
              <div key={point.title} className={HOME.panel}>
                <dt className={`${HOME.itemTitle} font-semibold text-balance text-ink`}>{point.title}</dt>
                <dd className={`mt-2 text-pretty text-ink-muted ${HOME.bodySm}`}>{point.body}</dd>
              </div>
            ))}
          </dl>
        </Band>
      </Chapter>

      <Chapter tone="raised">
        <Band
          id="changing-language"
          eyebrow="Changing language"
          title="It changes language when the caller does"
          lede="A word of English in a Telugu sentence is only how people talk, so the agent stays in Telugu. It changes when the caller asks, or speaks two full sentences in another language."
        >
          <div className={`${HOME.contentGap} max-w-3xl`}>
            <ExampleCall
              caption="An example of how such a call can go, shown here in English. The clinic is made up."
              lines={CHANGING_LANGUAGE}
            />
          </div>
        </Band>
      </Chapter>

      <Chapter tone="app">
        <Band
          id="places"
          eyebrow="City by city"
          title="What the phone is like in your city"
          lede="A chilli trader and a lorry workshop do not get the same calls. Each page starts from that city’s own trades, seasons and callers."
        >
          <div className={HOME.contentGap}>
            <PageCards base="/telugu" pages={PLACES} />
          </div>
        </Band>
      </Chapter>

      <Chapter tone="raised">
        <Band id="not-measured" eyebrow="Not measured yet" title="No accuracy figure, on purpose">
          <p className={`${HOME.ledeGap} max-w-3xl text-pretty text-ink ${HOME.body}`}>
            How well the agent understands Telugu has not been measured properly enough to
            publish, so we publish no figure. Make a test call to your own phone before you
            decide: it is the only measurement that is about your callers.
          </p>
        </Band>
      </Chapter>

      <TeluguBand id="telugu" copy={TELUGU} />
      <WorkedMonthBand card={card} tone="app" />
      <DialRulesBand tone="raised" />
      <NextReads
        links={[
          {
            href: "/guides/choosing-a-telugu-ai-voice-agent",
            title: "Test any Telugu agent yourself",
            body: "Eight calls to make before you pay anybody, us included.",
          },
          { href: "/jobs/receptionist", title: "Answering your phone", body: "The agent on your own line." },
          { href: "/business-types", title: "Business types", body: "What an agent writes down for each kind of business." },
          { href: "/trust", title: "The rules on every dial", body: "What every call keeps to, and how." },
        ]}
      />
      <ClosingCta
        line="Hear it speak Telugu on your own phone"
        body="Set up an agent, choose a voice, and listen to its opening line before a caller does."
        tone="raised"
      />
    </MarketingPage>
  );
}
