"use client";

/**
 * The questions an Indian SMB buyer asks before they will take a call, answered.
 *
 * ## Every answer names a behaviour that exists, and the hardest one is the price
 *
 * The page's doctrine (see `app/page.tsx`) is that a line here is a promise the product
 * already keeps. An FAQ is where that erodes fastest, because a question invites an
 * answer even when the product does not have one — so the two questions with no settled
 * answer are answered with the SHAPE of the arrangement and no figure:
 *
 * - **Cost.** Two answers: the prepaid card IS published (D-545/D-547, served at
 *   `GET /v1/public/rate-card`) and lives on `/pricing`, while D-11's managed pricing is
 *   negotiated per client and has no publishable figure — every money column on `plans` is
 *   nullable with no default. No number appears HERE either way, because this component is
 *   handed no card and a typed one would be a quote nobody can honour.
 * - **Getting started.** Written so it is true on both sides of
 *   `self_serve_signup_enabled` — the flag-dependent sentence belongs to the doors
 *   section, which reads the flag, and duplicating it here would be a second place to
 *   get it wrong.
 *
 * The rest map to enforced behaviour: KB approval before anything is answerable
 * (`kb_sources` review states), `text_redacted` plus a role check and an `audit_log`
 * write for a raw number (hard rule 5), the CSV export and the signed outbound webhook
 * (D-23), DNC scrubbed before every dispatch (hard rule 5), and the identity and pledge
 * gate that blocks outbound while leaving inbound alone (`kyc_blocker` and
 * `outbound_pledge_blocker` in `apps/api/compliance/service.py`, D-692).
 *
 * The DLT answer describes the GATE and not the law, deliberately: what the product
 * genuinely does is refuse the dial until its own conditions hold, so that is what the
 * answer says.
 *
 * ## Why `<details>` rather than a built accordion
 *
 * It is the platform's disclosure widget: keyboard-operable, announced as expandable and
 * open/closed by every screen reader, and correct with no JavaScript at all — which
 * matters here more than elsewhere, because the whole page's rule is that it is finished
 * without its bundle. An accordion built from buttons plus `aria-expanded` would be more
 * code, would need its own focus handling, and would render a page whose answers are
 * unreachable if the bundle fails. The one thing script adds is the ScrollTrigger
 * refresh below, and that is an enhancement on top of a working control rather than the
 * thing that makes it work.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { ScrollTrigger } from "gsap/ScrollTrigger";

import { COMPLIANCE_INVARIANTS, DATA_PROMISES } from "@/lib/marketing/compliance";

import { FOLD_MARK } from "./fold";
import { useMotion } from "./motion";
import { INLINE_LINK } from "./pageShell";
import { WhereItRuns } from "./whereItRuns";

/** One question and the answer the product can stand behind. */
const QUESTIONS: { q: string; a: string }[] = [
  {
    q: "How do we get started?",
    a:
      "Choose Get started: the next page says how to get an account today. You tell the agent " +
      "about your business, add the facts it answers from, and hear it on your own phone. " +
      "Nothing dials anybody until you launch it. If you would rather set it up with us, " +
      "write to us.",
  },
  {
    q: "What does it cost?",
    /*
     * ONE WAY TO BUY (D-707): prepaid credit at a published card served from
     * `GET /v1/public/rate-card` and printed on `/pricing`, plus an optional monthly
     * platform fee that is the same for every client. Worded without "fee" because
     * this block renders on the homepage (see below).
     *
     * NO FIGURE HERE: this is a `"use client"` component holding no card, so a typed rate is
     * the drift `lib/api/rateCard.ts` exists to prevent.
     *
     * The link is worded without "per minute" or "pricing" because this block renders on
     * the HOMEPAGE, where `tests/publicLanding.test.tsx` bans a price, a fee and the
     * vocabulary of one outside the ROI calculator.
     */
    a:
      "You buy prepaid calling credit at a published " +
      "rate for each of the two voices, and the full list is on our price page, so " +
      "you can see what a minute costs before you talk to anybody. Nothing is charged " +
      "to set you up, and if a monthly platform charge applies it is the same for every " +
      "client, it is on the price list, and it is paid separately from your credit. A " +
      "phone number you rent through us has a monthly charge, shown before you buy.",
  },
  {
    q: "Where does the agent get its answers from?",
    /*
     * THE ANSWER IS "facts the business added, compiled into the agent's prompt", never "the
     * material you upload": the second sends a buyer looking for a control, and built-in facts also
     * answer FASTER than a lookup, which is the sentence a buyer should get.
     *
     * Grounds, as the code stands: `POST /v1/kb/sources` is text-only and refuses `url` and
     * `file` (`apps/api/kb/service.py:77`). Everything else has moved and the copy below is
     * therefore CONSERVATIVE rather than false —
     * this console has a file input
     * (`app/c/[slug]/knowledge/AddDocument.tsx:133`, behind `POST /v1/kb/uploads`, D-534),
     * and the agent asks the business's knowledge in our store during a call
     * (`apps/api/worker/in_call_knowledge.py`, every engine).
     *
     * ⚠ UNRESOLVED CONFLICT: `docs/TRD.md:802` still says in-call retrieval is "T0 and
     * nothing else", which the code above contradicts. `docs/` wins, so this is flagged
     * rather than silently resolved by a copy sweep.
     */
    a:
      "From facts your business has added — your timings, your prices, the questions you " +
      "get asked every day. What you or your staff add goes to the agent once it has been " +
      "read, with no approval step, and is written into the agent before it takes a call, " +
      "so the answer comes back straight away. It is not answering from the open internet.",
  },
  {
    q: "Who can see our callers’ phone numbers?",
    // WAS "nobody, by default", which stopped being true when the screens unmasked
    // (D-436) — and a marketing page is the last place a stale privacy claim should
    // outlive the product. What is still true is the part that matters to a prospect:
    // it is their staff, on their account, not us and not the internet.
    a:
      "Your team, on your account — a lead nobody can ring back is not a lead. Who on " +
      "your team is your choice: roles decide who sees the CRM at all, and downloading " +
      "the whole contact list is a separate permission that writes an audit entry naming " +
      "who took it. Transcripts are stricter still: they come back with numbers, IDs and " +
      "card details stripped out, and reading the raw text takes that same audited role. " +
      "WHYB Voice’s own staff can also see your account to run and support the service, " +
      "and Pip reads your data in full once your account owner turns it on.",
  },
  {
    q: "What happens when someone says stop calling me?",
    a:
      "They go on your do-not-call list during that call, and the list is checked before " +
      "every call after it. You can add numbers to it yourself and take those ones " +
      "back off. A caller’s own request stays, unless the account’s owner restores the " +
      "number and says why: it was put down by mistake, or the person has since asked to be " +
      "called. That is kept with the owner’s name.",
  },
  {
    q: "Do we need a DLT registration to make outbound calls?",
    /*
     * WHAT THE GATE ASKS SINCE D-692 AND D-941: verified KYC (`compliance/kyc.py`), the
     * no-cold-calls pledge with its disclosure (`compliance/outbound_pledge.py`) and, from
     * 17 Nov 2026, the declared calling numbers (`compliance/autodialer.py`). No DLT
     * registration is asked for. The answer says what the
     * product refuses, never that the law requires nothing, because the legal questions
     * in `docs/evidence/dlt-roles-and-operating-model-2026-09-18.md` are still open with
     * counsel. No figure and no price vocabulary: this block renders on the homepage.
     */
    a:
      "The product does not ask for one, from you or from a telemarketer. Before your " +
      "agent can call out, we verify the identity of the business behind the account, " +
      "and you accept our no-cold-calls pledge: your agent calls only people who asked " +
      "to hear from you, with our disclosure of how your automated calls are placed and " +
      "what we keep for each one. You also confirm the numbers your " +
      "automated calls come from, and we register them with the telephone company for " +
      "you. The product refuses to dial until these are in place. " +
      "Inbound answering is not affected by any of them.",
  },
];

