"use client";

/**
 * WHAT A PIP DRAFT LEFT OUT, shown beside the review of an Inbound line's or a campaign's
 * draft (`ProposalReview`). An agent has no script of its own (D-997, D-1000), so the agent's
 * own suggestion this file once reviewed is retired (D-1005); the notice is all that stays.
 */

import { createContext, useContext } from "react";

import { TEXT_ACTION_SM } from "@/components/console/section";
import { NoticeBox } from "@/components/ui";
import type { components } from "@/lib/api/schema";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { sayGiven } from "@/lib/words/say";

import { isExamplePath, type LineWarning } from "./stepExamples";

type LeftOutPart = components["schemas"]["CampaignLeftOutOut"];

/**
 * The way from a named part to that part, given by the review the notice stands in: the press that
 * opens it, or null for a part the review has no open row for. Null outside a review.
 */
export const OpenDraftPart = createContext<((part: string) => (() => void) | null) | null>(null);

/**
 * The parts Pip left as the owner had them because its words for them broke a call rule:
 * the rest of the draft is still offered, and these are named rather than dropped.
 * `linesShown` is false where no review shows a warning on its own example line (the live
 * draft view), so those are listed here too.
 */
export function LeftOutNotice({ parts: all, linesShown = true, canReview = false }: {
  parts: LeftOutPart[];
  linesShown?: boolean;
  /** "Review part by part" stands beside it, which is where a part is edited. */
  canReview?: boolean;
}) {
  // A warning on one line of a step's examples is shown on that line (`lineWarningsOf`).
  const parts = linesShown ? all.filter((part) => !(part.unfixed && isExamplePath(part.part))) : all;
  // A warning Pip's repairs could not clear is in the draft itself, not a part kept as the
  // owner had it, so it is named apart (D-989).
  const unfixed = parts.filter((part) => part.unfixed);
  const kept = parts.filter((part) => !part.unfixed);
  const one = kept.length === 1;
  const opens = useContext(OpenDraftPart);
  return (
    <>
      {kept.length > 0 && (
        <NoticeBox tone="neutral" title={`${kept.length} ${one ? "part" : "parts"} kept as you had ${one ? "it" : "them"}`}>
          <PartList parts={kept} />
          <p className="mt-2 text-meta">Edit {one ? "it" : "them"} yourself, or ask {ASSISTANT_NAME} for one at a time.</p>
        </NoticeBox>
      )}
      {unfixed.length > 0 && (
        <NoticeBox tone="neutral" title={`${ASSISTANT_NAME} could not fix everything`}>
          <PartList parts={unfixed} />
          <p className="mt-2 text-meta">
            {opens || !canReview ? (
              <>Edit {unfixed.length === 1 ? "that part" : "those parts"} before you keep the script, or after.</>
            ) : (
              <>Edit {unfixed.length === 1 ? "it" : "them"} in Review part by part, or after you keep the script.</>
            )}
          </p>
        </NoticeBox>
      )}
    </>
  );
}

/** The warnings Pip could not clear that name one line of a step's examples, for that line. */
export function lineWarningsOf(parts: readonly LeftOutPart[]): LineWarning[] {
  return parts
    .filter((part) => part.unfixed && isExamplePath(part.part))
    .map((part) => ({ path: part.part, message: sayGiven(part.rule) }));
}

function PartList({ parts }: { parts: LeftOutPart[] }) {
  const opens = useContext(OpenDraftPart);
  return (
    <ul className="mt-2 space-y-1 text-meta">
      {parts.map((part, i) => (
        <li key={`${part.part}-${i}`} className="break-words [overflow-wrap:anywhere]">
          <span className="font-semibold">{part.label}</span>
          {part.added ? " (not added)" : ""}: {sayGiven(part.rule)}
          <EditPart label={part.label} open={opens?.(part.part) ?? null} />
        </li>
      ))}
    </ul>
  );
}

function EditPart({ label, open }: { label: string; open: (() => void) | null }) {
  if (!open) return null;
  return (
    <button type="button" className={`${TEXT_ACTION_SM} ml-1 touch:-my-3`} aria-label={`Edit it: ${label}`} onClick={open}>
      Edit it
    </button>
  );
}
