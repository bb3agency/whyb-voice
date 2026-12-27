import type { ReactNode } from "react";

import { ScrollRegion } from "@/components/scrollRegion";
import type { LightName } from "@/lib/light/palettes";

import { Head, NAME, Section, lightTray, THUMB_WIDTH, TRAY, WORDS } from "./frame";
import { LivePicture, TellPicture, TestPicture } from "./mockups/jobPictures";
import { MockStage } from "./mockups/stage";

/** How an owner gets from nothing to an answered phone, in the order it happens. */
const STEPS: readonly { name: string; words: string; picture: ReactNode; light: LightName }[] = [
  {
    name: "Tell it about your business",
    words: "Type your timings, prices and the questions people ask.",
    picture: <TellPicture />,
    light: "festival",
  },
  { name: "Take a test call", words: "It calls your own phone. Change what you do not like.", picture: <TestPicture />, light: "evening" },
  { name: "Go live", words: "Forward the number you have, or take a new one from us.", picture: <LivePicture />, light: "garden" },
];

export function Start() {
  return (
    <Section id="start">
      <Head title="Set up in three steps">All of it from your phone or computer.</Head>
      {/* On a phone, one row moved with a thumb, as the kinds of call are. */}
      <ScrollRegion
        label="The three steps"
        edgeCue={false}
        className="snap-x snap-mandatory scroll-px-4 pb-1.5 sm:pb-3 max-sm:-mx-[13px] max-sm:scroll-px-[19px] [scrollbar-width:none] sm:scroll-px-8 [&::-webkit-scrollbar]:hidden"
      >
        <ol className="flex w-max gap-2 px-4 max-sm:px-[19px] sm:px-8 lg:grid lg:w-auto lg:grid-cols-3 lg:px-3">
          {STEPS.map(({ name, words, picture, light }, i) => (
            <li key={name} className={`flex shrink-0 snap-start flex-col ${TRAY} ${THUMB_WIDTH}`}>
              <MockStage style={lightTray(light, i + 3)} className="flex min-h-52 items-center justify-center p-4 lg:min-h-64 lg:px-5">{picture}</MockStage>
              <div className="px-4 pt-4 pb-5 lg:px-5 lg:pb-6">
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
