import { lookup } from "@/lib/lookup";
import { StatusPill } from "@/components/marketing/home/mockups/kit";
import { enters, Then, type Beat } from "@/components/marketing/scenes/parts";
import { Scene } from "@/components/marketing/scenes/scene";
import { founderLine } from "@/lib/founderLines";

/**
 * One call per trade.
 *
 * `captured` uses the trade's field labels from `whyb_shared/verticals.json`, all of
 * them and in the seed's order (`tests/industryMockups.test.ts` diffs them against
 * `lib/marketing/industries.ts`, which `publicLanding.test.tsx` diffs against the seed).
 * Values are what the console prints: an enum's words rather than its snake_case value, a
 * yes/no field as "Yes"/"No", `Budget (lakhs)` as a bare number because the unit is in the
 * label.
 *
 * Every agent's first line carries the AI disclosure and the recording notice, because
 * both are volunteered by default (D-163, hard rule 5). The four calls are in the three
 * languages the product offers; a non-English turn carries its `lang` so a screen reader
 * switches voice, with the English under it. A call-derived lead arrives as `new`: the pipeline
 * moves a lead to Hot only for a call whose business outcome does
 * (`apps/workers/pipeline.py::reads_hot`, D-841), and none of these came to one.
 */

type Lang = "te" | "hi" | "en";

interface CallTurn {
  readonly who: "Agent" | "Caller";
  /** The words as spoken. */
  readonly said: string;
  /** The English under it; absent when the call was in English. */
  readonly en?: string;
}

interface IndustryCall {
  readonly lang: Lang;
  readonly language: string;
  readonly turns: readonly CallTurn[];
  readonly captured: readonly (readonly [label: string, value: string])[];
}

export const INDUSTRY_CALLS: Record<string, IndustryCall> = {
  clinics: {
    lang: "te",
    language: "Telugu",
    turns: [
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.0"),
        en: "Namaskaram, Sunrise Dental. I am an AI assistant, and this call is recorded. How can I help?",
      },
      {
        who: "Caller",
        said: founderLine("marketing.industry_call.1"),
        en: "My tooth hurts, I may need a root canal. Is Dr Rao available?",
      },
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.2"),
        en: "He is. Which day this week suits you?",
      },
      {
        who: "Caller",
        said: founderLine("marketing.industry_call.3"),
        en: "Tuesday at 6 in the evening. No insurance, I will pay cash.",
      },
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.4"),
        en: "Booked with Dr Rao for Tuesday at 6 PM.",
      },
    ],
    captured: [
      ["Symptom / reason", "Root canal"],
      ["Preferred doctor", "Dr Rao"],
      ["Urgency", "this week"],
      ["Preferred slot", "Tuesday 6pm"],
      ["Insurance", "Cash"],
    ],
  },
  property: {
    lang: "te",
    language: "Telugu",
    turns: [
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.5"),
        en: "Namaskaram, Gachibowli Homes. I am an AI assistant, and this call is recorded. What kind of home are you looking for?",
      },
      {
        who: "Caller",
        said: founderLine("marketing.industry_call.6"),
        en: "A 3BHK in Gachibowli. Budget up to 80 lakhs.",
      },
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.7"),
        en: "By when are you looking to buy?",
      },
      {
        who: "Caller",
        said: founderLine("marketing.industry_call.8"),
        en: "This month itself.",
      },
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.9"),
        en: "Shall I book a site visit for Saturday?",
      },
      {
        who: "Caller",
        said: founderLine("marketing.industry_call.10"),
        en: "Okay, Saturday morning.",
      },
    ],
    captured: [
      ["Budget (lakhs)", "80"],
      ["Location", "Gachibowli"],
      ["BHK", "3BHK"],
      ["Timeline", "this month"],
      ["Site visit", "Yes"],
    ],
  },
  insurance: {
    lang: "en",
    language: "English",
    turns: [
      {
        who: "Agent",
        said: "Hello, Suraksha Advisors. I am an AI assistant, and this call is recorded. How can I help?",
      },
      {
        who: "Caller",
        said: "My health policy is up for renewal soon, and I want more cover this time.",
      },
      {
        who: "Agent",
        said: "Of course. How much cover are you thinking of, and when is the current policy due?",
      },
      {
        who: "Caller",
        said: "Around ten lakh. It is due in about three weeks, with another company.",
      },
      {
        who: "Agent",
        said: "Thank you. Shall your advisor call you back on Thursday at 11 am to go through it?",
      },
      { who: "Caller", said: "Yes, Thursday is fine." },
    ],
    captured: [
      ["Policy type", "health"],
      ["Sum assured", "10 lakh"],
      ["Renewal due", "22 Oct"],
      ["Existing insurer", "Another company"],
    ],
  },
  coaching: {
    lang: "hi",
    language: "Hindi",
    turns: [
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.11"),
        en: "Namaste, Vision Academy. I am an AI assistant, and this call is recorded. How can I help?",
      },
      {
        who: "Caller",
        said: founderLine("marketing.industry_call.12"),
        en: "My son wants to sit NEET again. He finished Class 12 this year.",
      },
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.13"),
        en: "We have a repeater batch. Would he like to sit in on a demo class on Friday?",
      },
      {
        who: "Caller",
        said: founderLine("marketing.industry_call.14"),
        en: "Yes. What are the fees?",
      },
      {
        who: "Agent",
        said: founderLine("marketing.industry_call.15"),
        en: "The counsellor will go through the fees. I have noted the demo for Friday at 5 PM; our team will confirm it.",
      },
    ],
    captured: [
      ["Course", "NEET repeater"],
      ["Class / year", "Class 12"],
      ["Fee concern", "Yes"],
      ["Demo booked", "Not yet"],
    ],
  },
};

