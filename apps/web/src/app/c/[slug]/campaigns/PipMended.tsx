"use client";

import { Wand2 } from "lucide-react";
import { useState } from "react";

import { ActionButton, type ActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { formatIST } from "@/components/ui";
import type { ScriptRestore, ScriptVersions } from "@/lib/api/scriptVersions";
import { lookup } from "@/lib/lookup";

/** The parts of a script outside its steps, as the page names them. */
const PARTS: Record<string, string> = {
  opening_line: "First thing it says",
  outbound_opening_line: "First thing it says",
  goal: "The goal",
  qa: "Facts",
  objections: "If \u201cno\u201d",
  ending: "How it ends",
};

/** The fault's first clause: the rest explains it to whoever writes the line. */
const short = (why: string) => {
  const first = why.trim().split(/[;.:](?:\s|$)/)[0] ?? "";
  return first.charAt(0).toUpperCase() + first.slice(1);
};

/**
 * PIP MENDED SOMETHING HERE: said where the script is read, because a change nobody is told of reads
 * as a fault of the page. Only Pip's own lines are ever mended, so nothing the owner typed is here.
 * It goes with the next save, or when it is undone.
 */
export function PipMended({
  versions,
  canUndo,
  undo,
}: {
  versions: ScriptVersions | undefined;
  /** Someone who may change the script, with nothing unsaved that an undo would throw away. */
  canUndo: boolean;
  undo: ActionFeedback<ScriptRestore>;
}) {
  const [open, setOpen] = useState(false);
  const mended = versions?.mended;
  if (!versions || !mended?.lines.length) return null;
  const { lines } = mended;
  return (
    <section aria-label="What Pip changed" data-place="evening" className="mb-3 overflow-hidden rounded-card border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.625rem] bg-(--place-tint) text-(--place)">
          <Wand2 className="size-4" />
        </span>
        <p className="min-w-0 flex-1 text-body text-ink">
          <span className="font-semibold">
            {lines.length === 1 ? "Pip changed 1 of its lines" : `Pip changed ${lines.length} of its lines`}
          </span>
          <span className="block text-meta text-ink-muted">{formatIST(mended.at)}</span>
        </p>
        <span className="flex items-center gap-4 max-sm:basis-full max-sm:justify-between max-sm:pl-11">
          <button type="button" className={TEXT_ACTION} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide" : "See what changed"}
          </button>
          {canUndo ? (
            <ActionButton
              variant="secondary-sm"
              status={undo.status}
              pendingLabel="Undoing…"
              onClick={() =>
                undo.run({
                  versionId: mended.before_version_id,
                  expectedVersionId: versions.current_version_id,
                  label: "the lines as they were",
                })
              }
            >
              Undo
            </ActionButton>
          ) : null}
        </span>
      </div>
      {open ? (
        <ul className="divide-y divide-line border-t border-line">
          {lines.map((line, i) => (
            <li key={i} className="space-y-1.5 px-4 py-3">
              <p className="flex flex-wrap items-baseline justify-between gap-x-4 text-meta text-ink-muted">
                <span className="font-semibold text-ink">{line.step ?? lookup(PARTS, line.part) ?? "Script"}</span>
                {line.why ? <span>{short(line.why)}</span> : null}
              </p>
              {line.was ? <p className="text-body text-ink-muted line-through [overflow-wrap:anywhere]">{line.was}</p> : null}
              {line.now ? <p className="text-body text-ink [overflow-wrap:anywhere]">{line.now}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
