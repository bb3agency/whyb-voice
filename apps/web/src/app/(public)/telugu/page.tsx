import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { NextReads, TeluguBand, WorkedMonthBand, type TeluguCopy } from "@/components/marketing/estate/blocks";
import { CALL_RULES } from "@/components/marketing/estate/callRules";
import { ExampleCall } from "@/components/marketing/estate/contentPage";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { LightTray } from "@/components/marketing/lightStage";
import { CALL_TURNS } from "@/components/marketing/home/mockups/callCards";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { LanguageScene } from "@/components/marketing/scenes/referenceScenes";
import { TalkScene } from "@/components/marketing/scenes/scenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { founderLine } from "@/lib/founderLines";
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
      "One agent can have all three, on one number. You choose the language it greets in and the " +
      "others it may use. An agent you give only Telugu stays in Telugu.",
  },
  {
    title: "When asked if it is an AI",
    body:
      "On a Telugu call it answers in Telugu, and the same when asked whether the call is " +
      "recorded. Those sentences are written ahead for each language.",
  },
  {
    title: "Your name in Telugu script",
    body:
      "Type your business name as your customers write it. We then ask for a web address in " +
      "English letters.",
  },
  {
    title: "Tested on a Telugu booking",
    body:
      "We check every change to how calls are read against a set of test calls. One is a " +
      "booking made in Telugu.",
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

/** The picture of it: a coaching centre's agent opens in Telugu, and a parent speaks Hindi. */
const CHANGING_PICTURE = [
  { who: "Agent", language: "Telugu", lang: "te", says: CALL_TURNS[0]!.te, en: CALL_TURNS[0]!.en },
  {
    who: "Caller",
    language: "Hindi",
    lang: "hi",
    says: founderLine("marketing.industry_call.12"),
    en: "My son wants to sit NEET again. He finished Class 12 this year.",
  },
  {
    who: "Agent",
    language: "Hindi",
    lang: "hi",
    says: founderLine("marketing.industry_call.13"),
    en: "We have a repeater batch. Would he like to sit in on a demo class on Friday?",
  },
] as const;

const ROWS: readonly Detail[] = [
  {
    key: "english-words",
    name: "English words are fine",
    words: (
      <p>
        With a word of English in a Telugu sentence, the agent stays in Telugu.
      </p>
    ),
  },
  {
    key: "whole-call",
    name: "Read the full call",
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
    name: "No accuracy figure",
    words: (
      <p>
        How well the agent understands Telugu has not been measured properly enough to publish, so
        we publish no figure. Make a test call to your own phone before you decide.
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
        lede="It switches to Hindi or English when the caller does."
        scene={<TalkScene />}
        light="festival"
      />

      <Chapter>
        <Band
          id="changing-language"
          title="Follows the caller’s language"
          lede="It changes when the caller asks, or speaks two full sentences in another language."
        >
          <div className={`${HOME.contentGap} grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2 lg:items-start`}>
            <LightTray light="evening" className="flex justify-center px-4 pt-8 pb-14 lg:order-last">
              <LanguageScene lines={CHANGING_PICTURE} />
            </LightTray>
            <Details items={ROWS} />
          </div>
        </Band>

        <Band id="places" title="In your city">
          <ul className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-x-6 lg:gap-x-10">
            {PLACE_PAGES.map(({ slug, label }) => (
              <li key={slug} className="border-t border-line">
                <Link
                  href={`/telugu/${slug}`}
                  className="flex min-h-14 items-center rounded-sm py-3 text-lg wrap-anywhere text-ink sm:text-xl underline-offset-4 transition-colors duration-(--duration-fast) ease-out hover:text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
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
          { href: "/guides/choosing-a-telugu-ai-voice-agent", title: "How to choose a Telugu agent" },
          { href: "/jobs/receptionist", title: "Answers your phone" },
          { href: "/business-types", title: "Business types" },
          { href: "/trust", title: "Rules on every call" },
        ]}
      />
      <ClosingCta
        line="Hear it in Telugu"
        body="Set up an agent, choose a voice and listen to its opening line."
      />
    </MarketingPage>
  );
}
