import Link from "next/link";
import type { ReactNode } from "react";

import { Head, NAME, Section, TRAY, WORDS } from "./frame";
import {
  AnswersPicture,
  EnquiryPicture,
  HandoverPicture,
  LanguagesPicture,
  ListPicture,
  MissedPicture,
  ReminderPicture,
} from "./mockups/jobPictures";
import { MockStage } from "./mockups/stage";

/**
 * Everything an agent does on the phone, all of it in view: a picture and one line each. Seven
 * names beside a single picture, which stood here before, hid six of the seven behind a press.
 * On a phone it is one row moved with a thumb, every card complete, so the page stays short.
 * Each name leads to the page that says how the job works.
 */
const JOBS: readonly { name: string; words: string; href: string; picture: ReactNode; wide?: boolean }[] = [
  {
    name: "Answers your phone",
    words: "Day and night, from what you told it about your business.",
    href: "/jobs/receptionist",
    picture: <AnswersPicture />,
    wide: true,
  },
  { name: "Calls back missed calls", words: "Once, five minutes later, in calling hours.", href: "/jobs/missed-call-call-back", picture: <MissedPicture /> },
  {
    name: "Calls new enquiries",
    words: "Someone fills in your form. It calls and asks what they need.",
    href: "/jobs/lead-call",
    picture: <EnquiryPicture />,
  },
  {
    name: "Calls a list",
    words: "Add your list and press start. It tries again when no one picks up.",
    href: "/jobs/campaigns",
    picture: <ListPicture />,
    wide: true,
  },
  { name: "Sends reminders", words: "Before an appointment or a due date. It notes who is coming.", href: "/jobs/reminders", picture: <ReminderPicture /> },
  { name: "Passes the call to you", words: "When a caller asks for a person, it puts them through.", href: "/solutions#answering", picture: <HandoverPicture /> },
  {
    name: "Speaks three languages",
    words: "Telugu, Hindi and English. It changes when the caller does.",
    href: "/telugu",
    picture: <LanguagesPicture />,
  },
];

export function Capabilities() {
  return (
    <Section id="capabilities">
      <Head title="One agent for all your calls">Start with one job. Add more any time.</Head>
      <ul className="flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-10 [scrollbar-width:none] sm:scroll-px-8 sm:px-8 lg:grid lg:grid-cols-3 lg:gap-x-3 lg:gap-y-10 lg:overflow-visible lg:px-3 lg:pb-16 [&::-webkit-scrollbar]:hidden">
        {JOBS.map(({ name, words, href, picture, wide }) => (
          <li key={name} className={`flex w-[min(20rem,82vw)] shrink-0 snap-start flex-col lg:w-auto ${wide ? "lg:col-span-2" : ""}`}>
            <MockStage className={`${TRAY} flex min-h-[17rem] items-center justify-center p-4 ${wide ? "lg:px-20" : "lg:px-6"}`}>
              {picture}
            </MockStage>
            <h3 className={`${NAME} mt-4 lg:px-5`}>
              <Link
                href={href}
                className="rounded-sm underline-offset-4 hover:text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:inline-block touch:py-2"
              >
                {name}
              </Link>
            </h3>
            <p className={`${WORDS} mt-1 lg:px-5`}>{words}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}
