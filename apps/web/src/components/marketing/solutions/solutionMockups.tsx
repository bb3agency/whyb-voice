import type { ReactNode } from "react";

import { Check, FileText, Search } from "lucide-react";

import { FollowUpMini, CampaignBoardMock } from "@/components/marketing/home/mockups/featureMockups";
import {
  Avatar,
  Chip,
  DrawnButton,
  MaskedPhone,
  Panel,
  StatusPill,
  Tag,
  Window,
  type LeadStatus,
} from "@/components/marketing/home/mockups/kit";

/**
 * One console screen per job on `/solutions`, drawn at marketing scale from the screen
 * named above each function and filled with illustrative data (`home/mockups/kit.tsx`
 * states the rules: masked numbers, no rate or score, the console's words rather than its
 * wire values). Each composition stacks below `lg` and never overlaps its own panels.
 */

/** A toggle drawn in the console's `ToggleSwitch` shape. Static: nothing here is pressable. */
function Toggle({ on }: { on: boolean }) {
  return (
    <span
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full ${
        on ? "bg-brand-strong" : "bg-ink/15"
      }`}
    >
      <span
        className={`absolute h-4 w-4 rounded-full bg-white ${on ? "left-[18px]" : "left-0.5"}`}
      />
    </span>
  );
}

/** A small card heading, in the console's card-title register. */
function CardTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <span className="flex items-center justify-between gap-3">
      <span className="text-[13px] font-semibold text-ink">{children}</span>
      {aside}
    </span>
  );
}

/* --------------------------------------------------------------------- answering */

/**
 * Two drawings side by side, as tall as each other so the row ends on one line. On a phone
 * only the first: the words above already say what the second one adds.
 */
const PAIR = "grid grid-cols-1 gap-4 max-sm:[&>*:nth-child(n+2)]:hidden";
/** One side of the pair with two pieces: the first spreads over the height the other side leaves. */
const COLUMN =
  "flex flex-col gap-4 max-sm:[&>*:nth-child(n+2)]:hidden lg:[&>*:first-child]:grow lg:[&>*:first-child]:justify-between";

/**
 * Answering — "Call logs" (`app/c/[slug]/calls/CallsScreen.tsx`) beside the account's call
 * notices (`settings/call-notices/CallNoticesScreen.tsx`, D-1021) and the agent's transfer
 * switch (`agents/panels/handover.tsx`), each in the console's own words.
 * The calls are an illustrative appliance shop's; the page's other jobs show other trades.
 */
export function AnsweringMock() {
  const calls = [
    { time: "6:12 am", tail: "417", summary: "Is the 1.5-ton AC in stock?", outcome: "Answered", after: true },
    { time: "10:05 am", tail: "208", summary: "Asked if Saturday is open", outcome: "Answered", after: false },
    { time: "1:40 pm", tail: "553", summary: "Asked for the manager — call-back offered", outcome: "Call-back booked", after: false },
    { time: "9:52 pm", tail: "731", summary: "Fridge not cooling — repair booked", outcome: "Answered", after: true },
    { time: "11:47 pm", tail: "096", summary: "Asked about exchanging an old AC", outcome: "Call-back booked", after: true },
  ] as const;
  return (
    <span className={`${PAIR} lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]`}>
      <Window title="Call logs" actions={<Chip tone="brand">Telugu</Chip>}>
        <span className="flex items-center gap-3 border-b border-line bg-app/60 px-4 py-2 text-[12px] font-semibold text-ink-muted">
          <span className="w-16 shrink-0">When</span>
          <span className="hidden w-28 shrink-0 sm:block">Caller</span>
          <span className="min-w-0 flex-1">Summary</span>
          <span className="hidden w-28 shrink-0 min-[480px]:block">Outcome</span>
        </span>
        {calls.map(({ time, tail, summary, outcome, after }, i) => (
          <span
            key={time}
            className={`mk-rise mk-s${i + 1} flex items-center gap-3 border-b border-line px-4 py-2.5 text-[12px] last:border-b-0 ${
              after ? "bg-brand-soft/40 dark:bg-brand-strong/20" : ""
            }`}
          >
            <span className="flex w-16 shrink-0 flex-col">
              <span className="font-mono text-[12px] font-semibold text-ink">{time}</span>
              {after && <span className="text-[12px] font-emphasis text-brand-strong dark:text-brand-bright">after hours</span>}
            </span>
            <MaskedPhone tail={tail} className="hidden w-28 shrink-0 sm:block" />
            <span className="min-w-0 flex-1 break-words text-ink">{summary}</span>
            <span className="hidden w-28 shrink-0 min-[480px]:block">
              <Tag tone={outcome === "Answered" ? "brand" : "amber"}>{outcome}</Tag>
            </span>
          </span>
        ))}
        <span className="grid grid-cols-1 gap-2 border-t border-line bg-app/50 p-3 min-[400px]:grid-cols-2">
          <span className="flex flex-col rounded-lg border border-line bg-surface px-3 py-2">
            <span className="text-[12px] text-ink-muted">Calls today</span>
            <span className="text-lg leading-tight font-semibold text-ink tabular-nums">14</span>
          </span>
          <span className="flex flex-col rounded-lg border border-line bg-surface px-3 py-2">
            <span className="text-[12px] text-ink-muted">Captured after hours</span>
            <span className="text-lg leading-tight font-semibold text-ink tabular-nums">5</span>
          </span>
        </span>
      </Window>

      <span className={COLUMN}>
        <Panel className="mk-rise mk-s2 flex flex-col gap-3 p-4">
          <span className="flex flex-col gap-0.5">
            <CardTitle>Call notices</CardTitle>
            <span className="text-[12px] text-ink-muted">Said at the start of a call</span>
          </span>
          {[
            ["Say it is an AI assistant", "Every call says so when it starts."],
            ["Say the call is being recorded", "Every call says so when it starts."],
          ].map(([label, help]) => (
            <span key={label} className="flex items-start gap-3 rounded-lg border border-line px-3 py-2.5">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[12px] font-semibold text-ink">{label}</span>
                <span className="text-[12px] leading-snug text-ink-muted">{help}</span>
              </span>
              <Toggle on />
            </span>
          ))}
        </Panel>
        <Panel className="mk-rise mk-s3 flex flex-col gap-2 p-4">
          <CardTitle>Transfer to a person</CardTitle>
          <span className="flex items-start gap-3 rounded-lg border border-line px-3 py-2.5">
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[12px] font-semibold text-ink">Let callers reach your team</span>
              <span className="text-[12px] leading-snug text-ink-muted">
                The first free person is rung. If they miss it, the agent books a call-back.
              </span>
            </span>
            <Toggle on />
          </span>
        </Panel>
      </span>
    </span>
  );
}

/* --------------------------------------------------------------------- follow-up */

/**
 * Follow-up — the "New campaign" form's list (`campaigns/ContactEditor.tsx`: "Import Excel or
 * CSV", and `NewCampaignSteps.tsx`: "Calls at the same time"),
 * a web enquiry becoming a first call (the homepage's `FollowUpMini`), and the running
 * campaign (`CampaignBoardMock`, `campaigns/CampaignScreen.tsx`).
 */
export function FollowUpMock() {
  const pasted = ["417", "208", "553", "731"] as const;
  return (
    <span className={`${PAIR} lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]`}>
        <Panel className="mk-rise mk-s1 flex flex-col gap-3 p-4">
          <CardTitle>New campaign</CardTitle>
          <span className="flex flex-col gap-1">
            <span className="text-[12px] font-semibold text-ink-muted">Contacts</span>
            <span className="flex flex-col gap-0.5 rounded-lg border border-line bg-app/60 px-3 py-2">
              {pasted.map((tail) => (
                <MaskedPhone key={tail} tail={tail} />
              ))}
            </span>
            <span className="text-[12px] text-ink-muted">Import Excel or CSV, or paste rows.</span>
          </span>
          <span className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-[12px]">
            <span className="text-ink-muted">Calls at the same time</span>
            <span className="font-semibold text-ink tabular-nums">5</span>
          </span>
          <span className="flex justify-end">
            <DrawnButton>
              Start campaign
            </DrawnButton>
          </span>
        </Panel>
      <span className="mk-rise mk-s3 grid min-w-0">
        <CampaignBoardMock />
      </span>
      <Panel className="mk-rise mk-s2 p-4 lg:col-span-2">
        <FollowUpMini />
      </Panel>
    </span>
  );
}

/* ----------------------------------------------------------------- qualification */

/**
 * Qualification — "Leads" (`app/c/[slug]/leads`: the search placeholder, the six status
 * words, the property template's columns from `whyb_shared/verticals.json`) beside the performance
 * screen's funnel card "From calls to leads" (`performance/PerformanceCharts.tsx`).
 * Counts only, no rate: the console's own rate tiles are left out of a public page.
 */
export function QualificationMock() {
  const rows: readonly { name: string; status: LeadStatus; budget: string; area: string; bhk: string; visit: string }[] = [
    { name: "Kiran Reddy", status: "hot", budget: "80", area: "Gachibowli", bhk: "3BHK", visit: "Yes" },
    { name: "Lakshmi Prasad", status: "interested", budget: "65", area: "Kondapur", bhk: "2BHK", visit: "Yes" },
    { name: "Suresh Babu", status: "contacted", budget: "120", area: "Kokapet", bhk: "4BHK+", visit: "No" },
    { name: "Farhan Ali", status: "new", budget: "45", area: "Miyapur", bhk: "2BHK", visit: "No" },
    { name: "Divya Teja", status: "won", budget: "90", area: "Narsingi", bhk: "3BHK", visit: "Yes" },
    { name: "Ramesh Goud", status: "lost", budget: "—", area: "Not sure yet", bhk: "—", visit: "No" },
  ];
  const funnel = [
    { label: "Calls", n: "186", w: "w-full" },
    { label: "Answered", n: "142", w: "w-[76%]" },
    { label: "Showed interest", n: "37", w: "w-[20%]" },
  ] as const;
  const statuses: readonly LeadStatus[] = ["new", "contacted", "interested", "hot", "won", "lost"];
  return (
    <span className={`${PAIR} lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]`}>
      <Window title="Leads" actions={<Chip>Export CSV</Chip>}>
        <span className="flex flex-col gap-2.5 border-b border-line px-4 py-3">
          <span className="flex items-center gap-2 rounded-lg border border-line bg-app/60 px-3 py-1.5 text-[12px] text-ink-muted">
            <Search aria-hidden className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0">3BHK in Gachibowli</span>
          </span>
          <span className="flex flex-wrap gap-1.5">
            <Chip tone="brand">All</Chip>
            {statuses.map((status) => (
              <StatusPill key={status} status={status} />
            ))}
          </span>
        </span>
        <span className="flex items-center gap-3 border-b border-line bg-app/60 px-4 py-2 text-[12px] font-semibold text-ink-muted">
          <span className="min-w-0 flex-1 sm:w-36 sm:flex-none">Name</span>
          <span className="w-24 shrink-0">Stage</span>
          <span className="hidden w-24 shrink-0 min-[480px]:block">Budget (lakhs)</span>
          <span className="hidden min-w-0 flex-1 sm:block">Location</span>
          <span className="hidden w-14 shrink-0 md:block">BHK</span>
          <span className="hidden w-16 shrink-0 xl:block">Site visit</span>
        </span>
        {rows.map((row, i) => (
          <span
            key={row.name}
            className={`mk-rise mk-s${i + 1} flex items-center gap-3 border-b border-line px-4 py-2.5 text-[12px] last:border-b-0 ${
              i === 0 ? "bg-warn-soft dark:bg-chart-warn/10" : ""
            }`}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 sm:w-36 sm:flex-none">
              <Avatar name={row.name} className="h-6 w-6" tone={i === 0 ? "brand" : "base"} />
              <span className="break-words font-semibold text-ink">{row.name}</span>
            </span>
            <span className="w-24 shrink-0">
              <StatusPill status={row.status} />
            </span>
            <span className="hidden w-24 shrink-0 text-ink tabular-nums min-[480px]:block">{row.budget}</span>
            <span className="hidden min-w-0 flex-1 break-words text-ink sm:block">{row.area}</span>
            <span className="hidden w-14 shrink-0 text-ink-muted md:block">{row.bhk}</span>
            <span className="hidden w-16 shrink-0 text-ink-muted xl:block">{row.visit}</span>
          </span>
        ))}
      </Window>

      <span className={COLUMN}>
        <Panel className="mk-rise mk-s2 flex flex-col gap-3 p-4">
          <CardTitle aside={<span className="text-[12px] text-ink-muted">Last 30 days</span>}>
            From calls to leads
          </CardTitle>
          {funnel.map(({ label, n, w }) => (
            <span key={label} className="flex flex-col gap-1">
              <span className="flex items-center justify-between gap-3 text-[12px]">
                <span className="text-ink-muted">{label}</span>
                <span className="font-semibold text-ink tabular-nums">{n}</span>
              </span>
              <span className="block h-2 overflow-hidden rounded-full bg-surface-muted">
                <span className={`block h-full rounded-full bg-brand ${w}`} />
              </span>
            </span>
          ))}
          <span className="text-[12px] text-ink-muted">121 incoming, 65 outgoing</span>
        </Panel>
        <Panel className="mk-rise mk-s4 flex items-center gap-3 border-chart-warn p-3">
          <span className="h-2 w-2 shrink-0 rounded-full bg-chart-warn" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-[12px] font-semibold text-ink">Hot lead · Kiran Reddy</span>
            <span className="break-words text-[12px] text-ink-muted">Wants to buy this month, site visit Saturday</span>
          </span>
          <StatusPill status="hot" />
        </Panel>
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ appointments */

/**
 * Appointments — "Call-backs" (`app/c/[slug]/callbacks/CallbacksScreen.tsx`: the status words
 * "Waiting", "Calling now", "Called", the "Note:" line, "Cancel", "Too late to
 * stop") beside a day of a coaching centre's Google Calendar: what the agent asked about (busy
 * and free, the `calendar.freebusy` scope) and the one event it added (`calendar.events`).
 */
export function AppointmentsMock() {
  const callbacks = [
    { heading: "Calling now", tail: "731", when: "Today, 4:00 pm", note: null, action: "Too late to stop" },
    { heading: "Waiting", tail: "417", when: "Tue, 4:00 pm", note: "Ring me Tuesday at four", action: "Cancel" },
    { heading: "Waiting", tail: "208", when: "Wed, 11:30 am", note: "After my shift ends", action: "Cancel" },
    { heading: "Called", tail: "553", when: "Yesterday, 6:15 pm", note: null, action: null },
  ] as const;
  const day = [
    { time: "4 pm", kind: "busy", label: "Busy" },
    { time: "5 pm", kind: "free", label: "Free" },
    { time: "6 pm", kind: "new", label: "Counsellor visit · Harshitha K" },
    { time: "7 pm", kind: "free", label: "Free" },
  ] as const;
  return (
    <span className={`${PAIR} lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]`}>
      <Window title="Call-backs" actions={<Chip tone="brand" className="max-sm:hidden">All</Chip>}>
        {callbacks.map(({ heading, tail, when, note, action }, i) => (
          <span
            key={tail}
            className={`mk-rise mk-s${i + 1} flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0`}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-ink">
                <MaskedPhone tail={tail} className="text-ink" />
                <span className="text-ink-muted">·</span>
                <span>{when}</span>
              </span>
              <span className="text-[12px] font-emphasis text-ink-muted">{heading}</span>
              {note && <span className="text-[12px] text-ink-muted italic">Note: {note}</span>}
            </span>
            {action && (
              <span
                className={`shrink-0 text-[12px] font-emphasis text-ink-muted ${
                  action === "Cancel" ? "underline underline-offset-2" : ""
                }`}
              >
                {action}
              </span>
            )}
          </span>
        ))}
      </Window>

      <Panel className="mk-rise mk-s3 flex flex-col gap-3 p-4">
        <CardTitle aside={<Tag tone="emerald">Connected</Tag>}>Google Calendar · Tuesday</CardTitle>
        {day.map(({ time, kind, label }) => (
          <span key={time} className="flex items-stretch gap-3">
            <span className="w-11 shrink-0 pt-2 font-mono text-[12px] text-ink-muted">{time}</span>
            <span
              className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-2 text-[12px] ${
                kind === "busy"
                  ? "bg-surface-muted text-ink-muted"
                  : kind === "new"
                    ? "border border-brand/40 bg-brand-soft/60 dark:bg-brand-strong/20 font-semibold text-ink"
                    : "border border-dashed border-line text-ink-muted"
              }`}
            >
              {kind === "new" && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-brand-strong dark:text-brand-bright" strokeWidth={2.5} />}
              <span className="break-words">{label}</span>
            </span>
          </span>
        ))}
        <span className="text-[12px] text-ink-muted">Booked during the call, into a free slot.</span>
      </Panel>
    </span>
  );
}

