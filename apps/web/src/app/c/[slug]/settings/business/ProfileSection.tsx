"use client";

import Link from "next/link";
import { Check, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { toFirstWrong } from "@/components/businessProfile/fields";
import { INLINE_LINK } from "@/components/contactUs";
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
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, type FoldTone } from "../../campaigns/FoldSection";
import { CALLING_HOURS_ANCHOR } from "../../lead-sources/callingHours";

/** What a topic's row says while it is folded. */
export interface AnswerSays {
  /** The stored answer in a few words. */
  value: ReactNode;
  chip?: { tone: "warn" | "neutral"; words: string } | null;
  /** Answered, with nothing missing in it. */
  done: boolean;
}

/** One topic of the profile, saved on its own. Save is offered only when this topic
 *  differs from what is stored. */
export function ProfileSection({
  step,
  look,
  edit,
  canWrite,
  problem,
  says,
  render,
}: {
  step: SectionCopy;
  /** Shared by every section: each writes back only its own part, so typing done in another
   *  while this one saved is not replaced. */
  edit: ProfileEditing;
  canWrite: boolean;
  problem: string | null;
  look: { tone: FoldTone; icon: LucideIcon };
  says: AnswerSays;
  render: (errorAt: (path: string) => string | undefined) => ReactNode;
}) {
  const { session, href } = useClientRealm();
  const save = useSaveBusinessProfile(session);
  const reload = useReloadBusinessProfile(session);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const dirty =
    JSON.stringify(toPatch(edit.draft, step.id)) !== JSON.stringify(toPatch(edit.saved, step.id));
  useUnsavedGuard(dirty);
  const fields = save.error instanceof ApiProblem ? save.error.fields : undefined;

  // Typing that is folded away unsaved is said before anything else about the topic.
  const chip = dirty ? ({ tone: "warn", words: "Not saved" } as const) : says.chip;
  return (
    <FoldSection
      id={`answers-${step.id}`}
      title={step.short}
      tone={look.tone}
      icon={look.icon}
      info={step.hint}
      done={says.done && !chip}
      value={
        <RowValue chip={chip?.words} tone={chip?.tone}>
          {says.value}
        </RowValue>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          if (!dirty || problem) return;
          edit.prune(step.id);
          save.mutate(edit.patchFor(step.id), {
            // The stored answer comes back tidied (ids assigned, text trimmed); take this topic
            // from it so the form shows exactly what the agents now say.
            onSuccess: (profile) => edit.takeSaved(profile, step.id),
            onError: () => toFirstWrong(form),
          });
        }}
        className="space-y-4"
      >
        <fieldset disabled={!canWrite || save.isPending} className="min-w-0">
          {render((path) => fieldMessage(fields, path))}
        </fieldset>
        {step.id === "hours" ? (
          <p className="text-meta text-ink-muted">
            Closed for a festival or a day off?{" "}
            <Link href={href(`/c/${session.orgSlug}/lead-sources#${CALLING_HOURS_ANCHOR}`)} className={INLINE_LINK}>
              Add the day
            </Link>{" "}
            and callers are told.
          </p>
        ) : null}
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
    </FoldSection>
  );
}
