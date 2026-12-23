"use client";

/**
 * "GIVE CALLERS TIME" (D-907): one switch on an agent's call handling that sets it up, in one tap,
 * for a caller who follows along on their own phone and goes quiet for long stretches while
 * they do what the agent asked. The server sets the values (`POST .../call-handling/
 * give-callers-time`); this row only shows what they are and whether they are in force, so the
 * values have one spelling. Afterwards each is an ordinary setting in the rows below.
 *
 * On is the server's `applied`: the silence settings match and the longest call is at least the
 * preset's. Any change made after reads as off, and the switch offers the preset again. Off is
 * the caller's `onStop`, an ordinary save of the same rows (`panels/callHandling.tsx`). When the agent's own judgement suggests it (`lib/api/callerHelp.ts`), the hint says
 * so and why, in place of the general one.
 */

import { type FeedbackStatus } from "@/components/arc/feedback";
import { SettingRow } from "@/components/console/settingRow";
import { ProblemNotice, ToggleSwitch } from "@/components/ui";
import { formatSeconds, type GiveCallersTime } from "@/lib/api/callHandling";

/** What the preset does, in the words of the rows it changes. */
export function giveCallersTimeSteps(preset: GiveCallersTime): string[] {
  const ask = preset.nudge_phrase ? `"${preset.nudge_phrase}"` : "whether they are still there";
  return [
    `Asks ${ask} after ${formatSeconds(preset.nudge_after_seconds)} of quiet, up to ${preset.nudge_count} times.`,
    `Hangs up only after ${formatSeconds(preset.end_after_silence_seconds)} of silence.`,
    "Does not repeat an unanswered question while they are busy.",
    `Lets a call run for at least ${formatSeconds(preset.call_cap_s)}.`,
  ];
}

export function GiveCallersTimeRow({
  preset,
  canChange,
  status,
  error,
  onApply,
  onStop,
  suggested = null,
}: {
  preset: GiveCallersTime;
  canChange: boolean;
  /** The apply's state, from the caller's `useActionFeedback`. */
  status: FeedbackStatus;
  error: Error | null;
  onApply: () => void;
  /** Puts the quiet-caller settings back. Left out, the row can only be switched on. */
  onStop?: () => void;
  /** "Suggested for <agent>: <why>", from the agent's own judgement; null when it is not. */
  suggested?: string | null;
}) {
  const switchable = canChange && (!preset.applied || onStop !== undefined);
  return (
    <div>
      <SettingRow
        label="Give callers time"
        hint={
          suggested && !preset.applied
            ? suggested
            : "Waits while callers do something on their phone."
        }
        info={
          <>
            <ul className="list-disc space-y-1 pl-4">
              {giveCallersTimeSteps(preset).map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
            <p className="mt-2">
              Change any of these in the rows below. Switched off, the quiet-caller settings go
              back; the longest call stays. Callers following on a screen? Switch that setting on
              too.
            </p>
          </>
        }
        value={switchable ? undefined : preset.applied ? "On" : "Off"}
        control={
          switchable ? (
            <ToggleSwitch
              label={
                <>
                  <span aria-hidden>{preset.applied ? "On" : "Off"}</span>
                  <span className="sr-only">Give callers time</span>
                </>
              }
              checked={preset.applied}
              status={status}
              onChange={(on) => (on ? onApply() : onStop?.())}
            />
          ) : undefined
        }
      />
      {error && <ProblemNotice error={error} />}
    </div>
  );
}
