import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { publicPageMetadata } from "@/lib/seo/metadata";

import { Chooser, Lines } from "@/components/marketing/chooser";
import { Details } from "@/components/marketing/details";
import { DialRulesBand, NextReads } from "@/components/marketing/estate/blocks";
import { Band, Chapter } from "@/components/marketing/home/band";
import { KeptWords } from "@/components/marketing/keptWords";
import { INLINE_LINK } from "@/components/marketing/classes";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { BookScene, JobsScene } from "@/components/marketing/scenes/interiorScenes";
import { AnswerScene, LeadScene, SortScene, TeachScene, ToolsScene } from "@/components/marketing/scenes/scenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { FIRST_CALL_MINUTES, firstCallCost } from "@/lib/sampleCall";

/**
 * `/solutions` — the six jobs an agent does. Each is a name the reader opens on a scene of it
 * being done, with three folded lists under it: how it works, what the owner chooses, and what
 * the agent does not do.
 *
 * Every `does` line cites the code that makes it true. Two kinds of honesty carry more weight
 * here than anywhere else on the site, because this is the page a buyer reads with a pen:
 *
 * 1. **A CONDITION is stated in the same sentence as the capability.** Google Calendar and
 *    Google Sheets both need a Google account connected — `calendar_configured()` gates
 *    every calendar route (`apps/api/actions/calendar.py:52`) and
 *    `sheets_delivery_available()` decides the Sheets leg per deployment.
 * 2. **The `never` list is not a disclaimer, it is the product**: it stops a buyer arriving at
 *    a console looking for something that does not exist.
 *
 * The calling rules have a band of their own with a picture, so no visitor has to open a row to
 * learn that an agent calls between 9am and 9pm only (UX-DOCTRINE §3).
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/solutions",
  title: "What an AI phone agent does for you — WHYB Voice",
  description:
    "The six jobs a WHYB Voice agent does: answering, follow-up, qualification, appointments, " +
    "sending leads to your own tools, and answering from your facts.",
});

interface Solution {
  readonly id: string;
  readonly name: string;
  readonly line: string;
  readonly scene: ReactNode;
  /** What one such call costs, in one sentence. */
  readonly price?: string;
  /** What actually happens, in the owner's words. */
  readonly does: readonly string[];
  /** The page that goes further into the same job. */
  readonly more?: { readonly href: string; readonly label: string };
  /** What the client sets up, so the buyer knows the work on their side. */
  readonly yours: readonly string[];
  /** What it does NOT do. */
  readonly never: readonly string[];
}

