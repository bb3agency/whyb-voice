"use client";

import { useState, type ReactNode } from "react";
import { X } from "lucide-react";

import { DateRangePicker, type DateRange } from "@/components/arc/calendar";
import { SavedViewBar } from "@/components/console/savedViewBar";
import { Field } from "@/components/arc/field";
import { FIELD, FilterChip, SECONDARY_BUTTON, istDateStamp } from "@/components/ui";
import {
  useDeleteView,
  useSaveView,
  type CapturedFilter,
  type LeadFacets,
  type LeadListWithColumns,
  type SavedView,
  type SavedViewBody,
  type SavedViewFilters,
} from "@/lib/api/leads";
import { useClientRealm } from "@/lib/api/session";
import { DIRECTIONS, FOLLOW_UP, OUTCOMES } from "@/lib/callFilters";
import { describeViewDays, endsToday } from "@/lib/viewDays";
import { daysBetween } from "@/components/arc/ist-dates";
import { say } from "@/lib/words/say";
import { useOwnWords } from "@/lib/api/ownWords";

import { FacetPanel } from "./FacetPanel";

/**
 * EVERYTHING USED NOW AND THEN, behind the toolbar's "Filters" button (UX-DOCTRINE §3: low
 * consequence, touched rarely): the owner filter, the filters over calls and captured
 * answers, and saved views. The button says how many of them are narrowing the rows. The
 * stage chips stay outside it: they are the filter a client uses most.
 */
