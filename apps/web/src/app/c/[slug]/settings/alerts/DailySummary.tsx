"use client";

import { CalendarClock } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice, Skeleton, ToggleSwitch } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  useDailySummary,
  useSetDailySummary,
  type DailySummarySetting,
  type DailySummarySlot,
} from "@/lib/api/proof";
import { useClientSession } from "@/lib/api/session";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED } from "../../campaigns/FoldSection";

/**
 * THE OWNER'S DAILY SUMMARY (D-944): one switch. Off until the owner turns it on. Each
 * evening (since the evening before) or, if the owner picks it, each morning (the day before, D-1048)
 * it sends calls, leads, spend and waiting call-backs by email, and by
 * WhatsApp where the owner turned WhatsApp alerts on above. Only the owner may change it
 * (`org:manage`), which the top of the page says; everyone can see it.
 */
export function DailySummary() {
  const session = useClientSession();
  const state = useDailySummary(session);
  const save = useSetDailySummary(session);
  // The switch itself shows the new state; a refusal is drawn beside it.
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "switch the daily summary on or off");
  // The last press was on the time, not on the switch.
  const timing = typeof save.variables === "object" ? save.variables : null;

  return (
    <FoldSection
      id="daily-summary"
      title="Daily summary"
      tone="progress"
      icon={CalendarClock}
      value={
        <RowValue>
          {state.data
            ? state.data.enabled
              ? SLOTS.find((slot) => slot.value === state.data.slot)?.label
              : "Off"
            : state.isError
              ? NOT_LOADED
              : null}
        </RowValue>
      }
      done={state.data !== undefined && state.data.enabled}
      hint="Your day on the phones, once a day."
    >
      {state.error ? (
        <ProblemNotice error={state.error} what="Your daily summary did not load." onRetry={() => void state.refetch()} />
      ) : !state.data ? (
        <Skeleton rows={2} label="Checking your daily summary" />
      ) : (
        <div className="space-y-3">
          <ToggleSwitch
            label="Send me a daily summary"
            hint={channels(state.data)}
            checked={state.data.enabled}
            disabled={!write.allowed}
            status={timing ? "idle" : saveFeedback.status}
            onChange={(next) => saveFeedback.run(next)}
          />
          {state.data.enabled ? (
            <SegmentedControl
              label="When the daily summary comes"
              // Moves at once and holds while it saves; a refusal puts it back.
              options={SLOTS.map((slot) => ({ ...slot, disabled: !write.allowed || save.isPending }))}
              value={timing && save.isPending && timing.slot ? timing.slot : state.data.slot}
              onValueChange={(slot) => saveFeedback.run({ enabled: true, slot: slot as DailySummarySlot })}
            />
          ) : null}
          {save.error != null && <ProblemNotice error={save.error} />}
        </div>
      )}
    </FoldSection>
  );
}

const SLOTS = [
  { value: "evening", label: "Evening, 9pm" },
  { value: "morning", label: "Morning, 8am" },
];

function channels(data: DailySummarySetting): string {
  const email = data.email_addresses > 0 ? "By email" : "No email address on file";
  const morning = data.slot === "morning";
  // Once it is on, the choice under the switch says the time.
  const when = data.enabled ? "" : morning ? ", around 8am" : ", around 9pm";
  return `${email}${data.whatsapp ? " and WhatsApp" : ""}${when}${morning ? ", for the day before" : ""}. Nothing on a quiet day.`;
}
