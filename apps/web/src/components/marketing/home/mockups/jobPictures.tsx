import type { ReactNode } from "react";
import { MessageCircle, Pause, Phone, PhoneForwarded, PhoneMissed, UserRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { StatusPill, Tag } from "./kit";

/**
 * One small picture per kind of call, in the console's own states, on made-up people. Each says
 * the whole job from its start to what the owner gets, so the line under it can stay one line.
 * Set at reading size: these are looked at on a phone.
 */

function Row({ icon: Icon, title, note, end, step }: { icon?: LucideIcon; title: ReactNode; note?: ReactNode; end?: ReactNode; step?: 1 | 2 | 3 | 4 }) {
  return (
    <span className={`flex items-center gap-3 rounded-2xl border border-line bg-surface px-3 py-2.5 ${step ? `mk-rise mk-s${step}` : ""}`}>
      {Icon ? <Icon className="size-5 shrink-0 text-ink-muted" strokeWidth={1.75} /> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-5 wrap-anywhere text-ink">{title}</span>
        {note ? <span className="block text-sm leading-5 text-ink-muted">{note}</span> : null}
      </span>
      {end}
    </span>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <span className="flex w-full flex-col gap-2">{children}</span>;
}

/**
 * One day on a line, with three calls where they fell: the agent answers at any hour
 * (`agents/business_hours.py`). The shaded ends are the hours a shop is shut.
 */
export function AnswersPicture() {
  const calls = [
    { at: "7:02 am", said: "Is the AC in stock?", end: "Answered" },
    { at: "2:15 pm", said: "Open on Saturday?", end: "Answered" },
    { at: "11:47 pm", said: "Fridge not cooling", end: "Visit booked" },
  ] as const;
  return (
    <span className="block w-full">
      <span className="relative block h-9">
        <span className="absolute inset-x-0 top-3 flex h-3 overflow-hidden rounded-full bg-brand-soft">
          <span className="w-[40%] bg-ink/15" />
          <span className="flex-1" />
          <span className="w-[14%] bg-ink/15" />
        </span>
        {["left-[29%]", "left-[59%]", "left-[97%]"].map((place, i) => (
          <span key={place} className={`mk-rise mk-s${i + 1} absolute top-2 ${place} size-5 -translate-x-1/2 rounded-full border-4 border-surface bg-brand`} />
        ))}
      </span>
      <span className="flex justify-between text-sm text-ink-muted">
        <span>Shop closed</span>
        <span>Open</span>
        <span>Closed</span>
      </span>
      <span className="mt-4 flex flex-col divide-y divide-line rounded-2xl border border-line bg-surface px-4">
        {calls.map(({ at, said, end }) => (
          <span key={at} className="flex flex-wrap items-center gap-x-3 py-2.5 text-[15px] leading-5">
            <span className="w-[4.25rem] shrink-0 text-sm tabular-nums text-ink-muted">{at}</span>
            <span className="flex-1 text-ink">{said}</span>
            <span className="hidden sm:block">
              <Tag tone="emerald">{end}</Tag>
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}

/** One call, five minutes on, no retries: `follow_ups/starters._missed_call_steps`. */
export function MissedPicture() {
  return (
    <Rows>
      <Row icon={PhoneMissed} title="Missed call" note="6:10 pm" step={1} />
      <Row icon={Phone} title="Agent called back" note="6:15 pm" step={2} end={<Tag tone="emerald">Answered</Tag>} />
      <Row icon={UserRound} title="Wants a visit" note="Saturday" step={3} end={<StatusPill status="interested" />} />
    </Rows>
  );
}

export function EnquiryPicture() {
  return (
    <span className="block w-full">
      <span className="mk-rise mk-s1 block rounded-2xl border border-line bg-surface p-3.5">
        <span className="block text-sm text-ink-muted">Your website form</span>
        <span className="mt-2 block rounded-lg bg-app px-3 py-1.5 text-[15px] text-ink">Sneha Rao</span>
        <span className="mt-1.5 block rounded-lg bg-app px-3 py-1.5 text-[15px] text-ink">+91 98XXX XX456</span>
      </span>
      <span className="ml-7 block h-4 w-px bg-ink/25" />
      <Row icon={Phone} title="Agent called Sneha" note="Wants a 2 BHK" step={3} end={<StatusPill status="hot" />} />
    </span>
  );
}

/** A list being called, as the campaign's own screen counts it. The counts add up to the list. */
export function ListPicture() {
  const parts = [
    { label: "Spoke to the agent", n: 152, w: "w-[63%]", tone: "bg-brand" },
    { label: "No answer", n: 41, w: "w-[17%]", tone: "bg-chart-warn" },
    { label: "Not called yet", n: 41, w: "w-[17%]", tone: "bg-chart-neutral" },
    { label: "Do not call", n: 6, w: "w-[3%]", tone: "bg-chart-danger" },
  ] as const;
  return (
    <span className="block w-full rounded-2xl border border-line bg-surface p-4">
      <span className="flex items-start justify-between gap-3">
        <span>
          <span className="block text-[15px] leading-5 text-ink">Open day invitations</span>
          <span className="block text-sm leading-5 text-ink-muted">240 people</span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm text-ink">
          <Pause className="size-3.5" />
          Pause
        </span>
      </span>
      <span className="mk-rise mk-s2 mt-4 flex h-2.5 overflow-hidden rounded-full">
        {parts.map(({ label, w, tone }) => (
          <span key={label} className={`block h-full ${w} ${tone}`} />
        ))}
      </span>
      <span className="mt-3.5 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
        {parts.map(({ label, n, tone }) => (
          <span key={label} className="flex items-center gap-2 text-sm leading-5 text-ink-muted">
            <span className={`size-2 shrink-0 rounded-full ${tone}`} />
            <span className="flex-1">{label}</span>
            <span className="text-[15px] tabular-nums text-ink">{n}</span>
          </span>
        ))}
      </span>
    </span>
  );
}

export function ReminderPicture() {
  return (
    <span className="block w-full">
      <span className="flex justify-between gap-1 rounded-2xl border border-line bg-surface p-2 text-center">
        {["Wed", "Thu", "Fri", "Sat", "Sun"].map((day, i) => (
          <span
            key={day}
            className={`flex min-w-0 flex-1 flex-col rounded-xl py-1.5 ${
              day === "Sat" ? "bg-action text-on-action" : day === "Fri" ? "bg-brand-soft text-ink" : "text-ink-muted"
            }`}
          >
            <span className="text-sm leading-5">{day}</span>
            <span className="text-lg leading-6 tabular-nums">{14 + i}</span>
          </span>
        ))}
      </span>
      <span className="mt-2 flex flex-col gap-2">
        <Row icon={MessageCircle} title="WhatsApp on Friday" step={1} end={<Tag>Sent</Tag>} />
        <Row icon={Phone} title="Then a call" step={2} end={<Tag tone="emerald">Coming</Tag>} />
      </span>
    </span>
  );
}

export function HandoverPicture() {
  const who = "flex size-14 items-center justify-center rounded-full border border-line bg-surface text-ink";
  return (
    <span className="block w-full">
      <span className="mx-auto block w-fit rounded-2xl bg-surface px-3.5 py-2 text-[15px] text-ink ring-1 ring-line">
        “Can I speak to someone?”
      </span>
      <span className="mt-5 flex items-start justify-center">
        <span className="flex w-20 flex-col items-center gap-1.5 text-sm text-ink-muted">
          <span className={who}>
            <UserRound className="size-6" strokeWidth={1.5} />
          </span>
          Caller
        </span>
        <span className="mt-7 h-px max-w-16 flex-1 bg-brand" />
        <span className="mk-rise mk-s2 flex w-20 flex-col items-center gap-1.5 text-sm text-ink">
          <span className="flex size-14 items-center justify-center rounded-full bg-action text-on-action">
            <PhoneForwarded className="size-6" strokeWidth={1.5} />
          </span>
          Your phone
        </span>
      </span>
      <span className="mk-rise mk-s3 mt-4 block text-center text-sm text-ink-muted">Asked about the fee</span>
    </span>
  );
}

export function LanguagesPicture() {
  return (
    <span className="flex w-full flex-col gap-2">
      <span className="mk-rise mk-s1 self-start rounded-2xl rounded-bl-sm border border-line bg-surface px-3.5 py-2">
        <span className="block text-sm leading-5 text-ink-muted">Caller, in Hindi</span>
        <span className="block text-[15px] leading-5 text-ink">Are you open on Sunday?</span>
      </span>
      <span className="mk-rise mk-s2 self-end rounded-2xl rounded-br-sm bg-brand-soft px-3.5 py-2">
        <span className="block text-sm leading-5 text-ink-muted">Agent, in Hindi</span>
        <span className="block text-[15px] leading-5 text-ink">Yes, from 10 to 2.</span>
      </span>
      <span className="mk-rise mk-s3 mt-1 flex flex-wrap gap-1.5">
        {["Telugu", "Hindi", "English"].map((name) => (
          <span
            key={name}
            className={`rounded-full px-3 py-1 text-sm ${name === "Hindi" ? "bg-action text-on-action" : "border border-line bg-surface text-ink-muted"}`}
          >
            {name}
          </span>
        ))}
      </span>
    </span>
  );
}

/* ---------------------------------------------------------------- setting up */

export function TellPicture() {
  return (
    <Rows>
      <Row title="Are you open on Sundays?" note="10 am to 2 pm" step={1} />
      <Row title="Do you deliver at home?" note="Yes, the next day" step={2} />
    </Rows>
  );
}

export function TestPicture() {
  return (
    <Rows>
      <Row icon={Phone} title="Your agent is calling you" note="Test call" step={1} end={<Tag tone="emerald">Pick up</Tag>} />
      <Row title="Say the timings first" note="A change you make" step={2} end={<Tag>Saved</Tag>} />
    </Rows>
  );
}

export function LivePicture() {
  return (
    <Rows>
      <Row icon={PhoneForwarded} title="Forward your number" note="Customers call the same one" step={1} />
      <Row icon={Phone} title="Or a new number" note="Rented through us" step={2} end={<Tag tone="emerald">Live</Tag>} />
    </Rows>
  );
}
