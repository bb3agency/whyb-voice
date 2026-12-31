"use client";

import { CheckCircle2 } from "lucide-react";
import { useId, useState } from "react";

import { DRAWER_FIELDS, DRAWER_FORM, FormFoot } from "@/app/admin/ops/FormFoot";
import { ReasonField, reasonMissing } from "@/app/admin/ops/config/ReasonField";
import { lockedReason, reasonsFor, settingState } from "@/app/admin/ops/config/configControl";
import { etagOf } from "@/app/admin/ops/config/configField";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD, FIELD_HINT, FIELD_LABEL, NoticeBox, SECONDARY_BUTTON } from "@/components/ui";
import type { StartingValue } from "@/lib/api/clientFeatures";
import { isLostUpdate, useSetConfigs, type ConfigField, type ConfigValue } from "@/lib/api/opsConfig";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** What was picked, and the token of the value it was picked over (`If-Match`). */
type Picked = Record<string, { value: ConfigValue; etag: string }>;

/**
 * WHAT A CLIENT STARTS WITH, for one feature: its settings together, saved by one press with one
 * reason. Each is a write of its own on the server, over the value it was picked against: where
 * somebody else changed one meanwhile, nothing is saved until theirs has been looked at.
 */
export function StartingValues({
  starting,
  fields,
  access,
  onDone,
}: {
  starting: readonly StartingValue[];
  fields: ReadonlyMap<string, ConfigField>;
  access: { allowed: boolean; reason: string | null };
  onDone: () => void;
}) {
  const save = useSetConfigs();
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [picked, setPicked] = useState<Picked>({});
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const rows = starting.flatMap((start) => {
    const field = fields.get(start.key);
    return field ? [{ start, field }] : [];
  });
  const valueOf = (key: string): ConfigValue => picked[key]?.value ?? fields.get(key)?.value ?? null;
  /** Shown while what it hangs on is chosen, and what that hangs on is shown itself. */
  const shows = (start: StartingValue): boolean => {
    const on = start.only_with;
    if (!on) return true;
    const above = starting.find((each) => each.key === on.key);
    return on.values.some((value) => value === valueOf(on.key)) && (above === undefined || shows(above));
  };
  const shown = rows.filter(({ start }) => shows(start));
  // Only what stands on the screen is saved: a pick under a choice since taken back is no change.
  const changes = shown.filter(({ field }) => picked[field.key] !== undefined);
  const moved = changes.filter(({ field }) => picked[field.key].etag !== etagOf(field));
  const dirty = changes.length > 0;
  useUnsavedGuard(dirty);

  const drop = (keys: readonly string[]) =>
    setPicked((was) => Object.fromEntries(Object.entries(was).filter(([key]) => !keys.includes(key))));
  const pick = (field: ConfigField, value: ConfigValue) => {
    if (value === field.value) drop([field.key]);
    else setPicked((was) => ({ ...was, [field.key]: { value, etag: was[field.key]?.etag ?? etagOf(field) ?? "" } }));
  };
  const why = reasonMissing(reason);
  const ready = access.allowed && dirty && moved.length === 0 && why === null;
  const submit = () => {
    setTried(true);
    if (!ready || save.isPending) return;
    save.mutate(
      {
        settings: changes.map(({ field }) => ({
          key: field.key,
          value: picked[field.key].value,
          ifMatch: picked[field.key].etag,
          reason: reason.trim(),
        })),
        // Saved already, whatever becomes of the ones after it.
        onSaved: (key) => drop([key]),
      },
      { onSuccess: onDone },
    );
  };
  const lost = isLostUpdate(save.error);
  const missing = !access.allowed ? access.reason : !dirty ? "Nothing to save yet." : why ? "Add a reason to save." : null;

  return (
    <form
      className={DRAWER_FORM}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className={DRAWER_FIELDS}>
        {moved.length > 0 || lost ? (
          <NoticeBox tone="stop" role="alert" title="Someone changed these first">
            <p>
              {moved.length > 0
                ? `${moved.map(({ start }) => start.label).join(", ")}: nothing you picked there was saved.`
                : "What you picked was not saved."}
            </p>
            {moved.length > 0 ? (
              <button type="button" className={`${SECONDARY_BUTTON} mt-3`} onClick={() => drop(moved.map(({ field }) => field.key))}>
                Show theirs
              </button>
            ) : null}
          </NoticeBox>
        ) : null}
        <div className="@container">
        <div className="grid grid-cols-1 gap-x-3 gap-y-4 @sm:grid-cols-2">
          {shown.map(({ start, field }, at) => (
            <Choice
              key={start.key}
              start={start}
              field={field}
              // Half the width beside the one it goes with, or before it.
              half={start.beside || shown[at + 1]?.start.beside === true}
              value={valueOf(start.key)}
              disabled={!access.allowed || !field.editable || save.isPending}
              onPick={(value) => pick(field, value)}
            />
          ))}
        </div>
        </div>
        {dirty && rows[0] ? (
          <ReasonField presets={reasonsFor(rows[0].field)} reason={reason} onReason={setReason} invalid={tried && why !== null} />
        ) : null}
      </div>
      <FormFoot problem={save.error && !lost ? <WriteFailure error={save.error} actionLabel="Save" /> : null} note={missing} onCancel={onDone}>
        <ActionButton type="submit" disabled={!ready} status={feedback.status} pendingLabel="Saving…" successLabel="Saved">
          <CheckCircle2 aria-hidden className="h-4 w-4" />
          Save
        </ActionButton>
      </FormFoot>
    </form>
  );
}

function Choice({
  start,
  field,
  half,
  value,
  disabled,
  onPick,
}: {
  start: StartingValue;
  field: ConfigField;
  half: boolean;
  value: ConfigValue;
  disabled: boolean;
  onPick: (value: ConfigValue) => void;
}) {
  const id = useId();
  const usual = start.options.find((option) => option.value === field.default)?.label;
  const state = !field.editable
    ? lockedReason(field)
    : field.source === "db"
      ? `${settingState(field).label}.${usual && value !== field.default ? ` Usually ${usual}.` : ""}`
      : null;
  return (
    <div className={`min-w-0 ${half ? "" : "@sm:col-span-2"}`}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {start.label}
      </label>
      <select
        id={id}
        className={`${FIELD} mt-1`}
        value={String(value)}
        disabled={disabled}
        aria-describedby={state ? `${id}-state` : undefined}
        onChange={(event) => {
          const chosen = start.options.find((option) => String(option.value) === event.target.value);
          if (chosen) onPick(chosen.value);
        }}
      >
        {start.options.map((option) => (
          <option key={String(option.value)} value={String(option.value)}>
            {option.label}
          </option>
        ))}
      </select>
      {state ? (
        <span id={`${id}-state`} className={FIELD_HINT}>
          {state}
        </span>
      ) : null}
    </div>
  );
}
