import { ScrollRegion } from "@/components/ui";
import { formatINR, formatINRExact } from "@/lib/numberDisplay";
import {
  headlineVoice,
  minuteRate,
  packMinutes,
  tierLabel,
  voiceNotOffered,
  voiceNotOfferedNotice,
  VOICE_TIERS,
  type PublicRateCard,
  type VoiceTier,
} from "@/lib/api/rateCard";

/**
 * The self-serve rate card: what a minute costs, once, and the minutes each prepaid pack buys.
 *
 * ## The shape
 *
 * Packs are COLUMNS, because side-by-side panels stop working past three or four options and a
 * comparison table is the established answer beyond that. ONE VOICE AT A TIME (founder, 9 Sep
 * 2026), chosen by the switch above the table: the other voice is one keypress away and its
 * figures are still in the document. The price of a minute is the same with every pack
 * (D-1182), so each position of the switch carries its voice's price and no cell repeats it.
 *
 * ## Why the switch is CSS and not a client component
 *
 * It is two `<input type="radio">` and two `<label>`, styled through Tailwind's `peer` variant
 * (the sibling combinator). A radio group works with scripting off, with a failed bundle and
 * in a crawler, on a page whose whole job is one question; `useState` would make the price
 * depend on a bundle. Tab, the arrow keys and the announcement ("Studio voice, ₹5.00 a
 * minute, radio button, 2 of 2, selected") are the platform's own.
 *
 * `components/interior/Tabs` is `"use client"` (UX-DOCTRINE §3's decision is D-559), and
 * `industryTabs.tsx` is a `tablist`, which moves between SECTIONS OF CONTENT; this chooses a
 * VALUE. If a third panel switcher is wanted on a marketing page, hoist one of these two and
 * move its caller in the same change.
 *
 * A CSS switch cannot announce the table's change to a reader who is not on the switch, so
 * each table carries the voice's name in its `<caption>`.
 *
 * ## `for`/`id` rather than a wrapping label
 *
 * UX-DOCTRINE §8.1 prefers implicit association because two editors on one screen collide on
 * any id scheme. This renders once per page, and the sibling combinator REQUIRES the input to
 * precede the panels it controls, which a wrapping label makes impossible.
 *
 * ## Two layouts, one source
 *
 * Six columns do not fit a phone, and scrolling sideways would hide the last packs behind a
 * swipe nobody is told about, so a phone gets the packs as ROWS and the comparison starts at
 * `md`. Both are drawn from the same `packs`; neither holds a figure of its own.
 */
export function RateCard({ card }: { card: PublicRateCard }) {
  const [first, second] = VOICE_TIERS;
  // The switch opens on the voice the page's headline quotes, the one a buyer can be put
  // on; opening on the held-back voice put its "not open yet" table under a headline
  // pricing the other one.
  const opensOn = headlineVoice(card);
  return (
    <fieldset className="mt-8 flex flex-wrap gap-2 sm:mt-10 sm:gap-3">
      <legend className="mb-3 text-base text-ink-muted">Show packs for</legend>
      {/*
       * BOTH INPUTS COME FIRST, and every label and panel below is a following SIBLING of
       * both. That is the whole mechanism: `peer-checked/voice2:hidden` compiles to
       * `.peer\/voice2:checked ~ &`, which can only see forwards.
       *
       * The two names are written out rather than derived in a loop because Tailwind scans
       * SOURCE TEXT for class names — a templated `peer/${i}` produces no CSS at all. That
       * makes the arity a literal, which is what `ONE_SLOT_PER_VOICE` below pins.
       */}
      <input
        type="radio"
        name={VOICE_GROUP}
        id={VOICE_INPUT_IDS[0]}
        defaultChecked={opensOn === first}
        className="peer/voice1 sr-only"
      />
      <input
        type="radio"
        name={VOICE_GROUP}
        id={VOICE_INPUT_IDS[1]}
        defaultChecked={opensOn === second}
        className="peer/voice2 sr-only"
      />
      <label
        htmlFor={VOICE_INPUT_IDS[0]}
        className={`${SWITCH} peer-checked/voice1:border-ink peer-checked/voice1:text-ink peer-checked/voice1:[&_i]:border-[5px] peer-checked/voice1:[&_i]:border-brand-strong forced-colors:peer-checked/voice1:border-4 peer-focus-visible/voice1:ring-2 peer-focus-visible/voice1:ring-brand-strong peer-focus-visible/voice1:ring-offset-2 peer-focus-visible/voice1:ring-offset-app dark:peer-checked/voice1:[&_i]:border-brand-bright`}
      >
        <VoicePrice card={card} voice={first} />
      </label>
      <label
        htmlFor={VOICE_INPUT_IDS[1]}
        className={`${SWITCH} peer-checked/voice2:border-ink peer-checked/voice2:text-ink peer-checked/voice2:[&_i]:border-[5px] peer-checked/voice2:[&_i]:border-brand-strong forced-colors:peer-checked/voice2:border-4 peer-focus-visible/voice2:ring-2 peer-focus-visible/voice2:ring-brand-strong peer-focus-visible/voice2:ring-offset-2 peer-focus-visible/voice2:ring-offset-app dark:peer-checked/voice2:[&_i]:border-brand-bright`}
      >
        <VoicePrice card={card} voice={second} />
      </label>
      {/* The second voice's panel is `hidden` in the document and revealed by its own
          radio; the first is visible and hidden by the second's. Written that way round so
          that a browser which somehow applied none of the variants still shows a complete,
          correct rate card rather than an empty section. */}
      <div className="mt-4 w-full min-w-0 peer-checked/voice2:hidden">
        <VoicePanel card={card} voice={first} />
      </div>
      <div className="mt-4 hidden w-full min-w-0 peer-checked/voice2:block">
        <VoicePanel card={card} voice={second} />
      </div>
    </fieldset>
  );
}

