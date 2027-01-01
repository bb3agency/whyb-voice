"use client";

/** MOCK-UP ONLY: the Improve page reworked. Sample figures, no server behind it yet. */

import { ArrowRight, Check, CheckCircle2, ChevronRight, Flame, Hourglass, MessageCircleQuestion, Phone, PhoneCall, Sparkles, Trophy, Undo2, Users, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Drawer } from "@/components/console/drawer";
import { PRIMARY_BUTTON_SM, SECONDARY_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";
import { lightGround } from "@/lib/light/palettes";
import type { Place } from "@/lib/places";

const Mark = ({ place, icon: Icon, big }: { place: Place; icon: LucideIcon; big?: boolean }) => (
  <span aria-hidden data-place={place} className={`grid shrink-0 place-items-center bg-(--place-tint) text-(--place) ${big ? "size-11 rounded-xl" : "size-8 rounded-[0.5625rem]"}`}>
    <Icon className={big ? "size-5.5" : "size-4.5"} />
  </span>
);

function Todo({ place, icon, count, title, sub, action }: { place: Place; icon: LucideIcon; count: string; title: string; sub: string; action: string }) {
  return (
    <li className="flex items-center gap-3.5 rounded-[0.9375rem] bg-surface p-3.5 sm:px-4.5 sm:py-4">
      <Mark place={place} icon={icon} big />
      <div className="min-w-0 flex-1">
        <p className="text-body font-semibold text-ink"><span className="tabular-nums">{count}</span> {title}</p>
        <p className="truncate text-meta text-ink-muted">{sub}</p>
      </div>
      <button type="button" className={`${PRIMARY_BUTTON_SM} shrink-0`}>{action}</button>
    </li>
  );
}

/** Calls with the mistake before the fix and after it: two bars, no percentages. */
type Count = [number, number];
function Since({ before, after }: { before: Count; after: Count | null }) {
  const bar = (name: string, [n, of]: Count, colour: string) => (
    <div key={name} className="flex items-center gap-2.5">
      <span className="w-11 shrink-0 text-ink-muted">{name}</span>
      <span aria-hidden className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface">
        <span className="block h-full rounded-full" style={{ width: `${(n / of) * 100}%`, background: colour }} />
      </span>
      <span className="w-15 shrink-0 text-right tabular-nums text-ink"><b className="font-semibold">{n}</b> of {of}</span>
    </div>
  );
  return (
    <div className="w-full space-y-1.5 text-meta">
      {bar("Before", before, "var(--result-lost)")}
      {after ? bar("Since", after, "var(--result-won)") : <p className="text-ink-muted">No calls yet to check it on</p>}
    </div>
  );
}

type Fix = { place: Place; title: string; before: Count; after: Count | null; was: string; now: string; where: string };
const FIXES: Fix[] = [
  { place: "evening", title: "Moved on too fast", before: [12, 30], after: [0, 18], was: "Great. Now open the app and sign in.", now: "Take your time. Tell me once the icon is on your screen.", where: "Farm Diary campaign, step 2" },
  { place: "sea", title: "Used hard words", before: [9, 30], after: [1, 18], was: "Please initiate the registration process.", now: "Shall we sign up now?", where: "Farm Diary campaign, step 3" },
  { place: "rose", title: "Repeated itself", before: [3, 30], after: null, was: "Do you want to know more about this?", now: "What would you like to know?", where: "Calls to your number" },
];

function FixCard({ fix, onOpen }: { fix: Fix; onOpen: () => void }) {
  return (
    <li>
      <button type="button" data-place={fix.place} onClick={onOpen} aria-haspopup="dialog" className="press flex h-full w-full flex-col rounded-[1.125rem] bg-(--place-tint) p-4 text-left sm:p-4.5">
        <span className="flex w-full items-center gap-2.5">
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">{fix.after ? <Check className="size-4.5" strokeWidth={2.5} /> : <Hourglass className="size-4.5" />}</span>
          <span className="min-w-0 flex-1 text-body font-semibold text-(--place)">{fix.title}</span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-(--place)" />
        </span>
        <span className="mt-3.5 block w-full"><Since before={fix.before} after={fix.after} /></span>
      </button>
    </li>
  );
}

const Heading = ({ children, end }: { children: ReactNode; end?: ReactNode }) => (
  <div className="flex items-center justify-between gap-3"><h2 className="text-heading text-ink">{children}</h2>{end}</div>
);

export function ImproveMock() {
  const [open, setOpen] = useState<Fix | null>(null);
  return (
    <div className="space-y-7 pb-10">
      <section className="space-y-3">
        <Heading>Needs you</Heading>
        <ul style={lightGround("sunrise")} className="space-y-2 rounded-[1.375rem] p-2 sm:p-2.5">
          <Todo place="sunrise" icon={Flame} count="3" title="farmers are ready" sub="Ramesh, Lakshmi and Kiran" action="Call them" />
          <Todo place="festival" icon={MessageCircleQuestion} count="6" title="callers asked one thing" sub="“Does it work without internet?”" action="Answer" />
          <Todo place="sea" icon={Phone} count="2" title="call-backs promised" sub="Next one at 5:00 pm" action="See them" />
        </ul>
      </section>

      <section className="space-y-3">
        <Heading end={<button type="button" className="text-body font-semibold text-brand-strong">See all 6</button>}>Pip fixed these for you</Heading>
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {FIXES.map((fix) => <FixCard key={fix.title} fix={fix} onOpen={() => setOpen(fix)} />)}
        </ul>
      </section>

      <section className="space-y-3">
        <Heading>What works best</Heading>
        <div data-place="garden" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-5">
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface text-(--place)"><Trophy className="size-5.5" /></span>
          <div className="min-w-0 flex-1 basis-52">
            <p className="text-body font-semibold text-ink">January health camp</p>
            <p className="text-body text-ink-muted">20 of 40 people booked. Renewals: 3 of 30.</p>
          </div>
          <button type="button" className={`${SECONDARY_BUTTON_SM} max-sm:w-full max-sm:justify-center`}>Use its opening line</button>
        </div>
      </section>

      <section className="space-y-3">
        <Heading>Checked and fine</Heading>
        <ul className="flex flex-wrap gap-2">
          {([[Phone, "2 numbers"], [Users, "Contact lists"], [Sparkles, "Last week"]] as [LucideIcon, string][]).map(([Icon, label]) => (
            <li key={label}>
              <button type="button" className="press flex items-center gap-2 rounded-full border border-line bg-surface py-2 pl-3 pr-3.5 text-body text-ink touch:min-h-11">
                <Icon aria-hidden className="size-4 text-ink-muted" />
                {label}
                <CheckCircle2 role="img" aria-label="fine" className="size-4 text-brand" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {open ? (
        <Drawer
          open
          onClose={() => setOpen(null)}
          dirty={false}
          initialFocus="container"
          title={open.title}
          footer={
            <>
              <button type="button" className={`${SECONDARY_BUTTON} mr-auto`}><Undo2 aria-hidden className="size-4" />Put it back</button>
              <button type="button" className={SECONDARY_BUTTON} onClick={() => setOpen(null)}>Done</button>
            </>
          }
        >
          <div className="space-y-5">
            <div data-place={open.place} className="rounded-[1.125rem] bg-(--place-tint) p-4"><Since before={open.before} after={open.after} /></div>
            <div className="space-y-2">
              <div className="rounded-[0.9375rem] bg-app p-4"><p className="text-meta text-ink-muted">It used to say</p><p className="mt-1 text-body text-ink-muted line-through decoration-ink-faint">{open.was}</p></div>
              <ArrowRight aria-hidden className="mx-auto size-4 rotate-90 text-ink-faint" />
              <div data-place="green" className="rounded-[0.9375rem] bg-(--place-tint) p-4"><p className="text-meta font-semibold text-(--place)">Now it says</p><p className="mt-1 text-body text-ink">{open.now}</p></div>
            </div>
            <p className="text-meta text-ink-muted">{open.where}</p>
            <button type="button" className="press flex w-full items-center gap-3 rounded-[0.9375rem] border border-line px-4 py-3 text-left text-body font-semibold text-ink">
              <PhoneCall aria-hidden className="size-4.5 text-brand-strong" /><span className="flex-1">Hear the {open.before[0]} calls</span><ChevronRight aria-hidden className="size-4 text-ink-faint" />
            </button>
          </div>
        </Drawer>
      ) : null}
    </div>
  );
}
