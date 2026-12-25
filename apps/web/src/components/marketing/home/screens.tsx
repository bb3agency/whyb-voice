"use client";

import { useState } from "react";

import { Head, NAME, Section, TRAY, TRAY_EDGE, WORDS } from "./frame";

/**
 * The console itself. The pictures are photographs of our real screens on made-up people, taken
 * by `apps/web/scripts/home-pictures.mjs`; take them again when a screen in them changes.
 */
const SCREENS: readonly { name: string; short: string; words: string; file: string; alt: string }[] = [
  {
    name: "Call list",
    short: "Calls",
    words: "Who called, what they wanted and how it ended.",
    file: "calls",
    alt: "The Call logs screen: each caller with one line on what they wanted, the outcome, the length and the time.",
  },
  {
    name: "Transcript and recording",
    short: "Transcript",
    words: "Read it in Telugu or English, or listen to the call.",
    file: "call",
    alt: "One call opened: the Telugu conversation, a button to listen, and a summary of what the caller asked for.",
  },
  {
    name: "Leads",
    short: "Leads",
    words: "Each lead shows its stage, so you know who to call first.",
    file: "leads",
    alt: "The Leads screen: people in a table, each with a stage such as New, Contacted or Interested, and a Call button.",
  },
];

export function Screens() {
  const [chosen, setChosen] = useState(0);
  return (
    <Section id="leads">
      <Head title="Every call, written down">You get a summary as soon as a call ends.</Head>
      {/* A phone chooses above the picture and reads one line; a computer has a column each below it. */}
      <div className="flex flex-col">
        <ul className="max-lg:-order-1 max-lg:mx-1.5 max-lg:mb-1.5 max-lg:grid max-lg:grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))] max-lg:gap-1 max-lg:rounded-[1.75rem] max-lg:border max-lg:border-line max-lg:bg-app max-lg:p-1 sm:max-lg:mx-8 lg:order-1 lg:grid lg:grid-cols-3 lg:gap-x-10 lg:px-8 lg:pt-5 lg:pb-16">
          {SCREENS.map(({ name, short, words }, i) => {
            const on = i === chosen;
            return (
              <li key={name} className={`lg:border-t-2 lg:pt-3 lg:pb-3 ${on ? "lg:border-action" : "lg:border-line"}`}>
                <h3 className={NAME}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setChosen(i)}
                    className={`w-full cursor-pointer rounded-sm text-left transition-colors duration-(--duration-fast) ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11 max-lg:min-h-11 max-lg:rounded-full max-lg:border max-lg:text-center max-lg:text-base ${
                      on ? "text-ink max-lg:border-line max-lg:bg-surface" : "text-ink-muted hover:text-ink max-lg:border-transparent"
                    }`}
                  >
                    <span className="max-lg:hidden">{name}</span>
                    <span className="lg:hidden">{short}</span>
                  </button>
                </h3>
                <p className={`${WORDS} mt-1 max-lg:hidden`}>{words}</p>
              </li>
            );
          })}
        </ul>
        <div className={`${TRAY_EDGE} lg:px-3`}>
          <div className={`${TRAY} relative h-[26rem] sm:h-[24rem] lg:h-[34rem]`}>
            {SCREENS.map(({ name, file, alt }, i) => (
              <picture key={name}>
                <source media="(max-width: 639px)" srcSet={`/brand/home/${file}-phone.webp`} width={640} height={1346} />
                <img
                  src={`/brand/home/${file}.webp`}
                  alt={alt}
                  width={1680}
                  height={1140}
                  loading="lazy"
                  className={`absolute top-6 left-1/2 h-auto w-[20rem] max-w-[90%] -translate-x-1/2 rounded-t-[1.75rem] border border-b-0 border-line transition-opacity duration-(--duration-base) ease-out sm:top-10 sm:w-[54rem] sm:max-w-[88%] sm:rounded-t-xl ${
                    i === chosen ? "" : "invisible opacity-0"
                  }`}
                />
              </picture>
            ))}
          </div>
        </div>
        <p className={`${WORDS} px-4 pt-4 pb-10 sm:px-8 lg:hidden`}>{SCREENS[chosen]!.words}</p>
      </div>
    </Section>
  );
}
