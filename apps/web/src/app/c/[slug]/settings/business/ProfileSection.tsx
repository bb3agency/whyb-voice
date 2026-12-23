"use client";

import { Check } from "lucide-react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { toFirstWrong } from "@/components/businessProfile/fields";
import { Section } from "@/components/console/section";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import {
  draftFromProfile,
  fieldMessage,
  pruneDraft,
  takeSavedStep,
  toPatch,
  useSaveBusinessProfile,
  type ProfileDraft,
  type SectionCopy,
} from "@/lib/api/businessProfile";
import { useClientSession } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** One topic of the profile, saved on its own. Save is offered only when this topic
 *  differs from what is stored. */
export function ProfileSection({
  step,
  draft,
  saved,
  canWrite,
  onDraft,
  problem,
  mark,
  render,
}: {
  step: SectionCopy;
  draft: ProfileDraft;
  saved: ProfileDraft;
  canWrite: boolean;
  /** A state setter: the save writes back through an updater so typing done in another
   *  section while this one saved is not replaced by the draft as it was at submit. */
  onDraft: Dispatch<SetStateAction<ProfileDraft>>;
  problem: string | null;
  /** Whether this topic is answered, beside its name. */
  mark?: ReactNode;
  render: (errorAt: (path: string) => string | undefined) => ReactNode;
}) {
  const session = useClientSession();
  const save = useSaveBusinessProfile(session);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const dirty =
    JSON.stringify(toPatch(draft, step.id)) !== JSON.stringify(toPatch(saved, step.id));
  useUnsavedGuard(dirty);
  const fields = save.error instanceof ApiProblem ? save.error.fields : undefined;

  return (
    <Section panel title={step.short} info={step.hint} action={mark}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          if (!dirty || problem) return;
          // Blank rows are not sent, so they go here too: a refusal names a row by its number.
          onDraft((current) => takeSavedStep(current, pruneDraft(current), step.id));
          save.mutate(toPatch(draft, step.id), {
            // The stored answer comes back tidied (ids assigned, text trimmed); take this topic
            // from it so the form shows exactly what the agents now say.
            onSuccess: (profile) =>
              onDraft((current) => takeSavedStep(current, draftFromProfile(profile), step.id)),
            onError: () => toFirstWrong(form),
          });
        }}
        className="space-y-4"
      >
        <fieldset disabled={!canWrite || save.isPending} className="min-w-0">
          {render((path) => fieldMessage(fields, path))}
        </fieldset>
        {/* The week says it on the day that is unfinished. */}
        {problem && step.id !== "hours" && (
          <p role="alert" className="text-meta font-semibold text-danger">
            {problem}
          </p>
        )}
        {/* Each answer that needs a change says so under its own box. */}
        {save.error && <ProblemNotice error={save.error} shownAtField={fields?.map((f) => f.field)} />}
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
    </Section>
  );
}
