import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { NextReads, TeluguBand, WorkedMonthBand, type TeluguCopy } from "@/components/marketing/estate/blocks";
import { CALL_RULES } from "@/components/marketing/estate/callRules";
import { ExampleCall } from "@/components/marketing/estate/contentPage";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { TRAY } from "@/components/marketing/home/frame";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { LanguageScene } from "@/components/marketing/scenes/referenceScenes";
import { TalkScene } from "@/components/marketing/scenes/scenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { HUBS } from "@/lib/marketing/hubs";
import { contentShareImage, publicPageMetadata } from "@/lib/seo/metadata";
import { PLACE_PAGES } from "@/lib/site";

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

/** Each line in English, with the language it is spoken in. */
const CHANGING_LANGUAGE = [
  { who: "Agent", language: "Telugu", says: "Good evening, Sanjeevani Clinic. How can I help?" },
  { who: "Caller", language: "Telugu", says: "Is the doctor there tomorrow? It is for our watchman. I will give him the phone." },
  { who: "Agent", language: "Telugu", says: "Yes, from ten in the morning. Please give him the phone." },
  { who: "Caller", language: "Hindi", says: "Hello. My back has been hurting for a week. Can I come at eleven?" },
  { who: "Agent", language: "Hindi", says: "I will ask for eleven. May I have your name, please?" },
] as const;

const ROWS: readonly Detail[] = [
  {
    key: "english-words",
    name: "A word of English changes nothing",
    words: (
      <p>
        A word of English in a Telugu sentence is only how people talk, so the agent stays in
        Telugu. It changes when the caller asks, or speaks two full sentences in another language.
      </p>
    ),
  },
  {
    key: "whole-call",
    name: "The whole of this call",
    words: (
      <ExampleCall
        caption="An example of how such a call can go, shown here in English. The clinic is made up."
        lines={CHANGING_LANGUAGE.map(({ who, language, says }) => ({ who, says: `(${language}) ${says}` }))}
      />
    ),
  },
  ...POINTS.map(({ title, body }): Detail => ({ key: title, name: title, words: <p>{body}</p> })),
  {
    key: "not-measured",
    name: "No accuracy figure, on purpose",
    words: (
      <p>
        How well the agent understands Telugu has not been measured properly enough to publish, so
        we publish no figure. Make a test call to your own phone before you decide: it is the only
        measurement that is about your callers.
      </p>
    ),
  },
  CALL_RULES,
];

export default async function TeluguPage() {
  const card = await fetchPublicRateCard();
  return (
    <MarketingPage>
      <PageHero
        title={HUB.heading}
        lede="WHYB Voice was built for businesses whose callers speak Telugu."
        scene={<TalkScene />}
      />

      <Chapter>
        <Band
          id="changing-language"
          title="It changes language when the caller does"
          lede="It moves when the caller asks, or speaks two full sentences in another language."
        >
          <div className={`${HOME.contentGap} grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2 lg:items-start`}>
            <div className={`${TRAY} flex justify-center px-4 pt-8 pb-14 lg:order-last`}>
              <LanguageScene lines={CHANGING_LANGUAGE.slice(2)} />
            </div>
            <Details items={ROWS} />
          </div>
        </Band>

        <Band id="places" title="What the phone is like in your city">
          <ul className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-x-6 lg:gap-x-10">
            {PLACE_PAGES.map(({ slug, label }) => (
              <li key={slug} className="border-t border-line">
                <Link
                  href={`/telugu/${slug}`}
                  className="flex min-h-14 items-center rounded-sm py-3 text-xl wrap-anywhere text-ink underline-offset-4 transition-colors duration-(--duration-fast) ease-out hover:text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </Band>
      </Chapter>

      <TeluguBand id="telugu" copy={TELUGU} />
      <WorkedMonthBand card={card} />
      <NextReads
        links={[
          { href: "/guides/choosing-a-telugu-ai-voice-agent", title: "Test any Telugu agent yourself" },
          { href: "/jobs/receptionist", title: "Answering your phone" },
          { href: "/business-types", title: "Business types" },
          { href: "/trust", title: "The rules on every dial" },
        ]}
      />
      <ClosingCta
        line="Hear it speak Telugu on your own phone"
        body="Set up an agent, choose a voice, and listen to its opening line before a caller does."
      />
    </MarketingPage>
  );
}