/** The six jobs. `cost` is what a first call to a lead costs, from the live rate card. */
const solutions = (cost: string | null): readonly Solution[] => [
  {
    id: "answering",
    name: "Answers your phone",
    // `AgentDirection` (apps/api/agents/models.py:43) and FLOWS §3's 24/7 default,
    // read by apps/api/agents/business_hours.py.
    line: "It answers at night, on Sundays and on festival days, unless you tell it otherwise.",
    scene: <AnswerScene />,
    more: { href: "/jobs/receptionist", label: "More on answering calls" },
    does: [
      // ai_disclosure_enabled DEFAULT false (D-669); the line itself is NOT NULL and
      // non-blank, and the truthful answer is appended to every prompt (hard rule 5).
      "It opens with your greeting. If a caller asks, it says it is an AI.",
      // apps/api/agents/models.py:215 server_default 'te-IN'.
      "It speaks Telugu, Hindi or English. A new agent starts in Telugu.",
      // apps/api/crm/service.py:27 count_after_hours_calls -> after_hours_captured_7d.
      "Your dashboard counts the enquiries that came in outside your opening hours.",
      // Hand-over to a person works on every engine (docs/ENGINE-PARITY.md): the
      // agent puts the caller through to the on-duty person from the handover list, the one
      // phone `built_in_tools_body` fixes at publish. With nobody on duty the hand-over tool
      // answers `not_available` (`worker/in_call_tools.request_handoff_unplaced`) and the
      // agent offers the call-back, which `callbacks/service.book` rings the caller back on.
      "A caller who asks for a person is put through to whoever is on duty on your handover list. If nobody is, the agent offers a call-back.",
    ],
    yours: [
      "Your opening hours.",
      "Its greeting, and whether the greeting says it is an AI.",
      "The questions it asks.",
      "Who takes a call that needs a person, in what order and at what hours.",
    ],
    never: [
      // The agent DOES draw on the business's knowledge during a call (it asks our store,
      // `apps/api/worker/in_call_knowledge.py`, on every engine), so the
      // constraint that holds is about WHAT it may draw on, and that is what this line says.
      "It answers only from what your business added.",
      // The hand-over phone is the one we publish; `built_in_tools_body` clears any number
      // typed elsewhere, so a caller cannot be put through to anybody off the list.
      "It puts callers through only to people on your handover list.",
    ],
  },
  {
    id: "follow-up",
    name: "Calls and qualifies leads",
    line: "It calls new leads and asks your questions. Your team takes over the hot ones, and spends no time on the rest.",
    scene: <LeadScene cost={cost} />,
    more: { href: "/jobs/lead-call", label: "More on calling new leads" },
    price:
      cost === null ? undefined : `A ${FIRST_CALL_MINUTES} minute first call costs from ${cost}. A call nobody answers is free.`,
    does: [
      // apps/api/ingest/service.py:1 — webhook-in -> lead -> compliance gate -> outbound.
      "An enquiry arrives from your website, the calling rules are checked, and the call goes out.",
      // `campaigns/ContactEditor.tsx`: "Import Excel or CSV", or rows pasted in.
      "For a list, upload an Excel or CSV file or paste the numbers. It calls them in the order they came.",
      // apps/workers/campaign_dispatch.py:1147 retry ladder.
      "If nobody answers a list call, it tries again up to the number of times you set.",
      // apps/api/campaigns/routes.py:731 POST /{campaign_id}/pause.
      "Pause it and new calls stop within moments.",
    ],
    yours: [
      "The list, and when it is called, between 9am and 9pm.",
      // `check_dispatch` item 2c (D-692, D-762) and the declared numbers (D-941): what the product refuses without, not
      // what the law requires.
      "Three things come before any outbound call: we verify your business, you accept the no-cold-calls pledge with our disclosure of how automated calls are placed, and you confirm the numbers your agents call from.",
    ],
    never: [
      "It does not call outside 9am–9pm, and no setting changes that.",
      "It does not call a number on your do-not-call list, which is checked before every call.",
      "A campaign stays a draft until a person launches it.",
      // `ingest/service.TRANSACTIONAL_WINDOW` — the lead is kept and shown, only the dial
      // is refused, because what makes calling that person lawful is that they asked
      // moments ago. A page promising a call back on every form would outrun the gate.
      "An enquiry that reaches us more than thirty minutes after the form was sent gets no automatic call. It still goes on your list.",
      // NOT "a campaign can be transactional": `campaigns/service.
      // DIALABLE_CAMPAIGN_CLASSIFICATIONS` is promotional and service only.
      "Each list must be marked promotional, or a service message to your own customers.",
    ],
  },
  {
    id: "qualification",
    name: "Sorts who is interested",
    line: "Each caller is marked, so your team knows who to call first.",
    scene: <SortScene />,
    does: [
      // apps/api/crm/schemas.py:29 — a fixed Literal, not free text.
      "Each caller has a stage: new, contacted, interested, hot, won or lost.",
      // apps/workers/pipeline.py::reads_hot — the call's business outcome (D-841).
      "You get an alert for a hot lead, based on what was said.",
      // apps/api/crm/columns.py — one registry, shared by the table and the CSV export.
      "The answers go in the columns you chose, so you can sort and filter the list.",
      // apps/api/crm/performance.py:42,46.
      "You can see how many calls became a conversation, and how many moved past new.",
    ],
    yours: [
      "The questions that show whether someone is interested.",
      "Which roles on your team can see the list.",
    ],
    never: [
      "It gives nobody a score.",
      "It drops nobody. Everyone it spoke to is on your list with what they said.",
    ],
  },
  {
    id: "appointments",
    name: "Books a time",
    line: "It fixes a call-back or a visit while the caller is on the line.",
    scene: <BookScene />,
    more: { href: "/jobs/reminders", label: "More on reminder calls" },
    does: [
      // apps/api/worker/engine_actions.py -> apps/api/callbacks/service.py. Needs
      // nothing connected.
      "A caller says “call me Tuesday at four”, and the agent calls at that time. This needs nothing connected.",
      // apps/api/actions/models.py:53 ACTION_KINDS includes "calendar";
      // apps/api/actions/calendar.py builds the freebusy + insert requests, gated by
      // calendar_configured() at :52.
      "Once your Google account is connected, it checks your calendar and adds the appointment.",
      // apps/api/callbacks/service.py — GRACE settles a callback rather than retrying
      // for ever.
      "A call-back that cannot be made is closed, and you see the reason.",
    ],
    yours: [
      "The calendar, and the Google account it is in.",
      "Which times can be booked.",
    ],
    never: [
      // The calendar leg asks for two scopes only — `calendar.freebusy` and
      // `calendar.events` — and the code behind them builds exactly two requests: a
      // free/busy query and an event insert (`apps/api/actions/calendar.py:43,168,180`).
      // The full `calendar` scope was refused deliberately, in that file's own words,
      // because it "would let us delete anything".
      "It does not move or cancel an appointment in your calendar. It checks what is free and adds an event.",
    ],
  },
  {
    id: "delivery",
    name: "Sends leads to your tools",
    line: "Connect a CRM or a Google Sheet, and each lead goes there as it arrives.",
    scene: <ToolsScene />,
    more: { href: "/integrations", label: "Every tool it connects to" },
    does: [
      // apps/api/integrations/service.py:176 SIGNATURE_HEADER, :250 sign_payload —
      // HMAC-SHA256 over `{timestamp}.{body}`.
      "Send each lead to your own system as it arrives, signed so your system can check it came from us.",
      // `lib/marketing/content/integrations` says which CRMs, and what each connection does.
      "Connect a CRM we work with, and the agent finds and saves callers there.",
      // apps/workers/sheets_sync.py + apps/workers/google_sheets.py (D-23).
      "Send leads to a Google Sheet, once your Google account is connected.",
      // apps/api/crm/routes.py:1017 media_type="text/csv"; columns resolved by the same
      // registry as the screen (apps/api/crm/columns.py).
      "Download the list as a spreadsheet, with the columns you chose.",
      "Each delivery is logged, and a failed one is tried again.",
    ],
    yours: [
      "The web address we send to, and its secret key.",
      "Who may download the whole contact list. Each download is recorded with their name.",
    ],
    never: [
      "No CRM company has certified our connection to it.",
      "Leads go only to the places you set up.",
    ],
  },
  {
    id: "answers",
    name: "Answers from your facts",
    line: "It answers from what your business added.",
    scene: <TeachScene />,
    does: [
      // T0 and nothing else (docs/TRD.md:948) — the approved facts are compiled into the
      // agent's own prompt at publish time (apps/api/agents/t0.py).
      "Your prices, timings and common questions are written into the agent before it takes a call.",
      // D-658: what the account's own people add is approved on submission and published by
      // a worker (`kb/curation.goes_live_without_review`, `workers/kb_ingest.publish_kb_source`).
      "What you or your staff add goes to the agent once it has been read, with no approval step.",
      // apps/api/agents/service.py:1193 publish_agent; compose_engine_prompt appends the
      // truthful-answer promise above the client's script (hard rule 5).
      "A change to the script or the questions reaches live calls when you publish it.",
      "Asked whether it is an AI or whether the call is recorded, it answers truthfully. No script can change that.",
    ],
    yours: [
      "The facts, in your words.",
      "Which of your staff may add them.",
    ],
    never: [
      // A price list or brochure can be uploaded (D-534, `POST /v1/kb/uploads`) and goes to
      // the agent once read, with no approval step (D-658). What still holds is the source:
      // the agent answers from what the business added and from nothing else.
      "It does not fill a gap with a guess.",
      "From a price list or a brochure you upload, it uses only the text read out of it.",
      "It does not search the open internet.",
    ],
  },
];

