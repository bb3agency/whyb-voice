"use client";

import Link from "next/link";

import { TEXT_ACTION } from "@/components/console/section";


export const NO_OPENING = "No opening line yet.";

/**
 * What the first work says first (Phase 3b): the opening of the line's or the campaign's own
 * script, quoted. Read only here: the words belong to the work, and are changed on its page.
 */
export function WorkOpening({
  work,
  lang,
  label = "It says first",
  writeHref,
}: {
  work: { opening: string | null; ready: boolean } | null;
  /** The agent's language, or null to leave the line unmarked. */
  lang: string | null;
  label?: string;
  /** Where a missing opening is written: the work's own page. */
  writeHref?: string;
}) {
  return (
    <figure className="min-w-0">
      <figcaption className="text-meta text-ink-muted">{label}</figcaption>
      {work?.opening ? (
        <blockquote lang={lang ?? undefined} className="mt-1 break-words text-body text-ink">
          “{work.opening}”
        </blockquote>
      ) : work?.ready ? (
        // The script is saved without one: said as it is, the words the work's page uses.
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-meta text-ink-muted">
          {NO_OPENING}
          {writeHref ? (
            <Link href={writeHref} className={TEXT_ACTION}>
              Write one
            </Link>
          ) : null}
        </p>
      ) : (
        <p className="mt-1 text-meta text-ink-faint">Written when Pip writes its script.</p>
      )}
    </figure>
  );
}
