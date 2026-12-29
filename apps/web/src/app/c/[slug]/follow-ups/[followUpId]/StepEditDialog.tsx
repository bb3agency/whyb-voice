"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { LoadTheLatest } from "@/components/changedElsewhere";
import { ModalDialog } from "@/components/modalDialog";
import { FIELD, ProblemNotice, Skeleton } from "@/components/ui";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { canDialOut } from "@/lib/agentState";
import { ApiProblem } from "@/lib/api/client";
import { useAgents } from "@/lib/api/agents";
import { asciiDigits } from "@/lib/phoneNumber";
import type { FollowUpStep, FollowUpStepEditIn, FollowUpWaitIn } from "@/lib/api/followUps";
import { useClientRealm } from "@/lib/api/session";
import { WHATSAPP_ANCHOR, useWhatsAppTemplates } from "@/lib/api/whatsapp";
import { languageName } from "@/lib/callReview";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

import { currentWait, type WaitUnit } from "../followUpCopy";

export type EditMode = "wait" | "template" | "agent";

const TITLES: Record<EditMode, string> = {
  wait: "Change the wait",
  template: "Change the message",
  agent: "Change who calls",
};

/** The longest wait before a first call, in minutes (the server's own bound: 0..1440). */
const CALL_WAIT_MAX_MINUTES = 1440;

const UNIT_WORDS: Record<WaitUnit, string> = { minutes: "Minutes", hours: "Hours", days: "Days" };

/** One unit, as the PATCH `wait` takes it (`{minutes?, hours?, days?}`). */
function waitIn(unit: WaitUnit, amount: number): FollowUpWaitIn {
  if (unit === "days") return { days: amount };
  if (unit === "hours") return { hours: amount };
  return { minutes: amount };
}

/**
 * One small edit to one step: its wait, its WhatsApp message (from the account's approved
 * ones) or the agent that calls. The choices are read from the account, never typed, so
 * nothing here can name an agent or a message that does not exist. Closes only on success.
 */
export function StepEditDialog({
  step,
  dayLimit,
  mode,
  pending,
  error,
  onLoadLatest,
  onClose,
  onSave,
}: {
  step: FollowUpStep;
  /** A wait step's longest wait, in days (`FollowUpOut.day_limit`, the console's limit). */
  dayLimit: number;
  mode: EditMode;
  pending: boolean;
  error: unknown;
  /** The way on when somebody else changed the Follow-up first; null for any other refusal. */
  onLoadLatest: (() => Promise<void>) | null;
  onClose: () => void;
  onSave: (edit: FollowUpStepEditIn) => void;
}) {
  const [value, setValue] = useState<FollowUpStepEditIn | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  /** Nothing is chosen, so there is nothing to save. Closing anyway would read as saved. */
  const [missing, setMissing] = useState(false);
  const [tried, setTried] = useState(false);

  const save = () => {
    setTried(true);
    if (pending || invalid || missing) return;
    if (value) onSave(value);
    else onClose();
  };

  return (
    <ModalDialog
      title={TITLES[mode]}
      description={<span className="block font-semibold text-ink">{step.summary}</span>}
      // As `ConfirmDialog`: closing while it saves would hide what came of it.
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </ActionButton>
          <ActionButton
            status={pending ? "pending" : "idle"}
            pendingLabel="Saving…"
            onClick={save}
            disabled={Boolean(invalid)}
          >
            Save
          </ActionButton>
        </>
      }
    >
      <form
        className="mt-4 space-y-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {mode === "wait" ? (
          <WaitFields step={step} dayLimit={dayLimit} invalid={invalid} onChange={setValue} onInvalid={setInvalid} />
        ) : mode === "template" ? (
          <TemplateField step={step} onChange={setValue} onMissing={setMissing} tried={tried} />
        ) : (
          <AgentField step={step} onChange={setValue} onMissing={setMissing} tried={tried} />
        )}
        <ProblemNotice error={error} />
        {onLoadLatest && <LoadTheLatest onLoad={onLoadLatest} />}
        {error instanceof ApiProblem && error.code === "follow_up_edit_invalid" && (
          <AskAssistant label={`Ask ${ASSISTANT_NAME} to change it`} prompt={`Change this step: “${step.summary}”. `} />
        )}
      </form>
    </ModalDialog>
  );
}

