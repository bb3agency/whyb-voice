import type { Metadata } from "next";
import Link from "next/link";

import { Details, type Detail } from "@/components/marketing/details";
import { Band, Chapter, HOME } from "@/components/marketing/home/band";
import { TRAY } from "@/components/marketing/home/frame";
import { MockStage } from "@/components/marketing/home/mockups/stage";
import { ClosingCta, INLINE_LINK, MarketingPage, PILL_LINK } from "@/components/marketing/pageShell";
import { PrivateScene, RulesScene } from "@/components/marketing/scenes/scenes";
import { RolesMock } from "@/components/marketing/security/mockups";
import { WhereItRuns } from "@/components/marketing/whereItRuns";
import { PageHero } from "@/components/marketing/why/pageHero";
import { LEGAL_DOCUMENTS } from "@/lib/legal";
import { COMPLIANCE_INVARIANTS, DATA_PROMISES, TESTED_SCENARIOS } from "@/lib/marketing/compliance";
import { publicPageMetadata } from "@/lib/seo/metadata";

/**
 * `/security` — security and compliance, for the reader who is about to ask their lawyer.
 *
 * ## THIS PAGE RESTATES NOTHING. It reuses, or it links.
 *
 * That is a hard constraint rather than a style, and it has two halves:
 *
 * 1. **The marketing-side sentences come from `lib/marketing/compliance.ts` as CONSTANTS** —
 *    the four dispatch invariants, the residency paragraph, the three data promises and the
 *    tested-scenario list. The homepage renders the same constants. Two copies of a
 *    sentence that has been corrected three times is how a public page ends up
 *    contradicting itself, and the copy that falls behind is a misrepresentation rather
 *    than a stale comment.
 * 2. **The legal detail is NOT summarised here at all.** The eight published documents say
 *    what they say; a ninth page paraphrasing them would be a ninth document nobody
 *    maintains, and a paraphrase of a DPA clause is a new legal claim. So the last section
 *    is a set of links derived from `LEGAL_DOCUMENTS`, and the reader goes to the source.
 *
 * ## What this page adds that the documents do not
 *
 * The documents are written for a lawyer. This page answers the four questions an owner
 * asks: who can see my customers' data, what happens on every dial, where the data goes, and
 * how a change is checked. Two scenes and a drawing say it at a glance; the sentences are
 * folded, whole, under names of a few words.
 *
 * ## NO SCORE, ANYWHERE
 *
 * The testing section is a LIST of what an agent is run against and carries no rating,
 * percentage, dot row, bar or pass mark — the founder's instruction of 5 Sep 2026, and the
 * honest position: nothing publishes a per-scenario result a client-facing page could read.
 * See `TESTED_SCENARIOS` for what was checked before the list was written. The list is
 * a plain list for the same reason: a tick beside a scenario reads as "passed".
 *
 * ## The pictures SHOW the controls the sentences name, and say nothing more
 *
 * A picture may print a console label or a line this page already states; it may not add a
 * claim the words do not make.
 */
export const metadata: Metadata = publicPageMetadata({
  path: "/security",
  title: "Security and calling rules in India — WHYB Voice",
  description:
    "What WHYB Voice enforces on every dial, where each part of a call runs, who can see " +
    "your customers’ data, and the published legal documents behind all of it.",
});

const EVERY_DIAL: readonly Detail[] = [
  ...COMPLIANCE_INVARIANTS.map(({ title, body }) => ({ key: title, name: title, words: <p>{body}</p> })),
  {
    key: "first-outbound",
    name: "Before a first outbound call",
    // `check_dispatch` item 2c (`compliance/kyc.py`, `compliance/outbound_pledge.py`) and
    // `compliance/autodialer.py`, outbound-only. This may not say that the client is compliant,
    // nor that a new account can switch outbound on by itself.
    words: (
      <>
        <p>
          We verify the business behind the account before its calls go out, and the account owner accepts the
          no-cold-calls pledge together with our disclosure of how automated calls are placed and what we keep for
          each one. The owner also confirms the numbers the agents call from. Until all three are in place every
          outbound dial is refused.
        </p>
        <p>
          The number your calls go out from is registered to your business, and every gate in front of outbound
          calling is one you can see and clear. Answering incoming calls is unaffected by any of it. What those
          obligations are is set out in{" "}
          <Link href="/legal/terms" className={INLINE_LINK}>
            the terms
          </Link>
          .
        </p>
      </>
    ),
  },
];