export function Faq() {
  const { reduced } = useMotion();

  /**
   * Opening an answer changes the page's height, and every ScrollTrigger below this
   * section is holding start/end values measured against the OLD height. Nothing fires a
   * resize event for a `<details>` toggle, so without this the reveals under the FAQ
   * either fire early or not at all — the same stale-position bug `SmoothScroll` refreshes
   * for when Lenis is destroyed. Skipped under reduced motion because no ScrollTrigger
   * was ever created there.
   */
  const handleToggle = () => {
    if (reduced) return;
    ScrollTrigger.refresh();
  };

  return (
    <div className="divide-y divide-dashed divide-ink/20 max-lg:mt-6 lg:-mt-4">
      {QUESTIONS.map(({ q, a }) => (
        <Question key={q} q={q} onToggle={handleToggle}>
          <p>{a}</p>
        </Question>
      ))}
      {/* The two disclosures, whole and from the one definition `/security` renders. */}
      <Question q="What rules does it keep on a call?" onToggle={handleToggle}>
        <p>Four things are enforced on every call.</p>
        <Terms items={COMPLIANCE_INVARIANTS.map(({ title, body }) => ({ term: title, detail: body }))} />
      </Question>
      <Question q="Where does our callers’ data go?" onToggle={handleToggle}>
        <WhereItRuns />
        <Terms items={DATA_PROMISES} />
        <p>
          <Link href="/security" className={INLINE_LINK}>
            Security, in full
          </Link>
        </p>
      </Question>
    </div>
  );
}

function Question({
  q,
  onToggle,
  children,
}: {
  q: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <details className="group/fold" onToggle={onToggle}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 rounded-sm py-3 transition-colors duration-(--duration-fast) ease-out hover:text-brand-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong sm:py-4 [&::-webkit-details-marker]:hidden">
        <h3 className="text-base font-emphasis text-inherit sm:text-lg">{q}</h3>
        <ChevronDown aria-hidden className={`${FOLD_MARK} text-ink-faint`} />
      </summary>
      <div className="max-w-3xl space-y-4 pb-6 text-base text-pretty text-ink-muted">{children}</div>
    </details>
  );
}

function Terms({ items }: { items: readonly { term: string; detail: string }[] }) {
  return (
    <dl className="space-y-3">
      {items.map(({ term, detail }) => (
        <div key={term}>
          <dt className="font-semibold text-ink">{term}</dt>
          <dd className="mt-1">{detail}</dd>
        </div>
      ))}
    </dl>
  );
}
