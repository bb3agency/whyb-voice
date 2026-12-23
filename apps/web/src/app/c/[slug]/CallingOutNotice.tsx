"use client";

import { NoticeBox, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { resolvePlaceholders } from "@/lib/legal/placeholders";

import { TrialLockNotice } from "./TrialLockNotice";

/** What a finance business is told before it builds a campaign that could not call (D-1181). */
export const NEEDS_1600_COPY = {
  title: "Your business can only answer calls for now",
  body: "You may call out only from a 1600 number. We have none yet.",
  info: "This is a TRAI rule for insurance, bank and finance businesses. If no finance or insurance regulator licenses you, contact us and we will check.",
} as const;

/**
 * Whether the server refuses every outgoing call of this business for want of a 1600 number:
 * its own answer (`/v1/me`), never worked out here. `undefined` until it has answered.
 */
export function useAnswersOnly(): boolean | undefined {
  const { session } = useClientRealm();
  const me = useMe(session);
  return me.data ? me.data.needs_1600_number === true : undefined;
}

/** The way to ask for the licence check: the mail link every other "Contact us" uses. */
export function ContactUs() {
  return (
    <a
      className={SECONDARY_BUTTON_SM}
      href={`mailto:${resolvePlaceholders("{{SUPPORT_EMAIL}}")}?subject=${encodeURIComponent("Calling out from our business")}`}
    >
      Contact us
    </a>
  );
}

/** Said wherever this business would otherwise start a call the server refuses. */
export function AnswersOnlyNotice() {
  if (!useAnswersOnly()) return null;
  return (
    <NoticeBox tone="warn" title={NEEDS_1600_COPY.title} info={NEEDS_1600_COPY.info} action={<ContactUs />}>
      {NEEDS_1600_COPY.body}
    </NoticeBox>
  );
}

/**
 * Why this account's campaigns cannot call, at the top of the campaign screens. The number
 * rule comes before the trial's: adding credit would not open campaigns for such a business.
 */
export function CallingOutNotice() {
  return useAnswersOnly() ? <AnswersOnlyNotice /> : <TrialLockNotice lock="campaigns" />;
}