/* ---------------------------------------------------------------------- delivery */

/**
 * Your own tools — "Integrations" (`app/c/[slug]/integrations`: "Your destinations", "Signed,
 * so you know it is us", the `X-Whyb-Signature` header, "A Google Sheet", and the "Recent
 * deliveries" columns What happened / Result / Tries / When with its "Arrived" / "Did not
 * arrive" marks). Events are named as `lib/api/integrations.EVENT_LABELS` names them. The endpoint uses the reserved `.example` domain.
 */
export function DeliveryMock() {
  const log = [
    { event: "A new lead arrives", result: "Arrived", tries: "1", when: "10:44 am" },
    { event: "A call finishes", result: "Arrived", tries: "1", when: "10:44 am" },
    { event: "A lead’s details change", result: "Did not arrive", tries: "3", when: "9:12 am" },
    { event: "A new lead arrives", result: "Arrived", tries: "2", when: "8:57 am" },
  ] as const;
  return (
    <span className={`${PAIR} lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]`}>
      <span className={COLUMN}>
        <Panel className="mk-rise mk-s1 flex flex-col gap-3 p-4">
          <CardTitle>Your destinations</CardTitle>
          <span className="flex flex-col gap-2 rounded-lg border border-line px-3 py-2.5">
            <span className="break-words font-mono text-[12px] text-ink">https://your-crm.example/leads</span>
            <span className="flex flex-wrap gap-1.5">
              <Chip>A new lead arrives</Chip>
              <Chip>A call finishes</Chip>
            </span>
          </span>
          <span className="flex flex-col gap-1 rounded-lg bg-app px-3 py-2">
            <span className="text-[12px] font-semibold text-ink-muted">Signed, so you know it is us</span>
            <span className="font-mono text-[12px] text-ink">••••••••••••3f9a</span>
            <span className="text-[12px] text-ink-muted">
              Sent as <span className="font-mono text-ink">X-Whyb-Signature</span>
            </span>
          </span>
        </Panel>
        <Panel className="mk-rise mk-s2 flex flex-wrap items-center gap-3 p-4">
          <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
            <span className="text-[13px] font-semibold text-ink">A Google Sheet</span>
            <span className="break-words text-[12px] text-ink-muted">A row per call or lead · Showroom enquiries</span>
          </span>
          <Tag tone="emerald">Connected</Tag>
        </Panel>
      </span>

      <Window title="Recent deliveries">
        <span className="flex items-center gap-2 sm:gap-3 border-b border-line bg-app/60 px-4 py-2 text-[12px] font-semibold text-ink-muted">
          <span className="min-w-0 flex-1">What happened</span>
          <span className="w-28 shrink-0">Result</span>
          <span className="hidden w-10 shrink-0 min-[420px]:block">Tries</span>
          <span className="w-14 shrink-0 sm:w-16 text-right">When</span>
        </span>
        {log.map(({ event, result, tries, when }, i) => (
          <span
            key={`${event}-${when}-${tries}`}
            className={`mk-rise mk-s${i + 1} flex items-center gap-2 sm:gap-3 border-b border-line px-4 py-2.5 text-[12px] last:border-b-0`}
          >
            <span className="min-w-0 flex-1 break-words text-[12px] text-ink">{event}</span>
            <span className="w-28 shrink-0">
              <Tag tone={result === "Arrived" ? "emerald" : "amber"}>{result}</Tag>
            </span>
            <span className="hidden w-10 shrink-0 text-ink-muted tabular-nums min-[420px]:block">{tries}</span>
            <span className="w-14 shrink-0 sm:w-16 text-right text-[12px] text-ink-muted">{when}</span>
          </span>
        ))}
      </Window>
    </span>
  );
}

