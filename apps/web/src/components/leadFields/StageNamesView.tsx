"use client";

/**
 * STAGE NAMES — the business's own words for each lead stage (`/v1/lead-stages`).
 *
 * The stages are the platform's (new … won, lost) because every count, filter and alert rule
 * reads them; what the owner and their staff READ is the business's. An app that calls its
 * users reads its goal stage as "App installed", a property business as "Site visit booked".
 * Names its own outcomes and campaign goals already use are offered with one tap; nothing is
 * renamed until the owner saves. Built like "Always captured" (`LeadDetailsView.CoreFields`):
 * read-only list, Rename, one form, one save.
 */

import { useState } from "react";
import { Milestone, Pencil } from "lucide-react";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FilterChip, ProblemNotice, SECONDARY_BUTTON, StageDot } from "@/components/ui";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import type { LeadStages, LeadStagesIn, StageKey, StageSuggestions } from "@/lib/api/leadStages";
import { fieldsOntoLatest } from "@/lib/ontoLatest";

import { LeadPart } from "./LeadPart";

/** `crm.lead_definition.STAGE_LABEL_MAX_CHARS`. */
export const STAGE_LABEL_MAX = 30;

/** What each stage means, the same for every business. */
const STAGE_MEANING: Readonly<Record<StageKey, string>> = {
  new: "Not reached yet",
  contacted: "Spoke, nothing more yet",
  interested: "Showed interest",
  hot: "A call reached your goal",
  won: "Your team closed it",
  lost: "Your team let it go",
};

/** The business's own names as the form holds them: a stage it never named is an empty box. */
const namesOf = (data: LeadStages): Record<string, string> =>
  Object.fromEntries(data.stages.map((s) => [s.key, s.named ? s.label : ""]));

export function StageNamesView({
  data,
  suggestions,
  canWrite,
  save,
  reload,
}: {
  data: LeadStages;
  suggestions: UseQueryResult<StageSuggestions>;
  canWrite: boolean;
  save: UseMutationResult<LeadStages, Error, LeadStagesIn>;
  /** Read the names again now. Rejects when it cannot. */
  reload: () => Promise<LeadStages>;
}) {
  const [names, setNames] = useState<Record<string, string> | null>(null);
  // The names this edit was opened on, which a save says it is changing.
  const [began, setBegan] = useState(data);
  const saving = useActionFeedback(save, { errorDisplay: "inline", successToast: "Names saved" });
  const editing = names !== null;
  useUnsavedGuard(editing && Object.entries(namesOf(began)).some(([key, name]) => (names?.[key] ?? "").trim() !== name));
  const offered = Object.fromEntries((suggestions.data?.suggestions ?? []).map((s) => [s.key, s.names]));
  const start = () => {
    save.reset();
    setBegan(data);
    setNames(namesOf(data));
  };
  const submit = () => {
    if (!names) return;
    // A name left as the platform's, or cleared, is sent blank: the platform's name again.
    const labels = Object.fromEntries(
      data.stages.map((s) => {
        const typed = (names[s.key] ?? "").trim();
        return [s.key, typed === s.default_label ? "" : typed];
      }),
    ) as Partial<Record<StageKey, string>>;
    save.mutate({ labels, expected_digest: began.digest }, { onSuccess: () => setNames(null) });
  };
  const loadLatest = async () => {
    const latest = await reload();
    setNames((typed) => typed && fieldsOntoLatest(namesOf(began), typed, namesOf(latest)));
    setBegan(latest);
    save.reset();
  };
  return (
    <LeadPart
      row
      id="stage-names"
      tone="people"
      icon={Milestone}
      value={data.stages.map((stage) => stage.label).join(", ")}
      title="Stage names"
      description="What your team reads for each stage."
      info="Only the name changes. Counts, filters and alerts stay the same."
      action={
        canWrite && !editing ? (
          <button type="button" className={TEXT_ACTION} onClick={start}>
            <Pencil aria-hidden className="h-3.5 w-3.5" />
            Rename stages
          </button>
        ) : undefined
      }
    >
      {editing ? (
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-8 gap-y-4">
            {data.stages.map((stage) => (
              <li key={stage.key} className="min-w-0">
                <label className="block">
                  <span className="block text-meta text-ink-muted">{STAGE_MEANING[stage.key]}</span>
                  <input
                    value={names[stage.key] ?? ""}
                    maxLength={STAGE_LABEL_MAX}
                    placeholder={stage.default_label}
                    onChange={(event) => setNames({ ...names, [stage.key]: event.target.value })}
                    className={FIELD}
                  />
                </label>
                {(offered[stage.key] ?? []).length > 0 && (
                  <div role="group" aria-label={`Names for ${stage.default_label}`} className="mt-2 flex flex-wrap gap-2">
                    {(offered[stage.key] ?? []).map((name) => (
                      <FilterChip
                        key={name}
                        label={name}
                        active={(names[stage.key] ?? "").trim() === name}
                        onClick={() => setNames({ ...names, [stage.key]: name })}
                      />
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="text-meta text-ink-muted">Leave one empty to use the usual name.</p>
          {save.error ? <ProblemNotice error={save.error} /> : null}
          {isChangedElsewhere(save.error) ? <LoadTheLatest onLoad={loadLatest} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton type="submit" status={saving.status} pendingLabel="Saving…">
              Save names
            </ActionButton>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setNames(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] gap-x-8 gap-y-3">
          {data.stages.map((stage) => (
            <li key={stage.key} className="flex min-w-0 items-start gap-2">
              <span className="mt-2 flex">
                <StageDot stage={stage.key} />
              </span>
              <span className="min-w-0">
                <span className="block text-body font-semibold text-ink">{stage.label}</span>
                <span className="block text-meta text-ink-muted">{STAGE_MEANING[stage.key]}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </LeadPart>
  );
}
