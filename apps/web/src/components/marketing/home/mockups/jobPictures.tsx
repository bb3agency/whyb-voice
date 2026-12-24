import type { ReactNode } from "react";
import { Pause, Phone, PhoneForwarded } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { founderLine } from "@/lib/founderLines";

import { CLINIC_TURNS } from "./featureMockups";
import { MaskedPhone, StatusPill, Tag } from "./kit";

/**
 * What the phone shows for each kind of call, and the three set-up steps, in the console's own
 * states, on made-up people.
 *
 * Two parts draw all of it, so every picture keeps the same edges: `Said`, one line of a call,
 * and `List`, rows in one box. Neither adds space outside itself: the phone's own padding is the
 * only inset. Words said in Telugu or Hindi are printed in Telugu or Hindi, with the English
 * under them, and come from the founder's line files.
 */

type Step = 1 | 2 | 3 | 4;

const AGENT_SIDE = "self-end rounded-br-sm bg-brand-soft";
const CALLER_SIDE = "self-start rounded-bl-sm border border-line bg-surface";

function Said({ who, words, lang, english, step, className = "" }: { who: "Agent" | "Caller"; words: string; lang?: "te" | "hi"; english?: string; step: Step; className?: string }) {
  return (
    <span className={`mk-rise mk-s${step} max-w-[88%] rounded-2xl px-3.5 py-2.5 ${who === "Agent" ? AGENT_SIDE : CALLER_SIDE} ${className}`}>
      <span lang={lang} className={`block text-[15px] text-pretty text-ink ${lang ? "leading-6" : "leading-5"}`}>
        {words}
      </span>
      {english ? <span className="mt-0.5 block text-[13px] leading-[1.125rem] text-pretty text-ink-muted">{english}</span> : null}
    </span>
  );
}

function Talk({ children }: { children: ReactNode }) {
  return <span className="flex w-full flex-col gap-2">{children}</span>;
}

function List({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`block w-full divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface ${className}`}>{children}</span>;
}

