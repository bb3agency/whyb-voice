"use client";

import Link from "next/link";

import { formatDateShort, todayIST } from "@/components/arc/ist-dates";
import { INLINE_LINK } from "@/components/contactUs";
import { formatCount } from "@/components/ui";
import { useLeadCalling } from "@/lib/api/leadCalling";
import { useClientRealm } from "@/lib/api/session";

import { CALLING_HOURS_ANCHOR } from "../../lead-sources/hoursAnchors";

/** With the opening hours, in both ways of writing them: the days a business is shut besides its
 *  week are kept with its calling hours, where nobody writing "when are you open" would look. */
export function DayOffLink() {
  const { session, href } = useClientRealm();
  // Only added to what the line says: without it the link still stands.
  const today = todayIST();
  const ahead = (useLeadCalling(session).data?.holidays ?? []).filter((day) => day >= today).sort();
  return (
    <p className="text-meta text-ink-muted">
      {ahead[0] ? (
        <>
          Day off: {formatDateShort(ahead[0])}
          {ahead.length > 1 ? `, and ${formatCount(ahead.length - 1)} more` : ""}.{" "}
        </>
      ) : (
        "Closed for a festival or a day off? "
      )}
      <Link href={href(`/c/${session.orgSlug}/lead-sources#${CALLING_HOURS_ANCHOR}`)} className={INLINE_LINK}>
        {ahead[0] ? "Change the days" : "Add the day"}
      </Link>{" "}
      {ahead[0] ? "" : "and callers are told."}
    </p>
  );
}
