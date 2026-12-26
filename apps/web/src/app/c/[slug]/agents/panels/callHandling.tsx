"use client";

/**
 * One agent's call settings on its Settings, as what it does at each moment of a call (founder,
 * 26 Dec 2026, D-1227): three styles to pick from, then, behind Fine-tune, a sentence for each moment
 * whose values open what they are set with (`components/callSentence`). The settings are the pause before replying and the hang-up
 * (D-751), whether its first words wait for the person's hello (D-871), and what it does when
 * the caller goes quiet and its lines while it looks something up (F3, F9). Its background
 * sound is a voice setting and sits in the Voice section (`panels/delivery.BackgroundSound`,
 * W10.4), on the same read and the same save.
 *
 * This is the only place a client changes them (founder, 27 Oct 2026). Each row's editor asks
 * whom the change is for: "Just this agent" saves the agent's own value, "All my agents" makes
 * it the value every agent shares and drops each agent's own. The account read tells the
 * second choice how many agents with their own value it changes. Waiting for hello has no
 * shared value, so it stays per agent; how long it waits (D-901) inherits like the pause, and
 * shows only while waiting is on and the platform offers it. How soon an unanswered question
 * is asked again (D-907) and how long a slow reply waits before a filler line (D-1064) inherit
 * the same way. "Give callers time" sets the silence rows and the longest call for a caller
 * following along on their phone in one tap (D-907).
 *
 * The owner changes them (`org:manage`: switching the hang-up off is a decision about the
 * account's money); anyone else who can open the agent reads the value in force and where it
 * comes from. A failed read is a refusal, never a default shown as if it were the agent's.
 */

import { useState, type ReactNode } from "react";
import { Clock, MessageSquare, Phone, PhoneOff, Search, SlidersHorizontal } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import {
  CALL_HANDLING_NEXT_CALL,
  FillerDelayRow,
  HangUpRow,
  OneEditorOpen,
  OpeningWaitRow,
  OpeningWaitsRow,
  PauseRow,
  ReaskRow,
  type ScopeOffer,
} from "@/components/callHandlingRows";
import { AgentVoiceRows } from "@/components/callHandlingVoiceRows";
import { CallMoment, SettingLine } from "@/components/callSentence";
import { ChoiceCards, type ChoiceCardOption } from "@/components/console/choiceCards";
import { TEXT_ACTION, TEXT_ACTION_SM } from "@/components/console/section";
import { giveCallersTimeSteps } from "@/components/giveCallersTimeRow";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, Skeleton } from "@/components/ui";
import {
  callsFollow,
  inheritLabels,
  openingWaitMs,
  othersWithOwn,
  platformLabels,
  useAgentCallHandling,
  useApplyGiveCallersTime,
  useOrganizationCallHandling,
  useSaveCallHandling,
  type AgentCallHandling,
  type AgentCallHandlingIn,
  type CallHandlingScope,
  type DefaultsRow,
} from "@/lib/api/callHandling";
import { useCallerHelp } from "@/lib/api/callerHelp";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";

import { suggestedFor } from "./callerScreen";

/** Which row the last save came from, so its busy state and refusal show on that row. */
type Row = DefaultsRow | "opening" | "give-time";

type Style = "standard" | "patient" | "own";
const STYLES: readonly ChoiceCardOption<Style>[] = [
  { value: "standard", label: "Standard", hint: "Right for most calls" },
  { value: "patient", label: "Patient", hint: "Waits while they use their phone" },
  { value: "own", label: "Your own", hint: "Set each part yourself" },
];

/** What this agent holds of its own among the settings below; `null` follows the account's or ours.
 *  Whether it waits for a hello is not among them: it has no value to follow. */
function ownSettings(data: AgentCallHandling): AgentCallHandlingIn {
  return {
    turn_silence_ms: data.turn_silence_ms,
    end_call_on_finish: data.end_call_on_finish,
    opening_wait_ms: data.opening_wait_ms,
    nudge_after_seconds: data.nudge_after_seconds,
    nudge_count: data.nudge_count,
    nudge_phrase: data.nudge_phrase,
    end_after_silence_seconds: data.end_after_silence_seconds,
    filler_lines: data.filler_lines,
    thinking_delay_ms: data.thinking_delay_ms,
    reask_after_ms: data.reask_after_ms,
  };
}

