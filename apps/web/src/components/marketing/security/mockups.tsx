import type { ReactNode } from "react";

import { Eye } from "lucide-react";

import { DrawnButton, MaskedPhone, Panel, Tag } from "@/components/marketing/home/mockups/kit";

/**
 * The controls `/security` talks about, drawn as the console draws them. Labels are the
 * console's own and each mockup names its source screen; people and times are made up, and
 * numbers carry the `+91 98XXX XX123` mask (see `home/mockups/kit.tsx` for the rules).
 *
 * Every sentence a mockup prints is either a console label or a line the page already
 * states. A mockup is not allowed to say something about a control the page does not.
 */

/** One transcript turn without a translation line: the redaction is the subject here. */
function Line({ who, children }: { who: "Agent" | "Caller"; children: ReactNode }) {
  const agent = who === "Agent";
  return (
    <span className={`flex ${agent ? "justify-start" : "justify-end"}`}>
      <span
        className={`flex max-w-[88%] flex-col gap-0.5 rounded-xl px-3 py-2 ${
          agent ? "rounded-bl-sm bg-brand-soft dark:bg-brand-strong/20" : "rounded-br-sm bg-surface-muted"
        }`}
      >
        <span className={`text-[12px] font-semibold ${agent ? "text-brand-strong dark:text-brand-bright" : "text-ink-muted"}`}>
          {who}
        </span>
        <span className="text-[13px] leading-snug text-ink">{children}</span>
      </span>
    </span>
  );
}

/** A redaction mark as `apps/workers/redaction.py` writes it (`PHONE_MASK`, `MASK`). */
function Masked({ children }: { children: ReactNode }) {
  return (
    <span className="rounded bg-ink/[0.07] px-1 font-mono text-[12px] whitespace-nowrap text-ink-muted">
      {children}
    </span>
  );
}

/**
 * The "Conversation" card of an opened call (`calls/[callId]/TranscriptCard.tsx`) as a staff
 * member sees it: the "Show full transcript" control refused, the reason under it
 * (`transcriptAccess.tsx`), the redaction notice, and turns with the redaction marks in.
 */
export function RedactedTranscriptMock() {
  return (
    <Panel className="flex flex-col gap-3 p-4 sm:p-5">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[14px] font-semibold text-ink">Conversation</span>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-app px-3 py-1.5 text-[12px] font-emphasis text-ink-faint">
          <Eye className="h-3.5 w-3.5" />
          Show full transcript
        </span>
      </span>
      <span className="mk-rise mk-s1 rounded-lg border border-line bg-surface px-3 py-2 text-[12px] text-ink-muted">
        The full transcript is for account owners.
      </span>
      <span
        className="mk-rise mk-s2 border-l-2 border-chart-neutral bg-surface py-1 pl-3 text-[12px] leading-snug text-ink"
      >
        Personal details are hidden here.
      </span>
      <span className="mk-rise mk-s3 flex flex-col gap-2">
        <Line who="Agent">Which number should we send the site-visit details to?</Line>
        <Line who="Caller">
          This one is fine — <Masked>[phone ••23]</Masked>.
        </Line>
        <Line who="Agent">Thank you. And your date of birth, for the loan pre-check?</Line>
        <Line who="Caller">
          It is <Masked>[redacted]</Masked>.
        </Line>
      </span>
    </Panel>
  );
}

/**
 * Audit entries for the reads that write one: the full transcript, a recording and the
 * contact-list download (`apps/api/crm/routes.py` audits all three). Plain words rather than
 * the stored action names, which are identifiers rather than copy.
 */
export function AuditLogMock() {
  const rows = [
    { when: "Today, 10:47 am", who: "Lakshmi Reddy", role: "Owner", what: "Opened the full transcript" },
    { when: "Today, 9:12 am", who: "Lakshmi Reddy", role: "Owner", what: "Downloaded the contact list" },
    { when: "Yesterday, 6:30 pm", who: "Lakshmi Reddy", role: "Owner", what: "Played a call recording" },
  ] as const;
  return (
    <Panel className="flex flex-col overflow-hidden">
      <span className="flex items-center justify-between gap-2 border-b border-line bg-app/70 px-4 py-2.5">
        <span className="text-[13px] font-semibold text-ink">Audit log</span>
      </span>
      {rows.map(({ when, who, role, what }, i) => (
        <span
          key={when}
          className={`mk-rise mk-s${i + 1} flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0`}
        >
          <span className="text-[12px] font-semibold text-ink">{what}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-muted">
            <span className="font-emphasis text-ink">{who}</span>
            <Tag tone="brand">{role}</Tag>
            <span className="font-mono">{when}</span>
          </span>
        </span>
      ))}
    </Panel>
  );
}

