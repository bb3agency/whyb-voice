"use client";

import { NoticeBox } from "@/components/ui";
import { useLeadCalling } from "@/lib/api/leadCalling";
import { useClientSession } from "@/lib/api/session";

/** On a free trial only test calls go out, so what these pages say is next waits for going live. */
export function TrialNotice() {
  const notice = useLeadCalling(useClientSession()).data?.trial_notice;
  return notice ? (
    <NoticeBox tone="warn" title="Free trial: test calls only">
      {notice} Follow-ups start when you go live.
    </NoticeBox>
  ) : null;
}
