"use client";

import { useState, type ReactNode } from "react";

import type { LightName } from "@/lib/light/palettes";

import { lightTray, THUMB_ROW, THUMB_WIDTH, TRAY, WORDS } from "./frame";
import {
  AnswerPicture,
  EnquiryPicture,
  HandoverPicture,
  LanguagesPicture,
  ListPicture,
  MissedPicture,
  ReminderPicture,
} from "./mockups/jobPictures";
import { MockStage } from "./mockups/stage";

/**
 * The calls an agent takes and makes, one name each, with a picture of it.
 *
 * ONE LIST, TWO LAYOUTS. On a phone it is a row of cards moved with a thumb, every card
 * complete. From `lg` the names stand in a column and the chosen one's picture fills the tray
 * beside them. The words are in the page once either way, so nothing is said twice to a
 * search engine or a screen reader.
 */
const TYPES: readonly { name: string; words: string; piece: ReactNode; light: LightName }[] = [
  {
    name: "Answers your phone",
    words: "It answers from what you told it, and writes down what the caller wanted.",
    piece: <AnswerPicture />,
    light: "sea",
  },
  {
    name: "Calls back missed calls",
    // One call, five minutes on, no retries: `follow_ups/starters._missed_call_steps`.
    words: "It calls the person back once, five minutes later, in calling hours.",
    piece: <MissedPicture />,
    light: "festival",
  },
  {
    name: "Calls new enquiries",
    // The call step's `retries` is the owner's and starts at none (`follow_ups/definition`).
    words: "It calls people who fill in your form. You choose how many times it tries.",
    piece: <EnquiryPicture />,
    light: "evening",
  },
  {
    name: "Calls a list",
    words: "Add your list and press start. It tries again when no one picks up.",
    piece: <ListPicture />,
    light: "garden",
  },
  {
    name: "Sends reminders",
    words: "It calls before an appointment or a due date, and notes who is coming.",
    piece: <ReminderPicture />,
    light: "sunrise",
  },
  {
    name: "Passes calls to you",
    words: "When a caller asks for a person, it puts them through to your phone.",
    piece: <HandoverPicture />,
    light: "green",
  },
  {
    name: "Speaks three languages",
    words: "Telugu, Hindi and English. It changes when the caller does.",
    piece: <LanguagesPicture />,
    light: "sea",
  },
];

export function CallTypes() {
  const [chosen, setChosen] = useState(0);
  return (
    <ul
      className={`relative flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 pb-1.5 ${THUMB_ROW} [scrollbar-width:none] sm:px-8 lg:block lg:min-h-[33rem] lg:overflow-visible lg:pt-4 lg:pb-8 [&::-webkit-scrollbar]:hidden`}
    >
      {TYPES.map(({ name, words, piece, light }, i) => {
        const on = i === chosen;
        return (
          <li
            key={name}
            className={`flex shrink-0 snap-start flex-col-reverse justify-end max-lg:overflow-hidden max-lg:rounded-2xl max-lg:border max-lg:border-line max-lg:bg-app ${THUMB_WIDTH} lg:block lg:w-1/2 lg:pr-12`}
          >
            <div className="max-lg:px-4 max-lg:pt-4 max-lg:pb-5 lg:pb-5">
              <h3>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen(i)}
                  className={`w-full cursor-pointer rounded-sm text-left text-lg leading-6 font-emphasis transition-colors duration-(--duration-fast) ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong max-lg:-my-2 max-lg:py-2.5 max-lg:text-ink lg:py-1 lg:text-2xl lg:leading-8 lg:font-normal ${
                    on ? "text-ink" : "text-ink-faint hover:text-ink"
                  }`}
                >
                  {name}
                </button>
              </h3>
              <p className={`${WORDS} max-w-sm mt-1.5 ${on ? "" : "lg:hidden"}`}>{words}</p>
            </div>
            <MockStage
              style={lightTray(light, i)}
              // A phone draws each picture as it comes near: the tray holds its height, so nothing
              // moves, and the letters of a language are not fetched before a line in it is close.
              className={`${TRAY} flex justify-center p-4 max-lg:min-h-[19.5rem] max-lg:flex-1 max-lg:rounded-none max-lg:border-0 max-lg:[content-visibility:auto] lg:absolute lg:top-0 lg:right-3 lg:bottom-3 lg:h-auto lg:w-[calc(50%-1rem)] lg:p-8 lg:transition-opacity lg:duration-(--duration-base) lg:ease-out ${
                on ? "" : "lg:invisible lg:opacity-0"
              }`}
            >
              {/* `my-auto` centres it in the tray and gives way to the top edge when a long call is
                  taller than the tray. */}
              <div className="my-auto flex w-full max-w-[21rem] flex-col lg:max-w-[26rem]">{piece}</div>
            </MockStage>
          </li>
        );
      })}
    </ul>
  );
}
