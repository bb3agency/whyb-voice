"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";

import { DatePicker } from "@/components/arc/calendar";
import { MoneyInput } from "@/components/arc/money-input";
import { SearchField } from "@/components/arc/search-field";
import { ActionButton } from "@/components/arc/feedback";
import { ChoiceCard } from "@/components/console/choiceCards";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  Skeleton,
  formatCount,
  formatPhone,
} from "@/components/ui";
import { useTenantNames, useTenants } from "@/lib/api/admin";
import { providerLabel } from "@/lib/providerLabels";
import type { ConfigField } from "@/lib/api/opsConfig";
import { useTrialNumber } from "@/lib/api/opsTrialNumber";
import { DefaultVoicePicker } from "./DefaultVoicePicker";

import {
  boundText,
  controlKind,
  displayValue,
  draftOf,
  hourText,
  hoursOf,
  isCalendarDay,
  isPercentFigure,
  isTypedList,
  listOf,
  moneyUnit,
  optionFor,
  optionText,
  takesDecimals,
  valueOf,
  type ControlKind,
} from "./configControl";
import { exampleFor } from "./settingExamples";

/**
 * The input for ONE setting, chosen by the control the server derived for it: a switch is
 * On/Off, a short closed choice is side by side, a long one is a list, a number carries its
 * unit and range, and a value that names something that exists — a rented number, our
 * workspace, a client — is PICKED from a live read of that thing, never typed. When that
 * read fails the picker says so with a Retry; it never falls back to a text box, because a
 * typed number is exactly the value that must not be trusted.
 *
 * Built from the kit: `SegmentedControl` (interior), the choice card (`console/choiceCard`),
 * the `FIELD*` classes, `ProblemNotice`, `Skeleton` and `NoticeBox`.
 */
export interface ConfigInputProps {
  field: ConfigField;
  draft: string;
  onChange: (draft: string) => void;
  /** The id the text-like input carries, so the form's label and error can name it. */
  inputId: string;
  /** The ids of the hint and the error under the input. */
  describedBy: string | undefined;
  invalid: boolean;
  /** The refusal to draw, for an input that draws its own (see `drawsOwnError`). */
  error?: string | null;
  disabled?: boolean;
}

/** Whether `ConfigInput` draws the field's error itself (the kit's money and date fields do). */
export function drawsOwnError(field: ConfigField): boolean {
  const kind = controlKind(field);
  return (kind === "money_inr" && !isPercentFigure(field)) || kind === "date";
}

export function ConfigInput(props: ConfigInputProps) {
  const kind = controlKind(props.field);
  switch (kind) {
    case "switch":
      return <SwitchInput {...props} />;
    case "segmented":
    case "select":
      return <ChoiceInput {...props} kind={kind} />;
    case "hour":
      return <HourInput {...props} />;
    case "multi_select":
      return <MultiChoiceInput {...props} />;
    case "entity_picker":
      return <EntityPicker {...props} />;
    default:
      return <TypedInput {...props} kind={kind} />;
  }
}

// --- choices ---------------------------------------------------------------------------

function SwitchInput({ field, draft, onChange }: ConfigInputProps) {
  return (
    <div>
      <p className={FIELD_LABEL}>New value</p>
      <SegmentedControl
        className="mt-1"
        label={field.label}
        value={draft}
        onValueChange={onChange}
        options={[
          { value: "true", label: "On" },
          { value: "false", label: "Off" },
        ]}
      />
    </div>
  );
}

interface Card {
  value: string;
  title: ReactNode;
  detail?: ReactNode;
}

/** A choice whose options deserve a line each: the kit's cards, one of them or any number. */
function Cards({
  legend,
  cards,
  selected,
  onToggle,
  multiple = false,
}: {
  legend: string;
  cards: Card[];
  selected: (value: string) => boolean;
  onToggle: (value: string) => void;
  multiple?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className={FIELD_LABEL}>{legend}</legend>
      <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {cards.map((card) => (
          <ChoiceCard
            key={card.value || "unset"}
            type={multiple ? "checkbox" : "radio"}
            name={name}
            value={card.value}
            checked={selected(card.value)}
            onChange={() => onToggle(card.value)}
            label={<span className="[overflow-wrap:anywhere]">{card.title}</span>}
            hint={card.detail ? <span className="[overflow-wrap:anywhere]">{card.detail}</span> : undefined}
          />
        ))}
      </div>
    </fieldset>
  );
}

