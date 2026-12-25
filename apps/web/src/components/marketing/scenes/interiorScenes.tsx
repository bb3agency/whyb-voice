import { CalendarCheck } from "lucide-react";

import { Tag } from "@/components/marketing/home/mockups/kit";

import { enters, Step, Swap, Then, VoiceBubble, type Beat } from "./parts";
import { Scene } from "./scene";

/** The scenes of `/solutions`, `/industries` and `/why-whyb-voice`, by the rules of `scenes.tsx`. */

const JOBS = [
  "Answer the phone",
  "Follow up an enquiry",
  "Ask who is interested",
  "Book a time",
  "Pass the lead on",
  "Answer questions",
] as const;

/** The six jobs, ticked off one by one. */
export function JobsScene() {
  return (
    <Scene label="Six jobs on a list: answering, following up, asking who is interested, booking a time, passing the lead on and answering questions. The agent does each one.">
      <span className="block rounded-2xl border border-line bg-surface p-4">
        <span className="flex items-center gap-3 text-base text-ink">
          <VoiceBubble className="size-10" />
          Your agent’s list
        </span>
        <span className="mt-2 block divide-y divide-line">
          {JOBS.map((job, i) => (
            <span key={job} className="flex flex-wrap items-center justify-between gap-x-3 py-3 text-base leading-5 text-ink last:pb-0">
              {job}
              <span className="ml-auto">
                <Swap beat={(i + 1) as Beat} from={<span className="text-sm text-ink-faint">Waiting</span>} to={<Tag tone="emerald">Done</Tag>} />
              </span>
            </span>
          ))}
        </span>
      </span>
    </Scene>
  );
}

/** A caller asks for a time, the calendar is looked at, and the free one is taken. */
export function BookScene() {
  const slot = "flex min-h-11 flex-1 items-center justify-between gap-2 rounded-lg px-3 py-2 text-base leading-5";
  return (
    <Scene label="A caller asks to come on Tuesday evening. The agent looks at your calendar, finds 6 pm free, and adds the visit while the caller is still on the line.">
      <span className="flex justify-start">
        <span className="rounded-2xl rounded-bl-sm border border-line bg-surface px-4 py-2.5 text-base text-ink">Can I come on Tuesday evening?</span>
      </span>
      <Then beat={1} />
      <span className={`block rounded-2xl border border-line bg-surface p-4 ${enters(2)}`}>
        <span className="block text-sm text-ink-muted">Your calendar, Tuesday</span>
        <span className="mt-3 flex flex-col gap-2">
          {["4 pm", "5 pm"].map((time) => (
            <span key={time} className="flex items-center gap-3">
              <span className="w-11 shrink-0 text-sm text-ink-muted tabular-nums">{time}</span>
              <span className={`${slot} bg-app text-ink-muted`}>Busy</span>
            </span>
          ))}
          <span className="flex items-center gap-3">
            <span className="w-11 shrink-0 text-sm text-ink-muted tabular-nums">6 pm</span>
            <span className={`${slot} bg-brand-soft/60 text-ink`}>
              <Swap beat={5} from={<span className="text-ink-muted">Free</span>} to="Kavya, a visit" />
            </span>
          </span>
        </span>
      </span>
      <Then beat={6} />
      <Step icon={CalendarCheck} tone="go" title="Booked during the call" beat={7} />
    </Scene>
  );
}

const QUESTIONS = [
  ["At a clinic", "How soon do you need to be seen?"],
  ["At a property office", "Which area, and how many bedrooms?"],
  ["At an insurance office", "When is your current policy due?"],
  ["At a coaching centre", "Which course, and which year?"],
] as const;

/** One agent, and what it asks in each trade. */
export function QuestionsScene() {
  return (
    <Scene label="The same agent asks a different question in each trade: how soon a patient needs to be seen, which area and how many bedrooms, when a policy is due, which course and which year.">
      <span className="flex flex-col gap-4">
        {QUESTIONS.map(([where, question], i) => (
          <span key={where} className={`flex justify-end ${enters((i * 2) as Beat)}`}>
            <span className="rounded-2xl rounded-br-sm bg-surface px-4 py-2.5 text-base text-ink">
              <span className="block text-sm text-ink-muted">{where}</span>
              {question}
            </span>
          </span>
        ))}
        <span className="flex justify-end">
          <span className="rounded-3xl rounded-br-md bg-surface p-2">
            <VoiceBubble className="size-12" />
          </span>
        </span>
      </span>
    </Scene>
  );
}

const DAY = [
  { when: "11 am, several calls at once", alone: "One at a time" },
  { when: "9 pm, after you close", alone: "No answer" },
  { when: "Sunday", alone: "No answer" },
  { when: "A festival day", alone: "No answer" },
] as const;

/** The same day twice: one person at the desk, and an agent. */
export function DayScene() {
  const pair = "flex gap-3 *:flex-1";
  return (
    <Scene label="One day, twice. With one person at the desk, several calls at 11 am are taken one at a time, and calls after closing, on a Sunday or on a festival day get no answer. With the agent, each of them is answered.">
      <span className="block rounded-2xl border border-line bg-surface p-4">
        <span className={`${pair} pb-3 text-base leading-5 text-ink`}>
          <span>One person</span>
          <span>With the agent</span>
        </span>
        <span className="block divide-y divide-line border-t border-line">
          {DAY.map(({ when, alone }, i) => (
            <span key={when} className="block py-3 last:pb-0">
              <span className="block text-sm text-ink-muted">{when}</span>
              <span className={`${pair} mt-1.5 items-center`}>
                <span className={enters((i * 2) as Beat)}>
                  <Tag tone="amber">{alone}</Tag>
                </span>
                <span className={enters((i * 2 + 1) as Beat, "sc-pop")}>
                  <Tag tone="emerald">Answered</Tag>
                </span>
              </span>
            </span>
          ))}
        </span>
      </span>
    </Scene>
  );
}
