"use client";

import { ConfigForm } from "@/app/admin/ops/config/ConfigForm";
import { etagOf } from "@/app/admin/ops/config/configField";
import { Skeleton } from "@/components/ui";
import { useOpsConfig, type ConfigValue } from "@/lib/api/opsConfig";

import { ReadFailure } from "@/components/admin/readFailure";

/** Longer than a saved setting takes to reach every process. */
export const SETTLES_IN_MS = 20_000;

/** One setting's own form on another page: its reason, confirmation and record with it. */
export function SettingForm({
  settingKey,
  start,
  onDone,
  onSaved,
}: {
  settingKey: string;
  /** The value to open with; nothing is saved until Save. */
  start?: ConfigValue;
  onDone: () => void;
  onSaved: () => void;
}) {
  const config = useOpsConfig();
  // A later read that fails leaves the form: every save is refused if the value has moved.
  if (config.error != null && !config.data) {
    return (
      <ReadFailure error={config.error} what="The setting could not be read" onRetry={() => void config.refetch()} />
    );
  }
  if (!config.data) return <Skeleton rows={3} label="Reading the setting" />;
  const field = config.data.fields.find((each) => each.key === settingKey);
  const basis = field ? etagOf(field) : null;
  if (!field || basis === null) {
    return <p className="text-body text-ink-muted">Reload this page to change this.</p>;
  }
  return <ConfigForm field={field} basis={basis} start={start} onDone={onDone} onWritten={onSaved} />;
}
