"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { PressPill } from "@/components/console/pressPill";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FIELD_LABEL, ProblemNotice } from "@/components/ui";
import { useSaveLeadStages, type LeadStage, type LeadStages, type StageKey } from "@/lib/api/leadStages";
import { useClientSession } from "@/lib/api/session";
import type { Place } from "@/lib/places";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ChangeMark } from "./ChangeMark";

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

/** Each stage in a colour of its own, which says nothing about it: its name and its meaning do. */
const PLACE: Record<StageKey, Place> = {
  new: "sea",
  contacted: "evening",
  interested: "festival",
  hot: "rose",
  won: "green",
  lost: "sunrise",
};

/**
 * One stage on the line of them: its place in the order, the business's name for it and what puts a
 * person there, which never changes. Its form opens under the whole line, and on a phone under itself.
 */
export function StageStep({
  at,
  last,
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
  /** Its place in the order, from 1. */
  at: number;
  /** The line goes no further: the one after it is not the next step but the other end. */
  last: boolean;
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
  const change = useRef<HTMLButtonElement>(null);
  const value = useId();
  const meaning = stageMeaning(stage.key, booked);
  const close = () => {
    onClose();
    change.current?.focus();
  };
  const name = (
    <span id={value} className="min-w-0 [overflow-wrap:anywhere]">
      {stage.label}
    </span>
  );
  return (
    <>
      <li data-place={PLACE[stage.key]} className="relative flex min-w-0 gap-3.25 pb-4 @4xl:block @4xl:pb-0">
        {last ? null : (
          <span aria-hidden className="absolute top-8.5 bottom-0 left-3.75 w-0.5 bg-line @4xl:top-3.75 @4xl:right-0 @4xl:bottom-auto @4xl:left-9 @4xl:h-0.5 @4xl:w-auto" />
        )}
        <span
          aria-hidden
          className={`relative grid size-8 shrink-0 place-items-center rounded-full text-meta font-semibold tabular-nums ${open ? "bg-(--place) text-surface" : "bg-(--place-tint) text-(--place)"}`}
        >
          {at}
        </span>
        <div className="min-w-0 flex-1 @4xl:mt-2.5 @4xl:pr-2">
          {canWrite ? (
            <ChangeMark
              ref={change}
              name={meaning}
              open={open}
              saved={saved}
              describedBy={value}
              className="text-heading text-ink @max-4xl:w-full @max-4xl:justify-between touch:-my-2"
              onPress={() => {
                setSaved(false);
                onOpen();
              }}
            >
              {name}
            </ChangeMark>
          ) : (
            <span className="text-heading text-ink">{name}</span>
          )}
          <p className="text-meta text-ink-muted">{meaning}</p>
        </div>
      </li>
      {open ? (
        <li data-place={PLACE[stage.key]} className="mb-4 rounded-[1.125rem] bg-(--place-tint) p-4 @4xl:order-last @4xl:col-span-full @4xl:mt-4.5 @4xl:mb-0">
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
        </li>
      ) : null}
    </>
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
      <div className="flex flex-wrap items-end gap-x-6.5 gap-y-3">
        <label className="block min-w-0 flex-[1_1_14rem] sm:max-w-sm">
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
          <fieldset className="flex min-w-0 flex-[2_1_16rem] flex-wrap gap-2">
            <legend className="sr-only">{`Names for ${stage.label}`}</legend>
            {offered.map((one) => (
              <PressPill key={one} type="radio" name={`names-${stage.key}`} pressed={typed === one} onPress={() => setName(one)}>
                {one}
              </PressPill>
            ))}
          </fieldset>
        ) : null}
      </div>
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
