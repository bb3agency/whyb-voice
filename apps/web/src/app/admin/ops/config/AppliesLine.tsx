"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { OPS_CONFIG_QUERY_KEY, type ConfigField, type ConfigList } from "@/lib/api/opsConfig";

import { appliesCopy } from "./configControl";

/** A setting's own note longer than this goes behind the ⓘ, unless it names a step still to do. */
const SHORT_NOTE = 110;

/**
 * The server's note with other settings called by their names, not their keys in backticks; ""
 * when the setting's description has said already which settings it hangs on.
 */
function plainNote(field: ConfigField, note: string, labelOf: (key: string) => string | null): string {
  const named = [...note.matchAll(/`([a-z0-9_]+)`/g)].map(([, key]) => labelOf(key));
  if (named.length > 0 && named.every((label) => label !== null && field.description.includes(label))) return "";
  return note.replace(/`([a-z0-9_]+)`/g, (_, key: string) => {
    const label = labelOf(key);
    return label ? `"${label}"` : key;
  });
}

/**
 * When a change applies: one short line, with whatever is still to do in full. `full` prints the
 * setting's own note as well, for Details, where the reader came for all of it.
 */
export function AppliesLine({ field, full = false }: { field: ConfigField; full?: boolean }) {
  const applies = appliesCopy(field);
  // Only what is on this machine already: the names are a nicety, not worth a read of their own.
  const settings = useQueryClient().getQueryData<ConfigList>(OPS_CONFIG_QUERY_KEY)?.fields;
  const note = plainNote(
    field,
    applies.caveat,
    (key) => settings?.find((each) => each.key === key)?.label ?? null,
  );
  const live = applies.applies === "live";
  const owed = applies.tone === "warn";
  const shown = owed ? applies.sentence : full ? `${live ? "" : applies.help} ${note}`.trim() : live ? (note.length <= SHORT_NOTE ? note : "") : applies.help;
  const tucked = owed || full || !note || note === shown ? "" : note;
  return (
    <p className="flex items-start gap-2 text-meta text-ink-muted">
      {live ? (
        <CheckCircle2 aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
      ) : (
        <Clock aria-hidden className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${owed ? "text-warn" : ""}`} />
      )}
      <span className="min-w-0 max-w-prose break-words">
        <span className={`font-semibold ${owed ? "text-warn" : "text-ink"}`}>{applies.label}.</span> {shown}
        {tucked && (
          <InfoTip label="when this applies" align="end">
            {tucked}
          </InfoTip>
        )}
      </span>
    </p>
  );
}
