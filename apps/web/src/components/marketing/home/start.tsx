import type { ReactNode } from "react";

import { Head, NAME, Section, TRAY, WORDS } from "./frame";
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
      <ol className="grid gap-x-3 gap-y-8 px-4 pb-10 sm:px-8 lg:grid-cols-3 lg:px-3 lg:pb-16">
        {STEPS.map(({ name, words, picture }, i) => (
          <li key={name} className="flex flex-col max-lg:flex-col-reverse max-lg:justify-end">
            <MockStage className={`${TRAY} flex items-center justify-center p-4 max-lg:mt-4 lg:min-h-52 lg:px-6`}>{picture}</MockStage>
            <div className="lg:mt-4 lg:px-5">
              <h3 className={NAME}>
                {i + 1}. {name}
              </h3>
              <p className={`${WORDS} mt-1`}>{words}</p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
