"use client";

import { Check, CircleCheck, Pencil, Plus, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { useToFirstWrong } from "@/components/businessProfile/fields";
import { CardName, LightTile, TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import {
  fieldMessage,
  toPatch,
  useReloadBusinessProfile,
  useSaveBusinessProfile,
  type ProfileEditing,
  type SectionCopy,
} from "@/lib/api/businessProfile";
import { useClientRealm } from "@/lib/api/session";
import type { Place } from "@/lib/places";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { DayOffLink } from "./DayOffLink";

/** What a topic's card says while it is shut. */
export interface AnswerSays {
  /** The saved answer, drawn; null where a card with none says what the topic is for. */
  saved: ReactNode;
  /** Nothing is answered. */
  empty: boolean;
  more: string | null;
  /** What is still to be done about it, in the server's words, else what the topic is for. */
  asks: string;
  chip: { tone: "warn" | "neutral"; words: string } | null;
  /** Answered, with nothing missing in it. */
  done: boolean;
}

/** What a card looks like, and the words that open it where nothing is answered. */
export interface AnswerLook {
  icon: LucideIcon;
  place: Place;
  add: string;
}

/**
 * One topic of the profile, saved on its own: its card shows the saved answer, and opened it stands
 * across the page with the form. Save is offered only when the topic differs from what is stored.
 * Shut, it keeps what was typed and says so.
 */
export function AnswerCard({
  step,
  look,
  edit,
  canWrite,
  readOnly,
  problem,
  says,
  open,
  onOpen,
  onLight = false,
  render,
}: {
  step: SectionCopy;
  /** Shared by every topic: each writes back only its own part, so typing done in another
   *  while this one saved is not replaced. */
  edit: ProfileEditing;
  canWrite: boolean;
  /** The reader is known to be one who cannot change it. */
  readOnly: boolean;
  problem: string | null;
  look: AnswerLook;
  says: AnswerSays;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** A white tile on the light, where the rest are tinted cards. */
  onLight?: boolean;
  render: (errorAt: (path: string) => string | undefined) => ReactNode;
}) {
  const { session } = useClientRealm();
  const save = useSaveBusinessProfile(session);
  const reload = useReloadBusinessProfile(session);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const dirty =
    JSON.stringify(toPatch(edit.draft, step.id)) !== JSON.stringify(toPatch(edit.saved, step.id));
  useUnsavedGuard(dirty);
  const fields = save.error instanceof ApiProblem ? save.error.fields : undefined;
  const form = useRef<HTMLFormElement>(null);
  useToFirstWrong(form, save.error);

  // The button that was pressed goes when the card opens or shuts; its other one takes the focus.
  const shutButton = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current !== open && document.activeElement === document.body) (open ? shutButton : openButton).current?.focus({ preventScroll: true });
    was.current = open;
  }, [open]);

  // Typing that is shut away unsaved is said before anything else about the topic.
  const chip = dirty ? ({ tone: "warn", words: "Not saved" } as const) : says.chip;
  const end = (
    <span className="flex shrink-0 items-center gap-2">
      {chip ? (
        <StatusPill tone={chip.tone} className={onLight ? "" : "bg-surface!"}>
          {chip.words}
        </StatusPill>
      ) : says.done ? (
        <CircleCheck role="img" aria-label="Done" className="size-5 text-brand" />
      ) : null}
      {open ? (
        <button ref={shutButton} type="button" className={`${TEXT_ACTION} mx-0 -mr-2`} onClick={() => onOpen(false)}>
          Close<span className="sr-only">: {step.short.toLowerCase()}</span>
        </button>
      ) : null}
    </span>
  );
  const answer = (
    <>
      <div className={onLight ? "" : "mt-3 text-body text-ink"}>
        {says.saved}
        {says.saved === null ? (
          <p className="text-ink-muted">{says.asks}</p>
        ) : chip?.words === "Needed" && !says.empty ? (
          <p className="mt-2 text-meta">{says.asks}</p>
        ) : null}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-4">
        <button ref={openButton} type="button" aria-expanded={false} className={`${TEXT_ACTION} mx-0 -ml-2`} onClick={() => onOpen(true)}>
          {readOnly ? (
            "See all of it"
          ) : says.empty ? (
            <>
              <Plus aria-hidden className="size-4" />
              {look.add}
            </>
          ) : (
            <>
              <Pencil aria-hidden className="size-4" />
              Change
            </>
          )}
          <span className="sr-only">: {step.short.toLowerCase()}</span>
        </button>
        {step.id === "hours" ? <DayOffLink /> : says.more ? <span className="text-meta text-ink-muted">{says.more}</span> : null}
      </div>
    </>
  );
  const body = open ? (
    <div className="mt-2 space-y-4">
      <p className="text-body text-ink-muted">{step.hint}</p>
      <form
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!dirty || problem) return;
          edit.prune(step.id);
          save.mutate(edit.patchFor(step.id), {
            // The stored answer comes back tidied (ids assigned, text trimmed); take this topic
            // from it so the form shows exactly what the agents now say.
            onSuccess: (profile) => edit.takeSaved(profile, step.id),
          });
        }}
        className="space-y-4"
      >
        <fieldset disabled={!canWrite || save.isPending} className="min-w-0">
          {render((path) => fieldMessage(fields, path))}
        </fieldset>
        {step.id === "hours" ? <DayOffLink /> : null}
        {/* The week says it on the day that is unfinished. */}
        {problem && step.id !== "hours" && (
          <p role="alert" className="text-meta font-semibold text-danger">
            {problem}
          </p>
        )}
        {/* Each answer that needs a change says so under its own box. */}
        {save.error && <ProblemNotice error={save.error} shownAtField={fields?.map((f) => f.field)} />}
        {isChangedElsewhere(save.error) && (
          <LoadTheLatest
            onLoad={async () => {
              edit.ontoLatest(await reload(), step.id);
              save.reset();
            }}
          />
        )}
        {/* Save comes with the first change; once saved, the words stay and the button goes. */}
        {canWrite && dirty ? (
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton
              type="submit"
              status={saveFeedback.status}
              disabled={Boolean(problem) && step.id !== "hours"}
              successLabel="Saved"
            >
              Save
            </ActionButton>
            {saveFeedback.status === "idle" ? <span className="text-meta text-ink-muted">Not saved yet.</span> : null}
          </div>
        ) : null}
        {save.isSuccess && !dirty ? (
          <p role="status" className="flex items-center gap-1.5 text-meta text-ink-muted">
            <Check aria-hidden className="h-4 w-4 text-brand-strong dark:text-brand-bright" />
            Saved. Your agents use this now.
          </p>
        ) : null}
      </form>
    </div>
  ) : (
    answer
  );
  const anchor = `answers-${step.id}`;
  return onLight ? (
    <LightTile id={anchor} className={open ? "lg:col-span-full" : ""}>
      <div className="flex items-center justify-between gap-3">
        <CardName icon={look.icon} place={look.place} heading="h2">
          {step.short}
        </CardName>
        {end}
      </div>
      {body}
    </LightTile>
  ) : (
    <div id={anchor} className={`grid min-w-0 scroll-mt-24 ${open ? "col-span-full" : ""}`}>
      <TintCard icon={look.icon} place={look.place} title={step.short} end={end}>
        {body}
      </TintCard>
    </div>
  );
}
