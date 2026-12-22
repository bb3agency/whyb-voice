"use client";

import { NoticeBox } from "@/components/ui";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

import { TrialLockNotice } from "./TrialLockNotice";

/** What a finance business is told before it builds a campaign that could not call (D-1181). */
export const NEEDS_1600_COPY = {
  title: "Your business can only answer calls for now",
  body: "You may call out only from a 1600 number. We have none yet.",
  info: "This is a TRAI rule for insurance, bank and finance businesses. If no finance or insurance regulator licenses you, contact us and we will check.",
} as const;

/**
 * Why this account's campaigns cannot call, at the top of the campaign screens. The number
 * rule comes before the trial's: adding credit would not open campaigns for such a business.
 */
export function CallingOutNotice() {
  const { session } = useClientRealm();
  const me = useMe(session);
  if (!me.data?.needs_1600_number) return <TrialLockNotice lock="campaigns" />;
  return (
    <NoticeBox tone="warn" title={NEEDS_1600_COPY.title} info={NEEDS_1600_COPY.info}>
      {NEEDS_1600_COPY.body}
    </NoticeBox>
  );
}
