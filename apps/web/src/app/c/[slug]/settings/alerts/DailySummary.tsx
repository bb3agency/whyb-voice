"use client";

import { Calendar } from "lucide-react";
import { useId } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { CardName, LightTile, TileFigure } from "@/components/console/lightCards";
import { PILLS_ON_WHITE, PressPill } from "@/components/console/pressPill";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords } from "@/lib/api/ownWords";
import { useDailySummary, useSetDailySummary, type DailySummarySetting } from "@/lib/api/proof";
import { useClientSession } from "@/lib/api/session";

/**
 * THE OWNER'S DAILY SUMMARY (D-944): off until the owner turns it on. Each evening (since the
 * evening before) or, if the owner picks it, each morning (the day before, D-1048) it sends calls,
 * people, spend and waiting call-backs by email, and by WhatsApp where the owner agreed to WhatsApp
 * alerts. Only the owner may change it (`org:manage`), which the top of the page says; everyone can
 * see it. A press saves at once.
 */
export function DailySummary() {
  const session = useClientSession();
  const state = useDailySummary(session);
  return (
    <LightTile id="daily-summary">
      <CardName icon={Calendar} place="green" heading="h2">
        Daily summary
      </CardName>
      {state.data ? (
        <Setting data={state.data} />
      ) : (
        <div className="mt-4">
          {state.error ? (
            <ProblemNotice error={state.error} what="Your daily summary did not load." onRetry={() => void state.refetch()} />
          ) : (
            <Skeleton rows={3} label="Checking your daily summary" />
          )}
        </div>
      )}
    </LightTile>
  );
}

type Choice = "evening" | "morning" | "off";
const CHOICES: readonly { value: Choice; label: string; said: string }[] = [
  { value: "evening", label: "At 9pm", said: "Evening, 9pm" },
  { value: "morning", label: "At 8am", said: "Morning, 8am" },
  { value: "off", label: "Off", said: "Off" },
];

function Setting({ data }: { data: DailySummarySetting }) {
  const session = useClientSession();
  const own = useOwnWords();
  const write = useWriteAccess(session, "org:manage", "switch the daily summary on or off");
  const save = useSetDailySummary(session);
  // The pressed pill shows the new state; a refusal is drawn under it.
  useActionFeedback(save, { errorDisplay: "inline" });
  const name = useId();
  const saved: Choice = !data.enabled ? "off" : data.slot === "morning" ? "morning" : "evening";
  const asked = save.variables;
  // Moves at once and holds while it saves; a refusal puts it back.
  const shown: Choice = save.isPending && asked !== undefined ? (typeof asked === "boolean" ? (asked ? saved : "off") : asked.slot) : saved;
  return (
    <>
      <div aria-live="polite">
        <TileFigure under={saved === "off" && data.email_addresses > 0 ? `Calls, ${own.people} and spend, once a day` : channels(data)}>
          {CHOICES.find((choice) => choice.value === saved)?.said}
        </TileFigure>
      </div>
      <fieldset data-place="green" className={`mt-4 flex min-w-0 flex-wrap gap-2 ${PILLS_ON_WHITE}`}>
        <legend className="sr-only">When the daily summary comes</legend>
        {CHOICES.map(({ value, label }) => (
          <PressPill
            key={value}
            type="radio"
            name={name}
            pressed={shown === value}
            disabled={!write.allowed || save.isPending}
            onPress={() => save.mutate(value === "off" ? false : { enabled: true, slot: value })}
          >
            {label}
          </PressPill>
        ))}
      </fieldset>
      {save.error != null ? (
        <div className="mt-3">
          <ProblemNotice error={save.error} />
        </div>
      ) : null}
    </>
  );
}

function channels(data: DailySummarySetting): string {
  const email = data.email_addresses > 0 ? "By email" : "No email address on file";
  return `${email}${data.whatsapp ? " and WhatsApp" : ""}${data.slot === "morning" ? ", for the day before" : ""}. Nothing on a quiet day.`;
}