function Row({ icon: Icon, title, note, end, step }: { icon?: LucideIcon; title: ReactNode; note?: ReactNode; end?: ReactNode; step?: Step }) {
  return (
    <span className={`flex items-center gap-3 px-3.5 py-3 ${step ? `mk-rise mk-s${step}` : ""}`}>
      {Icon ? <Icon className="size-5 shrink-0 text-ink-muted" strokeWidth={1.75} /> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-5 wrap-anywhere text-ink">{title}</span>
        {note ? <span className="mt-0.5 block text-[13px] leading-[1.125rem] text-ink-muted">{note}</span> : null}
      </span>
      {end}
    </span>
  );
}

/* ------------------------------------------------------------ kinds of call */

export function AnswerPicture() {
  return (
    <Talk>
      {CLINIC_TURNS.slice(1, 5).map(({ who, te, en }, i) => (
        // A phone shows the question and its answer; a computer, the whole call.
        <Said key={en} who={who} lang="te" words={te} english={en} step={(i + 1) as Step} className={i > 1 ? "max-lg:hidden" : ""} />
      ))}
    </Talk>
  );
}

export function MissedPicture() {
  return (
    <List>
      <Row title="Missed call" note={<MaskedPhone />} step={1} end={<Tag tone="amber">Missed</Tag>} />
      <Row title="Your agent calls back" note="5 minutes later" step={2} end={<Tag tone="emerald">Answered</Tag>} />
      <Row title="Wants a visit" note="Saturday" step={3} end={<StatusPill status="interested" />} />
    </List>
  );
}

export function EnquiryPicture() {
  return (
    <List>
      <Row title="Sneha Rao" note="Website form" step={1} end={<StatusPill status="new" />} />
      <Row title="First call" step={2} end={<Tag tone="amber">No answer</Tag>} />
      <Row title="Second call" step={3} end={<Tag tone="emerald">Answered</Tag>} />
    </List>
  );
}

/** Sample counts, chosen to add up to the 240 people on the list. Widths are their shares. */
const RESULTS = [
  { label: "Answered", count: 152, width: "w-[63%]", tone: "bg-brand" },
  { label: "No answer", count: 41, width: "w-[17%]", tone: "bg-chart-warn" },
  { label: "Not called yet", count: 37, width: "w-[15%]", tone: "bg-line" },
  { label: "Do not call", count: 6, width: "w-[3%]", tone: "bg-chart-danger" },
  { label: "Call failed", count: 4, width: "w-[2%]", tone: "bg-chart-neutral" },
] as const;

export function ListPicture() {
  return (
    <List>
      <Row
        title="Open day"
        note="240 people"
        end={
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-[13px] leading-5 text-ink">
            <Pause className="size-3.5" strokeWidth={2} />
            Pause
          </span>
        }
      />
      <span className="block px-3.5 py-3">
        <span className="mk-rise mk-s1 flex h-2 overflow-hidden rounded-full bg-surface-muted">
          {RESULTS.map(({ label, width, tone }) => (
            <span key={label} className={`block h-full ${width} ${tone}`} />
          ))}
        </span>
        <span className="mt-3 flex flex-col gap-2">
          {RESULTS.map(({ label, count, tone }) => (
            <span key={label} className="flex items-center gap-2.5 text-[15px] leading-5 text-ink-muted">
              <span className={`size-2 shrink-0 rounded-full ${tone}`} />
              <span className="min-w-0 flex-1">{label}</span>
              <span className="text-ink tabular-nums">{count}</span>
            </span>
          ))}
        </span>
      </span>
    </List>
  );
}

export function ReminderPicture() {
  return (
    <List>
      <Row title="Sat, 10:00 am" note="Manasa Rao" step={1} end={<Tag tone="emerald">Coming</Tag>} />
      <Row title="Sat, 11:30 am" note="Manoj Kumar" step={2} end={<Tag tone="emerald">Coming</Tag>} />
      <Row title="Sat, 1:00 pm" note="Harshitha K" step={3} end={<Tag tone="amber">No answer</Tag>} />
    </List>
  );
}

export function HandoverPicture() {
  return (
    <Talk>
      <Said who="Caller" lang="te" words={founderLine("marketing.handover.0")} english="Can I speak to someone about the fee?" step={1} />
      <Said who="Agent" lang="te" words={founderLine("marketing.handover.1")} english="Yes. I am putting you through now." step={2} />
      <List>
        <Row title="Your phone" note="About the fee" step={3} end={<Tag tone="emerald">Connected</Tag>} />
      </List>
    </Talk>
  );
}

/** One caller, who starts in Hindi and goes on in English; the agent goes with them. */
export function LanguagesPicture() {
  return (
    <Talk>
      <Said who="Caller" lang="hi" words={founderLine("marketing.language_and_trade.3")} english="Is the doctor in tomorrow?" step={1} />
      <Said who="Agent" lang="hi" words={founderLine("marketing.languages.0")} english="Yes, from 10 am." step={2} />
      <Said who="Caller" words="Great. Can I come at eleven?" step={3} />
      <Said who="Agent" words="Eleven is open. What name shall I note?" step={4} />
    </Talk>
  );
}

/* ---------------------------------------------------------------- setting up */

export function TellPicture() {
  return (
    <List>
      <Row title="Are you open on Sundays?" note="10 am to 2 pm" step={1} />
      <Row title="Do you deliver at home?" note="Yes, the next day" step={2} />
    </List>
  );
}

export function TestPicture() {
  return (
    <List>
      <Row icon={Phone} title="Your agent is calling you" note="Test call" step={1} end={<Tag tone="emerald">Pick up</Tag>} />
      <Row title="Say the timings first" note="A change you make" step={2} end={<Tag>Saved</Tag>} />
    </List>
  );
}

export function LivePicture() {
  return (
    <List>
      <Row icon={PhoneForwarded} title="Forward your number" note="Customers call the same one" step={1} />
      <Row icon={Phone} title="Or a new number" note="Rented through us" step={2} end={<Tag tone="emerald">Live</Tag>} />
    </List>
  );
}