/** Nothing of its own: every one of them follows. */
const STANDARD: AgentCallHandlingIn = {
  turn_silence_ms: null,
  end_call_on_finish: null,
  opening_wait_ms: null,
  nudge_after_seconds: null,
  nudge_count: null,
  nudge_phrase: null,
  end_after_silence_seconds: null,
  filler_lines: null,
  thinking_delay_ms: null,
  reask_after_ms: null,
};

/** What "Patient" sets, for the section's own (i). */
export function PatientInfo({ agentId }: { agentId: string }) {
  const state = useAgentCallHandling(useClientSession(), agentId);
  if (!state.data) return null;
  return (
    <>
      <p>Patient suits callers who follow along on their phone. It:</p>
      <ul className="mt-1 list-disc space-y-1 pl-4">
        {giveCallersTimeSteps(state.data.give_callers_time).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
      <p className="mt-2">{CALL_HANDLING_NEXT_CALL}</p>
    </>
  );
}

export function AgentCallHandlingRows({
  agentId,
  agentName,
  limit,
  foot,
}: {
  /** The longest call and what it can cost, one line under the three styles. */
  limit?: ReactNode;
  /** A last line under the moments. */
  foot?: ReactNode;
  agentId: string;
  /** Names the agent in "Suggested for <agent>" on the "Give callers time" row. */
  agentName?: string;
}) {
  const session = useClientSession();
  const state = useAgentCallHandling(session, agentId);
  const help = useCallerHelp(session, agentId);
  const write = useWriteAccess(session, "org:manage", "change how this agent ends its turn and its calls");
  // Read only for a reader who may save for every agent: it counts the agents that change.
  const account = useOrganizationCallHandling(session, { enabled: write.allowed });
  const save = useSaveCallHandling(session, agentId);
  // The row itself says "Saved"; a toast only where the save reached further than this page.
  const feedback = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: (_data, variables) =>
      variables.scope === "all" ? "Saved for all your agents" : null,
  });
  const [row, setRow] = useState<Row | null>(null);
  // This agent's own settings from before a style was pressed here, for its Undo.
  const [before, setBefore] = useState<{ values: AgentCallHandlingIn; from: Style } | null>(null);
  const [tuning, setTuning] = useState(false);
  const giveTime = useApplyGiveCallersTime(session, agentId);
  const giveTimeFeedback = useActionFeedback(giveTime, { errorDisplay: "inline" });

  if (state.isLoading) return <Skeleton rows={4} label="Loading how it handles calls" />;
  if (!state.data) {
    return (
      <ProblemNotice
        what="How it handles calls did not load."
        error={state.error ?? new Error("Its call settings did not load.")}
        onRetry={() => void state.refetch()}
      />
    );
  }
  const data = state.data;
  const labels = inheritLabels(data);
  // Where calls always open at once, the row says so and offers nothing to change.
  const waits = callsFollow(data.bounds, "waits_for_hello");
  const whyb = platformLabels(data.bounds);
  // Without the account read there is no count to state, so "All my agents" waits for it
  // rather than offering a change whose reach it cannot say.
  const others = write.allowed && account.data ? othersWithOwn(account.data, agentId) : null;
  const offer = (which: DefaultsRow, inherit: string): ScopeOffer<string> | undefined =>
    others ? { others: others[which], inherit } : undefined;

  const send = (which: Row, changes: AgentCallHandlingIn, done: () => void, scope: CallHandlingScope) => {
    setRow(which);
    save.mutate({ scope, changes }, { onSuccess: done });
  };
  const rowStatus = (which: Row) => (row === which ? feedback.status : "idle");
  const failed = (which: Row) => (row === which ? save.error : null);
  // One write serves every row: while one row saves, the others wait rather than start a
  // second save that would take over the first one's answer.
  const waiting = (which: Row) =>
    save.isPending && row !== which ? "Waiting for your other change to save." : null;

  // Which of the three it is follows from the settings themselves, so a change below moves it.
  const own = ownSettings(data);
  const standard = Object.values(own).every((value) => value === null);
  const set: Style = data.give_callers_time.applied ? "patient" : standard ? "standard" : "own";
  const choose = (style: Style) => {
    if (style === "own") {
      setTuning(true);
      return;
    }
    setBefore({ values: own, from: set });
    if (style === "patient") {
      setRow("give-time");
      giveTime.mutate();
    } else send("give-time", STANDARD, () => undefined, "agent");
  };
  const presetStatus = rowStatus("give-time") === "idle" ? giveTimeFeedback.status : rowStatus("give-time");
  const suggested = suggestedFor(agentName ?? "this agent", help.data?.give_time);
  const id = `agent-${agentId}`;
  const opening = data.opening_waits_for_caller;
  const openingRow = (
    <OpeningWaitsRow
      on={waits && opening}
      waitMs={openingWaitMs(data)}
      canChange={write.allowed && waits}
      status={rowStatus("opening")}
      waitingFor={waiting("opening")}
      error={failed("opening")}
      onSave={(next, done) => send("opening", { opening_waits_for_caller: next }, done, "agent")}
    />
  );
  const voiceStatus = row === "silence" || row === "filler" || row === "sound" ? feedback.status : "idle";
  const voiceRows = (which: "silence" | "filler", says?: "asking" | "hangUp") => (
    <AgentVoiceRows
      idPrefix={says ? `${id}-${says}` : id}
      rows={[which]}
      says={says}
      data={data}
      canChange={write.allowed}
      status={voiceStatus}
      error={row === "silence" || row === "filler" || row === "sound" ? save.error : null}
      others={others ?? undefined}
      waitingFor={waiting}
      onSave={(changes, done, scope) => {
        // The voice rows track which of them saved; this records that one of them did.
        setRow(voiceRow(changes));
        save.mutate({ scope, changes }, { onSuccess: done });
      }}
    />
  );

  return (
    <OneEditorOpen>
      <ReadAgainFailed className="pb-3.5" what="How it handles calls did not load again." read={state} />
      <ChoiceCards<Style>
        legend="How it handles calls"
        legendClassName="sr-only"
        name={`${id}-style`}
        value={tuning && set === "standard" ? "own" : set}
        disabled={!write.allowed || presetStatus === "pending"}
        columns="sm:grid-cols-3"
        options={STYLES}
        onChange={choose}
      />
      {suggested && set !== "patient" ? <p className="mt-2 text-meta text-ink-muted">Patient is {suggested.charAt(0).toLowerCase()}{suggested.slice(1)}</p> : null}
      {giveTime.error ?? failed("give-time") ? <ProblemNotice error={(giveTime.error ?? failed("give-time"))!} /> : null}
      {before && before.from !== set && !save.isPending && !giveTime.isPending ? (
        <p role="status" className="mt-2 flex flex-wrap items-center gap-x-2 text-meta text-ink-muted">
          Changed to {STYLES.find((style) => style.value === set)?.label}.
          <button
            type="button"
            className={`${TEXT_ACTION_SM} -mx-2`}
            onClick={() => send("give-time", before.values, () => setBefore(null), "agent")}
          >
            Undo
          </button>
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <div className="min-w-0">{limit}</div>
        <button
          type="button"
          className={`${TEXT_ACTION} -mx-2 px-2`}
          aria-expanded={tuning}
          aria-controls={`${id}-moments`}
          onClick={() => setTuning((open) => !open)}
        >
          <SlidersHorizontal aria-hidden className="h-4 w-4" />
          {tuning ? "Close" : "Fine-tune"}
        </button>
      </div>
      <div id={`${id}-moments`} hidden={!tuning}>
        <ul aria-label="A call, moment by moment" className="mt-3 divide-y divide-line border-t border-line">
          <CallMoment icon={Phone} place="sea" title="When they pick up">
            <SettingLine>
              {waits && opening ? "Waits for" : "Speaks"} {openingRow}
              {waits && opening && data.bounds.opening_wait_available && openingWaitMs(data) !== undefined ? (
                <>
                  {" "}
                  for up to{" "}
                  <OpeningWaitRow
                    idPrefix={id}
                    effective={openingWaitMs(data)}
                    source={data.opening_wait_ms_source}
                    own={data.opening_wait_ms}
                    inheritLabel={labels.openingWait}
                    minMs={data.bounds.opening_wait_min_ms}
                    maxMs={data.bounds.opening_wait_max_ms}
                    stepMs={data.bounds.opening_wait_step_ms}
                    canChange={write.allowed}
                    status={rowStatus("opening-wait")}
                    waitingFor={waiting("opening-wait")}
                    error={failed("opening-wait")}
                    scope={offer("opening-wait", whyb.openingWait)}
                    onSave={(next, done, scope) => send("opening-wait", { opening_wait_ms: next }, done, scope)}
                  />
                </>
              ) : null}
            </SettingLine>
          </CallMoment>
          <CallMoment icon={MessageSquare} place="garden" title="While they talk">
            <SettingLine>
              Replies{" "}
              <PauseRow
                idPrefix={id}
                effective={data.turn_silence_ms_effective}
                source={data.turn_silence_source}
                own={data.turn_silence_ms}
                inheritLabel={labels.pause}
                minMs={data.bounds.turn_silence_min_ms}
                maxMs={data.bounds.turn_silence_max_ms}
                canChange={write.allowed}
                status={rowStatus("pause")}
                waitingFor={waiting("pause")}
                error={failed("pause")}
                scope={offer("pause", whyb.pause)}
                onSave={(next, done, scope) => send("pause", { turn_silence_ms: next }, done, scope)}
              />{" "}
              once they stop
            </SettingLine>
          </CallMoment>
          {callsFollow(data.bounds, "filler_lines") ? (
            <CallMoment icon={Search} place="evening" title="When it looks something up">
              <SettingLine>
                After{" "}
                <FillerDelayRow
                  idPrefix={id}
                  effective={data.thinking_delay_ms_effective}
                  source={data.thinking_delay_ms_source}
                  own={data.thinking_delay_ms}
                  inheritLabel={labels.fillerDelay}
                  minMs={data.bounds.thinking_delay_min_ms}
                  maxMs={data.bounds.thinking_delay_max_ms}
                  canChange={write.allowed}
                  status={rowStatus("filler-delay")}
                  waitingFor={waiting("filler-delay")}
                  error={failed("filler-delay")}
                  scope={offer("filler-delay", whyb.fillerDelay)}
                  onSave={(next, done, scope) => send("filler-delay", { thinking_delay_ms: next }, done, scope)}
                />{" "}
                says {voiceRows("filler")}
              </SettingLine>
            </CallMoment>
          ) : null}
          <CallMoment icon={Clock} place="festival" title="When they go quiet">
            <SettingLine>{voiceRows("silence", "asking")}</SettingLine>
            {callsFollow(data.bounds, "reask") ? (
              <SettingLine>
                If a question gets no answer, checks on them{" "}
                <ReaskRow
                  idPrefix={id}
                  effective={data.reask_after_ms_effective}
                  source={data.reask_after_ms_source}
                  own={data.reask_after_ms}
                  inheritLabel={labels.reask}
                  minMs={data.bounds.reask_after_min_ms}
                  maxMs={data.bounds.reask_after_max_ms}
                  stepMs={data.bounds.reask_after_step_ms}
                  seedMs={data.bounds.platform_reask_after_ms}
                  canChange={write.allowed}
                  status={rowStatus("reask")}
                  waitingFor={waiting("reask")}
                  error={failed("reask")}
                  scope={offer("reask", whyb.reask)}
                  onSave={(next, done, scope) => send("reask", { reask_after_ms: next }, done, scope)}
                />
              </SettingLine>
            ) : null}
          </CallMoment>
          <CallMoment icon={PhoneOff} place="rose" title="When it ends">
            <SettingLine>
              <HangUpRow
                idPrefix={id}
                effective={data.end_call_on_finish_effective}
                source={data.end_call_on_finish_source}
                own={data.end_call_on_finish}
                inheritLabel={labels.hangUp}
                canChange={write.allowed}
                status={rowStatus("hang-up")}
                waitingFor={waiting("hang-up")}
                error={failed("hang-up")}
                scope={offer("hang-up", whyb.hangUp)}
                onSave={(next, done, scope) => send("hang-up", { end_call_on_finish: next }, done, scope)}
              />{" "}
              {data.end_call_on_finish_effective ? "once it is done, or after" : "once it is done, and hangs up after"}{" "}
              {voiceRows("silence", "hangUp")} of silence
            </SettingLine>
            {data.end_call_on_finish_effective ? null : (
              <p className="mt-1 text-meta text-ink-muted">Calls stay on, and charged, until the caller hangs up.</p>
            )}
          </CallMoment>
        </ul>
        {foot ? <div className="border-t border-line pt-3.5">{foot}</div> : null}
      </div>
    </OneEditorOpen>
  );
}

/** The voice row a save came from, by the fields it names. */
function voiceRow(changes: AgentCallHandlingIn): Row {
  if ("filler_lines" in changes) return "filler";
  if ("ambience" in changes || "ambience_volume_pct" in changes) return "sound";
  return "silence";
}
