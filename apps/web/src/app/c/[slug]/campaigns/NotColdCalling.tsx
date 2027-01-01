"use client";

/**
 * "THIS IS NOT COLD CALLING": the one tick before a campaign calls anybody (founder, 30 Dec 2026).
 * It took the place of a question about where the list came from and when its people agreed. The
 * words are the server's (`not_cold_calling` on the campaign), because the version that was on the
 * screen is what is kept with the name of whoever ticked it.
 */

import { ShieldCheck } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { formatDateShort } from "@/components/arc/ist-dates";
import { CHOICE_CARD, CHOICE_OFF, CHOICE_ON } from "@/components/console/choiceCard";
import { FieldMessage } from "@/components/formValidation";
import { ProblemNotice } from "@/components/ui";
import { useConfirmNotColdCalling, type CampaignProgress, type NotColdCalling } from "@/lib/api/campaigns";
import type { Session } from "@/lib/api/client";

const TICK_FIRST = "Tick the box first.";

function Tick({
  words,
  checked,
  onChange,
  error,
}: {
  words: NotColdCalling;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error: string | null;
}) {
  const id = useId();
  return (
    <span className="mt-4 block">
      <label className={`${CHOICE_CARD} ${checked ? CHOICE_ON : CHOICE_OFF} text-left`}>
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          aria-describedby={`${id}-detail${error ? ` ${id}-error` : ""}`}
          aria-invalid={error ? true : undefined}
          className="absolute left-3.5 top-3.5"
        />
        <span className="block pl-7">
          <span className="block text-body font-semibold text-ink">{words.label}</span>
          <span id={`${id}-detail`} className="mt-0.5 block text-body text-ink-muted">
            {words.detail}
          </span>
        </span>
      </label>
      {error ? <FieldMessage id={`${id}-error`}>{error}</FieldMessage> : null}
    </span>
  );
}

/**
 * The tick beside a button that starts, resumes or schedules a campaign. `box` is drawn above the
 * button, and nothing while the list is confirmed; `then` runs `go` once it is, and otherwise asks
 * for the tick.
 */
export function useNotColdCallingTick(
  session: Session,
  campaignId: string,
  progress: CampaignProgress | undefined,
): { box: ReactNode; then: (go: () => void) => void; pending: boolean; status: FeedbackStatus } {
  const words = progress?.not_cold_calling;
  const confirm = useConfirmNotColdCalling(session, campaignId);
  // Its refusal is shown under the box, and its success is the start that follows.
  const said = useActionFeedback(confirm, { errorDisplay: "inline" });
  const [checked, setChecked] = useState(false);
  const [tried, setTried] = useState(false);
  const asks = words?.needed === true;
  return {
    pending: confirm.isPending,
    status: said.status,
    box:
      asks && words ? (
        <>
          <Tick words={words} checked={checked} onChange={setChecked} error={tried && !checked ? TICK_FIRST : null} />
          {confirm.error != null && <ProblemNotice error={confirm.error} />}
        </>
      ) : null,
    then: (go) => {
      if (!asks || !words) return go();
      setTried(true);
      if (!checked || confirm.isPending) return;
      confirm.mutate(words.statement_version, { onSuccess: go });
    },
  };
}

/** On a campaign that has started: that it was confirmed, by whom and when. */
export function NotColdCallingRecord({ confirmed }: { confirmed: NotColdCalling }) {
  const day = confirmed.confirmed_at ? formatDateShort(new Date(confirmed.confirmed_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })) : null;
  return (
    <div className="min-w-0 rounded-[0.8125rem] bg-success-soft px-4 py-3">
      <p className="flex items-center gap-2 text-body font-semibold text-success">
        <ShieldCheck aria-hidden className="size-4.5 shrink-0" />
        Not cold calling
      </p>
      {day ? (
        <p className="mt-0.5 text-body text-ink-muted [overflow-wrap:anywhere]">
          {confirmed.confirmed_by
            ? `Confirmed by ${confirmed.confirmed_by}, ${day}`
            : `Confirmed ${day}`}
        </p>
      ) : null}
    </div>
  );
}
