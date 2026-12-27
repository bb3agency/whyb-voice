"use client";

import { Gauge } from "lucide-react";
import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { compareMoney, toPaise } from "@/components/arc/money-input";
import { NumberField } from "@/components/arc/number-field";
import { UsageMeter } from "@/components/arc/usage-meter";
import { EditableSetting, OneEditorOpen, RowEditor, useRowChange, useRowEditor } from "@/components/callHandlingRows";
import { OpenUnder, RowCards, RowInfo, SentenceCard, SentenceRow, ThingRow } from "@/components/callSentence";
import { RowValue } from "@/components/console/rowValue";
import { ProblemNotice, Skeleton, formatCount, formatDecimal, formatINR } from "@/components/ui";
import { useCaps, useSetCaps, type Caps, type CapsChange } from "@/lib/api/caps";
import type { Session } from "@/lib/api/client";
import { rupeeFault, sameRupees } from "@/lib/api/credits";
import { useUsage, useWriteAccess, type WriteAccess } from "@/lib/api/hooks";
import { formatPayableINR } from "@/lib/numberDisplay";
import { say, sayWith } from "@/lib/words/say";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { MoneySetting } from "./MoneySetting";

/** The spending limit's anchor, so the capped notice can take the reader to it. */
export const SPEND_LIMIT_ID = "spending-limit";

/** Where `UsageMeter` turns amber, so that a folded row says the same as the bar inside it. */
export const NEAR = 0.9;

const STATE_WORDS = { get near() { return say("Near your limit"); }, get over() { return say("Limit reached"); } };

/**
 * The client's own spending limit (D-34 R-11, SURFACES §2b).
 *
 * Three things the screen has to get right, and each of them is said on it:
 *
 * 1. **What is in force is not necessarily what they set.** The plan carries a limit
 *    too, and the stricter of the two wins. So the sentence says the limit in FORCE, and an
 *    editor says the plan's beside the client's own; showing only "your limit" would leave a
 *    client staring at a stopped account with a limit they have not reached.
 * 2. **Lowering below what they have already spent stops outbound calling NOW.** That
 *    is the server's deliberate behaviour (`billing/caps.py`), so the editor says so
 *    before the click rather than letting it be discovered from an empty call list.
 * 3. **Incoming calls are never affected.** It is the reason an immediate stop is a
 *    safe control to hand over, and it is the first thing an owner worries about.
 *
 * No client-side validation of the ceiling. A limit looser than the plan's is refused
 * server-side with its own problem+json message, and a second copy of that rule in the
 * browser is a rule that drifts.
 */
