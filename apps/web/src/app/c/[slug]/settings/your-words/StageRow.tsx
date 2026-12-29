"use client";

import { useEffect, useRef, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, TIGHT_ON_TOUCH, ThingRow, ValueChip } from "@/components/callSentence";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FIELD_LABEL, FilterChip, ProblemNotice } from "@/components/ui";
import { useSaveLeadStages, type LeadStage, type LeadStages, type StageKey } from "@/lib/api/leadStages";
import { useClientSession } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** `crm.lead_definition.STAGE_LABEL_MAX_CHARS`. */
export const STAGE_LABEL_MAX = 30;

/** What puts a person at each stage. The two in the middle of a business that books people in say so. */
export function stageMeaning(key: StageKey, booked: boolean): string {
  switch (key) {
    case "new":
      return "First call or message";
    case "contacted":
      return "You have talked";
    case "interested":
      return "Shows interest";
    case "hot":
      return booked ? "Has a booking" : "A call reached your goal";
    case "won":
      return booked ? "Came" : "All done";
    case "lost":
      return "Said no";
  }
}

export function StageRow({
  stage,
  all,
  booked,
  offered = [],
  reload,
  open,
  canWrite,
  onOpen,
  onClose,
}: {
  stage: LeadStage;
  all: LeadStages;
  booked: boolean;
  /** Names its own call results and campaign goals already use. */
  offered?: readonly string[];
  /** Read the names again now. Rejects when it cannot. */
  reload: () => Promise<LeadStages>;
  open: boolean;
  canWrite: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const meaning = stageMeaning(stage.key, booked);
  const close = () => {
    onClose();
    chip.current?.focus();
  };
  return (
    <ThingRow
      className={TIGHT_ON_TOUCH}
      end={
        <ValueChip
          ref={chip}
          mark="edit"
          name={meaning}
          open={open}
          saved={saved}
          onPress={
            canWrite
              ? () => {
                  setSaved(false);
                  onOpen();
                }
              : undefined
          }
        >
          {stage.label}
        </ValueChip>
      }
    >
      <span className="text-ink-muted">{meaning}</span>
      <OpenUnder open={open}>
        {open ? (
          <StageForm
            stage={stage}
            all={all}
            offered={offered}
            reload={reload}
            onDone={() => {
              setSaved(true);
              close();
            }}
            onCancel={close}
          />
        ) : null}
      </OpenUnder>
    </ThingRow>
  );
}

function StageForm({
  stage,
  all,
  offered,
  reload,
  onDone,
  onCancel,
}: {
  stage: LeadStage;
  all: LeadStages;
  offered: readonly string[];
  reload: () => Promise<LeadStages>;
  onDone: () => void;
  onCancel: () => void;
}) {
  const save = useSaveLeadStages(useClientSession());
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [name, setName] = useState(stage.label);
  // The names this edit was opened on, which a save says it is changing.
  const [began, setBegan] = useState(all);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []);
  const typed = name.trim();
  const changed = (typed || stage.default_label) !== stage.label;
  useUnsavedGuard(changed);

  const send = (next: string) => {
    if (save.isPending) return;
    // A name left as the usual one, or cleared, is sent blank: the usual name again.
    const labels = Object.fromEntries(
      began.stages.map((one) => [one.key, one.key === stage.key ? (next === stage.default_label ? "" : next) : one.named ? one.label : ""]),
    ) as Partial<Record<StageKey, string>>;
    save.mutate({ labels, expected_digest: began.digest }, { onSuccess: onDone });
  };
  return (
    <form
      noValidate
      aria-label={stage.label}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) send(typed);
        else onCancel();
      }}
    >
      <label className="block max-w-sm">
        <span className={FIELD_LABEL}>Name of this stage</span>
        <input
          ref={box}
          value={name}
          maxLength={STAGE_LABEL_MAX}
          autoComplete="off"
          enterKeyHint="done"
          placeholder={stage.default_label}
          onChange={(event) => setName(event.target.value)}
          className={FIELD}
        />
      </label>
      {offered.length > 0 ? (
        <div role="group" aria-label={`Names for ${stage.label}`} className="flex flex-wrap gap-2">
          {offered.map((one) => (
            <FilterChip key={one} label={one} active={typed === one} onClick={() => setName(one)} />
          ))}
        </div>
      ) : null}
      {save.error ? <ProblemNotice error={save.error} /> : null}
      {isChangedElsewhere(save.error) ? (
        <LoadTheLatest
          onLoad={async () => {
            setBegan(await reload());
            save.reset();
          }}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton type="submit" status={feedback.status} pendingLabel="Saving…">
          Save
        </ActionButton>
        <button type="button" className={TEXT_ACTION} onClick={onCancel}>
          Cancel
        </button>
        {stage.named ? (
          <button type="button" className={TEXT_ACTION} onClick={() => send("")}>
            {`Use “${stage.default_label}” again`}
          </button>
        ) : null}
      </div>
    </form>
  );
}
