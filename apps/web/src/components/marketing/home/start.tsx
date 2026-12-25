import type { ReactNode } from "react";

import { ScrollRegion } from "@/components/ui";

import { Head, NAME, Section, LIGHT, lightPart, THUMB_CARD, TRAY, WORDS } from "./frame";
import { LivePicture, TellPicture, TestPicture } from "./mockups/jobPictures";
import { MockStage } from "./mockups/stage";

/** How an owner gets from nothing to an answered phone, in the order it happens. */
const STEPS: readonly { name: string; words: string; picture: ReactNode }[] = [
  {
    name: "Tell it about your business",
    words: "Type your timings, prices and the questions people ask.",
    picture: <TellPicture />,
  },
  { name: "Take a test call", words: "It calls your own phone. Change what you do not like.", picture: <TestPicture /> },
  { name: "Go live", words: "Forward the number you have, or take a new one from us.", picture: <LivePicture /> },
];

export function Start() {
  return (
    <Section id="start">
      <Head title="Set up in three steps">All of it from your phone or computer.</Head>
      {/* On a phone, one row moved with a thumb, as the kinds of call are. */}
      <ScrollRegion
        label="The three steps"
        edgeCue={false}
        className="snap-x snap-mandatory scroll-px-4 pb-1.5 max-sm:-mx-[13px] max-sm:scroll-px-[19px] [scrollbar-width:none] sm:scroll-px-8 lg:pb-16 [&::-webkit-scrollbar]:hidden"
      >
        <ol className="flex w-max gap-2 px-4 max-sm:px-[19px] sm:px-8 lg:gap-3 lg:grid lg:w-auto lg:grid-cols-3 lg:px-3">
          {STEPS.map(({ name, words, picture }, i) => (
            <li key={name} className={`flex shrink-0 snap-start flex-col ${THUMB_CARD} lg:w-auto`}>
              <MockStage style={lightPart(i + 3)} className={`${TRAY} ${LIGHT} flex items-center min-h-52 justify-center p-4 max-lg:rounded-none max-lg:border-0 lg:px-6`}>{picture}</MockStage>
              <div className="max-lg:px-4 max-lg:pt-4 max-lg:pb-5 lg:mt-4 lg:px-5">
                <h3 className={NAME}>
                  {i + 1}. {name}
                </h3>
                <p className={`${WORDS} mt-1`}>{words}</p>
              </div>
            </li>
          ))}
        </ol>
      </ScrollRegion>
    </Section>
  );
}
