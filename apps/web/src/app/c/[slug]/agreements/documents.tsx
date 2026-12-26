"use client";

import { ExternalLink, FileText } from "lucide-react";

import { formatDateShort, isISODate } from "@/components/arc/ist-dates";
import { SentenceList, ThingRow } from "@/components/callSentence";
import { IconTile } from "@/components/console/iconTile";
import { StatusPill } from "@/components/console/statusPill";
import { formatIST, type NoticeTone } from "@/components/ui";
import type { DocumentState, LegalDocumentState } from "@/lib/api/agreements";

import { AGREEMENTS_COPY as COPY, inForceFrom } from "./copy";

/**
 * The server-decided states, as the status each one wears. `not_required` wears none: its
 * section's heading already says there is nothing to accept.
 */
const STATE_BADGE: Record<Exclude<DocumentState, "not_required">, { label: string; tone: NoticeTone }> = {
  accepted: { label: "Accepted", tone: "ok" },
  never_accepted: { label: "Not accepted", tone: "neutral" },
  reacceptance_required: { label: "Needs accepting again", tone: "warn" },
  changed: { label: "Updated", tone: "warn" },
};

/** The documents as rows: the title (which opens it), the facts under it and its state at the end. */
export function DocumentRows({ docs, label }: { docs: LegalDocumentState[]; label: string }) {
  return (
    <SentenceList bare label={label}>
      {docs.map((doc) => (
        <DocumentRow key={doc.slug} doc={doc} />
      ))}
    </SentenceList>
  );
}

/**
 * The effective date is a calendar day (`YYYY-MM-DD`), not an instant, so it goes through
 * the day formatter rather than `formatIST`; anything else is printed as sent rather than
 * guessed at. An undated document says so: a reader who sees no date cannot tell that from
 * a screen that forgot to print it.
 */
function effectiveLine(date: string | null): string {
  if (!date) return COPY.noDate;
  return inForceFrom(isISODate(date) ? formatDateShort(date) : date);
}

function DocumentRow({ doc }: { doc: LegalDocumentState }) {
  const badge = doc.state === "not_required" ? null : STATE_BADGE[doc.state];
  // Not accepted yet is said by what to do about it; the word stays for a screen reader.
  const toRead = doc.state === "not_required" || doc.state === "never_accepted";
  const explains = doc.state === "changed" || doc.state === "reacceptance_required";
  return (
    // The whole row opens the document (the link's ::after covers it), so the tap target is
    // the row's full height rather than the title's line.
    <ThingRow
      className="relative"
      endBelow={explains}
      mark={<IconTile icon={FileText} className="size-9!" />}
      end={
        toRead ? (
          <span className="font-emphasis text-brand-strong">
            <span aria-hidden>Read it</span>
            {badge ? <span className="sr-only">{badge.label}</span> : null}
          </span>
        ) : badge ? (
          <StatusPill tone={badge.tone}>{badge.label}</StatusPill>
        ) : null
      }
    >
      <a
        href={doc.href}
        target="_blank"
        rel="noreferrer"
        aria-label={`Read ${doc.title} (opens in a new tab)`}
        className="group rounded-sm font-semibold text-ink after:absolute after:inset-0 after:rounded-sm focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand"
      >
        <span className="underline-offset-2 group-hover:underline">{doc.title}</span>
        <ExternalLink aria-hidden className="ml-1.5 inline h-3.5 w-3.5 -translate-y-px align-middle text-ink-faint" />
      </a>
      {explains && <span className="mt-0.5 block text-meta text-ink-muted">{doc.headline}</span>}
      <span className="mt-0.5 block text-meta text-ink-muted">
        {doc.accepted_at && (
          <>
            Accepted <time dateTime={doc.accepted_at}>{formatIST(doc.accepted_at)}</time>
            {doc.accepted_by_name ? ` by ${doc.accepted_by_name}` : ""}.{" "}
          </>
        )}
        <span className="whitespace-nowrap">{effectiveLine(doc.effective_date)}</span>
      </span>
    </ThingRow>
  );
}