const ACCESS: readonly Detail[] = [
  {
    key: "your-team",
    name: "Your team, by role",
    // Roles gate the CRM; the export is a separate permission and writes an `audit_log` entry
    // (hard rule 5, `apps/api/crm/routes.py`).
    words: (
      <p>
        Inside your own account it is your team who sees your callers, and which of them is your choice: roles
        decide who reads the CRM at all, and downloading the whole contact list is a separate permission that
        writes an audit entry naming who took it. WHYB Voice’s own staff can also see your account, to run and
        support the service, and are bound by confidentiality.
      </p>
    ),
  },
  ...DATA_PROMISES.map(({ term, detail }) => ({ key: term, name: term, words: <p>{detail}</p> })),
];

const WHERE: readonly Detail[] = [
  {
    key: "where",
    name: "Where a call runs, and what leaves India",
    // VERBATIM, from the one definition: see `lib/marketing/compliance.ts`.
    words: (
      <>
        <WhereItRuns />
        <p>
          <Link href="/legal/subprocessors" className={INLINE_LINK}>
            The sub-processor page
          </Link>
        </p>
      </>
    ),
  },
  {
    key: "certification",
    name: "We hold no security certification",
    words: (
      <p>
        No SOC 2, no ISO 27001, no HIPAA, and this page will not imply one. What we have instead is the rules
        above, the documents below, and a sub-processor page that says what each kind of vendor receives and
        where, before you sign rather than after, with a named list on request.
      </p>
    ),
  },
  {
    key: "testing",
    name: "The awkward calls every change is checked against",
    // NO SCORE: not a percentage, not a rating, not a pass mark, and no ticks. Nothing in the
    // product publishes a per-scenario result a client-facing page could read.
    words: (
      <div id="testing" className="scroll-mt-28 space-y-3">
        <p>
          Our test suite puts every change to how a call is read through a scripted transcript of each of these,
          and checks that the details reached the leads list correctly.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          {TESTED_SCENARIOS.map((scenario) => (
            <li key={scenario}>{scenario}</li>
          ))}
        </ul>
        <p>
          We publish no score against that list, and no accuracy figure for any language. How well the agent
          understands Telugu has not been measured properly enough to publish.
        </p>
      </div>
    ),
  },
];

const BESIDE = `${HOME.contentGap} grid gap-x-10 gap-y-6 lg:grid-cols-2 lg:items-start`;

export default function SecurityPage() {
  return (
    <MarketingPage>
      <PageHero
        title="Your customer data stays yours"
        lede="Numbers and IDs are hidden in transcripts, and the calling rules are enforced on every dial."
        scene={<PrivateScene />}
      />

      <Chapter>
        <Band id="access" title="You choose who sees what">
          <div className={BESIDE}>
            <div className={`${TRAY} flex justify-center p-4 sm:p-8 lg:order-last`}>
              <MockStage
                label="Illustration of the team screen: one owner and two staff, with what each role may do."
                className="w-full max-w-md"
              >
                <RolesMock />
              </MockStage>
            </div>
            <Details items={ACCESS} />
          </div>
        </Band>
      </Chapter>

      <Chapter>
        <Band id="every-dial" title="Rules the product keeps, not a policy page">
          <div className={BESIDE}>
            <div className={`${TRAY} flex justify-center px-4 pt-8 pb-14`}>
              <RulesScene />
            </div>
            <Details items={EVERY_DIAL} />
          </div>
        </Band>
      </Chapter>

      <Chapter>
        <Band id="where-it-runs" title="What a careful buyer asks next">
          <Details className="mt-6 max-w-4xl" items={WHERE} />
        </Band>
        <Band id="documents" title="All of it, in the documents themselves">
          <ul className="mt-6 flex flex-wrap gap-1.5">
            {LEGAL_DOCUMENTS.map((doc) => (
              <li key={doc.slug}>
                <Link href={`/legal/${doc.slug}`} className={PILL_LINK}>
                  {doc.shortTitle}
                </Link>
              </li>
            ))}
          </ul>
        </Band>
      </Chapter>

      <ClosingCta
        line="Ask us the hard questions before you sign"
        body="Write to us with what your own customers, lawyer or bank would ask."
      />
    </MarketingPage>
  );
}
