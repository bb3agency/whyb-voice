import type { ReactNode } from "react";
import { Phone, PhoneForwarded, UserRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Tag } from "./kit";

/**
 * The pictures for passing a call on, for languages and for the three set-up steps, in the
 * console's own states, on made-up people.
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

const AGENT_SIDE = "self-end rounded-br-sm bg-brand-soft";
const CALLER_SIDE = "self-start rounded-bl-sm border border-line bg-surface";

function Says({ who, words, step }: { who: string; words: string; step: 1 | 2 | 3 | 4 }) {
  const agent = who.startsWith("Agent");
  return (
    <span
      className={`mk-rise mk-s${step} max-w-[88%] rounded-2xl px-3.5 py-2 ${agent ? AGENT_SIDE : CALLER_SIDE}`}
    >
      <span className="block text-sm leading-5 text-ink-muted">{who}</span>
      <span className="block text-[15px] leading-5 text-ink">{words}</span>
    </span>
  );
}

export function HandoverPicture() {
  const who = "flex size-14 items-center justify-center rounded-full";
  return (
    <span className="flex w-full flex-col gap-2">
      <Says who="Caller" words="Can I speak to someone about the fee?" step={1} />
      <Says who="Agent" words="Yes. I will put you through now." step={2} />
      <span className="mk-rise mk-s3 mt-3 flex items-start justify-center rounded-2xl border border-line py-5">
        <span className="flex w-20 flex-col items-center gap-1.5 text-sm text-ink-muted">
          <span className={`${who} border border-line text-ink`}>
            <UserRound className="size-6" strokeWidth={1.5} />
          </span>
          Caller
        </span>
        <span className="mt-7 h-px max-w-16 flex-1 bg-brand" />
        <span className="flex w-20 flex-col items-center gap-1.5 text-sm text-ink">
          <span className={`${who} bg-action text-on-action`}>
            <PhoneForwarded className="size-6" strokeWidth={1.5} />
          </span>
          Your phone
        </span>
      </span>
    </span>
  );
}

export function LanguagesPicture() {
  return (
    <span className="flex w-full flex-col gap-2">
      <Says who="Caller, in Hindi" words="Are you open on Sunday?" step={1} />
      <Says who="Agent, in Hindi" words="Yes, from 10 to 2." step={2} />
      <Says who="Caller, in English" words="Can I come at eleven?" step={3} />
      <Says who="Agent, in English" words="Eleven is open. What name shall I note?" step={4} />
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