/**
 * The calling hours of a campaign (`campaigns/NewCampaignSteps.tsx`): the platform's
 * 9am–9pm bound drawn on a day, and the narrower window inside it, with the form's own "When
 * it may call" on "Set hours" and its caption.
 */
export function CallingWindowMock() {
  return (
    <span className="flex flex-col gap-3">
      <span className="mk-rise mk-s1 relative block h-10 overflow-hidden rounded-lg border border-line bg-surface-muted">
        {/* 9am to 9pm on a midnight-to-midnight ribbon, and the narrowed 10am to 7pm window inside it. */}
        <span className="absolute inset-y-0 left-[37.5%] w-1/2 bg-brand-soft dark:bg-brand-strong/20" />
        <span className="absolute inset-y-2 left-[41.7%] w-[37.5%] rounded bg-brand/45" />
      </span>
      {/* Each hour under its own place on the ribbon. */}
      <span className="relative block h-4 font-mono text-[12px] leading-4 text-ink-muted">
        <span className="absolute left-0">12 am</span>
        <span className="absolute left-[37.5%] -translate-x-1/2">9 am</span>
        <span className="absolute left-[87.5%] -translate-x-1/2">9 pm</span>
      </span>
      <span className="mk-rise mk-s2 flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-3">
        <span className="flex items-center gap-2 text-[12px] font-emphasis text-ink">
          <span className="flex-1">When it may call</span>
          <span className="text-ink-muted">Set hours</span>
        </span>
        <span className="flex gap-2">
          {[
            ["From", "10:00"],
            ["Until", "19:00"],
          ].map(([label, value]) => (
            <span key={label} className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[12px] text-ink-muted">{label}</span>
              <span className="rounded-md border border-line px-2 py-1 font-mono text-[12px] text-ink">
                {value}
              </span>
            </span>
          ))}
        </span>
        <span className="text-[12px] leading-snug text-ink-muted">
          Never before 9am or after 9pm IST.
        </span>
      </span>
    </span>
  );
}

/**
 * The do-not-call screen (`app/c/[slug]/do-not-call`): "Check or add a number" with its
 * verdict, and two rows of "Numbers on your list" with their reasons (`do-not-call/sources.ts`).
 * Drawn as staff see it: a caller's own opt-out has no Remove, and only an owner can restore it.
 */
