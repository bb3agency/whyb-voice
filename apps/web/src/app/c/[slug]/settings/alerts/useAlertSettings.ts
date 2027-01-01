import { useState } from "react";

import { useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { offCells, useAlertPreferences, useSaveAlertPreferences, type AlertPreferences } from "@/lib/api/alertPreferences";
import { useClientSession } from "@/lib/api/session";

type Change = Partial<Pick<AlertPreferences, "quiet_enabled" | "quiet_start_hour" | "quiet_end_hour" | "daily_cap">> & { off?: string[] };
type Part = "places" | "quiet";

export type AlertSettings = ReturnType<typeof useAlertSettings>;

/**
 * This person's alerts and their one save, which says on which part of the page it was pressed. The
 * write takes the whole setting: each part sends what is saved with its own change in it.
 */
export function useAlertSettings() {
  const session = useClientSession();
  // One person's own choices: an operator viewing the account has none here.
  const read = useAlertPreferences(session, !session.impersonateOrg);
  const save = useSaveAlertPreferences(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [pressed, setPressed] = useState<Part>("places");
  const saved = read.data;
  return {
    read,
    reset: save.reset,
    statusOf: (part: Part): FeedbackStatus => (pressed === part ? feedback.status : "idle"),
    errorOf: (part: Part): Error | null => (pressed === part ? save.error : null),
    /** Another part's save is on its way: this one waits, or it would send that part as it was. */
    waitingFor: (part: Part) => (save.isPending && pressed !== part ? "Saving your last change." : null),
    run: (part: Part, change: Change, onSaved?: () => void) => {
      if (!saved) return;
      setPressed(part);
      save.mutate(
        {
          off: offCells(saved).sort(),
          quiet_enabled: saved.quiet_enabled,
          quiet_start_hour: saved.quiet_start_hour,
          quiet_end_hour: saved.quiet_end_hour,
          daily_cap: saved.daily_cap,
          ...change,
        },
        { onSuccess: onSaved },
      );
    },
  };
}
