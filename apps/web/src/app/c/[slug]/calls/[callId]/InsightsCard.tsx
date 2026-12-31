"use client";

import { Section } from "@/components/console/section";
import { formatIST } from "@/components/ui";
import type { CallDetail } from "@/lib/api/client";
import { UNKNOWN_CAPABILITIES, type BusinessCapabilities } from "@/lib/businessCapabilities";
import { useLook } from "@/lib/look";
import { insightFamily } from "@/lib/resultTone";
import { say } from "@/lib/words/say";

import type { InsightRows } from "./CallVerdict";

/**
 * "What it came to": how the call ended, why a no was a no, the objections and problems the
 * customer named in their own words, and the next step agreed (D-940). Short lines, one per
 * item; the screen hides the card when the call has no reading.
 */

/** The card's title, which its error boundary on the call screen names too. */
export const INSIGHTS_TITLE = () => say("What it came to");
/** The card on a converted page, where the result and the next step stand in the verdict. */
const RAISED_TITLE = () => say("What they raised");

type Insights = NonNullable<CallDetail["insights"]>;
type Note = Insights["objections"][number];
type NextStep = NonNullable<Insights["next_step"]>;

export const OUTCOME_WORDS: Record<Insights["outcome"], string> = {
  get converted() { return say("Said yes"); },
  get interested() { return say("Interested"); },
  get callback() { return say("Wants a call-back"); },
  get promise_to_pay() { return say("Promised to pay"); },
  get not_interested() { return say("Not interested"); },
  get no_decision() { return say("No decision yet"); },
  get wrong_person() { return say("Wrong person"); },
  get do_not_call() { return say("Asked not to be called"); },
};

const NO_REASON_WORDS: Record<NonNullable<Insights["no_reason"]>, string> = {
  price: "price",
  timing: "timing",
  trust: "trust",
  get fit() { return say("not a fit"); },
  get already_has() { return say("already has one"); },
  get other() { return say("another reason"); },
};

const KIND_WORDS: Record<Note["kind"], string> = {
  get price() { return say("Price"); },
  get timing() { return say("Timing"); },
  get trust() { return say("Trust"); },
  get fit() { return say("Not a fit"); },
  get need() { return say("No need"); },
  get authority() { return say("Not their decision"); },
  get competitor() { return say("Uses someone else"); },
  get payment() { return say("Payment"); },
  get billing() { return say("Billing"); },
  get login() { return say("Login"); },
  get delivery() { return say("Delivery"); },
  get product() { return say("What you offer"); },
  get other() { return say("Other"); },
};

const STEP_WORDS: Record<NextStep["kind"], string> = {
  get callback() { return say("Call back"); },
  get promise_to_pay() { return say("Payment promised"); },
  get send_info() { return say("Send details"); },
  get visit() { return say("Visit"); },
  get hand_to_sales() { return say("Pass to your team"); },
};

/**
 * The sales words above, put in this business's terms (G6-8). A business judged to sell
 * nothing has no payments to promise, and one with no premises that takes no bookings has
 * no visits; the reading itself stays, only its name changes. Unjudged keeps the words
 * (`businessCapabilities` THE UNKNOWN RULE).
 */
export function insightWords(caps: BusinessCapabilities): {
  outcome: Record<Insights["outcome"], string>;
  step: Record<NextStep["kind"], string>;
} {
  const sells = caps.sells !== false;
  const visits = caps.hasPremises !== false || caps.takesBookings !== false;
  return {
    outcome: { ...OUTCOME_WORDS, ...(sells ? {} : { promise_to_pay: say("Promised to follow up") }) },
    step: {
      ...STEP_WORDS,
      ...(sells ? {} : { promise_to_pay: say("Promise made") }),
      ...(visits ? {} : { visit: say("Meet in person") }),
    },
  };
}

/** "Not interested (price)": the reading's result, with why when it was a no. */
function insightResult(insights: Insights, words: ReturnType<typeof insightWords>): string {
  const why =
    insights.outcome === "not_interested" && insights.no_reason ? ` (${NO_REASON_WORDS[insights.no_reason]})` : "";
  return `${words.outcome[insights.outcome]}${why}`;
}

/** The reading's result and next step as the verdict's rows (`CallVerdict`). */
export function insightRowsOf(insights: Insights, caps: BusinessCapabilities): InsightRows {
  const words = insightWords(caps);
  const step = insights.next_step;
  return {
    cameTo: insightResult(insights, words),
    family: insightFamily(insights.outcome),
    step: step
      ? {
          text: `${words.step[step.kind]}${step.at ? `, ${formatIST(step.at)}` : ""}${step.status === "done" ? " · done" : ""}`,
          note: step.note ?? null,
          callBack: step.kind === "callback",
        }
      : null,
  };
}

function Notes({ heading, notes }: { heading: string; notes: Note[] }) {
  if (notes.length === 0) return null;
  return (
    <div>
      <h3 className="text-meta text-ink-muted">{heading}</h3>
      <ul className="mt-1 space-y-1">
        {notes.map((note, i) => (
          <li key={`${note.kind}-${i}`} className="text-body text-ink">
            <span className="text-ink-muted">{KIND_WORDS[note.kind]}: </span>
            {note.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function InsightsCard({
  insights,
  caps = UNKNOWN_CAPABILITIES,
}: {
  insights: Insights;
  /** What the business does (`useBusinessCapabilities`); unknown keeps the general words. */
  caps?: BusinessCapabilities;
}) {
  const look = useLook();
  const words = insightWords(caps);
  const step = insights.next_step;
  if (look) {
    if (insights.objections.length === 0 && insights.issues.length === 0) return null;
    return (
      <Section title={RAISED_TITLE()} panel>
        <div className="space-y-4">
          <Notes heading={say("Objections")} notes={insights.objections} />
          <Notes heading={say("Problems they raised")} notes={insights.issues} />
        </div>
      </Section>
    );
  }
  return (
    <Section title={INSIGHTS_TITLE()}>
      <div className="mt-1 space-y-4">
        <p className="text-body font-semibold text-ink">{insightResult(insights, words)}</p>
        <Notes heading={say("Objections")} notes={insights.objections} />
        <Notes heading={say("Problems they raised")} notes={insights.issues} />
        {step && (
          <div>
            <h3 className="text-meta text-ink-muted">{say("Next step")}</h3>
            <p className="mt-1 text-body text-ink">
              {words.step[step.kind]}
              {step.at ? `, ${formatIST(step.at)}` : ""}
              {step.status === "done" ? ` · ${say("done")}` : ""}
            </p>
            {step.note && <p className="mt-0.5 text-meta text-ink-muted">{step.note}</p>}
          </div>
        )}
      </div>
    </Section>
  );
}
