"use client";

import { Mail } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { useDailySummary, useSetDailySummary } from "@/lib/api/proof";
import { say } from "@/lib/words/say";

import { FoldSection, NOT_LOADED } from "./campaigns/FoldSection";

const ROW = { id: "daily-summary", get title() { return say("Daily summary"); }, tone: "task", icon: Mail } as const;

/**
 * The daily summary, OFFERED (D-944): a row with one line and one button on the home screen while the
 * owner has not turned it on. Off by default for every account, so nobody gets a message
 * they did not ask for; shown only to the owner, who may switch it, and gone once it is on.
 * Turning it off again is on Settings, Alerts.
 */
export function DailySummaryOffer({ session }: { session: Session }) {
  const write = useWriteAccess(session, "org:manage", say("switch the daily summary on"));
  const state = useDailySummary(session, { enabled: write.allowed });
  const save = useSetDailySummary(session);
  // The offer disappears once the switch is on, so the success is said in a toast.
  const saveFeedback = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: say("Daily summary on"),
    successDescription: say("Switch it off in Settings, Alerts."),
  });
  if (!write.allowed) return null;
  if (state.isError && !state.data) {
    return (
      <FoldSection {...ROW} value={NOT_LOADED()}>
        <ProblemNotice what={say("Your daily summary setting did not load.")} error={state.error} onRetry={() => void state.refetch()} />
      </FoldSection>
    );
  }
  // Still asking is not an answer, and an offer before it would be one to a switch already on.
  if (!state.data || state.data.enabled) return null;
  return (
    <FoldSection {...ROW} value={say("Off")}>
      {/* `gap`, not `space-y`: ActionButton renders a screen-reader status span after the button,
          so `space-y` gave the button a bottom margin and the block 8px more room below. */}
      <div className="flex flex-col items-start gap-3">
        <p className="text-body text-ink">{say("Get a summary of each day, every evening.")}</p>
        {save.error != null && <ProblemNotice error={save.error} />}
        <ActionButton
          type="button"
          variant="secondary"
          status={saveFeedback.status}
          pendingLabel={say("Switching it on…")}
          onClick={() => saveFeedback.run(true)}
        >
          {say("Send me a daily summary")}
        </ActionButton>
      </div>
    </FoldSection>
  );
}
