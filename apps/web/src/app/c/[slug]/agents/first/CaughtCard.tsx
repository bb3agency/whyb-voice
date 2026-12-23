"use client";

import { Skeleton } from "@/components/ui";
import type { CallDetail } from "@/lib/api/client";
import { UNLISTED_NOTE, capturedValue, expectedButUnsaid, unlistedWords } from "@/lib/leadLabels";
import { lookup } from "@/lib/lookup";

/** Where a detail came from when the caller did not say it (only a name is ever filled). */
const SOURCE_WORDS: Record<string, string> = {
  list: "From your list",
  lead: "From your leads",
};

/**
 * WHAT THE CALL LEFT, drawn as the lead card a caller leaves: the business's own labels, and what was
 * said under them. The rules for what counts as said, unclear or not mentioned are the call page's
 * (`CapturedDetails`, `lib/leadLabels`); only the shape differs, because this is the moment the owner
 * sees what a call is worth and a column of form fields does not show it.
 */
export function CaughtCard({ detail }: { detail: CallDetail | undefined }) {
  return (
    <section aria-labelledby="first-call-caught" className="live-enter rounded-card border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id="first-call-caught" className="flex items-center gap-2 text-heading text-ink">
          <span aria-hidden className="size-2 rounded-full bg-brand" />
          What it caught
        </h3>
        {detail?.business_outcome_label ? (
          <span className="chip bg-success-soft text-success">{detail.business_outcome_label}</span>
        ) : null}
      </div>
      {detail ? <Caught detail={detail} /> : <Skeleton rows={4} label="Reading what it caught" />}
    </section>
  );
}

function Caught({ detail }: { detail: CallDetail }) {
  // Read defensively: during a deploy the web can be newer than the API (L3-06).
  const fields = detail.captured ?? [];
  const unclear = detail.unclear_fields ?? [];
  const said = (field: (typeof fields)[number]) => capturedValue(field) ?? unlistedWords(field);
  const given = fields.filter((field) => said(field) !== null);
  if (given.length === 0) {
    return (
      <>
        <p className="mt-3 text-body text-ink-muted">
          {detail.summary_state === "pending"
            ? "These are filled in once the call has been read."
            : "No details were given on this call."}
        </p>
        <Unclear detail={detail} />
      </>
    );
  }
  const unclearKeys = new Set(unclear.map((field) => field.key));
  const unmentioned = fields.filter((field) => expectedButUnsaid(field, said(field)) && !unclearKeys.has(field.key));
  return (
    <>
      <dl className="mt-3 divide-y divide-line border-t border-line">
        {given.map((field) => {
          const review = detail.extraction_needs_review?.[field.key];
          const from = lookup(SOURCE_WORDS, field.source);
          return (
            <div key={field.key} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5">
              <dt className="min-w-0 text-meta text-ink-muted [overflow-wrap:anywhere]">
                {field.label}
                {field.current ? null : <span className="block text-ink-faint">No longer asked</span>}
              </dt>
              <dd className="ml-auto min-w-0 max-w-full text-right text-body font-semibold text-ink [overflow-wrap:anywhere]">
                {said(field)}
                {unlistedWords(field) ? (
                  <span className="block text-meta font-normal text-ink-faint">{UNLISTED_NOTE}</span>
                ) : null}
                {from ? <span className="block text-meta font-normal text-ink-faint">{from}</span> : null}
              </dd>
              {review ? <dd className="basis-full text-meta text-warn">{review}</dd> : null}
            </div>
          );
        })}
      </dl>
      {unmentioned.length > 0 ? (
        <p className="border-t border-line pt-2.5 text-meta text-ink-muted">
          Not mentioned: {unmentioned.map((field) => field.label).join(", ")}
        </p>
      ) : null}
      <Unclear detail={detail} />
    </>
  );
}

/** The details that were answered and could not be used, each with our reason. */
function Unclear({ detail }: { detail: CallDetail }) {
  if (detail.extraction_valid || detail.summary_state === "pending") return null;
  const fields = detail.unclear_fields ?? [];
  if (fields.length === 0)
    return <p className="mt-3 text-meta text-warn">We couldn&apos;t read this call&apos;s details. Read the conversation.</p>;
  return (
    <div className="mt-3">
      <p className="text-meta font-emphasis text-warn">Unclear, worth a check:</p>
      <ul className="mt-1 space-y-1 text-meta">
        {fields.map((field) => (
          <li key={field.key}>
            <span className="font-emphasis text-ink">{field.label}</span>
            <span className="text-ink-muted">: {field.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
