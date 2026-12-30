"use client";

import { FilterChip, ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import { AskUs } from "@/components/askUs/AskUs";
import { TEXT_ACTION } from "@/components/console/section";
import type { Session } from "@/lib/api/client";
import type { LeadFacets } from "@/lib/api/leads";
import { capturedValue } from "@/lib/leadLabels";
import { say, sayCount } from "@/lib/words/say";

/** A choice in the words the table and the person's page print it in. */
export const choiceWords = (value: string) => capturedValue({ type: "enum", value }) ?? value;

/**
 * The server's facets, and with them any value being filtered on that it no longer lists (nobody
 * holds it now, or the field was taken off the capture list): a filter in force stays on screen,
 * where it can be taken off.
 */
function withChosen(facets: LeadFacets["facets"], selected: Record<string, string[]>): LeadFacets["facets"] {
  const missing = (key: string, listed: readonly { value: string }[]) =>
    (selected[key] ?? [])
      .filter((value) => !listed.some((each) => each.value === value))
      .map((value) => ({ value, count: 0, declared: true }));
  const known = facets.map((facet) => ({ ...facet, values: [...facet.values, ...missing(facet.key, facet.values)] }));
  const gone = Object.keys(selected)
    .filter((key) => !facets.some((facet) => facet.key === key))
    .map((key) => ({ key, label: choiceWords(key), values: missing(key, []) }))
    .filter((facet) => facet.values.length > 0);
  return [...known, ...gone];
}

/**
 * The filter rail, built from the per-agent EXTRACTION SCHEMA (SURFACES §2).
 *
 * Never a hard-coded field list: a clinic's capture list and a builder's have nothing in
 * common, so the facets are whatever `POST /v1/leads/facets` says the enum fields are, and
 * a second vertical needs no code here.
 *
 * The researched shape, which this follows:
 *   - **A count on every value**, updated as other facets are applied, so "Over ₹50L (12)"
 *     tells a person what the click will give them before they make it.
 *   - **OR within a group, AND across groups.** Ticking two budgets widens; ticking a
 *     budget and a locality narrows. The server implements it; this only has to not lie
 *     about it, which is what the group's own hint sentence does.
 *   - **A zero is offered, not hidden.** A value with no rows renders greyed at 0 rather
 *     than disappearing, because a facet list that changes membership under you is a list
 *     you cannot learn.
 *
 * §52 discipline: loading is a skeleton, failure is the server's own refusal, and neither
 * is an empty panel — "you have no filters" and "we could not read your filters" are
 * different sentences and only one of them is ever true here.
 */
export function FacetPanel({
  session,
  facets,
  loading,
  updating = false,
  error,
  selected,
  onChange,
  onRetry,
}: {
  session: Session;
  facets: LeadFacets | undefined;
  loading: boolean;
  /** The counts are of the filters before; the new ones are on their way. */
  updating?: boolean;
  error: unknown;
  selected: Record<string, string[]>;
  onChange: (next: Record<string, string[]>) => void;
  onRetry: () => void;
}) {
  if (loading) {
    return <Skeleton rows={1} label={say("Loading the filters")} />;
  }
  if (error) {
    return <ProblemNotice what={say("Some filters did not load.")} error={error} onRetry={onRetry} />;
  }
  // An agent whose capture list has no enum fields has no facets, and that is a fact
  // rather than a failure — the panel simply is not there, and the status chips above it
  // still are.
  const shown = withChosen(facets?.facets ?? [], selected);
  if (!facets || !shown.length) return null;

  const toggle = (key: string, value: string) => {
    const current = selected[key] ?? [];
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    const merged = { ...selected };
    // A key with no values is DELETED rather than left as an empty array: the API refuses
    // `f=key:` and an empty selection is not a filter, it is the absence of one.
    if (next.length) merged[key] = next;
    else delete merged[key];
    onChange(merged);
  };

  const anySelected = Object.values(selected).some((v) => v.length);

  return (
    <div aria-busy={updating || undefined} className={`space-y-3 transition-opacity ${updating ? "opacity-50" : ""}`}>
      {anySelected && (
        <button
          type="button"
          onClick={() => onChange({})}
          className={TEXT_ACTION}
        >
          {say("Clear filters")}
        </button>
      )}

      {shown.map((facet) => (
        <fieldset key={facet.key} className="space-y-1.5">
          {/* A PERSISTENT VISIBLE LABEL for the group. `<legend>` rather than an
              aria-label, so it is readable by everyone and not only by axe. */}
          <legend className="text-meta text-ink-muted">
            {facet.label}
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {facet.values.map((value) => {
              const on = (selected[facet.key] ?? []).includes(value.value);
              return (
                <FilterChip
                  key={value.value}
                  active={on}
                  onClick={() => toggle(facet.key, value.value)}
                  // A value the data holds and the capture list no longer declares. Said out
                  // loud rather than hidden: it still filters, the agent just stopped asking.
                  label={value.declared ? choiceWords(value.value) : say("{choice} (no longer asked)", { choice: choiceWords(value.value) })}
                  // The count is the server's, over every OTHER filter, so it answers "what
                  // would this give me" before the press.
                  count={value.count}
                />
              );
            })}
          </div>
        </fieldset>
      ))}

      {facets.omitted_field_count > 0 && (
        <p className="text-meta text-ink-faint">
          {sayCount(facets.omitted_field_count, "{omittedFieldCount} more filter not shown.", "{omittedFieldCount} more filters not shown.", { omittedFieldCount: formatCount(facets.omitted_field_count) })}{" "}
          <AskUs session={session} kind="all_lead_filters">
            {say("Ask us for every one")}
          </AskUs>
        </p>
      )}
    </div>
  );
}
