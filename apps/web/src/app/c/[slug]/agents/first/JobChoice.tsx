import { useId } from "react";

import { FIRST_WORKS, jobCard, type FirstWorkJob } from "@/lib/firstAgent";

import { AnswersOnlyNotice } from "../../CallingOutNotice";
import { DoneMark } from "./guide";

/** The group that holds the two jobs is a container: beside the agent's card it is narrow while
 *  the window is not, so the two stand side by side by the group's own width. */
export const JOB_GROUP = "@container";

/**
 * WHAT IT DOES FIRST, as two choices that each show the work: a call being answered, and a list
 * being rung. The first card and "What first?" draw the same two.
 */
export function JobChoices({
  name,
  chosen,
  disabled = false,
  onPick,
}: {
  /** The radio group's name. */
  name: string;
  chosen: FirstWorkJob | null;
  disabled?: boolean;
  onPick: (job: FirstWorkJob) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
        {FIRST_WORKS.map((job) => (
          <JobChoice
            key={job}
            job={job}
            name={name}
            checked={chosen === job}
            disabled={disabled}
            onChange={() => onPick(job)}
          />
        ))}
      </div>
      {/* An insurance or finance business hears it here, not after the agent is made. */}
      {chosen === "call_leads" ? <AnswersOnlyNotice /> : null}
    </div>
  );
}

/**
 * One job: a real radio, its name, and a small example of the work. The example is kept out of the
 * radio's name: a screen reader hears the job's one line instead.
 */
function JobChoice({
  job,
  name,
  checked,
  disabled,
  onChange,
}: {
  job: FirstWorkJob;
  name: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  const lineId = useId();
  const card = jobCard(job);
  if (!card) return null;
  return (
    <label
      className={`press flex min-w-0 cursor-pointer flex-col gap-3 rounded-2xl p-3 ring-1 transition-[background-color,box-shadow] duration-(--duration-fast) has-[:disabled]:cursor-default has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-brand ${
        checked ? "bg-brand-soft ring-2 ring-action" : "bg-app ring-line hover:ring-ink-faint"
      }`}
    >
      <span className="flex items-center gap-2.5 px-1 pt-1">
        <input
          type="radio"
          name={name}
          value={card.job}
          checked={checked}
          disabled={disabled}
          onChange={onChange}
          aria-describedby={lineId}
          className="sr-only"
        />
        <card.icon aria-hidden className="size-5 shrink-0 text-brand-strong" />
        <span className="min-w-0 grow text-base leading-6 font-emphasis text-ink">{card.title}</span>
        <DoneMark done={checked} />
      </span>
      <span aria-hidden className="flex grow flex-col gap-1.5 rounded-xl bg-surface p-3 text-sm leading-5 text-ink">
        {job === "answer_calls" ? <CallAnswered /> : <ListRung />}
      </span>
      <span id={lineId} hidden>
        {card.line}
      </span>
    </label>
  );
}

/** Someone rings and is answered. */
function CallAnswered() {
  return (
    <>
      <span className="text-ink-muted">Are you open on Sunday?</span>
      <span>Yes, ten to two. Shall I book you in?</span>
    </>
  );
}

/** A list worked through: each name with what came of the call. */
function ListRung() {
  return (
    <>
      <span className="flex justify-between gap-2">
        <span>Kavya Reddy</span>
        <span className="text-brand-strong">Interested</span>
      </span>
      <span className="flex justify-between gap-2">
        <span>Sai Charan</span>
        <span className="text-ink-muted">Call back</span>
      </span>
    </>
  );
}