/** The radio group's name, and the two ids the labels point at. */
const VOICE_GROUP = "rate-card-voice";
const VOICE_INPUT_IDS = ["rate-card-voice-1", "rate-card-voice-2"] as const;

/**
 * FAILS THE BUILD IF THE CARD EVER CARRIES A THIRD VOICE. The switch above renders
 * exactly two positions because Tailwind cannot generate a class name it has not read; a
 * third tier would otherwise be priced in the document and unreachable from the control,
 * which is the silent half-wiring CLAUDE.md's "leave no half-wired feature" is about.
 */
const ONE_SLOT_PER_VOICE: typeof VOICE_INPUT_IDS.length = VOICE_TIERS.length;
void ONE_SLOT_PER_VOICE;

/** One position of the switch, unselected: a price, and the ring of a radio button in its
 *  corner. The selected look is a `peer-checked` variant; its colours are not drawn in
 *  high-contrast mode, so there it is the thicker line. */
const SWITCH =
  "relative flex w-full cursor-pointer flex-col rounded-2xl border border-line bg-surface px-4 py-5 text-ink-muted transition-colors duration-(--duration-fast) ease-out hover:border-ink/40 min-[340px]:w-[calc(50%-0.25rem)] sm:w-[calc(50%-0.375rem)] sm:px-7 sm:py-7";

/** A voice's name and what a minute on it costs, as the switch prints them. */
function VoicePrice({ card, voice }: { card: PublicRateCard; voice: VoiceTier }) {
  return (
    <>
      <span className="pr-7 text-lg leading-6 font-emphasis">{tierLabel(card, voice)} voice</span>{" "}
      <span className="mt-4 sm:mt-6">
        <span className="text-[length:min(2.25rem,10vw)] leading-none font-normal tracking-[-0.03em] tabular-nums text-ink sm:text-5xl">
          {formatINRExact(minuteRate(card, voice))}
        </span>{" "}
        <span className="text-base max-sm:mt-1 max-sm:block">a minute</span>
      </span>{" "}
      {/* On the switch too, so it is known before the voice is chosen; the reason is above
          that voice's table. */}
      {voice === voiceNotOffered(card) ? <span className="mt-2 text-base">Not open yet</span> : null}
      <i aria-hidden className="absolute top-5 right-4 size-4.5 rounded-full border border-ink/40 sm:top-7 sm:right-7" />
    </>
  );
}