export function DoNotCallMock() {
  const rows = [
    { tail: "123", source: "Opted out on a call", removable: false },
    { tail: "908", source: "Added by your team", removable: true },
  ] as const;
  return (
    <span className="flex flex-col gap-2">
      <span className="mk-rise mk-s1 flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
        <span className="text-[12px] font-semibold text-ink">Check or add a number</span>
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-words rounded-md border border-line px-2 py-1">
            <MaskedPhone />
          </span>
          <DrawnButton>
            Check
          </DrawnButton>
        </span>
        <span
          className="border-l-2 border-chart-danger bg-surface py-1 pl-2.5 text-[12px] leading-snug text-ink"
        >
          This number is suppressed, so no agent will call it. It was added to your account’s list.
        </span>
      </span>
      <span className="mk-rise mk-s2 flex flex-col overflow-hidden rounded-lg border border-line bg-surface">
        <span className="border-b border-line bg-app/70 px-3 py-2 text-[12px] font-semibold text-ink-muted">
          Numbers on your list
        </span>
        {rows.map(({ tail, source, removable }) => (
          <span
            key={tail}
            className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-line px-3 py-2 last:border-b-0"
          >
            <MaskedPhone tail={tail} />
            <span className="text-[12px] text-ink-muted">{source}</span>
            <span className="ml-auto text-[12px] font-emphasis text-ink-muted">
              {removable ? (
                <span className="rounded-md px-2 py-0.5 ring-1 ring-line">Remove</span>
              ) : (
                "An owner can restore it"
              )}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * "Call notices" (`settings/call-notices/CallNoticesScreen.tsx`): the account's two switches,
 * under the guarantee an agent's own page prints above them (`agents/panels/openingNotices.tsx`).
 */
export function OpeningNoticesMock() {
  const toggles = [
    { label: "Say it is an AI assistant", on: true },
    { label: "Say the call is being recorded", on: true },
  ] as const;
  return (
    <span className="flex flex-col gap-2">
      <span className="text-[12px] font-semibold text-ink">Said at the start of a call</span>
      <span
        className="mk-rise mk-s1 border-l-2 border-chart-neutral bg-surface py-1 pl-3 text-[12px] leading-snug text-ink"
      >
        Whatever these settings say, the agent always answers honestly when a caller asks.
      </span>
      {toggles.map(({ label, on }, i) => (
        <span
          key={label}
          className={`mk-rise mk-s${i + 2} flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2`}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[12px] font-emphasis text-ink">{label}</span>
            <span className="break-words text-[12px] text-ink-muted">Every call says so when it starts.</span>
          </span>
          <span
            className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 ${
              on ? "justify-end bg-brand-strong" : "justify-start bg-ink/15"
            }`}
          >
            <span className="h-4 w-4 rounded-full bg-white" />
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * "How long we keep it" in the privacy notice a client gives its callers, with the
 * category labels `apps/api/compliance/caller_notice.py` prints, and
 * the database-enforced floor on the recording row. The other periods name the policy that
 * sets them: `/security` leaves the figures to the privacy policy rather than stating them.
 */
export function RetentionMock() {
  const rows = [
    { what: "The recording of your call", days: "90 days", floor: true },
    { what: "The transcript of what was said", days: null, floor: false },
    { what: "The details noted from your call (your enquiry record)", days: null, floor: false },
  ] as const;
  return (
    <span className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface">
      <span className="border-b border-line bg-app/70 px-3 py-2 text-[12px] font-semibold text-ink">
        How long we keep it
      </span>
      {rows.map(({ what, days, floor }, i) => (
        <span
          key={what}
          className={`mk-rise mk-s${i + 1} flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0`}
        >
          <span className="min-w-0 flex-1 text-[12px] leading-snug text-ink">{what}</span>
          <span className="flex shrink-0 flex-col items-end gap-0.5">
            {days ? (
              <span className="font-mono text-[12px] text-ink-muted tabular-nums">{days}</span>
            ) : (
              <span className="text-[12px] text-ink-muted">Your policy</span>
            )}
            {floor && <Tag tone="amber">floor</Tag>}
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * The team screen (`settings/team`): "People", each with a role, and the two roles in the
 * console's own words (`lib/api/members.ts` `ROLE_COPY`).
 */
export function RolesMock() {
  const people = [
    { name: "Lakshmi Reddy", role: "Owner", you: true },
    { name: "Ravi Teja", role: "Staff", you: false },
    { name: "Divya Naidu", role: "Staff", you: false },
  ] as const;
  const roles = [
    {
      label: "Owner",
      can: "Everything: billing, campaigns, team, full numbers.",
    },
    {
      label: "Staff",
      can: "Leads, calls and agents. No billing or team; numbers masked.",
    },
  ] as const;
  return (
    <Panel className="flex flex-col overflow-hidden">
      <span className="border-b border-line bg-app/70 px-4 py-2.5 text-[13px] font-semibold text-ink">
        People
      </span>
      {people.map(({ name, role, you }, i) => (
        <span
          key={name}
          className={`mk-rise mk-s${i + 1} flex items-center gap-2.5 border-b border-line px-4 py-2.5 text-[12px]`}
        >
          <span className="min-w-0 break-words font-emphasis text-ink">{name}</span>
          {you && <span className="text-[12px] text-ink-muted">(you)</span>}
          <span className="ml-auto">
            <Tag tone={role === "Owner" ? "brand" : "slate"}>{role}</Tag>
          </span>
        </span>
      ))}
      <span className="flex flex-col gap-2 bg-app/50 px-4 py-3">
        {roles.map(({ label, can }) => (
          <span key={label} className="flex flex-col gap-0.5 text-[12px] leading-snug">
            <span className="font-semibold text-ink">{label}</span>
            <span className="text-ink-muted">{can}</span>
          </span>
        ))}
      </span>
    </Panel>
  );
}