function Said({ turn, lang, beat }: { turn: CallTurn; lang: Lang; beat: Beat }) {
  const agent = turn.who === "Agent";
  return (
    <span className={`flex ${agent ? "justify-end" : "justify-start"} ${enters(beat)}`}>
      <span
        className={`max-w-[92%] rounded-2xl px-4 py-2.5 ${
          agent ? "rounded-br-sm bg-brand-soft" : "rounded-bl-sm border border-line bg-surface"
        }`}
      >
        <span lang={lang} className="block text-base leading-snug text-ink">
          {turn.said}
        </span>
        {turn.en ? <span className="mt-0.5 block text-sm leading-snug text-ink-muted">{turn.en}</span> : null}
      </span>
    </span>
  );
}

/**
 * The middle of one trade's call, line by line, and then the details it left, one by one. The
 * greeting and the goodbye are left out: the trade's own page has the whole call.
 */
export function TradeCallScene({ id, trade }: { id: string; trade: string }) {
  const call = lookup(INDUSTRY_CALLS, id);
  if (!call) return null;
  return (
    <Scene
      label={`Part of one ${trade.toLowerCase()} call in ${call.language}, and the details the agent wrote down from it: ${call.captured
        .map(([name, value]) => `${name}, ${value}`)
        .join("; ")}.`}
    >
      <span className="flex flex-col gap-2">
        {call.turns.slice(1, 4).map((turn, i) => (
          <Said key={turn.said} turn={turn} lang={call.lang} beat={(i * 2) as Beat} />
        ))}
      </span>
      <Then beat={5} />
      <span className={`block rounded-2xl border border-line bg-surface p-4 ${enters(6)}`}>
        <span className="flex items-center justify-between gap-3 text-base text-ink">
          What they told you <StatusPill status="new" />
        </span>
        {call.captured.map(([name, value], i) => (
          <span key={name} className={`mt-1.5 flex flex-wrap justify-between gap-x-4 text-base leading-6 ${enters(Math.min(6 + i, 10) as Beat)}`}>
            <span className="text-ink-muted">{name}</span>
            <span className="ml-auto text-right text-ink">{value}</span>
          </span>
        ))}
      </span>
    </Scene>
  );
}
