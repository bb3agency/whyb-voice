"use client";

import { useState } from "react";

import { Head, NAME, Section, TRAY, TRAY_EDGE, WORDS } from "./frame";

/**
 * The console itself. The pictures are photographs of our real screens on made-up people, taken
 * by `apps/web/scripts/home-pictures.mjs`; take them again when a screen in them changes
 * (`tests/homePictures.test.ts` says so when the menu they show has).
 */
const SCREENS: readonly { name: string; short: string; words: string; file: string; alt: string }[] = [
  {
    name: "Call list",
    short: "Calls",
    words: "Who called, what they wanted and how it ended.",
    file: "calls",
    alt: "The Calls screen: each caller with how the call ended, who took it, its length and the day.",
  },
  {
    name: "Transcript and recording",
    short: "Transcript",
    words: "Read it as it was said or in English, or listen to the call.",
    file: "call",
    alt: "One call opened: the Telugu conversation, a button to listen, and a summary of what the caller asked for.",
  },
  {
    name: "People",
    short: "People",
    words: "Each person shows a stage, so you know who to call first.",
    file: "leads",
    alt: "A clinic's Patients screen: each person with a stage such as New, Booked or Visited, what they asked for, and a button to call.",
  },
];

/** The day they were taken, in their address: a browser keeps a picture for hours, and would show the
 *  screens as they were. Change it with the pictures. */
const TAKEN = "2026-12-29";

export function Screens() {
  const [chosen, setChosen] = useState(0);
  return (
    <Section id="leads">
      <Head title="Every call, written down">You get a summary as soon as a call ends.</Head>
      {/* The switch stands above the picture. Its one line is under the picture on a phone and
          beside the switch on a computer; all three share a cell, so nothing moves. */}
      <div className="grid grid-cols-1 lg:grid-cols-[auto_minmax(0,1fr)]">
        <ul className="mx-1.5 mb-1.5 grid grid-cols-1 gap-1 min-[16rem]:grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))] rounded-[1.75rem] border border-line bg-app p-1 sm:mx-8 sm:mb-3 lg:mr-0 lg:mb-4 lg:ml-3 lg:flex">
          {SCREENS.map(({ name, short }, i) => (
            <li key={name}>
              <h3 className={NAME}>
                <button
                  type="button"
                  aria-pressed={i === chosen}
                  onClick={() => setChosen(i)}
                  className={`min-h-11 w-full cursor-pointer rounded-full border text-center text-base transition-colors duration-(--duration-fast) ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong lg:px-6 ${
                    i === chosen ? "border-line bg-surface text-ink" : "border-transparent text-ink-muted hover:text-ink"
                  }`}
                >
                  <span className="max-lg:hidden">{name}</span>
                  <span className="lg:hidden">{short}</span>
                </button>
              </h3>
            </li>
          ))}
        </ul>
        <div className={`${TRAY_EDGE} lg:col-span-2 lg:row-start-2 lg:px-3 lg:pb-3`}>
          <div className={`${TRAY} relative h-[26rem] sm:h-[24rem] lg:h-[34rem]`}>
            {SCREENS.map(({ name, file, alt }, i) => (
              <picture key={name}>
                <source media="(max-width: 639px)" srcSet={`/brand/home/${file}-phone.webp?${TAKEN}`} width={640} height={1346} />
                <img
                  src={`/brand/home/${file}.webp?${TAKEN}`}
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
        <div className="grid px-4 pt-4 pb-10 sm:px-8 lg:mb-4 lg:items-center lg:justify-items-end lg:py-0">
          {SCREENS.map(({ name, words }, i) => (
            <p key={name} className={`${WORDS} [grid-area:1/1] ${i === chosen ? "" : "invisible"}`}>
              {words}
            </p>
          ))}
        </div>
      </div>
    </Section>
  );
}
