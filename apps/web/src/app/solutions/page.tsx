import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { publicPageMetadata } from "@/lib/seo/metadata";

import { Chooser, Lines } from "@/components/marketing/chooser";
import { Details } from "@/components/marketing/details";
import { DialRulesBand, NextReads } from "@/components/marketing/estate/blocks";
import { Band, Chapter } from "@/components/marketing/home/band";
import { KeptWords } from "@/components/marketing/keptWords";
import { ClosingCta, INLINE_LINK, MarketingPage } from "@/components/marketing/pageShell";
import { BookScene, JobsScene } from "@/components/marketing/scenes/interiorScenes";
import { AnswerScene, LeadScene, SortScene, TeachScene, ToolsScene } from "@/components/marketing/scenes/scenes";
import { PageHero } from "@/components/marketing/why/pageHero";

/**
 * `/solutions` — the six jobs an agent does. Each is a name the reader opens on a scene of it
 * being done, with three folded lists under it: what happens, what the owner sets up, and what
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
  /** What actually happens, in the owner's words. */
  readonly does: readonly string[];
  /** The page that goes further into the same job. */
  readonly more?: { readonly href: string; readonly label: string };
  /** What the client sets up, so the buyer knows the work on their side. */
  readonly yours: readonly string[];
  /** What it does NOT do. */
  readonly never: readonly string[];
}