const kept = (lines: readonly string[]) => (
  <Lines>
    {lines.map((line) => (
      <KeptWords key={line} text={line} />
    ))}
  </Lines>
);

export default async function SolutionsPage() {
  const jobs = solutions(firstCallCost(await fetchPublicRateCard()));
  return (
    <MarketingPage>
      <PageHero
        title="Six phone jobs, one agent"
        lede="Use your AI phone agent for one job or all six."
        scene={<JobsScene />}
        light="sunrise"
      />

      <Chapter>
        <Band id="jobs" title="The six jobs">
          <Chooser
            group="job"
            choices={jobs.map(({ id, name, line, price, scene, does, yours, never, more }) => ({
              id,
              name,
              line,
              picture: scene,
              more: (
                <>
                  {price ? <p className="mb-3 max-w-md text-base leading-6 text-pretty text-ink">{price}</p> : null}
                  <Details
                    as="h4"
                    items={[
                      { key: "does", name: "How it works", words: kept(does) },
                      { key: "yours", name: "What you choose", words: kept(yours) },
                      { key: "never", name: "Limits", words: kept(never) },
                    ]}
                  />
                  {more ? (
                    <p className="mt-3 text-base">
                      <Link href={more.href} className={`${INLINE_LINK} touch:inline-block touch:py-3`}>
                        {more.label}
                      </Link>
                    </p>
                  ) : null}
                </>
              ),
            }))}
          />
        </Band>
      </Chapter>

      <DialRulesBand />

      <NextReads
        links={[
          { href: "/why-whyb-voice", title: "AI agent or telecaller" },
          { href: "/roi", title: "Compare with hiring" },
          { href: "/industries", title: "Your business, your questions" },
        ]}
      />

      <ClosingCta
        line="Start with one job"
        body="Add the others later, on the same account."
      />
    </MarketingPage>
  );
}
