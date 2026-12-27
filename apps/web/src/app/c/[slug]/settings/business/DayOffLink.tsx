"use client";

import Link from "next/link";

import { INLINE_LINK } from "@/components/contactUs";
import { useClientRealm } from "@/lib/api/session";

import { CALLING_HOURS_ANCHOR } from "../../lead-sources/callingHours";

/** Under the opening hours, in both ways of writing them: the days a business is shut besides its
 *  week are kept with its calling hours, where nobody writing "when are you open" would look. */
export function DayOffLink() {
  const { session, href } = useClientRealm();
  return (
    <p className="text-meta text-ink-muted">
      Closed for a festival or a day off?{" "}
      <Link href={href(`/c/${session.orgSlug}/lead-sources#${CALLING_HOURS_ANCHOR}`)} className={INLINE_LINK}>
        Add the day
      </Link>{" "}
      and callers are told.
    </p>
  );
}
