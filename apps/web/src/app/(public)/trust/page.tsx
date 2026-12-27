import type { Metadata } from "next";
import Link from "next/link";

import { KeptList, type Kept } from "@/components/marketing/estate/blocks";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { LightTray } from "@/components/marketing/lightStage";
import { LaunchCheckMock } from "@/components/marketing/home/mockups/featureMockups";
import { MockStage } from "@/components/marketing/home/mockups/stage";
import { INLINE_LINK } from "@/components/marketing/classes";
import { ClosingCta, MarketingPage } from "@/components/marketing/pageShell";
import { RulesScene } from "@/components/marketing/scenes/scenes";
import { PageHero } from "@/components/marketing/why/pageHero";
import { publicPageMetadata } from "@/lib/seo/metadata";

/**
 * `/trust` — "the rules on every dial" (master plan W11.1, D-1056).
 *
 * Each line is a claim, how the product keeps it, and the section of a published document
 * that states it. Only what the code does today is here, checked against the code it names:
 *
 * - truthful answers: `compose_engine_prompt` and the publish verifier (hard rule 5);
 * - opening notices: `organizations.notice_ai_enabled` / `notice_recording_enabled`, both
 *   `server_default=false()` (D-1021). The page says the default rather than implying every
 *   call announces itself, which it does not;
 * - do-not-call: one dispatch gate (`compliance/service.check_dispatch`) for every dial,
 *   mid-call opt-out (`compliance/optout.py`), the platform-wide list
 *   (`compliance/national_dnd_routes.global_router`);
 * - the national scrub: NO scrub has been run (the telemarketer registration is outstanding,
 *   R-01), so the page says only what is true, that a promotional campaign is refused until
 *   one is recorded (`national_dnd_scrub_missing`);
 * - consent per list: `campaigns/service` refuses a list with no source and date, or one
 *   older than `campaign_consent_max_age_days` (365 by default, ours and not the law's);
 * - one person per day: `person_daily_call_cap`, 3 by default (D-1046);
 * - retention: `compliance/retention_defaults.py`, with the recording floor a DB CHECK;
 * - refunds: `/legal/refunds` §3; the status page: `/status`.
 *
 * Deliberately absent: the A2P declaration (true only once W0.1 and the filings are), any
 * India residency claim, any certification, and "no vendor trains on your data", which the
 * sub-processor page narrows for the post-call reader. No superlatives.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/trust",
  title: "Calling rules on every call — WHYB Voice",
  description:
    "Each rule a WHYB Voice call keeps, how the product keeps it, and the published document " +
    "that says so.",
});

const ON_THE_CALL: readonly Kept[] = [
  {
    claim: "Says it is an AI when asked",
    how:
      "The truthful answers to “am I speaking to an AI?” and “is this call recorded?” are added " +
      "above your script. An agent without them cannot be published, and live agents are checked again.",
    source: { href: "/legal/acceptable-use#disclosure", label: "Disclosure, in full" },
  },
  {
    claim: "You choose what it says first",
    how:
      "Two switches on your account make agents say, in their opening line, that they are an AI or " +
      "that the call is recorded. Both start off.",
    source: { href: "/legal/acceptable-use#disclosure", label: "What you are responsible for" },
  },
  {
    claim: "Outgoing calls, 9am to 9pm",
    how:
      "These hours are in Indian time and you cannot extend them. Campaigns, calls to new leads and " +
      "call-backs all wait for them.",
    source: { href: "/legal/acceptable-use#hours", label: "Calling hours" },
  },
];

const WHO_IS_CALLED: readonly Kept[] = [
  {
    claim: "Do-not-call checked before every call",
    how:
      "This covers test calls, campaigns, new-lead calls, call-backs and follow-ups. Someone who asks " +
      "on a call to be left alone is added to your list at once.",
    source: { href: "/legal/acceptable-use#dnd", label: "Do-not-call" },
  },
  {
    claim: "Some numbers no account may call",
    how:
      "We keep a list for the whole platform beside yours. You can see it, and you cannot take " +
      "anything off it.",
    source: { href: "/legal/acceptable-use#dnd", label: "Do-not-call" },
  },
  {
    claim: "Promotional lists need a national check",
    how:
      "A promotional campaign is refused until a check of its list against the national preference " +
      "register is on record. Service campaigns do not need one.",
    source: { href: "/legal/acceptable-use#registrations", label: "Registrations" },
  },
  {
    claim: "Every list needs a source",
    how:
      "A campaign needs its list’s source and the date the contacts agreed to be called. A date " +
      "that is too old is refused. How old is too old is our own limit, not a figure from any law.",
    source: { href: "/legal/acceptable-use#consent", label: "Consent" },
  },
  {
    claim: "A limit on repeat calls",
    how:
      "We limit how often one account may call one number in any 24 hours, counting every way it " +
      "calls.",
  },
  {
    claim: "Outgoing calls need a verified business",
    how:
      "Before the first outgoing call we verify the business behind the account and its owner " +
      "accepts a no-cold-calls pledge. Incoming calls need neither.",
    source: { href: "/legal/terms#your-responsibilities", label: "Your responsibilities" },
  },
];

const AFTERWARDS: readonly Kept[] = [
  {
    claim: "Transcripts are masked on screen",
    how:
      "Numbers and IDs are masked wherever a transcript is shown. Reading the full text takes the " +
      "right role, and we record who read it.",
    source: { href: "/legal/privacy#redaction", label: "Redaction" },
  },
  {
    claim: "How long data is kept",
    how:
      "By default recordings are deleted after 90 days, which is also the shortest period allowed. " +
      "Transcripts are anonymised after a year and leads after three years. The consent log is kept.",
    source: { href: "/legal/privacy#retention", label: "Retention" },
  },
  {
    claim: "Delete a person’s data",
    how:
      "When a customer asks you to delete what is held about them, your dashboard does it and gives " +
      "you a certificate of what was destroyed and when.",
    source: { href: "/legal/privacy#rights", label: "Rights" },
  },
  {
    claim: "Every kind of vendor is listed",
    how:
      "The sub-processor page lists each kind of vendor, what it receives and where. A named list is " +
      "available on request.",
    source: { href: "/legal/subprocessors#named-list", label: "The named list" },
  },
];

const MONEY: readonly Kept[] = [
  {
    claim: "One refund policy",
    how:
      "A top-up taken by mistake, an automatic recharge included, is refunded up to the part you " +
      "have not spent if you ask within 30 days. Duplicate charges are refunded without asking.",
    source: { href: "/legal/refunds#refundable", label: "What we refund" },
  },
  {
    claim: "A public status page",
    how: "Whether calls, numbers, the dashboard and the assistant are working, with any incident we post.",
    source: { href: "/status", label: "Status" },
  },
];

const NOT_CLAIMED: readonly string[] = [
  "We hold no security certification, and this site does not imply one.",
  "We make no claim that your data stays in India. The sub-processor page says where each kind of vendor processes it.",
  "We do not promise that no vendor trains on what it receives. The terms of the company that reads each transcript after a call permit it, and the sub-processor page says so.",
  "We do not claim an agent volunteers that it is an AI on every call. That is your switch, and it starts off.",
];

export default function TrustPage() {
  return (
    <MarketingPage>
      <PageHero
        title="Rules on every call"
        lede="How each rule works, and where it is written."
        scene={<RulesScene />}
        light="green"
      />

      <Chapter>
        <Band id="on-the-call" title="What the caller hears">
          <KeptList items={ON_THE_CALL} />
        </Band>
      </Chapter>

      <Chapter>
        <Band id="who-is-called" title="Who can be called">
          <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2 lg:items-start">
            <LightTray light="sea" className="mt-8 flex justify-center p-4 sm:mt-10 sm:p-8 lg:order-last lg:-mt-14">
              <MockStage
                label="Illustration of the check a campaign passes before it can call anyone: a live agent, its AI disclosure line, a verified business, the calling number, the contact list and where it came from. Then calls only between 9am and 9pm, with the do-not-call list removed."
                className="w-full max-w-md"
              >
                <LaunchCheckMock />
              </MockStage>
            </LightTray>
            <KeptList items={WHO_IS_CALLED} />
          </div>
        </Band>
      </Chapter>

      <Chapter>
        <Band id="afterwards" title="After the call">
          <KeptList items={[...AFTERWARDS, ...MONEY]} />
        </Band>
        <Band id="not-claimed" title="What we do not claim">
          <ul className={`mt-6 max-w-4xl list-disc space-y-3 pl-5 text-pretty text-ink-muted ${HOME.bodySm}`}>
            {NOT_CLAIMED.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className={`mt-6 max-w-3xl text-pretty text-ink-muted ${HOME.bodySm}`}>
            See who can read your customers’ data on the{" "}
            <Link href="/security" className={INLINE_LINK}>
              security page
            </Link>
            .
          </p>
        </Band>
      </Chapter>

      <ClosingCta
        line="Ask about any rule"
        body="Write to us about any line on this page."
      />
    </MarketingPage>
  );
}