export function SpendLimit({ session }: { session: Session }) {
  const caps = useCaps(session);
  const save = useSetCaps(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  // Which half the last save was of: both go in one request.
  const [half, setHalf] = useState<"minutes" | "spend">("minutes");
  // `PUT /v1/billing/caps` requires `org:manage` in the CLIENT realm, so `staff` does not
  // hold it and a view-as session is refused before any permission is read (the limit is
  // the client's own instruction; operators move the plan's ceiling instead). `/v1/me`
  // still lists `org:manage` for view-as (D-587), so that refusal is stated here.
  const owner = useWriteAccess(session, "org:manage", say("change your spending limit"));
  const usage = useUsage(session).data;
  const write: WriteAccess = session.impersonateOrg
    ? {
        allowed: false,
        reason: "The client sets this limit themselves. Change the plan's limit from the operator console.",
        unknown: false,
      }
    : owner;

  // The bar of the minutes limit is read with the month's own figures, which can know it is reached.
  const minutesLimit = usage && usage.cap_minutes !== null ? { used: usage.minutes_used, limit: usage.cap_minutes } : null;
  const state = limitState(caps.data, minutesLimit, usage?.capped ?? false);
  const row = { id: SPEND_LIMIT_ID, title: say("Spending limit"), tone: "task", icon: Gauge } as const;

  // A failed re-read keeps what is on screen: the limit being typed is in it.
  if (!caps.data)
    return (
      <FoldSection {...row} value={<RowValue chip={state?.word} tone={state?.tone}>{caps.isLoading ? null : NOT_LOADED()}</RowValue>}>
        {caps.isLoading ? (
          <Skeleton rows={3} />
        ) : (
          <ProblemNotice
            error={caps.error ?? new Error("Your spending limit did not load.")}
            what={say("Your spending limit did not load.")}
            onRetry={() => void caps.refetch()}
          />
        )}
      </FoldSection>
    );

  const current = caps.data;
  const minutes = current.effective_cap_minutes;
  const spend = current.effective_cap_spend_inr;
  // Each half of the limit saves with the other as it stands.
  const minutesChip = (said: string) => (
    <MinutesSetting
      caps={current}
      canChange={write.allowed}
      status={half === "minutes" ? feedback.status : "idle"}
      error={half === "minutes" ? save.error : null}
      onSave={(capMinutes, done) => {
        setHalf("minutes");
        save.mutate({ capMinutes }, { onSuccess: done });
      }}
    >
      {said}
    </MinutesSetting>
  );
  const spendChip = (said: string) => (
    <MoneySetting
      name={say("Spend a month")}
      saved={current.client_cap_spend_inr ?? ""}
      canChange={write.allowed}
      saveLabel={SAVE()}
      hint={planHint(current.plan_cap_spend_inr === null ? null : formatPayableINR(current.plan_cap_spend_inr))}
      problem={(draft) => (rupeeFault(draft) === "shape" ? say("Digits only, at most two decimals.") : null)}
      note={(draft) => (spendReached(draft, current) ? <AlreadyUsed /> : null)}
      status={half === "spend" ? feedback.status : "idle"}
      error={half === "spend" ? save.error : null}
      onSave={(sum, done) => {
        setHalf("spend");
        // A STRING all the way to the server (hard rule 7).
        save.mutate({ capSpendInr: sum === "" ? null : sum }, { onSuccess: done });
      }}
    >
      {said}
    </MoneySetting>
  );
  /* Only when the save did something the sentence does not say: it stopped the calls, or the plan's
     stricter limit beat what was typed. */
  const saved = save.data;
  const news = saved?.capped
    ? say("Outgoing calls stopped this month. Incoming still work.")
    : saved && overruled(saved, save.variables)
      ? say("Your plan's limit is lower, so it is the one in force: {effectiveCapMinutes}.", { effectiveCapMinutes: describeLimit(saved.effective_cap_minutes, saved.effective_cap_spend_inr) })
      : null;
  const spendBar = spend !== null && !current.trial_active;

  return (
    <FoldSection
      {...row}
      value={
        <RowValue chip={state?.word} tone={state?.tone}>
          {hasLimit(current) ? say("{minutes} a month", { minutes: describeLimit(minutes, spend) }) : say("No limit")}
        </RowValue>
      }
      done={state === null && hasLimit(current)}
    >
      <RowCards>
        <OneEditorOpen>
          <SentenceCard title={say("Spending limit")}>
            <SentenceRow icon={Gauge} place="sunrise">
              {minutes !== null && spend !== null ? (
                <>
                  {sayWith("Pause outgoing calls after {minutes} or {spend} in a month", {
                    minutes: minutesChip(say("{minutes} minutes", { minutes: formatCount(minutes) })),
                    spend: spendChip(formatPayableINR(spend)),
                  })}
                </>
              ) : spend !== null ? (
                <>
                  {sayWith("Pause outgoing calls after {spend} in a month, with {minutes}", {
                    spend: spendChip(formatPayableINR(spend)),
                    minutes: minutesChip(say("no minutes limit")),
                  })}
                </>
              ) : minutes !== null ? (
                <>
                  {sayWith("Pause outgoing calls after {minutes} in a month, with {spend}", {
                    minutes: minutesChip(say("{minutes} minutes", { minutes: formatCount(minutes) })),
                    spend: spendChip(say("no spend limit")),
                  })}
                </>
              ) : (
                <>
                  {sayWith("Outgoing calls have {minutes} and {spend}", {
                    minutes: minutesChip(say("no minutes limit")),
                    spend: spendChip(say("no spend limit")),
                  })}
                </>
              )}
              <RowInfo about={say("the spending limit")}>
                <p>{say("Your plan's limit is {planCapMinutes}. The lower one counts.", { planCapMinutes: describeLimit(current.plan_cap_minutes, current.plan_cap_spend_inr) })}</p>
                <p>
                  {say("A limit below this month's spend applies at once: outgoing calls stop until you raise it here.")}
                </p>
              </RowInfo>
              <span className="mt-0.5 block text-meta leading-snug text-ink-muted">{say("Incoming calls still work.")}</span>
              {!write.allowed && write.reason ? (
                <span className="mt-0.5 block text-meta leading-snug text-ink-muted">{write.reason}</span>
              ) : null}
              <OpenUnder open={news !== null}>
                <p role="status" className="text-body text-ink">
                  {news}
                </p>
              </OpenUnder>
            </SentenceRow>
            {/* Each half of the limit as a bar. `Number()` sizes the bar only: every figure read is the
                server's string through `formatINR`. */}
            {minutesLimit ? (
              <ThingRow>
                <UsageMeter
                  wordsLead
                  label={say("Your minutes limit")}
                  used={Number(minutesLimit.used)}
                  limit={minutesLimit.limit}
                  usedText={formatDecimal(minutesLimit.used)}
                  limitText={say("{limit} minutes", { limit: formatCount(minutesLimit.limit) })}
                  overTone="danger"
                  stateWords={STATE_WORDS}
                />
              </ThingRow>
            ) : null}
            {spendBar ? (
              <ThingRow>
                <UsageMeter
                  wordsLead
                  label={say("Spent of your limit")}
                  used={Number(current.spend_used_inr)}
                  limit={Number(spend)}
                  usedText={formatINR(current.spend_used_inr)}
                  limitText={formatPayableINR(spend)}
                  overTone="danger"
                  stateWords={STATE_WORDS}
                />
              </ThingRow>
            ) : null}
            {minutesLimit && spendBar ? null : (
              <ThingRow>
                {spendBar
                  ? say("{minutes} minutes used this month", { minutes: formatDecimal(current.minutes_used) })
                  : minutesLimit
                    ? say("{spent} used this month", { spent: formatINR(current.spend_used_inr) })
                    : say("{minutes} minutes and {spent} used this month", {
                        minutes: formatDecimal(current.minutes_used),
                        spent: formatINR(current.spend_used_inr),
                      })}
                {current.trial_active ? <span className="mt-0.5 block text-meta text-ink-muted">{say("Free during your trial")}</span> : null}
              </ThingRow>
            )}
          </SentenceCard>
        </OneEditorOpen>
      </RowCards>
    </FoldSection>
  );
}

const SAVE = () => say("Save limit");

function planHint(plan: string | null): string {
  return plan === null ? say("Leave empty for no limit.") : say("Leave empty to use your plan's limit, {plan}.", { plan });
}

function MinutesSetting({
  caps,
  canChange,
  status,
  error,
  onSave,
  children,
}: {
  caps: Caps;
  canChange: boolean;
  status: ReturnType<typeof useActionFeedback>["status"];
  error: Error | null;
  onSave: (minutes: number | null, done: () => void) => void;
  children: string;
}) {
  const editor = useRowEditor<number | null>(() => caps.client_cap_minutes, error);
  const { editing, form: draft, setForm: setDraft, close } = editor;
  const changed = editing && draft !== caps.client_cap_minutes;
  useRowChange(editor, changed);
  const name = say("Minutes a month");
  return (
    <EditableSetting
      name={name}
      value={children}
      canChange={canChange}
      editing={editing}
      changed={changed}
      status={status}
      onOpen={editor.open}
      onClose={close}
    >
      <RowEditor
        label={SAVE()}
        changed={changed}
        status={status}
        refusal={editor.refusal}
        onCancel={close}
        onSave={() => onSave(draft, close)}
      >
        <NumberField
          label={name}
          hideLabel
          hint={planHint(caps.plan_cap_minutes === null ? null : say("{planCapMinutes} minutes", { planCapMinutes: formatCount(caps.plan_cap_minutes) }))}
          value={draft}
          onChange={setDraft}
          optional
          className="sm:max-w-56"
        />
        {changed && !caps.trial_active && draft !== null && draft <= Number(caps.minutes_used) ? <AlreadyUsed /> : null}
      </RowEditor>
    </EditableSetting>
  );
}

function AlreadyUsed() {
  return (
    <p role="status" className="text-meta text-warn">
      {say("You have already used this much. Outgoing calls stop when you save.")}
    </p>
  );
}

/** A limit that is exactly used stops the calls too, 0 among them (`billing/caps.over_cap_sql`). */
function spendReached(draft: string, caps: Caps): boolean {
  // Two places are cut off, never rounded, so the comparison stays on the digits sent.
  const used = caps.spend_used_inr.replace(/(\.\d{2})\d+$/, "$1");
  return !caps.trial_active && toPaise(draft) !== null && toPaise(used) !== null && compareMoney(draft, used) <= 0;
}

/**
 * The limit's state as one word on its folded row. "Reached" is the server's `capped`, the flag the
 * dial gate reads, or what a bar inside the row says: a red bar behind a quiet row would be a limit
 * nobody was told of.
 */
function limitState(
  caps: Caps | undefined,
  minutes: { used: string; limit: number } | null,
  capped: boolean,
): { word: string; tone: "stop" | "warn" } | null {
  const shares = [
    minutes && minutes.limit > 0 ? Number(minutes.used) / minutes.limit : 0,
    caps && caps.effective_cap_spend_inr !== null && !caps.trial_active && Number(caps.effective_cap_spend_inr) > 0
      ? Number(caps.spend_used_inr) / Number(caps.effective_cap_spend_inr)
      : 0,
  ];
  if (capped || caps?.capped || shares.some((share) => share > 1)) return { word: STATE_WORDS.over, tone: "stop" };
  return shares.some((share) => share >= NEAR) ? { word: STATE_WORDS.near, tone: "warn" } : null;
}

function hasLimit(caps: Caps): boolean {
  return caps.effective_cap_minutes !== null || caps.effective_cap_spend_inr !== null;
}

/** Did the plan's stricter limit win over what was just typed? */
function overruled(caps: Caps, typed: CapsChange | undefined): boolean {
  if (!typed) return false;
  return (
    (typed.capMinutes != null && caps.effective_cap_minutes !== typed.capMinutes) ||
    (typed.capSpendInr != null && !sameRupees(typed.capSpendInr, caps.effective_cap_spend_inr ?? ""))
  );
}

/** "no limit", "500 minutes", "₹5,000.00", or both — never an empty cell. */
function describeLimit(minutes: number | null, spend: string | null): string {
  const parts: string[] = [];
  if (minutes !== null) parts.push(say("{minutes} minutes", { minutes: formatCount(minutes) }));
  // To the paisa: a limit is a line somebody set, and the box beside it says the same digits.
  if (spend !== null) parts.push(formatPayableINR(spend));
  return parts.length > 0 ? parts.join(say(" or ")) : say("no limit");
}