const SOLUTIONS: readonly Solution[] = [
  {
    id: "answering",
    name: "Answering your phone",
    // `AgentDirection` (apps/api/agents/models.py:43) and FLOWS §3's 24/7 default,
    // read by apps/api/agents/business_hours.py.
    line: "It picks up after you close, on a Sunday and on a festival day, unless you tell it otherwise.",
    scene: <AnswerScene />,
    more: { href: "/jobs/receptionist", label: "More on answering your phone" },
    does: [
      // ai_disclosure_enabled DEFAULT false (D-669); the line itself is NOT NULL and
      // non-blank, and the truthful answer is appended to every prompt (hard rule 5).
      "It opens with your greeting. Announcing that it is an AI is a switch you own; the honest answer when a caller asks is not.",
      // apps/api/agents/models.py:215 server_default 'te-IN'.
      "It holds the call in Telugu, Hindi or English. Telugu is where a new agent starts.",
      // apps/api/crm/service.py:27 count_after_hours_calls -> after_hours_captured_7d.
      "Your dashboard counts how many enquiries arrived outside your own opening hours.",
      // Hand-over to a person works on every engine (docs/ENGINE-PARITY.md): the
      // agent puts the caller through to the on-duty person from the handover list, the one
      // phone `built_in_tools_body` fixes at publish. With nobody on duty the hand-over tool
      // answers `not_available` (`worker/in_call_tools.request_handoff_unplaced`) and the
      // agent offers the call-back, which `callbacks/service.book` rings the caller back on.
      "When a caller asks for a person, it puts them through to the person on duty on your handover list, during their hours. If nobody is, it says so plainly and offers a call-back, and what they wanted lands on your call-backs list.",
    ],
    yours: [
      "Your opening hours, so the after-hours count means something.",
      "The sentence it opens with, and whether it volunteers the AI line at the start.",
      "The list of things it has to find out from a caller.",
      "Your handover list — who should take an escalation, in what order, and the hours each is available.",
    ],
    never: [
      // The agent DOES draw on the business's knowledge during a call (it asks our store,
      // `apps/api/worker/in_call_knowledge.py`, on every engine), so the
      // constraint that holds is about WHAT it may draw on, and that is what this line says.
      "It does not answer from anything but the sources your business added. It is not a search engine and it does not learn from your documents.",
      // The hand-over phone is the one we publish; `built_in_tools_body` clears any number
      // typed elsewhere, so a caller cannot be put through to anybody off the list.
      "It does not put a caller through to anyone who is not on your handover list.",
    ],
  },
  {
    id: "follow-up",
    name: "Following up an enquiry",
    line: "A web enquiry can become a call before anybody notices it, and a list is called in order.",
    scene: <LeadScene />,
    more: { href: "/jobs/lead-call", label: "More on calling a new lead" },
    does: [
      // apps/api/ingest/service.py:1 — webhook-in -> lead -> compliance gate -> outbound.
      "A web enquiry can become a call without waiting for anybody to notice it: the lead arrives, the calling rules are checked, and the call goes out.",
      // apps/api/core/alerting.py:632::record_speed_to_lead.
      "The gap between the form arriving and the call going out is timed on every one.",
      // `campaigns/ContactEditor.tsx`: "Import Excel or CSV", or rows pasted in.
      // Two dispatch ticks cannot double-dial a person: the claim commits before the
      // first dial and stamps `last_attempt_at` (`apps/workers/campaign_dispatch.py:39,222,
      // 352`). So this is a property of the design rather than a promise about care.
      "For a list, you upload an Excel or CSV file or paste the numbers in, and it works through them in the order they came. Nobody is rung twice by the same run.",
      // apps/workers/campaign_dispatch.py:1147 retry ladder.
      "When nobody answers it tries again, a set number of times and no more.",
      // apps/api/campaigns/routes.py:731 POST /{campaign_id}/pause.
      "Pause it and new calls stop within moments. A repeat you scheduled can be stopped the same way before its next run.",
    ],
    yours: [
      "The list, and when it may run — inside the platform’s own 9am–9pm window, never outside it.",
      // `check_dispatch` item 2c (D-692, D-762) and the declared numbers (D-941): what the product refuses without, not
      // what the law requires.
      "Verifying your business, accepting the no-cold-calls pledge with our disclosure of how automated calls are placed, and confirming the numbers your agents call from. No outbound call goes out until all three are in place.",
    ],
    never: [
      "It does not dial outside 9am–9pm, and that is not a setting you can raise.",
      "It does not dial a number on your do-not-call list, which is checked before every call.",
      "It does not launch itself. A campaign is a draft until a person launches it.",
      // `ingest/service.TRANSACTIONAL_WINDOW` — the lead is kept and shown, only the dial
      // is refused, because what makes ringing that person lawful is that they asked
      // moments ago. A page promising a call back on every form would outrun the gate.
      "It does not call back on a web enquiry that reached us more than thirty minutes after the customer sent the form. The enquiry still lands on your list; the automatic call is what stops.",
      // NOT "a campaign can be transactional": `campaigns/service.
      // DIALABLE_CAMPAIGN_CLASSIFICATIONS` is promotional and service only.
      "It does not run a list that is not filed as one of two things: promotional, or a service message to your own customers.",
    ],
  },
  {
    id: "qualification",
    name: "Sorting who is interested",
    line: "Every caller comes back marked, so your team knows who to ring first.",
    scene: <SortScene />,
    does: [
      // apps/api/crm/schemas.py:29 — a fixed Literal, not free text.
      "Every caller comes back marked: new, contacted, interested, hot, won or lost. A fixed set of stages.",
      // apps/workers/pipeline.py::reads_hot — the call's business outcome (D-841).
      "A hot lead alerts you off what was actually said, while the person is still thinking about it.",
      // apps/api/crm/columns.py — one registry, shared by the table and the CSV export.
      "The answers land in the columns you chose, so the list is sortable and filterable.",
      // apps/api/crm/performance.py:42,46.
      "You can read the whole thing back in steps — calls, the ones that became a conversation, and the ones that moved past new.",
    ],
    yours: [
      "The questions that decide whether somebody is worth your team’s time.",
      "Who on your team sees the list at all, which is a role rather than a password shared around.",
    ],
    never: [
      "It does not score a person out of ten, and it does not rank your leads by a confidence number.",
      "It does not decide who to drop. Everybody it spoke to is on your list with what they said.",
    ],
  },
  {
    id: "appointments",
    name: "Booking a time",
    line: "A call-back or a visit is fixed while the caller is still on the line.",
    scene: <BookScene />,
    more: { href: "/jobs/reminders", label: "More on reminders before a date" },
    does: [
      // apps/api/worker/engine_actions.py -> apps/api/callbacks/service.py. Needs
      // nothing connected.
      "The agent can book a call-back during the call — “ring me Tuesday at four” — and it rings them at that time. This needs nothing connected.",
      // apps/api/actions/models.py:53 ACTION_KINDS includes "calendar";
      // apps/api/actions/calendar.py builds the freebusy + insert requests, gated by
      // calendar_configured() at :52.
      "It can check your calendar and put the appointment straight into it, once your Google account is connected.",
      // apps/api/callbacks/service.py — GRACE settles a callback rather than retrying
      // for ever.
      "A call-back that cannot be placed is closed with a reason you can read, instead of being tried again quietly.",
    ],
    yours: [
      "Which calendar, and the Google account it lives in.",
      "What counts as a slot you are willing to give away.",
    ],
    never: [
      // The calendar leg asks for two scopes only — `calendar.freebusy` and
      // `calendar.events` — and the code behind them builds exactly two requests: a
      // free/busy query and an event insert (`apps/api/actions/calendar.py:43,168,180`).
      // The full `calendar` scope was refused deliberately, in that file's own words,
      // because it "would let us delete anything".
      "It does not move or cancel an appointment somebody else made. It asks your calendar what is free and adds an event.",
      "Nothing about your calendar is available until you connect it.",
    ],
  },
  {
    id: "delivery",
    name: "Sending leads to your tools",
    line: "Connect a CRM or a Google Sheet, and each lead goes there as it arrives.",
    scene: <ToolsScene />,
    more: { href: "/integrations", label: "Every tool it connects to" },
    does: [
      // apps/api/integrations/service.py:176 SIGNATURE_HEADER, :250 sign_payload —
      // HMAC-SHA256 over `{timestamp}.{body}`.
      "Send each lead to your own CRM as it arrives, signed so your system can prove it came from us.",
      // `lib/marketing/content/integrations` says which CRMs, and what each connection does.
      "Or connect a CRM we work with, and the agent finds and saves callers there.",
      // apps/workers/sheets_sync.py + apps/workers/google_sheets.py (D-23).
      "Or send them into a Google Sheet, once your Google account is connected.",
      // apps/api/crm/routes.py:1017 media_type="text/csv"; columns resolved by the same
      // registry as the screen (apps/api/crm/columns.py).
      "Or download the lot as a spreadsheet, with the same columns you chose on screen.",
      "Every delivery is logged and failures are retried.",
    ],
    yours: [
      "The web address we send to, and the secret key that proves it is us.",
      "Which columns leave the building — downloading the whole contact list is its own permission and writes an audit entry naming who took it.",
    ],
    never: [
      "No CRM company has certified our connection to it.",
      "Nothing is delivered anywhere you have not configured.",
    ],
  },
  {
    id: "answers",
    name: "Answering from your facts",
    line: "It answers from what your business added, and nothing else.",
    scene: <TeachScene />,
    does: [
      // T0 and nothing else (docs/TRD.md:948) — the approved facts are compiled into the
      // agent's own prompt at publish time (apps/api/agents/t0.py).
      "Your prices, timings and the questions you get asked every day are built into the agent before it takes a call, so the answer comes back straight away.",
      // D-658: what the account's own people add is approved on submission and published by
      // a worker (`kb/curation.goes_live_without_review`, `workers/kb_ingest.publish_kb_source`).
      "What you or your staff add goes to the agent once it has been read. There is no approval step to wait for.",
      // apps/api/agents/service.py:1193 publish_agent; compose_engine_prompt appends the
      // truthful-answer promise above the client's script (hard rule 5).
      "A change to the script or the questions reaches live calls when you publish it, and the truthful answers about being an AI and about recording are appended above your script every single time.",
    ],
    yours: [
      "The facts themselves, in your words.",
      "Which of your staff may add them.",
    ],
    never: [
      // A price list or brochure can be uploaded (D-534, `POST /v1/kb/uploads`) and goes to
      // the agent once read, with no approval step (D-658). What still holds is the source:
      // the agent answers from what the business added and from nothing else.
      "It does not fill a gap with a guess. A price list or a brochure can be uploaded, and the agent answers from the text read out of it and nothing beyond it.",
      "It does not search the open internet, and it does not answer from anything your business has not added.",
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

export default function SolutionsPage() {
  return (
    <MarketingPage>
      <PageHero
        title="One AI agent, six jobs off your plate"
        lede="Phone work your staff is doing today. The talk where somebody decides is still your salesperson’s."
        scene={<JobsScene />}
      />

      <Chapter>
        <Band id="jobs" title="Pick a job and watch it done">
          <Chooser
            group="job"
            choices={SOLUTIONS.map(({ id, name, line, scene, does, yours, never, more }) => ({
              id,
              name,
              line,
              picture: scene,
              more: (
                <>
                  <Details
                    as="h4"
                    items={[
                      { key: "does", name: "What happens", words: kept(does) },
                      { key: "yours", name: "What you set up", words: kept(yours) },
                      { key: "never", name: "What it does not do", words: kept(never) },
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
          { href: "/why-whyb-voice", title: "Why not hire somebody?" },
          { href: "/roi", title: "Run your own numbers" },
          { href: "/industries", title: "See a call in your trade" },
        ]}
      />

      <ClosingCta
        line="Your next customer could already be trying to reach you"
        body="Start with one job, such as answering when nobody is free. Add the others to the same account later."
      />
    </MarketingPage>
  );
}
