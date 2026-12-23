import { useId, type ReactNode } from "react";
import { Check, PhoneIncoming, PhoneOutgoing } from "lucide-react";

import { ResultChip } from "@/components/console/resultChip";
import { Waveform } from "@/components/marketing/home/mockups/kit";
import { FIRST_WORKS, jobCard, type FirstWorkJob } from "@/lib/firstAgent";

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
    <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2">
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
  );
}

/**
 * One job: a real radio, its name, and a drawing of the work. The one chosen comes forward (white,
 * a green edge, a tick); the other lies back on the tinted ground. The drawing is an example and
 * says so, and it is kept out of the radio's name: a screen reader hears the job's one line instead.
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
      className={`press flex cursor-pointer flex-col gap-2 rounded-card border px-3 py-2.5 transition-[background-color,border-color,box-shadow] duration-(--duration-fast) has-[:disabled]:cursor-default has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-app ${
        checked
          ? "border-brand-strong bg-surface shadow-[inset_0_0_0_1px_var(--brand-strong)]"
          : "border-transparent bg-app hover:border-ink-faint"
      }`}
    >
      <span className="flex items-center gap-2.5">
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
        <span
          aria-hidden
          className={`grid size-5 shrink-0 place-items-center rounded-full border transition-colors duration-(--duration-fast) ${
            checked ? "border-brand-strong bg-brand-strong text-white" : "border-ink-faint bg-surface"
          }`}
        >
          <Check
            className={`size-3 transition-[opacity,transform] duration-(--duration-fast) ease-out motion-reduce:transition-none ${
              checked ? "" : "scale-75 opacity-0"
            }`}
            strokeWidth={3.5}
          />
        </span>
        <span className="min-w-0 text-body font-semibold text-ink">{card.title}</span>
      </span>
      <span aria-hidden className="flex flex-col">
        {job === "answer_calls" ? <CallAnswered /> : <ListRung />}
      </span>
      <span id={lineId} hidden>
        {card.line}
      </span>
    </label>
  );
}

/** The drawing's first line: what it is an example of, and one fact about it. */
function ExampleHead({ icon, title, fact }: { icon: ReactNode; title: string; fact: string }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-ink-muted">
      {icon}
      {title}
      <span className="ml-auto whitespace-nowrap tabular-nums">{fact}</span>
    </span>
  );
}

/** Someone rings and is answered, in the call page's own bubbles: the caller right, the agent left. */
function CallAnswered() {
  return (
    <>
      <ExampleHead icon={<PhoneIncoming className="size-3.5 text-brand-strong" />} title="Example call" fact="0:08" />
      <span className="mt-1.5 self-end rounded-xl rounded-br-sm bg-ink/[0.07] px-2.5 py-1 text-xs text-ink">
        Are you open on Sunday?
      </span>
      <span className="mt-2 flex items-center gap-2 self-start rounded-xl rounded-bl-sm bg-brand-soft px-2.5 py-1 text-xs text-ink">
        <Waveform bars={5} size="sm" className="h-4! shrink-0" />
        Yes, ten to two. Shall I book you in?
      </span>
    </>
  );
}

/** A list worked through: two called, each with what came of it, and the third ringing. */
function ListRung() {
  return (
    <>
      <ExampleHead
        icon={<PhoneOutgoing className="size-3.5 text-brand-strong" />}
        title="Example list"
        fact="2 of 3 called"
      />
      <span className="mt-1 flex flex-col divide-y divide-ink/10 text-xs text-ink">
        <Person name="Kavya Reddy">
          <ResultChip family="interested" className="text-xs! leading-4!">
            Interested
          </ResultChip>
        </Person>
        <Person name="Sai Charan">
          <ResultChip family="callback" className="text-xs! leading-4!">
            Call-back booked
          </ResultChip>
        </Person>
        <Person name="Imran Shaik">
          <span className="text-ink-muted">Ringing now</span>
        </Person>
      </span>
    </>
  );
}

function Person({ name, children }: { name: string; children: ReactNode }) {
  return (
    <span className="flex min-h-6 items-center justify-between gap-2 whitespace-nowrap">
      {name}
      {children}
    </span>
  );
}