function ChoiceInput({
  field,
  draft,
  onChange,
  inputId,
  describedBy,
  invalid,
  kind,
}: ConfigInputProps & { kind: "segmented" | "select" }) {
  const unset = field.nullable ? [{ value: "", title: "Not set" }] : [];
  // The value in force is always a choice, even if a deployment ever serves one outside
  // its options, so the control never shows a value other than the one running.
  const current = draftOf(field, field.value);
  const stray =
    current !== "" && !optionFor(field, current)
      ? [{ value: current, title: `${current} (in force now)` }]
      : [];

  if (kind === "segmented") {
    const words = [...stray, ...unset].reduce((sum, each) => sum + each.title.length, 0) +
      field.options.reduce((sum, option) => sum + option.label.length, 0);
    const hinted = field.options.some((option) => option.hint);
    if (!hinted) {
      return (
        <div>
          <p className={FIELD_LABEL}>New value</p>
          <SegmentedControl
            className="mt-1"
            label={field.label}
            // Equal cells of one track cut the longest name at 375, so long names stand apart.
            labels={words > 24}
            value={draft}
            onValueChange={onChange}
            options={[
              ...stray.map((s) => ({ value: s.value, label: s.title })),
              ...unset.map((u) => ({ value: u.value, label: u.title })),
              ...field.options.map((option) => ({ value: option.value, label: option.label })),
            ]}
          />
        </div>
      );
    }
    return (
      <Cards
        legend="New value"
        selected={(value) => value === draft}
        onToggle={onChange}
        cards={[
          ...stray,
          ...field.options.map((option) => ({
            value: option.value,
            title: option.label,
            detail: option.hint,
          })),
          ...unset,
        ]}
      />
    );
  }

  const chosen = optionFor(field, draft);
  const offered = field.options.filter((option) => !option.unavailable_reason);
  const withheld = field.options.filter((option) => option.unavailable_reason);
  const under = [chosen?.provider ? `By ${providerLabel(chosen.provider)}.` : null, chosen?.hint]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <label htmlFor={inputId} className={FIELD_LABEL}>
        New value
      </label>
      <select
        id={inputId}
        value={draft}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`${FIELD} mt-1`}
      >
        {[...stray, ...unset].map((choice) => (
          <option key={choice.value || "unset"} value={choice.value}>
            {choice.title}
          </option>
        ))}
        {offered.map((option) => (
          <option key={option.value} value={option.value}>
            {optionText(field, option)}
          </option>
        ))}
        {withheld.length > 0 && (
          <optgroup label="Not available to clients yet">
            {withheld.map((option) => (
              <option key={option.value} value={option.value}>
                {optionText(field, option)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {under && <span className={FIELD_HINT}>{under}</span>}
    </div>
  );
}

/** An hour is chosen by its clock name, so nobody has to count past noon. */
function HourInput({ field, draft, onChange, inputId, describedBy, invalid }: ConfigInputProps) {
  return (
    <div>
      <label htmlFor={inputId} className={FIELD_LABEL}>
        New value
      </label>
      <select
        id={inputId}
        value={draft}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`${FIELD} mt-1`}
      >
        {field.nullable && <option value="">Not set</option>}
        {hoursOf(field).map((hour) => (
          <option key={hour} value={String(hour)}>
            {hourText(hour)}
          </option>
        ))}
      </select>
      <span className={FIELD_HINT}>India time.</span>
    </div>
  );
}

function MultiChoiceInput({ field, draft, onChange }: ConfigInputProps) {
  const values = listOf(draft);
  // One saved before its choice was taken away: listed, or nothing here could take it out.
  const strays = listOf(draftOf(field, field.value)).filter((value) => !optionFor(field, value));
  const toggle = (value: string) =>
    onChange(
      (values.includes(value) ? values.filter((v) => v !== value) : [...values, value]).join(","),
    );
  return (
    <div className="space-y-1">
      <Cards
        legend="Choose any"
        multiple
        selected={(value) => values.includes(value)}
        onToggle={toggle}
        cards={[
          ...strays.map((value) => ({ value, title: value, detail: "No longer a choice. Untick it to take it out." })),
          ...field.options.map((option) => ({
            value: option.value,
            title: option.label,
            detail: option.hint,
          })),
        ]}
      />
      <span className={FIELD_HINT}>
        {values.length === 0 ? "None chosen." : `${formatCount(values.length)} chosen.`}
      </span>
    </div>
  );
}

// --- typed values ------------------------------------------------------------------------

function rangeText(field: ConfigField): string | null {
  const { minimum, maximum, minimum_exclusive: exclusive, help } = field.control;
  // Most settings are served with their range written out ("15 to 60."), and once is enough.
  if (/\d.*\bto\b.*\d/.test(help ?? "")) return null;
  if (controlKind(field) === "percent") return "From 0 to 100%.";
  if (minimum !== null && maximum !== null) {
    const high = boundText(field, maximum);
    if (exclusive) return `More than ${boundText(field, minimum)}, up to ${high}.`;
    // The unit is said once, at the end, unless it is a sign that belongs on both figures.
    const low = /^[₹$]|%$/.test(high) ? boundText(field, minimum) : formatCount(Number(minimum));
    return `Between ${low} and ${high}.`;
  }
  if (minimum !== null) {
    return `${exclusive ? "More than" : "At least"} ${boundText(field, minimum)}.`;
  }
  return maximum === null ? null : `At most ${boundText(field, maximum)}.`;
}

/** "That is 3 minutes." under 180 seconds; nothing when it would only repeat the figure typed. */
function countEcho(field: ConfigField, draft: string): string | null {
  const kind = controlKind(field);
  if ((kind !== "duration" && kind !== "number") || !/^\d+$/.test(draft.trim())) return null;
  const { unit } = field.control;
  if (unit === "percent" || unit === "rupees" || unit === "dollars") return null;
  const amount = Number(draft.trim());
  const reads = displayValue(field, amount);
  return reads.replace(/s?$/, "") === boundText(field, draft.trim()).replace(/s?$/, "") ? null : `That is ${reads}.`;
}

const INPUT_TYPES: Partial<Record<ControlKind | "unknown", { type: string; inputMode?: "numeric" | "decimal" | "tel" | "email" | "url" }>> = {
  number: { type: "text", inputMode: "numeric" },
  duration: { type: "text", inputMode: "numeric" },
  // `text` for money, never `number`: a number input hands back a float (hard rule 7).
  money_inr: { type: "text", inputMode: "decimal" },
  percent: { type: "text", inputMode: "decimal" },
  phone_in: { type: "tel", inputMode: "tel" },
  phone: { type: "tel", inputMode: "tel" },
  email: { type: "email", inputMode: "email" },
  url: { type: "url", inputMode: "url" },
};

/**
 * The kit's field with its help under the box and the box as wide as the others here: the kit
 * puts the help above and stops the box at 256px, which beside every other setting reads as a
 * different kind of question.
 */
const LIKE_THE_REST =
  "flex flex-col [&>[id$=-hint]]:order-last [&>[id$=-hint]]:mt-1! sm:[&_:has(>input)]:max-w-none [&>div]:max-w-none";

/** A plain text value longer than this gets a box that grows, so all of it can be read. */
const ONE_LINE = 60;

const AFFIX = "pointer-events-none absolute top-[calc(50%+2px)] -translate-y-1/2 text-body text-ink-muted";

function TypedInput({
  field,
  draft,
  onChange,
  inputId,
  describedBy,
  invalid,
  error,
  kind,
}: ConfigInputProps & { kind: ControlKind | "unknown" }) {
  const percentFigure = isPercentFigure(field);
  const money = kind === "money_inr" && !percentFigure;
  const { unit } = field.control;
  // The sign goes in the box, never into the value: what is sent stays the figure typed.
  const sign = percentFigure || kind === "percent" || unit === "percent" ? "%" : null;
  const list = isTypedList(field);
  const words = kind === "text" || kind === "url" || kind === "unknown";
  const phone = (kind === "phone_in" || kind === "phone") && !draft.trim().startsWith("+");
  const prefix = phone ? "+91" : unit === "rupees" && !money ? "₹" : unit === "dollars" ? "$" : null;
  const unitText = money ? moneyUnit(field) : sign || prefix ? null : unit;
  const help = list && /comma[ -]separated/i.test(field.control.help ?? "")
    ? (field.control.help ?? "").replace(/,?\s*comma[ -]separated\.?/i, ".").replace(/^\.\s*/, "")
    : field.control.help;
  const lines = [
    money && unitText ? `Rupees ${unitText}.` : null,
    list ? "One on each line." : null,
    rangeText(field),
    countEcho(field, draft),
    kind === "phone" ? "For another country, start with + and its code." : null,
    help,
  ].filter((line): line is string => Boolean(line));
  const hint = lines.length > 0 ? lines.join(" ") : undefined;
  const grows = list || (words && (field.control.max_length ?? Infinity) > ONE_LINE);

  if (money) {
    // The kit's rupee field: the draft stays the decimal string the API takes, grouped
    // 1,25,000 while typed. The range is the form's own check (`validateDraft`), which
    // knows an exclusive minimum; the field only draws it.
    return (
      <MoneyInput
        label="New value"
        hint={hint}
        error={error ?? null}
        value={draft}
        onChange={onChange}
        className={LIKE_THE_REST}
      />
    );
  }
  if (kind === "date") {
    return (
      <DatePicker
        label="New value"
        hint={hint}
        error={error ?? null}
        value={isCalendarDay(draft) ? draft : null}
        onChange={(day) => onChange(day ?? "")}
        clearable={field.nullable}
        className={LIKE_THE_REST}
      />
    );
  }
  const hintId = hint || kind === "unknown" ? `${inputId}-hint` : null;
  const shared = {
    id: inputId,
    value: draft,
    placeholder: exampleFor(field) ?? undefined,
    maxLength: field.control.max_length ?? undefined,
    "aria-invalid": invalid || undefined,
    "aria-describedby": [describedBy, hintId].filter(Boolean).join(" ") || undefined,
    autoComplete: "off",
    autoCapitalize: "off",
    autoCorrect: "off",
    spellCheck: false,
  } as const;
  const shape = INPUT_TYPES[kind] ?? { type: "text" };
  return (
    <div>
      <label htmlFor={inputId} className={FIELD_LABEL}>
        New value{unitText ? ` (${unitText})` : ""}
      </label>
      {grows ? (
        <GrowingBox {...shared} inputMode={shape.inputMode} list={list} onText={onChange} />
      ) : (
        <div className="relative">
          {prefix && (
            <span aria-hidden className={`${AFFIX} left-3`}>
              {prefix}
            </span>
          )}
          <input
            {...shared}
            type={shape.type}
            inputMode={takesDecimals(field) ? "decimal" : shape.inputMode}
            onChange={(event) => onChange(event.target.value)}
            className={`${FIELD} ${words ? "font-mono" : "tabular-nums"} ${
              prefix === "+91" ? "pl-12" : prefix ? "pl-7" : ""
            } ${sign ? "pr-8" : ""}`}
          />
          {sign && (
            <span aria-hidden className={`${AFFIX} right-3`}>
              {sign}
            </span>
          )}
        </div>
      )}
      {hintId && (
        <span id={hintId} className={`${FIELD_HINT} break-words`}>
          {kind === "unknown" ? "Shown as text. The platform still checks what you enter. " : null}
          {hint}
        </span>
      )}
    </div>
  );
}

/**
 * A box as tall as what is in it, so a long address can be read while it is changed. It holds one
 * value unless `list`: then Enter saves, as it does in a one-line box, and a pasted line break
 * is dropped, because the setting has nowhere to keep one.
 */
function GrowingBox({
  list,
  onText,
  value,
  ...box
}: {
  list: boolean;
  onText: (text: string) => void;
  value: string;
} & Omit<React.ComponentPropsWithoutRef<"textarea">, "value" | "onChange">) {
  const area = useRef<HTMLTextAreaElement>(null);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (list || event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    area.current?.form?.requestSubmit();
  };
  return (
    <textarea
      {...box}
      ref={area}
      // Where a browser cannot size a box to its words, a line for every 36 letters is near it.
      rows={Math.min(8, Math.max(list ? 2 : 1, value.split("\n").length, Math.ceil(value.length / 36)))}
      value={value}
      onChange={(event) => onText(list ? event.target.value : event.target.value.replace(/\s*\n\s*/g, " "))}
      onKeyDown={onKeyDown}
      className={`${FIELD} block max-h-60 min-h-[calc(var(--text-sm)*var(--text-sm--line-height)+0.75rem+2px)] resize-none font-mono [field-sizing:content] [overflow-wrap:anywhere] touch:min-h-11 ${list ? "min-h-16 touch:min-h-16" : ""}`}
    />
  );
}

// --- pickers fed from a live read --------------------------------------------------------

function EntityPicker(props: ConfigInputProps) {
  switch (props.field.control.source) {
    case "trial_numbers":
      return <TrialNumberPicker {...props} />;
    case "tenants":
      return <TenantPicker {...props} />;
    case "client_voices":
      return <DefaultVoicePicker {...props} />;
    default:
      return (
        <NoticeBox tone="warn" title="This console cannot list these choices yet">
          <p className="mt-1">
            Reload once the console is updated.
          </p>
        </NoticeBox>
      );
  }
}

function RefreshButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <ActionButton
      variant="secondary-sm"
      onClick={onClick}
      status={busy ? "pending" : "idle"}
      pendingLabel="Refreshing…"
    >
      <RefreshCw aria-hidden className="h-3.5 w-3.5" />
      Refresh
    </ActionButton>
  );
}

/** Who the number reaches today, in words. */
function numberDetail(candidate: {
  rented: boolean;
  answered: boolean;
  label: string | null;
  answering_agent: string | null;
  calling_agent: string | null;
}): string {
  const parts = [candidate.label, candidate.rented ? "Rented by us" : "Brought from a carrier"];
  if (candidate.answering_agent) parts.push(`answered by ${candidate.answering_agent}`);
  else if (candidate.answered) parts.push("answered by an agent outside WHYB Voice");
  else parts.push("nobody answers it");
  if (candidate.calling_agent) parts.push(`lent to ${candidate.calling_agent} for calling out`);
  return parts.filter(Boolean).join(" · ");
}

/** Two settings take a number of ours: the one trial calls ring from, and any other by its name. */
const NUMBER_WORDS = {
  trial: {
    legend: "Choose the number trial calls ring from",
    none: { title: "No trial number", detail: "Trial test calls are switched off." },
    lost: "No longer a free number. Trial calls fail until you choose one.",
  },
  other: {
    legend: "Choose a number",
    none: { title: "No number", detail: "Nothing rings from it." },
    lost: "No longer a free number. Choose another.",
  },
} as const;

function TrialNumberPicker({ field, draft, onChange }: ConfigInputProps) {
  const isTrial = field.key === "trial_caller_number";
  const words = isTrial ? NUMBER_WORDS.trial : NUMBER_WORDS.other;
  const numbers = useTrialNumber();
  if (numbers.error) {
    return (
      <div className="space-y-2">
        <p className={FIELD_LABEL}>New value</p>
        <ProblemNotice error={numbers.error} onRetry={() => void numbers.refetch()} />
      </div>
    );
  }
  if (numbers.isLoading || numbers.data === undefined) {
    return <Skeleton rows={2} label="Reading the numbers our account holds…" />;
  }
  const data = numbers.data;
  const current = draftOf(field, field.value);
  const offered = new Set(data.candidates.map((candidate) => candidate.e164));
  const cards: Card[] = data.candidates.map((candidate) => ({
    value: candidate.e164,
    title: <span className="font-mono">{formatPhone(candidate.e164)}</span>,
    detail: numberDetail(candidate),
  }));
  if (current !== "" && !offered.has(current)) {
    cards.unshift({
      value: current,
      title: <span className="font-mono">{formatPhone(current)}</span>,
      detail: words.lost,
    });
  }
  if (field.nullable) {
    cards.push({ value: "", ...words.none });
  }
  return (
    <div className="space-y-2">
      {!data.engine_uses_it && (
        <NoticeBox tone="neutral" title="Not used by the current engine">
          <p className="mt-1">
            No numbers to choose from.
          </p>
        </NoticeBox>
      )}
      {data.engine_uses_it && data.candidates.length === 0 && (
        <NoticeBox tone="warn" title={`No free number in our ${data.platform} account`}>
          <p className="mt-1">
            Rent one there, leave it unassigned, then refresh.
          </p>
        </NoticeBox>
      )}
      <Cards
        legend={words.legend}
        selected={(value) => value === draft}
        onToggle={onChange}
        cards={cards}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={FIELD_HINT}>
          Read live from {data.platform}. Numbers recorded against a client are left out.
        </span>
        <RefreshButton onClick={() => void numbers.refetch()} busy={numbers.isFetching} />
      </div>
    </div>
  );
}

function TenantPicker({ field, draft, onChange }: ConfigInputProps) {
  const [typed, setTyped] = useState("");
  // The settled query, so the directory is read once typing pauses, not per keystroke.
  const [query, setQuery] = useState("");
  const tenants = useTenants({ q: query, sort: "name" });
  const picked = listOf(draft);
  // A choice that stands for no one client ("Every client"). It is the whole answer while it is on.
  const group = field.options.find((option) => picked.includes(option.value));
  const chosen = group ? [] : picked;
  // Names learned from any page read so far, so a chosen client keeps its name after the
  // search moves on. A chosen id never seen in a page is shown as the id itself.
  const [names, setNames] = useState<Record<string, string>>({});
  // Only rows that ARRIVED: a paused or failed read names no clients (§52).
  const rows = tenants.data ? tenants.data.rows : [];
  // A client chosen earlier may be on no page read here, and an id names nobody.
  const named = useTenantNames(
    tenants.data ? chosen.filter((id) => names[id] === undefined && !rows.some((row) => row.id === id)) : [],
  );
  const unseen = rows.filter((row) => names[row.id] !== row.name);
  if (unseen.length > 0) {
    setNames((known) => ({ ...known, ...Object.fromEntries(unseen.map((row) => [row.id, row.name])) }));
  }
  const toggle = (id: string) =>
    onChange((chosen.includes(id) ? chosen.filter((v) => v !== id) : [...chosen, id]).join(","));

  return (
    <div className="space-y-2">
      {field.options.length > 0 && (
        <Cards
          legend="Everybody"
          multiple
          selected={(value) => value === group?.value}
          onToggle={(value) => onChange(value === group?.value ? "" : value)}
          cards={field.options.map((option) => ({
            value: option.value,
            title: option.label,
            detail: option.hint ?? undefined,
          }))}
        />
      )}
      <SearchField
        label="Find a client"
        value={typed}
        onValueChange={setTyped}
        onSearch={setQuery}
        placeholder="Business name"
        autoComplete="off"
      />
      {tenants.error ? (
        <ProblemNotice error={tenants.error} onRetry={() => void tenants.refetch()} />
      ) : tenants.isLoading ? (
        <Skeleton rows={2} label="Reading the client list…" />
      ) : (
        <Cards
          legend={`Clients (${formatCount(chosen.length)} chosen)`}
          multiple
          selected={(value) => chosen.includes(value)}
          onToggle={toggle}
          cards={[
            ...chosen
              .filter((id) => !rows.some((row) => row.id === id))
              .map((id) => ({ value: id, title: names[id] ?? named[id] ?? id })),
            // The web name only tells two clients of one name apart.
            ...rows.map((row) => ({
              value: row.id,
              title: row.name,
              detail: rows.filter(({ name }) => name === row.name).length > 1 ? row.slug : undefined,
            })),
          ]}
        />
      )}
      {field.control.multiple && valueOf(field, draft) === null && (
        <span className={FIELD_HINT}>No client is chosen.</span>
      )}
    </div>
  );
}