/** Both layouts of one voice's packs. Exactly one is displayed at any width. */
function VoicePanel({ card, voice }: { card: PublicRateCard; voice: VoiceTier }) {
  return (
    <>
      {/* A RATE A BUYER CANNOT BE PUT ON HAS TO SAY SO BEFORE ITS TABLE, NOT AFTER IT
          (D-629). The figures below are real and are frozen on any credit bought today, so
          the table is not hidden — what would be dishonest is the talk time of a voice we
          will not set an agent to, printed with nothing saying it.
          The sentence is the server's (`lib/api/rateCard.voiceNotOfferedNotice`), whole:
          three surfaces, one wording, and the voice it names follows the deployment's
          engine. `role="status"` because it is the state of the panel a reader just
          switched to. */}
      {voice === voiceNotOffered(card) && (
        <p
          role="status"
          className="mb-4 max-w-3xl text-base leading-6 text-pretty text-ink-muted"
        >
          {voiceNotOfferedNotice(card)}
        </p>
      )}
      {/* `ScrollRegion`, not a bare `overflow-x-auto`: a scroll container no keyboard can
          reach is unusable without a mouse (UX-DOCTRINE §8.2, `tests/responsive.test.ts`).
          It is a safety net rather than the plan — the table fits from `md` up. */}
      <ScrollRegion
        label={`${tierLabel(card, voice)} voice rate card`}
        className="hidden md:block"
      >
        <PackColumns card={card} voice={voice} />
      </ScrollRegion>
      <PackRows card={card} voice={voice} />
    </>
  );
}

/** What the table is, in the words a screen reader hears before the figures. */
function caption(card: PublicRateCard, voice: VoiceTier): string {
  return `Prepaid credit packs on the ${tierLabel(card, voice)} voice: what you put on, and the talk time that comes to.`;
}

/** From `md` up: one COLUMN per pack. The comparison form. */
function PackColumns({ card, voice }: { card: PublicRateCard; voice: VoiceTier }) {
  return (
    <table
      // Names the LAYOUT, not a style. `marketingPages.test.tsx` counts a pack per column
      // here and a pack per row in the stacked twin, and a selector written against a
      // Tailwind class would be a test that a class name has not changed.
      data-rate-layout="columns"
      // `md:` on the minimum width: this table is only rendered from `md` up (its
      // `ScrollRegion` is `hidden md:block`), so an unprefixed floor would be a 640px
      // minimum asserted on viewports that never paint it (`tests/responsive.test.ts`).
      className="w-full table-fixed border-collapse text-left text-base tabular-nums md:min-w-[40rem]"
    >
      <caption className="sr-only">{caption(card, voice)}</caption>
      <thead>
        <tr className="border-b border-line">
          <td className="w-20 py-4 text-ink-muted lg:w-28">You put on</td>
          {card.packs.map((pack) => (
            <th key={pack.pack_id} scope="col" className="px-1.5 py-4 text-lg font-emphasis text-ink lg:px-3">
              {formatINR(pack.amount_inr)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" className="py-4 font-normal whitespace-nowrap text-ink-muted">
            Talk time
          </th>
          {card.packs.map((pack) => (
            <td key={pack.pack_id} className="px-1.5 py-4 text-base whitespace-nowrap text-ink lg:px-3">
              {packMinutes(pack, voice).toLocaleString("en-IN")} min
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

/** Below `md`: one ROW per pack. */
function PackRows({ card, voice }: { card: PublicRateCard; voice: VoiceTier }) {
  return (
    <table
      data-rate-layout="rows"
      className="w-full border-collapse text-left text-base tabular-nums md:hidden"
    >
      <caption className="sr-only">{caption(card, voice)}</caption>
      <thead>
        <tr className="border-b border-line text-ink-muted">
          <th scope="col" className="py-3 font-normal">
            You put on
          </th>
          <th scope="col" className="py-3 text-right font-normal">
            Talk time
          </th>
        </tr>
      </thead>
      <tbody>
        {card.packs.map((pack) => (
          <tr key={pack.pack_id} className="border-b border-line/60 last:border-b-0">
            <th scope="row" className="py-3 font-emphasis text-ink">
              {formatINR(pack.amount_inr)}
            </th>
            <td className="py-3 text-right text-ink">
              {packMinutes(pack, voice).toLocaleString("en-IN")} min
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