export function MoreFilters({
  myUserId,
  assignedToMe,
  onAssignedToMe,
  impersonating,
  facets,
  facetValues,
  onFacetValues,
  views,
  activeViewId,
  canSaveView,
  saveViewReason,
  onApplyView,
  viewFilters,
  columns,
  calls,
  order,
}: {
  /** The signed-in person's id; no id, no "Assigned to me". */
  myUserId: string | undefined;
  assignedToMe: boolean;
  onAssignedToMe: (on: boolean) => void;
  /** The server's answer; undefined until `/v1/me` has answered, and then no line shows. */
  impersonating: boolean | undefined;
  facets: {
    data: LeadFacets | undefined;
    isLoading: boolean;
    isPlaceholderData: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  facetValues: Record<string, string[]>;
  onFacetValues: (next: Record<string, string[]>) => void;
  views: { data: SavedView[] | undefined; error: unknown; refetch: () => unknown };
  activeViewId: string | undefined;
  canSaveView: boolean;
  saveViewReason: string | null;
  onApplyView: (view: SavedView | undefined) => void;
  /** The screen's filters as a view stores them (`useLeadsLens.viewFilters`). */
  viewFilters: (rolling: boolean) => SavedViewFilters;
  /** The chosen columns, or null for "whatever this agent has". */
  columns: string[] | null;
  /** When the lead came in and what its calls say (D-893); the same lens Pip acts on. */
  calls: LeadCallFilters;
  /** The order of the one-line rows; the table is ordered by its column names. */
  order?: ReactNode;
}) {
  const { session } = useClientRealm();
  const today = istDateStamp();
  const moving = [calls.created, calls.lastCall].filter(
    (range): range is DateRange => range !== null && endsToday(range, today),
  );
  return (
    <div role="group" aria-label={say("More filters")} className="space-y-5 border-t border-line py-4">
      {myUserId && (
        <div className="space-y-1">
          <div role="group" aria-label={say("Filter by owner")}>
            <FilterChip
              label={say("Assigned to me")}
              active={assignedToMe}
              onClick={() => onAssignedToMe(!assignedToMe)}
            />
          </div>
          {/* An operator is a real person with a real id, so the chip works; it simply
              cannot match, because leads are owned by the client's own team. */}
          {impersonating && (
            <p className="text-meta text-ink-muted">
              {"Operator view: nobody here is yours."}
            </p>
          )}
        </div>
      )}
      <CallFilters {...calls} />
      <FacetPanel
        session={session}
        facets={facets.data}
        loading={facets.isLoading}
        updating={facets.isPlaceholderData}
        error={facets.error}
        selected={facetValues}
        onChange={onFacetValues}
        onRetry={() => facets.refetch()}
      />
      {order ? (
        <div className="flex flex-wrap items-center gap-2 text-meta text-ink-muted">
          <span aria-hidden className="shrink-0">
            {say("Order")}
          </span>
          {order}
        </div>
      ) : null}
      <SavedViewBar<SavedView, SavedViewBody>
        views={views.data}
        error={views.error}
        onRetry={() => void views.refetch()}
        activeViewId={activeViewId}
        canWrite={canSaveView}
        writeReason={saveViewReason}
        onApply={onApplyView}
        bodyFor={(name, rolling) => ({ name, filters: viewFilters(rolling), columns })}
        session={session}
        useSave={useSaveView}
        useRemove={useDeleteView}
        allLabel={say("Everyone (no view)")}
        describe={(view) => describeLeadView(view.filters)}
        notice={staleNotice}
        rollingNote={
          moving.length
            ? say("saved as the last {join} days, so it stays up to date", { join: moving.map((range) => daysBetween(range.start, range.end)).join(" and ") })
            : null
        }
      />
    </div>
  );
}

/** What a view lost when the capture list moved under it. Already removed from what it
 *  applies; said out loud because a dropped filter WIDENS the set. */
function staleNotice(view: SavedView): string | null {
  const lost = [...view.stale_filter_keys, ...view.stale_column_keys];
  if (!lost.length) return null;
  return say("Skipping removed fields: {join}. Update “{name}” to drop them.", { join: lost.join(", "), name: view.name });
}

/** "came in the last 7 days, last call missed, not marked done" — the call half of a view. */
export function describeLeadView(filters: SavedViewFilters): string | null {
  const parts: string[] = [];
  if (filters.campaign_id) parts.push(say("One campaign").toLowerCase());
  if (filters.leads_only) parts.push(say("Interested").toLowerCase());
  if (filters.waiting) parts.push(say("needs you"));
  const created = describeViewDays(filters.created);
  if (created) parts.push(say("who came in {when}", { when: created }));
  const lastCall = describeViewDays(filters.last_call);
  if (lastCall) parts.push(say("last called {when}", { when: lastCall }));
  const outcome = OUTCOMES.find((o) => o.value === filters.last_outcome);
  if (outcome) parts.push(say("last call ended: {how}", { how: outcome.label.toLowerCase() }));
  const direction = DIRECTIONS.find((d) => d.value === filters.direction);
  if (direction) parts.push(say("{which} calls", { which: direction.label.toLowerCase() }));
  const followUp = FOLLOW_UP.find((f) => f.value === filters.follow_up);
  if (followUp) parts.push(followUp.label.toLowerCase());
  if (filters.callback_open === true) parts.push(say("a call-back waiting"));
  if (filters.callback_open === false) parts.push(say("no call-back waiting"));
  if (filters.test_calls === false) parts.push(say("no test calls"));
  for (const c of filters.captured ?? []) parts.push(`${c.key.replaceAll("_", " ")} ${c.op} “${c.value}”`);
  return parts.length ? parts.join(", ") : null;
}

/** "Budget contains “20 lakh”": one filter on what people told the agent. */
export function capturedWords(detail: string, { op, value }: { op: string; value: string }): string {
  return op === "equals" ? say("{detail} is “{value}”", { detail, value }) : say("{detail} contains “{value}”", { detail, value });
}

/** The details this account captures, from a lens list response, for "Detail contains". */
export function capturedFieldsOf(list: LeadListWithColumns | undefined): LeadCallFilters["capturedFields"] {
  return (list?.available_columns ?? [])
    .filter((c) => c.kind === "extraction")
    .map((c) => ({ key: c.key, label: c.label }));
}

export interface LeadCallFilters {
  created: DateRange | null;
  onCreated: (next: DateRange | null) => void;
  lastCall: DateRange | null;
  onLastCall: (next: DateRange | null) => void;
  lastOutcome: string | undefined;
  onLastOutcome: (next: string | undefined) => void;
  direction: "inbound" | "outbound" | undefined;
  onDirection: (next: "inbound" | "outbound" | undefined) => void;
  testCalls: boolean;
  onTestCalls: (next: boolean) => void;
  followUp: "done" | "not_done" | undefined;
  onFollowUp: (next: "done" | "not_done" | undefined) => void;
  callbackOpen: boolean | undefined;
  onCallbackOpen: (next: boolean | undefined) => void;
  captured: CapturedFilter[];
  onCaptured: (next: CapturedFilter[]) => void;
  /** The details this agent captures, for "Detail contains". */
  capturedFields: { key: string; label: string }[];
}

/**
 * WHEN THE LEAD CAME IN AND WHAT ITS CALLS SAY: the questions an owner asks of the list
 * ("everyone from last week whose last call was missed and nobody has rung back"). Each
 * is a server filter on the one lead lens (`crm/lens.py`), so a bulk action or a plan
 * launched from here acts on exactly these rows.
 */
function CallFilters({
  created,
  onCreated,
  lastCall,
  onLastCall,
  lastOutcome,
  onLastOutcome,
  direction,
  onDirection,
  testCalls,
  onTestCalls,
  followUp,
  onFollowUp,
  callbackOpen,
  onCallbackOpen,
  captured,
  onCaptured,
  capturedFields,
}: LeadCallFilters) {
  const own = useOwnWords();
  const today = istDateStamp();
  return (
    <div className="space-y-3">
      <div role="group" aria-label={say("Filter by when and by calls")} className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
        <DateRangePicker
          label={say("Came in")}
          value={created}
          onChange={onCreated}
          max={today}
          placeholder={say("Any time")}
          clearLabel={say("Show {people} from any time", { people: own.people })}
          className="min-w-0"
        />
        <DateRangePicker
          label={say("Last called")}
          value={lastCall}
          onChange={onLastCall}
          max={today}
          placeholder={say("Any time")}
          clearLabel={say("Show {people} called at any time", { people: own.people })}
          className="min-w-0"
        />
        <Choice
          label={say("Last call ended")}
          value={lastOutcome}
          options={OUTCOMES}
          onChange={(next) => onLastOutcome(next)}
        />
        <Choice
          label={say("Which way")}
          value={direction}
          options={DIRECTIONS}
          onChange={(next) => onDirection(DIRECTIONS.find((d) => d.value === next)?.value)}
        />
        <Choice
          label={say("Marked done")}
          value={followUp}
          options={FOLLOW_UP}
          onChange={(next) => onFollowUp(FOLLOW_UP.find((f) => f.value === next)?.value)}
        />
        <Field label={say("Call-back")}>
          {(control) => (
            <select
              {...control}
              value={callbackOpen === undefined ? "" : String(callbackOpen)}
              onChange={(e) => onCallbackOpen(e.target.value === "" ? undefined : e.target.value === "true")}
              className={FIELD}
            >
              <option value="">{say("Any")}</option>
              <option value="true">{say("Waiting")}</option>
              <option value="false">{say("None waiting")}</option>
            </select>
          )}
        </Field>
        <Field label={say("Test calls")}>
          {(control) => (
            <select
              {...control}
              value={testCalls ? "include" : "leave_out"}
              onChange={(e) => onTestCalls(e.target.value === "include")}
              className={FIELD}
            >
              <option value="include">{say("Include")}</option>
              <option value="leave_out">{say("Leave out")}</option>
            </select>
          )}
        </Field>
      </div>
      <CapturedFilters captured={captured} onCaptured={onCaptured} fields={capturedFields} />
    </div>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  options: readonly { value: string; label: string }[];
  onChange: (next: string | undefined) => void;
}) {
  return (
    <Field label={label}>
      {(control) => (
        <select
          {...control}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
          className={FIELD}
        >
          <option value="">{say("Any")}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** The API's cap on captured-detail filters per lens (`LeadLensIn.captured`). */
const MAX_CAPTURED = 5;

/**
 * "WHAT THEY SAID CONTAINS …": a captured detail matched as text, on the server, with the
 * value bound as a parameter. Each one is a chip that removes it; up to five.
 */
function CapturedFilters({
  captured,
  onCaptured,
  fields,
}: {
  captured: CapturedFilter[];
  onCaptured: (next: CapturedFilter[]) => void;
  fields: { key: string; label: string }[];
}) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const labelOf = (k: string) => fields.find((f) => f.key === k)?.label ?? k.replaceAll("_", " ");
  const chosenKey = key || fields[0]?.key || "";
  const full = captured.length >= MAX_CAPTURED;

  if (!fields.length && !captured.length) return null;
  return (
    <div className="space-y-2">
      {captured.length > 0 && (
        <ul aria-label={say("Detail filters")} className="flex flex-wrap gap-2">
          {captured.map((c, index) => (
            <li key={`${c.key}-${index}`}>
              <button
                type="button"
                onClick={() => onCaptured(captured.filter((_, i) => i !== index))}
                aria-label={say("Remove filter: {key} contains {value}", { key: labelOf(c.key), value: c.value })}
                className="press inline-flex max-w-full items-center gap-1.5 rounded-full border border-ink bg-ink/[0.06] px-3 py-1.5 text-xs font-emphasis text-ink touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              >
                <span className="min-w-0 text-left [overflow-wrap:anywhere]">
                  {capturedWords(labelOf(c.key), c)}
                </span>
                <X aria-hidden className="h-3 w-3 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {fields.length > 0 && !full && (
        <form
          noValidate
          className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            const text = value.trim();
            if (!text || !chosenKey) return;
            onCaptured([...captured, { key: chosenKey, op: "contains", value: text.slice(0, 200) }]);
            setValue("");
          }}
        >
          {/* Two columns: a business's own words were cut under the arrow. */}
          <Field label={say("Detail")} className="col-span-2">
            {(control) => (
                <select {...control} value={chosenKey} onChange={(e) => setKey(e.target.value)} className={FIELD}>
                  {fields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
            )}
          </Field>
          <Field label={say("Contains")}>
            {(control) => (
                <input
                  {...control}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  maxLength={200}
                  autoComplete="off"
                  className={FIELD}
                />
            )}
          </Field>
          <button type="submit" disabled={!value.trim()} className={`${SECONDARY_BUTTON} justify-self-start`}>
            {say("Add filter")}
          </button>
        </form>
      )}
    </div>
  );
}
