"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { SECONDARY_BUTTON_SM } from "@/components/ui";

import type { Session } from "@/lib/api/client";
import { useLineIncidents } from "@/lib/api/healer";

import { HOME_NOTICE_LINK, ReadFailedRow } from "./homeNotices";
import { HOME } from "./_ui/copy";

/**
 * A problem with one of the client's lines, at the top of the dashboard, while it lasts.
 *
 * The sentence is the server's (the same one the email carries). Nothing renders when no
 * problem is open; a failed read says so in one quiet line rather than reading as "all
 * your lines are fine".
 */
export function LineNotice({ session, href }: { session: Session; href: string }) {
  const incidents = useLineIncidents(session);
  // A re-read that failed keeps the trouble it had: it is not over because we could not ask again.
  if (incidents.isError && !incidents.data) {
    return (
      <ReadFailedRow
        action={
          <Link href={href} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
            {HOME.lineAction}
          </Link>
        }
      >
        {HOME.lineFailed}
      </ReadFailedRow>
    );
  }
  if (!incidents.data) return null;
  const open = incidents.data.items.filter((item) => item.state === "open");
  if (open.length === 0) return null;
  const first = open[0];
  const more = open.length - 1;
  return (
    <Link
      href={href}
      className={`${HOME_NOTICE_LINK} items-start space-y-0!`}
    >
      {/* Side by side while they fit, so on a computer the notice is one line. */}
      <span className="flex min-w-0 flex-1 basis-40 flex-wrap gap-x-3">
        <span className="font-emphasis">{first.headline}</span>
        <span className="text-ink-muted">{first.what_we_did}</span>
        {more > 0 && <span className="text-ink-muted">{HOME.lineMore(more)}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1 font-emphasis text-brand-strong underline-offset-2 group-hover/notice:underline">
        {HOME.lineDetails}
        <ChevronRight aria-hidden className="h-3.5 w-3.5" />
      </span>
    </Link>
  );
}
