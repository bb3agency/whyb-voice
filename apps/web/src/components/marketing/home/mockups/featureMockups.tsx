import { Check, Pause } from "lucide-react";

import { type CallTurn } from "./callCards";
import { Avatar, DrawnButton, Panel, StatusPill, Tag, Window } from "./kit";
import { founderLine } from "@/lib/founderLines";

/**
 * The remaining product screens, each drawn for the one section that talks about it, from
 * the console screen named above it. Sample people and counts are illustrative (see
 * `kit.tsx` for the rules they follow).
 */

/* ---------------------------------------------------------------- call detail */

/**
 * One call, opened — `app/c/[slug]/calls/[callId]`: the header (number, status, outcome,
 * the "date · length · line · direction" line), the "Conversation" card with "Agent"/"Caller"
 * turns, and the right-hand cards "Summary", "What they told you" and "Key moments".
 *
 * An illustrative dental clinic in Hyderabad, so this section shows a different trade from
 * the hero's coaching centre; the captured fields are the clinic template's
 * (`whyb_shared/verticals.json`).
 */
export const CLINIC_TURNS: readonly CallTurn[] = [
  {
    who: "Agent",
    te: founderLine("marketing.feature_mockups.0"),
    en: "Namaskaram, Sunrise Dental. I am an AI assistant, and this call is recorded. How can I help?" },
  {
    who: "Caller",
    te: founderLine("marketing.feature_mockups.1"),
    en: "Do you do root canal? What does it cost?" },
  {
    who: "Agent",
    te: founderLine("marketing.feature_mockups.2"),
    en: "We do. It depends on the tooth — shall I book a check-up first?" },
  {
    who: "Caller",
    te: founderLine("marketing.feature_mockups.3"),
    en: "Yes. Tuesday evening. My name is Priya." },
  {
    who: "Agent",
    te: founderLine("marketing.feature_mockups.4"),
    en: "Booked for Tuesday at 6 PM." },
];

/* ------------------------------------------------------------- outcome minis */

/**
 * Follow-up: a web enquiry and the first call it became, with the gap between them
 * TIMED — the shipped fact (`record_speed_to_lead`). No times are printed, because a pair
 * of times would be a speed claim.
 */
export function FollowUpMini() {
  return (
    <span className="flex flex-col items-stretch gap-2 min-[420px]:flex-row min-[420px]:items-center">
      <span className="mk-rise mk-s1 flex min-w-0 flex-1 flex-col gap-1 rounded-lg border border-line bg-surface p-3">
        <span className="text-[12px] font-semibold text-ink-muted">Website form</span>
        <span className="text-[13px] font-semibold text-ink">Sneha Rao</span>
        <span className="break-words text-[12px] text-ink-muted">Class 6 admission for her son</span>
      </span>
      <span className="mk-rise mk-s2 flex shrink-0 items-center justify-center gap-2 min-[420px]:flex-col min-[420px]:gap-1">
        <span className="rounded-full bg-surface px-2 py-0.5 text-[12px] leading-5 font-semibold text-ink-muted ring-1 ring-line">
          Timed
        </span>
        <span className="hidden h-px w-10 border-t border-dashed border-brand/60 min-[420px]:block" />
      </span>
      <span className="mk-rise mk-s3 flex min-w-0 flex-1 flex-col gap-1 rounded-lg border border-brand/30 bg-brand-soft/60 dark:bg-brand-strong/20 p-3">
        <span className="text-[12px] font-semibold text-brand-strong dark:text-brand-bright">First call · outgoing</span>
        <span className="text-[13px] font-semibold text-ink">Call placed</span>
        <span className="flex items-center gap-1.5">
          <StatusPill status="interested" />
        </span>
      </span>
    </span>
  );
}

/** Qualified first: the list arrives sorted, with the hot lead on top and its reason. */
export function QualifiedMini() {
  const rows = [
    { status: "hot", name: "Ravi Kumar", reason: "Severe tooth pain, wants today" },
    { status: "interested", name: "Sneha Rao", reason: "Braces consult, Saturday" },
    { status: "contacted", name: "Karthik Varma", reason: "Cleaning, sometime next week" },
  ] as const;
  return (
    <span className="flex flex-col gap-2">
      {rows.map(({ status, name, reason }, i) => (
        <span
          key={status}
          className={`mk-rise mk-s${i + 1} flex items-center gap-3 rounded-lg border px-3 py-2.5 ${
            i === 0 ? "border-chart-warn bg-surface" : "border-line bg-surface/80"
          }`}
        >
          <Avatar name={name} className="h-7 w-7" tone={i === 0 ? "brand" : "base"} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="break-words text-[12px] font-semibold text-ink">{name}</span>
            {/* Wraps rather than cuts: at 375px the third reason lost its last words. */}
            <span className="text-[12px] leading-snug text-ink-muted">{reason}</span>
          </span>
          <StatusPill status={status} />
        </span>
      ))}
    </span>
  );
}

/* ------------------------------------------------------------ campaign board */

