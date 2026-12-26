"use client";

import { useState, type ReactNode } from "react";

import { type FeedbackStatus } from "@/components/arc/feedback";
import { InfoTip } from "@/components/console/infoTip";
import { SaveBar } from "@/components/console/saveBar";
import { ModelPicker, type ModelChoice } from "@/components/llmModelPicker";
import { RestrictionNote } from "@/components/ui";
import {
  tierOption,
  tierUnavailableReason,
  type ClientLlmDefaults,
  type LlmTier,
} from "@/lib/api/llmModels";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/**
 * THE MODEL TIER SETTING, for one agent or for the whole account (D-680): the client's one
 * way to choose Standard, Plus or Pro. The agent's Model section and Settings → Models are
 * the same component in two modes, so they cannot drift apart again.
 *
 * It is laid out like the Voice section: a summary row saying what runs now and where that
 * comes from, the options as cards, and a save bar that appears only once the choice differs
 * from what is saved. Following the level above is the first card ("Organisation default" on
 * an agent, "WHYB Voice's default" on the account) and sends `null`; a tier card pins that tier.
 *
 * Every figure is the server's (`client_surcharge_inr_per_minute`, hard rule 7). A tier, never
 * a model or the company behind it (D-679).
 */
export type ModelTierMode = "agent" | "organisation";

const COPY: Record<
  ModelTierMode,
  {
    legend: string;
    follow: string;
    follows: (label: string) => string;
    save: string;
    note: string;
  }
> = {
  agent: {
    legend: "Choose how well it thinks",
    follow: "Same as my business",
    follows: (label) => `${label} now. Changes when your business setting does.`,
    save: "Save choice",
    note: "Applies from this agent's next call.",
  },
  organisation: {
    legend: "Model for all your agents",
    follow: "WHYB Voice's default",
    follows: (label) =>
      `Follows our default when it changes. ${label} today.`,
    save: "Save model",
    note: "Applies from the next call.",
  },
};

/** The default's tier, running now, that the catalogue does not offer as a choice of its own. */
export const IN_USE_THROUGH_DEFAULT = "In use through the default; not offered on its own.";

type ModelTierSettingProps = {
  mode: ModelTierMode;
  /** Scopes the radio group. */
  name: string;
  catalogue: ClientLlmDefaults;
  /** The tier stored at THIS level, or `null` when it follows the level above. */
  saved: LlmTier | null;
  /** The server's word for the tier running now, said over one agent's list. */
  inForceLabel?: string;
  /** Where that tier comes from, as one line under it. */
  source?: ReactNode;
  /** The tier following the level above resolves to today. */
  followLabel: string;
  /** What following the level above adds per minute, as the server sent it. */
  followSurcharge: string | null;
  /** What the tier in force adds per minute; every row is compared with it. */
  baselineSurcharge: string | null;
  write: { allowed: boolean; reason: string | null };
  /** The caller's `useActionFeedback` status, drawn on the save bar. */
  status: FeedbackStatus;
  error: unknown;
  onSave: (tier: LlmTier | null, done: () => void) => void;
  /** A notice about what runs now, under the summary. */
  notice?: ReactNode;
};

export function ModelTierSetting(props: ModelTierSettingProps) {
  // On a voice platform that runs its own models the model is included in the per-minute
  // price and chosen by WHYB Voice (D-750): no picker that would change nothing.
  if (props.catalogue.tier_choosable === false) {
    return <IncludedModel note={props.catalogue.tier_note} />;
  }
  return <TierChoice {...props} />;
}

function TierChoice({
  mode,
  name,
  catalogue,
  saved,
  inForceLabel,
  source,
  followLabel,
  followSurcharge,
  baselineSurcharge,
  write,
  status,
  error,
  onSave,
  notice,
}: ModelTierSettingProps) {
  const saving = status === "pending";
  const copy = COPY[mode];
  // Wrapped, because `null` is a real choice here ("follow"), not "nothing picked yet".
  const [picked, setPicked] = useState<{ tier: LlmTier | null } | null>(null);
  const selected = picked ? picked.tier : saved;
  const changed = selected !== saved;
  useUnsavedGuard(changed);

  const choices: ModelChoice[] = [
    {
      value: null,
      label: copy.follow,
      detail: copy.follows(followLabel),
      surcharge: followSurcharge,
      baseline: saved === null,
    },
    ...catalogue.available.map<ModelChoice>((option) => ({
      value: option.tier,
      label: option.label,
      detail:
        saved === null && mode === "organisation" && option.tier === catalogue.effective_tier
          ? `The same today, and it stays when our default changes. ${option.description}`
          : option.description,
      surcharge: option.client_surcharge_inr_per_minute,
      baseline: saved !== null && option.tier === saved,
      // The tier the default runs today is running, whatever the catalogue says about
      // picking it on its own; "not switched on" beside "running now" was two states (A-24).
      unavailable:
        tierUnavailableReason(option) === null
          ? null
          : saved === null && option.tier === catalogue.effective_tier
            ? IN_USE_THROUGH_DEFAULT
            : tierUnavailableReason(option),
    })),
  ];

  return (
    <div className="space-y-6">
      {/* The account's page has only this list, whose own mark says which one is in use. */}
      {mode === "agent" ? (
        <div className="space-y-0.5">
          <p className="text-body text-ink">
            Now: <span className="font-semibold">{inForceLabel}</span>
          </p>
          <p className="text-meta text-ink-muted">{source}</p>
        </div>
      ) : null}
      {notice}

        <form
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (changed) onSave(selected, () => setPicked(null));
          }}
        >
          {/* An agent's page says who may change it once, under its name. */}
          {mode === "organisation" && <RestrictionNote reason={write.reason} />}
          <ModelPicker
            name={name}
            legend={copy.legend}
            grid={mode === "organisation"}
            hint="Each figure is added to every charged minute."
            choices={choices}
            value={selected}
            baselineSurcharge={baselineSurcharge}
            disabled={!write.allowed || saving}
            // Narrowed through the server's own rows: anything else is the follow row.
            onChange={(next) =>
              setPicked({
                tier: tierOption(catalogue.available, next)?.tier ?? null,
              })
            }
          />
          {(changed || saving) && (
            <SaveBar
              label={copy.save}
              status={status}
              disabled={!write.allowed}
              title={write.reason ?? undefined}
              error={error}
              onCancel={() => setPicked(null)}
              note={saving ? copy.note : `Not saved yet. ${copy.note}`}
            />
          )}
        </form>
    </div>
  );
}

/** The one quiet line shown where there is no model to choose. No vendor or model name (D-679). */
function IncludedModel({ note }: { note: string | null | undefined }) {
  return (
    <div className="flex items-center gap-1 text-body text-ink-muted">
      <p>
        {note ?? "The language model is included in your per-minute price."}
      </p>
      <InfoTip label="the language model">
        <p>
          WHYB Voice picks it, and it is part of each minute&apos;s price. Nothing to
          choose, nothing extra to pay.
        </p>
      </InfoTip>
    </div>
  );
}