/* ----------------------------------------------------------------------- answers */

/**
 * Your answers — "What your agents know" (`app/c/[slug]/knowledge`, D-874: a fact being
 * added, facts "In use", and a Word price list at "Being read" — `knowledge/uploadCopy.ts`).
 * The file is a Word document on purpose: a PDF's words do not reach the agents yet (D-868).
 */
export function AnswersMock() {
  const facts = [
    { topic: "Sunday timings", says: "Sundays 10am to 1pm, by appointment only.", state: "In use", tone: "emerald" },
    { topic: "Braces for adults", says: "Yes — a consultation first, with Dr Rao.", state: "In use", tone: "emerald" },
    { topic: "Parking", says: "Free parking behind the building.", state: "In use", tone: "emerald" },
  ] as const;
  return (
    <span className={`${PAIR} lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]`}>
      <Panel className="mk-rise mk-s1 flex flex-col gap-3 p-4">
        <CardTitle>Teach your agents</CardTitle>
        <span className="flex flex-col gap-1">
          <span className="text-[12px] font-semibold text-ink-muted">What callers ask</span>
          <span className="rounded-lg border border-line px-3 py-2 text-[12px] text-ink">Root canal</span>
        </span>
        <span className="flex grow flex-col gap-1">
          <span className="text-[12px] font-semibold text-ink-muted">The answer</span>
          <span className="grow rounded-lg border border-brand/50 px-3 py-2 text-[12px] leading-snug text-ink">
            The cost depends on the tooth. Offer a check-up with Dr Rao first, and book it.
          </span>
        </span>
        <span className="flex justify-end">
          <DrawnButton>
            Save
          </DrawnButton>
        </span>
      </Panel>

      <Window title="What your agents know">
        {facts.map(({ topic, says, state, tone }, i) => (
          <span
            key={topic}
            className={`mk-rise mk-s${i + 1} flex items-start gap-3 border-b border-line px-4 py-3 text-[12px]`}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-semibold text-ink">{topic}</span>
              <span className="text-ink-muted">{says}</span>
            </span>
            <Tag tone={tone}>{state}</Tag>
          </span>
        ))}
        <span className="flex flex-col gap-2 bg-app/50 px-4 py-3">
          <span className="text-[12px] font-semibold text-ink-muted">Files</span>
          <span className="mk-rise mk-s4 flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2">
            <FileText aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
            <span className="min-w-0 flex-1 break-words text-[12px] font-emphasis text-ink">Price list.docx</span>
            <Tag tone="sky">Being read</Tag>
          </span>
        </span>
      </Window>
    </span>
  );
}