function WaitFields({
  step,
  dayLimit,
  invalid,
  onChange,
  onInvalid,
}: {
  step: FollowUpStep;
  dayLimit: number;
  invalid: string | null;
  onChange: (edit: FollowUpStepEditIn) => void;
  onInvalid: (message: string | null) => void;
}) {
  const start = currentWait(step);
  const [amount, setAmount] = useState(String(start.amount));
  const [unit, setUnit] = useState<WaitUnit>(start.unit);
  const units: WaitUnit[] = step.kind === "call" ? ["minutes", "hours"] : ["minutes", "hours", "days"];

  const update = (typed: string, nextUnit: WaitUnit) => {
    // A Telugu or Hindi keyboard types its own digits; they are the same number.
    const nextAmount = /^\s*\p{Nd}+\s*$/u.test(typed) ? asciiDigits(typed) : typed;
    setAmount(nextAmount);
    setUnit(nextUnit);
    const n = Number(nextAmount);
    if (!/^\d+$/.test(nextAmount.trim())) {
      onInvalid("Enter a whole number.");
      return;
    }
    const minutes = nextUnit === "days" ? n * 1440 : nextUnit === "hours" ? n * 60 : n;
    if (step.kind === "call" && minutes > CALL_WAIT_MAX_MINUTES) {
      onInvalid("Wait at most a day before the first call.");
      return;
    }
    if (step.kind === "wait" && (minutes < 1 || minutes > dayLimit * 1440)) {
      onInvalid(`Wait between a minute and ${dayLimit} days.`);
      return;
    }
    onInvalid(null);
    onChange({ step_id: step.id, remove: false, wait: waitIn(nextUnit, n) });
  };

  return (
    <Field label={step.kind === "call" ? "Wait before calling" : "Wait"} error={invalid}>
      {(control) => (
        <div className="grid grid-cols-[7rem_minmax(0,9rem)] items-center gap-3">
          <input
            {...control}
            className={FIELD}
            inputMode="numeric"
            value={amount}
            onChange={(event) => update(event.target.value, unit)}
          />
          <select
            aria-label="Unit"
            className={FIELD}
            value={unit}
            onChange={(event) => update(amount, event.target.value as WaitUnit)}
          >
            {units.map((option) => (
              <option key={option} value={option}>
                {UNIT_WORDS[option]}
              </option>
            ))}
          </select>
        </div>
      )}
    </Field>
  );
}

function TemplateField({
  step,
  onChange,
  onMissing,
  tried,
}: {
  step: FollowUpStep;
  onChange: (edit: FollowUpStepEditIn) => void;
  /** True while no approved message is chosen: the step's own can have been taken away. */
  onMissing: (missing: boolean) => void;
  tried: boolean;
}) {
  const { session, href } = useClientRealm();
  const templates = useWhatsAppTemplates(session);
  const [chosen, setChosen] = useState(step.kind === "whatsapp" ? step.template_id : "");
  const current = templates.data?.find((template) => template.status === "approved" && template.id === chosen);
  const missing = current === undefined;
  useEffect(() => onMissing(missing), [missing, onMissing]);
  if (templates.isPending) return <Skeleton rows={1} label="Loading your approved messages" />;
  if (templates.error || !templates.data) {
    return <ProblemNotice what="Your messages did not load." error={templates.error} onRetry={() => void templates.refetch()} />;
  }
  const approved = templates.data.filter((template) => template.status === "approved");
  if (approved.length === 0) {
    return (
      <p className="text-body text-ink-muted">
        No approved messages yet.{" "}
        <Link href={href(`/c/${session.orgSlug}/integrations#${WHATSAPP_ANCHOR}`)} className="font-semibold text-brand-strong underline dark:text-brand-bright">
          Add one
        </Link>
      </p>
    );
  }
  return (
    <>
      <Field label="Message" error={tried && missing ? "Choose a message." : null}>
        {(control) => (
          <select
            {...control}
            className={FIELD}
            value={current?.id ?? ""}
            onChange={(event) => {
              setChosen(event.target.value);
              if (event.target.value) onChange({ step_id: step.id, remove: false, template_id: event.target.value });
            }}
          >
            {missing && <option value="">Choose a message</option>}
            {approved.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name.replaceAll("_", " ")} · {languageName(template.language) ?? template.language}
              </option>
            ))}
          </select>
        )}
      </Field>
      {current?.body ? (
        <div>
          <p className="text-meta text-ink-muted">What they receive</p>
          <p className="mt-1 whitespace-pre-line rounded-md bg-ink/[0.03] px-3 py-2 text-body text-ink [overflow-wrap:anywhere]">
            {current.body}
          </p>
        </div>
      ) : null}
    </>
  );
}

function AgentField({
  step,
  onChange,
  onMissing,
  tried,
}: {
  step: FollowUpStep;
  onChange: (edit: FollowUpStepEditIn | null) => void;
  /** True while the step's own agent is gone and no other is chosen. */
  onMissing: (missing: boolean) => void;
  tried: boolean;
}) {
  const { session, href } = useClientRealm();
  const agents = useAgents(session);
  // No agent of its own (null) means the lead's own agent calls: the agent that took the lead.
  const current = step.kind === "call" ? (step.agent_id ?? null) : null;
  const [chosen, setChosen] = useState(current ?? "");
  const missing = current !== null && !agents.data?.some((agent) => agent.id === chosen);
  useEffect(() => onMissing(missing), [missing, onMissing]);
  if (agents.isPending) return <Skeleton rows={1} label="Loading your agents" />;
  if (agents.error || !agents.data) {
    return <ProblemNotice what="Your agents did not load." error={agents.error} onRetry={() => void agents.refetch()} />;
  }
  // Agents that can place calls, plus the current one so the select never lies about it.
  const callers = agents.data.filter((agent) => canDialOut(agent) || agent.id === current);
  if (callers.length === 0) {
    return (
      <p className="text-body text-ink-muted">
        No agent can make calls yet.{" "}
        <Link href={href(`/c/${session.orgSlug}/agents`)} className="font-semibold text-brand-strong underline dark:text-brand-bright">
          Set one up
        </Link>
      </p>
    );
  }
  return (
    <Field label="Agent" error={tried && missing ? "Choose an agent." : null}>
      {(control) => (
        <select
          {...control}
          className={FIELD}
          value={missing ? "" : chosen}
          onChange={(event) => {
            setChosen(event.target.value);
            onChange(event.target.value ? { step_id: step.id, remove: false, agent_id: event.target.value } : null);
          }}
        >
          {current === null ? <option value="">Their own agent</option> : missing && <option value="">Choose an agent</option>}
          {callers.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
