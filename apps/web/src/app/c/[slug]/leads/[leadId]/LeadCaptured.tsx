"use client";

import { useState } from "react";

import { Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { ProblemNotice, Skeleton } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { useLeadCaptured } from "@/lib/api/leadFields";
import { capturedValue, expectedButUnsaid, unlistedNote, unlistedWords } from "@/lib/leadLabels";

import { CorrectButton, CorrectDetail, CorrectionNote } from "./CorrectDetail";

/**
 * What the agents captured about this person, under the labels the business uses
 * (`GET /v1/leads/{id}/captured`): the core every business gets first, then this
 * business's own fields, then any older field the agent no longer asks for.
 *
 * The call screen's rule (founder, 11 Oct 2026; L3-10): only the details the person
 * actually gave are rows, because a column of "Not said" reads as a form they refused to
 * fill. The details its jobs still ask for and never got fold into one quiet "Not
 * mentioned" line (`expectedButUnsaid`); a core detail or an older one with no value is not
 * listed at all. The lead's own name fills
 * an empty name field on the server (`crm/captured.with_known_name`).
 *
 * A detail heard wrongly is corrected here, and one learned some other way is filled in from
 * its "Not mentioned" chip. A detail somebody took away stays listed, or nobody could tell it
 * from one never given.
 *
 * Its own read, so a failure here says so in place and leaves the rest of the lead alone.
 */
export function LeadCaptured({ session, leadId }: { session: Session; leadId: string }) {
  const captured = useLeadCaptured(session, leadId);
  const write = useWriteAccess(session, "leads:write", "correct a detail");
  const [open, setOpen] = useState<string | null>(null);
  if (captured.isLoading)
    return (
      <Panel>
        <Skeleton rows={2} label="Loading what was captured" />
      </Panel>
    );
  // Asks whether the answer ARRIVED: a paused query (offline) has no error and no data.
  if (captured.error != null || !captured.data) {
    return (
      <Panel>
        <ProblemNotice
          what="What was captured did not load."
          error={captured.error ?? new Error("What was captured did not load.")}
          onRetry={() => void captured.refetch()}
        />
      </Panel>
    );
  }
  const fields = captured.data.fields;
  if (!fields.length) return null;
  const shown = (field: (typeof fields)[number]) => capturedValue(field) ?? unlistedWords(field);
  const given = fields.filter((field) => shown(field) !== null || field.correction || field.key === open);
  const unmentioned = fields.filter((field) => !given.includes(field) && expectedButUnsaid(field, shown(field)));
  return (
    <Section panel title="What they told you">
      <div className="space-y-3">
        {given.length === 0 ? (
          <p className="text-body text-ink-muted">No details have been given yet.</p>
        ) : (
          // The value under its name, not at the far side of the row: an email or a sentence
          // then has the whole column to stand in.
          <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
            {given.map((field) => (
              <div key={field.key} className="min-w-0">
                <dt className="text-meta text-ink-muted">
                  {field.label}
                  {!field.current && <span className="text-ink-faint"> · Not asked on calls</span>}
                </dt>
                <dd className="break-words text-body font-semibold text-ink">
                  {field.key === open ? (
                    <CorrectDetail session={session} leadId={leadId} field={field} onDone={() => setOpen(null)} />
                  ) : (
                    <>
                      {shown(field) ?? <span className="font-normal text-ink-muted">Taken away</span>}
                      {write.allowed && <CorrectButton label={field.label} onClick={() => setOpen(field.key)} />}
                      {unlistedNote(field) && <span className="block text-meta font-normal text-ink-faint">{unlistedNote(field)}</span>}
                      <CorrectionNote field={field} />
                    </>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {unmentioned.length > 0 && (
          <ul aria-label="Not mentioned" className="flex flex-wrap items-center gap-1.5 text-meta">
            <li className="text-ink-faint">Not mentioned:</li>
            {unmentioned.map((field) => (
              <li key={field.key}>
                {write.allowed ? (
                  <button
                    type="button"
                    aria-label={`Fill in ${field.label}`}
                    onClick={() => setOpen(field.key)}
                    className="press rounded-md bg-surface-muted px-2 py-0.5 text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
                  >
                    {field.label}
                  </button>
                ) : (
                  <span className="rounded-md bg-surface-muted px-2 py-0.5 text-ink-muted">{field.label}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
