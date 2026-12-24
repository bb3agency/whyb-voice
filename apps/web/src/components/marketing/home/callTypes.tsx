"use client";

import { useState, type ReactNode } from "react";

import { TRAY, WORDS } from "./frame";
import { AppointmentsVignette, FollowUpVignette } from "./mockups/capabilityVignettes";
import { Turn } from "./mockups/callCards";
import { CampaignBoardMock, CLINIC_TURNS } from "./mockups/featureMockups";
import { HandoverPicture, LanguagesPicture } from "./mockups/jobPictures";
import { MaskedPhone, StatusPill, Tag } from "./mockups/kit";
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
    piece: (
      <span className="flex flex-col gap-2">
        {CLINIC_TURNS.slice(1, 5).map((turn) => (
          <Turn key={turn.en} {...turn} />
        ))}
      </span>
    ),
  },
  {
    name: "Calls back missed calls",
    // One call, five minutes on, no retries: `follow_ups/starters._missed_call_steps`.
    words: "It calls the person back once, five minutes later, in calling hours.",
    screen: "Call-backs",
    state: "Done",
    piece: (
      <span className="flex flex-col gap-3 rounded-lg border border-line p-4">
        <span className="flex items-center justify-between gap-3">
          <MaskedPhone />
          <Tag tone="amber">Missed</Tag>
        </span>
        <span className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <span className="text-[13px] font-semibold text-ink">Called back</span>
          <Tag tone="emerald">Answered</Tag>
        </span>
        <span className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <span className="text-[13px] font-semibold text-ink">Wants a visit on Saturday</span>
          <StatusPill status="interested" />
        </span>
      </span>
    ),
  },
  {
    name: "Calls new enquiries",
    // The call step's `retries` is the owner's and starts at none (`follow_ups/definition`).
    words: "It calls people who fill in your form. You choose how many times it tries.",
    screen: "Follow-ups",
    state: "Answered",
    piece: <FollowUpVignette />,
  },
  {
    name: "Calls a list",
    words: "Add your list and press start. It tries again when no one picks up.",
    screen: "Campaigns",
    state: "Running",
    piece: <CampaignBoardMock />,
  },
  {
    name: "Sends reminders",
    words: "It calls before an appointment or a due date, and notes who is coming.",
    screen: "Appointments",
    state: "Booked",
    piece: <AppointmentsVignette />,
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
      className="relative flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-6 [scrollbar-width:none] sm:px-8 lg:block lg:min-h-[36rem] lg:overflow-visible lg:pt-4 lg:pb-8 [&::-webkit-scrollbar]:hidden"
    >
      {TYPES.map(({ name, words, screen, state, piece }, i) => {
        const on = i === chosen;
        return (
          <li
            key={name}
            className="flex w-[min(17.5rem,76vw)] shrink-0 snap-center flex-col-reverse justify-end sm:w-80 lg:block lg:w-1/2 lg:pr-12"
          >
            <div className="pt-5 lg:pt-0 lg:pb-5">
              <h3>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen(i)}
                  className={`w-full cursor-pointer rounded-sm text-left text-lg leading-6 font-emphasis transition-colors duration-(--duration-fast) ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong max-lg:text-ink lg:py-1 lg:text-2xl lg:leading-8 lg:font-normal ${
                    on ? "text-ink" : "text-ink-faint hover:text-ink"
                  }`}
                >
                  {name}
                </button>
              </h3>
              <p className={`${WORDS} mt-1.5 max-w-sm ${on ? "" : "lg:hidden"}`}>{words}</p>
            </div>
            <MockStage
              className={`${TRAY} flex h-[19rem] justify-center px-4 pt-6 lg:absolute lg:top-0 lg:right-3 lg:bottom-3 lg:h-auto lg:w-[calc(50%-1rem)] lg:px-10 lg:pt-14 lg:transition-opacity lg:duration-(--duration-base) lg:ease-out ${
                on ? "" : "lg:invisible lg:opacity-0"
              }`}
            >
              {/* A phone, cut by the tray's foot: the picture is the top of a screen. */}
              <div className="flex h-[34rem] w-full max-w-[21rem] flex-col overflow-hidden rounded-t-[1.75rem] border border-b-0 border-line bg-surface">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-4 pb-3">
                  <span className="relative size-9 shrink-0 overflow-hidden rounded-[34%] rounded-br-none">
                    <img src="/brand/home/voice.webp" alt="" width={720} height={720} loading="lazy" className="size-full" />
                  </span>
                  <span className="flex-1 text-[15px] font-emphasis text-ink">{screen}</span>
                  <span className="text-[13px] text-ink-muted">{state}</span>
                </span>
                <span className="block px-3 pb-3">{piece}</span>
              </div>
            </MockStage>
          </li>
        );
      })}
    </ul>
  );
}
