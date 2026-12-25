"use client";

import { useState, type ReactNode } from "react";

import { LIGHT, lightPart, THUMB_CARD, THUMB_ROW, TRAY, WORDS } from "./frame";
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
 * The calls an agent takes and makes, one name each, with the console's own rows beside it.
 *
 * ONE LIST, TWO LAYOUTS. On a phone it is a row of cards moved with a thumb, every card
 * complete. From `lg` the names stand in a column and the chosen one's picture fills the tray
 * beside them. The words are in the page once either way, so nothing is said twice to a
 * search engine or a screen reader.
 */
const TYPES: readonly { name: string; words: string; screen: string; state: string; piece: ReactNode }[] = [
  {
    name: "Answers your phone",
    words: "It answers from what you told it, and writes down what the caller wanted.",
    screen: "Front desk",
    state: "On the line",
    piece: <AnswerPicture />,
  },
  {
    name: "Calls back missed calls",
    // One call, five minutes on, no retries: `follow_ups/starters._missed_call_steps`.
    words: "It calls the person back once, five minutes later, in calling hours.",
    screen: "Call-backs",
    state: "Done",
    piece: <MissedPicture />,
  },
  {
    name: "Calls new enquiries",
    // The call step's `retries` is the owner's and starts at none (`follow_ups/definition`).
    words: "It calls people who fill in your form. You choose how many times it tries.",
    screen: "Follow-ups",
    state: "Answered",
    piece: <EnquiryPicture />,
  },
  {
    name: "Calls a list",
    words: "Add your list and press start. It tries again when no one picks up.",
    screen: "Campaigns",
    state: "Running",
    piece: <ListPicture />,
  },
  {
    name: "Sends reminders",
    words: "It calls before an appointment or a due date, and notes who is coming.",
    screen: "Appointments",
    state: "Booked",
    piece: <ReminderPicture />,
  },
  {
    name: "Passes calls to you",
    words: "When a caller asks for a person, it puts them through to your phone.",
    screen: "Front desk",
    state: "On the line",
    piece: <HandoverPicture />,
  },
  {
    name: "Speaks three languages",
    words: "Telugu, Hindi and English. It changes when the caller does.",
    screen: "Front desk",
    state: "On the line",
    piece: <LanguagesPicture />,
  },
];

export function CallTypes() {
  const [chosen, setChosen] = useState(0);
  return (
    <ul
      className={`relative flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 pb-1.5 ${THUMB_ROW} [scrollbar-width:none] sm:px-8 lg:block lg:min-h-[36rem] lg:overflow-visible lg:pt-4 lg:pb-8 [&::-webkit-scrollbar]:hidden`}
    >
      {TYPES.map(({ name, words, screen, state, piece }, i) => {
        const on = i === chosen;
        return (
          <li
            key={name}
            className={`flex shrink-0 snap-start flex-col-reverse justify-end ${THUMB_CARD} lg:block lg:w-1/2 lg:pr-12`}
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
              style={lightPart(i)}
              // A phone draws each picture as it comes near: the tray holds its height, so nothing
              // moves, and the letters of a language are not fetched before a line in it is close.
              className={`${TRAY} ${LIGHT} flex h-[27rem] justify-center p-4 max-lg:h-auto max-lg:min-h-[19.5rem] max-lg:flex-1 max-lg:rounded-none max-lg:border-0 max-lg:[content-visibility:auto] lg:absolute lg:top-0 lg:right-3 lg:bottom-3 lg:h-auto lg:w-[calc(50%-1rem)] lg:p-8 lg:transition-opacity lg:duration-(--duration-base) lg:ease-out ${
                on ? "" : "lg:invisible lg:opacity-0"
              }`}
            >
              {/* One inset all round, and as tall as what it holds. `my-auto` centres it in the
                  tray and gives way to the top edge when a long call is taller than the tray. */}
              <div className="my-auto flex w-full max-w-[21rem] flex-col lg:max-w-[23rem] gap-4 rounded-3xl lg:border lg:border-line lg:bg-surface lg:p-4">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 max-lg:hidden">
                  <span className="relative size-9 shrink-0 overflow-hidden rounded-[34%] rounded-br-none">
                    <img src="/brand/home/voice-small.webp" alt="" width={400} height={400} loading="lazy" className="size-full" />
                  </span>
                  <span className="flex-1 text-[15px] font-emphasis text-ink">{screen}</span>
                  <span className="text-[13px] text-ink-muted">{state}</span>
                </span>
                {piece}
              </div>
            </MockStage>
          </li>
        );
      })}
    </ul>
  );
}
