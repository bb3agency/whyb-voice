"use client";

import { AudioLines, Phone } from "lucide-react";
import { useId } from "react";

import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice } from "@/components/ui";
import type { useCampaignMessage, useSetPlaysMessage } from "@/lib/api/playedMessage";

const CHOICES = [
  { plays: false, label: "Agent talks", Icon: Phone },
  { plays: true, label: "Plays a message", Icon: AudioLines },
] as const;

/**
 * WHAT THE CALL DOES (D-1335), the first row of a campaign: the agent talks, or a message plays.
 * It is changed on the row itself, so the row does not fold. On a phone the choice takes a line of
 * its own.
 */
export function OnTheCall({
  view,
  set,
  plays,
  canWrite,
  refusal,
}: {
  view: ReturnType<typeof useCampaignMessage>;
  set: ReturnType<typeof useSetPlaysMessage>;
  plays: boolean;
  canWrite: boolean;
  refusal: string | undefined;
}) {
  const name = useId();
  const held = !canWrite || view.data?.can_change !== true;
  // Off for everybody, there is no choice to make. A campaign that plays one already is held, and is
  // given back to its agent here.
  if (view.data?.offered === false && !plays) return null;
  return (
    <section data-fold-row aria-labelledby={`${name}-title`} className="scroll-mt-24 border-line bg-surface">
      <div data-place="festival" className="flex min-h-14.5 gap-x-3 px-(--panel-x) py-2.5 max-sm:flex-col max-sm:gap-y-2.5 max-sm:pb-3 sm:items-center">
        <h2 id={`${name}-title`} className="flex min-w-33 shrink-0 items-center gap-3 text-body font-semibold text-ink touch:min-h-11 sm:min-w-36.5">
          <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-(--place-tint) text-(--place)">
            <Phone className="h-4.25 w-4.25" />
          </span>
          On the call
        </h2>
        <div
          role="radiogroup"
          aria-labelledby={`${name}-title`}
          title={refusal}
          className={`flex w-fit max-w-full gap-0.5 rounded-xl bg-ink/[0.06] p-[3px] ${held && view.data ? "opacity-60" : ""}`}
        >
          {CHOICES.map(({ plays: value, label, Icon }) => {
            const on = plays === value;
            return (
              <label
                key={label}
                className={`press flex min-w-0 items-center justify-center gap-1.75 rounded-[9px] px-3 py-1.75 max-[22.5rem]:gap-1 max-[22.5rem]:px-2 text-center text-body transition-colors duration-(--duration-fast) select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong touch:min-h-11 sm:px-3.5 ${
                  held ? "cursor-not-allowed" : "cursor-pointer"
                } ${on ? "bg-surface font-semibold text-brand-strong shadow-[0_1px_2px_rgb(12_31_23/0.14)]" : "text-ink-muted"}`}
              >
                <input
                  type="radio"
                  name={name}
                  checked={on}
                  disabled={held}
                  onChange={() => set.mutate(value)}
                  className="sr-only"
                />
                <Icon aria-hidden className="size-3.75 shrink-0" />
                {label}
              </label>
            );
          })}
        </div>
      </div>
      {set.error != null || view.error != null ? (
        <div className="px-(--panel-x) pb-3">
          {set.error != null ? (
            <ProblemNotice error={set.error} />
          ) : view.data ? (
            <ReadAgainFailed what="The message did not load again." read={view} />
          ) : (
            <ProblemNotice what="This row did not load." error={view.error} onRetry={() => void view.refetch()} />
          )}
        </div>
      ) : null}
    </section>
  );
}