/**
 * An outbound list being worked — `app/c/[slug]/campaigns`: the status pill, the detail
 * tiles (the people on the list, the calls answered, the people skipped for do-not-call),
 * and the "Progress" card with the call results and the Pause control. Every count is
 * sample data, chosen to add up, for an illustrative school's admissions list.
 */
export function CampaignBoardMock() {
  const progress = [
    { label: "Spoke to the agent", n: "152", w: "w-[63%]", tone: "bg-brand" },
    { label: "No answer", n: "41", w: "w-[17%]", tone: "bg-chart-warn" },
    { label: "Not called yet", n: "37", w: "w-[15%]", tone: "bg-line" },
    { label: "Do not call", n: "6", w: "w-[3%]", tone: "bg-chart-danger" },
    { label: "Call failed", n: "4", w: "w-[2%]", tone: "bg-chart-neutral" },
  ] as const;
  const tiles = [
    { label: "People", value: "240", hint: "on this list" },
    { label: "Spoke to the agent", value: "152", hint: "calls answered" },
    { label: "Skipped", value: "6", hint: "on the do-not-call list" },
  ] as const;
  return (
    <Window
      title="Campaigns"
      actions={
        <span className="inline-flex items-center gap-1 rounded-md bg-surface px-2 py-0.5 text-[12px] leading-5 font-semibold text-ink ring-1 ring-line">
          <Pause className="h-3 w-3" />
          Pause
        </span>
      }
    >
      <span className="flex flex-col gap-4 p-4 sm:p-5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-semibold text-ink">Admissions — open day invitations</span>
          <Tag tone="emerald">
            <span className="h-1.5 w-1.5 rounded-full bg-brand" />
            Running
          </Tag>
        </span>
        <span className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-3">
          {tiles.map(({ label, value, hint }, i) => (
            <span
              key={label}
              className={`mk-rise mk-s${i + 1} flex flex-col gap-0.5 rounded-lg border border-line bg-surface p-3`}
            >
              <span className="text-[12px] text-ink-muted">{label}</span>
              <span className="text-xl leading-tight font-semibold text-ink tabular-nums">{value}</span>
              <span className="break-words text-[12px] text-ink-muted">{hint}</span>
            </span>
          ))}
        </span>
        <span className="flex flex-col gap-2.5 rounded-lg border border-line p-3">
          <span className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-ink">Progress</span>
            <span className="text-[12px] text-ink-muted">Started 14 Sep · up to 5 at a time</span>
          </span>
          <span className="mk-rise mk-s4 flex h-2.5 overflow-hidden rounded-full bg-surface-muted">
            {progress.map(({ label, w, tone }) => (
              <span key={label} className={`block h-full ${w} ${tone}`} />
            ))}
          </span>
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            {progress.map(({ label, n, tone }) => (
              <span key={label} className="flex items-center gap-1.5 text-[12px] text-ink-muted">
                <span className={`h-2 w-2 rounded-full ${tone}`} />
                {label}
                <span className="font-semibold text-ink tabular-nums">{n}</span>
              </span>
            ))}
          </span>
        </span>
      </span>
    </Window>
  );
}

/* ------------------------------------------------------------- launch check */

/**
 * The check a campaign passes before it can dial — `campaigns/LaunchGate.tsx` ("Before it can
 * call", "All checks done") and "Start campaign", with what the gate asks for satisfied (live
 * agent, AI disclosure line, verified business, calling number, people, where the list came
 * from), and the form's own two lines about calling hours and the do-not-call list
 * (`NewCampaignSteps.tsx`).
 */
export function LaunchCheckMock() {
  const checks = [
    "Agent is live",
    "AI disclosure line on file",
    "Business verified",
    "Calling number chosen",
    "People added",
    "List came from: people who contacted us",
  ] as const;
  return (
    <Panel className="p-4 sm:p-5">
      <span className="flex items-center justify-between gap-3">
        <span className="text-[14px] font-semibold text-ink">Before it can call</span>
        <Tag tone="emerald">All checks done</Tag>
      </span>
      <span className="mt-4 flex flex-col gap-1.5">
        {checks.map((label, i) => (
          <span
            key={label}
            className={`mk-rise mk-s${Math.min(i + 1, 6)} flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2`}
          >
            <Check className="h-3.5 w-3.5 shrink-0 text-brand-strong dark:text-brand-bright" strokeWidth={2.5} />
            <span className="min-w-0 flex-1 text-[12px] font-emphasis text-ink">{label}</span>
          </span>
        ))}
      </span>
      <span className="mt-4 flex flex-col gap-1.5 rounded-lg bg-app px-3 py-2.5 text-[12px] leading-snug text-ink-muted">
        <span>Never before 9am or after 9pm IST.</span>
        <span>Numbers on your do-not-call list are always skipped.</span>
      </span>
      <span className="mt-4 flex justify-end">
        <DrawnButton>
          Start campaign
        </DrawnButton>
      </span>
    </Panel>
  );
}

/* ------------------------------------------------------------- voice picker */

