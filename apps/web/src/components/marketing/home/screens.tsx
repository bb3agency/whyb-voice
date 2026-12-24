"use client";

import { useState } from "react";

import { Head, NAME, Section, TRAY, WORDS } from "./frame";

/**
 * The console itself. The pictures are photographs of our real screens on made-up people, taken
 * by `apps/web/scripts/home-pictures.mjs`; take them again when a screen in them changes.
 */
const SCREENS: readonly { name: string; words: string; file: string; alt: string }[] = [
  {
    name: "Every call, written down",
    words: "Who rang, what they wanted and how it ended, in one list.",
    file: "calls",
    alt: "The Call logs screen: each caller with one line on what they wanted, the outcome, the length and the time.",
  },
  {
    name: "Read it or listen to it",
    words: "The whole conversation in Telugu or English, with a short summary beside it.",
    file: "call",
    alt: "One call opened: the Telugu conversation, a button to listen, and a summary of what the caller asked for.",
  },
  {
    name: "Leads, already sorted",
    words: "Your team opens the list and rings the interested ones first.",
    file: "leads",
    alt: "The Leads screen: people in a table, each with a stage such as New, Contacted or Interested, and a Call button.",
  },
];

export function Screens() {
  const [chosen, setChosen] = useState(0);
  return (
    <Section id="leads">
      <Head title="Open one screen and know who to ring">
        No recordings to sit through. The agent writes up every call as soon as it ends.
      </Head>
      <div className="px-3">
        <div className={`${TRAY} relative h-[21rem] sm:h-[24rem] lg:h-[34rem]`}>
          {SCREENS.map(({ name, file, alt }, i) => (
            <picture key={name}>
              <source media="(max-width: 639px)" srcSet={`/brand/home/${file}-phone.webp`} width={640} height={1346} />
              <img
                src={`/brand/home/${file}.webp`}
                alt={alt}
                width={1680}
                height={1140}
                loading="lazy"
                className={`absolute top-6 left-1/2 h-auto w-[17rem] max-w-[86%] -translate-x-1/2 rounded-t-[1.75rem] border border-b-0 border-line transition-opacity duration-(--duration-base) ease-out sm:top-10 sm:w-[54rem] sm:max-w-[88%] sm:rounded-t-xl ${
                  i === chosen ? "" : "invisible opacity-0"
                }`}
              />
            </picture>
          ))}
        </div>
      </div>
      <ul className="grid gap-x-10 px-4 pt-5 pb-5 sm:px-8 lg:grid-cols-3 lg:pb-16">
        {SCREENS.map(({ name, words }, i) => {
          const on = i === chosen;
          return (
            <li key={name} className={`border-t-2 pt-3 pb-3 ${on ? "border-action" : "border-line"}`}>
              <h3 className={NAME}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen(i)}
                  className={`w-full cursor-pointer rounded-sm text-left transition-colors duration-(--duration-fast) ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11 ${
                    on ? "text-ink" : "text-ink-muted hover:text-ink"
                  }`}
                >
                  {name}
                </button>
              </h3>
              <p className={`${WORDS} mt-1 ${on ? "" : "max-lg:hidden"}`}>{words}</p>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
