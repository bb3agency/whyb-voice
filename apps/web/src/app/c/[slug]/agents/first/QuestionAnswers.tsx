"use client";

import { useEffect, useId, useRef } from "react";
import { Check, Plus, X } from "lucide-react";

import { FIELD, FIELD_LABEL, QUIET_ICON_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import type { FirstRunQuestion } from "@/lib/api/firstRun";
import { useClientSession } from "@/lib/api/session";
import { quotesPrices, useBusinessCapabilities } from "@/lib/businessCapabilities";
import { MAX_ADDRESS_CHARS, MAX_SERVICES, MAX_TEXT_CHARS, type DraftAnswer } from "@/lib/firstRunQuestions";

import { HeardAs } from "./HeardAs";
import { HoursWeek } from "./HoursWeek";

/** The box an answer is written in: the question is the screen, so its answer is larger than a
 *  settings field. */
const ANSWER_BOX = `${FIELD} max-h-96 min-h-28 resize-y rounded-[10px] [field-sizing:content] px-4 py-3 text-heading! font-normal!`;

/** One question's answer, drawn for its kind. Props are the contract's question and answer,
 *  so the components serve the AI-written questions unchanged. */
export function QuestionAnswer({
  question,
  answer,
  onChange,
  onPicked,
}: {
  question: FirstRunQuestion;
  answer: DraftAnswer;
  onChange: (answer: DraftAnswer) => void;
  /** A pick-one question answered by a tap: the screen moves on (W1.9). */
  onPicked?: (answer: DraftAnswer) => void;
}) {
  switch (question.kind) {
    case "choices":
    case "single_choice":
      return <ChoicesAnswer question={question} answer={answer} onChange={onChange} onPicked={onPicked} />;
    case "address":
      return <AddressAnswer answer={answer} onChange={onChange} />;
    case "services":
      return <ServicesAnswer answer={answer} onChange={onChange} />;
    case "hours":
      return <HoursWeek answer={answer} onChange={onChange} />;
    default:
      return <TextAnswer question={question} answer={answer} onChange={onChange} />;
  }
}

/** How long a tapped choice shows as chosen before the next question, so the tap is seen. */
export const PICKED_HOLD_MS = 220;
/** A change this soon after a pointer went down on the choices is that pointer's tap. */
const TAP_WINDOW_MS = 1000;

/**
 * A choice question. A pick-one question answered by a TAP moves on by itself (W1.9): the
 * choice shows as picked for a moment, then the next question opens with focus on its
 * heading. A choice made from the keyboard does not move on: arrow keys move a radio group's
 * choice as they go, so moving on at each would leave before the person reached their answer;
 * Enter (the step's Next) answers it, as before. A pick-all-that-fit question never moves on
 * by itself, since nothing tells the last tick from the next.
 */
function ChoicesAnswer({
  question,
  answer,
  onChange,
  onPicked,
}: {
  question: FirstRunQuestion;
  answer: DraftAnswer;
  onChange: (answer: DraftAnswer) => void;
  onPicked?: (answer: DraftAnswer) => void;
}) {
  const single = question.kind === "single_choice";
  // When a pointer last went down on the choices: a change right after it was a tap.
  const pressedAt = useRef(0);
  const hold = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (hold.current !== null) window.clearTimeout(hold.current);
    },
    [],
  );
  return (
    <fieldset className="@container min-w-0">
      <legend className="sr-only">{question.prompt}</legend>
      {question.hint.trim() === "" ? (
        <p className="mb-2.5 text-meta text-ink-muted">{single ? "Pick one." : "Pick all that fit."}</p>
      ) : null}
      <div
        className="grid grid-cols-1 gap-2.5 @sm:grid-cols-2"
        onPointerDown={() => {
          pressedAt.current = Date.now();
        }}
      >
        {question.options.map((option) => (
          <BigChoice
            key={option}
            type={single ? "radio" : "checkbox"}
            name={question.id}
            value={option}
            checked={answer.choices.includes(option)}
            onChange={(on) => {
              const changed = {
                ...answer,
                choices: single
                  ? [option]
                  : on
                    ? [...answer.choices, option]
                    : answer.choices.filter((chosen) => chosen !== option),
              };
              onChange(changed);
              const tapped = Date.now() - pressedAt.current < TAP_WINDOW_MS;
              if (single && tapped && onPicked) {
                if (hold.current !== null) window.clearTimeout(hold.current);
                hold.current = window.setTimeout(() => onPicked(changed), PICKED_HOLD_MS);
              }
              pressedAt.current = 0;
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** One answer to press, as large as the question deserves. Its mark is round where one is picked
 *  and square where several are, so the shape says which before anything is pressed. */
function BigChoice({
  type,
  name,
  value,
  checked,
  onChange,
}: {
  type: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={`press flex min-h-14 cursor-pointer items-center gap-3 rounded-[10px] border px-4 py-3 text-heading has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 ${
        checked
          ? "border-brand-strong bg-brand-soft text-brand-strong"
          : "border-(--button-line) bg-surface font-emphasis! text-ink shadow-(--button-shadow) hover:border-(--button-line-hover)"
      }`}
    >
      <input
        type={type}
        name={name}
        value={value}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="sr-only"
      />
      <span
        aria-hidden
        className={`grid size-5 shrink-0 place-items-center border-[1.5px] ${type === "radio" ? "rounded-full" : "rounded-[6px]"} ${
          checked ? "border-brand-strong bg-brand-strong text-white" : "border-ink/30"
        }`}
      >
        {checked ? <Check className="size-3.5" strokeWidth={3} /> : null}
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
    </label>
  );
}

/** The count says something only when the end is near; until then it is a number to wonder about. */
const COUNT_FROM = MAX_TEXT_CHARS * 0.75;

function TextAnswer({
  question,
  answer,
  onChange,
}: {
  question: FirstRunQuestion;
  answer: DraftAnswer;
  onChange: (answer: DraftAnswer) => void;
}) {
  const id = useId();
  const count = Array.from(answer.text).length;
  return (
    <div>
      <label htmlFor={id} className="sr-only">
        {question.prompt}
      </label>
      <textarea
        id={id}
        rows={4}
        maxLength={MAX_TEXT_CHARS}
        value={answer.text}
        onChange={(event) => onChange({ ...answer, text: event.target.value })}
        className={ANSWER_BOX}
      />
      {count >= COUNT_FROM ? (
        <p className="mt-1 text-right text-meta tabular-nums text-ink-muted">
          {count} of {MAX_TEXT_CHARS}
        </p>
      ) : null}
    </div>
  );
}

function AddressAnswer({ answer, onChange }: { answer: DraftAnswer; onChange: (answer: DraftAnswer) => void }) {
  const id = useId();
  // A business callers never visit is asked where it works from, not for a door number.
  const noPremises = useBusinessCapabilities().hasPremises === false;
  const typed = answer.text.trim();
  const said = "Your agent says this when a caller asks where you are.";
  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL}>
        {noPremises ? "Where you work from" : "Address"}
      </label>
      <textarea
        id={id}
        rows={3}
        autoComplete="street-address"
        maxLength={MAX_ADDRESS_CHARS}
        placeholder={noPremises ? "Area and city" : "Building, street, area, city"}
        aria-describedby={`${id}-hint`}
        value={answer.text}
        onChange={(event) => onChange({ ...answer, text: event.target.value })}
        className={ANSWER_BOX}
      />
      <div id={`${id}-hint`} className="mt-3">
        {typed ? <HeardAs label={said}>{typed}</HeardAs> : <p className="text-meta text-ink-muted">{said}</p>}
      </div>
    </div>
  );
}

/** A line of the price list to write on: the list is the frame, so a cell is only its own line, and
 *  the line thickens in green under the one being written. */
const LIST_INPUT =
  "w-full min-w-0 border-0 border-b border-(--button-line-hover) bg-transparent px-0 py-2 text-heading! font-normal! text-ink placeholder:text-ink-faint transition-[border-color,box-shadow] duration-(--duration-fast) focus:border-brand-strong focus:outline-none focus-visible:shadow-[0_1px_0_0_var(--brand-strong)]";

/**
 * What the business offers, in its own words (`ProfileWording`): its name for one thing it
 * offers and for a price. The price column shows only where prices apply, and always once
 * one has been typed, so a price is never hidden while it is being saved.
 */
function ServicesAnswer({ answer, onChange }: { answer: DraftAnswer; onChange: (answer: DraftAnswer) => void }) {
  const base = useId();
  const rows = answer.services;
  const wording = useBusinessProfile(useClientSession()).data?.wording;
  const caps = useBusinessCapabilities();
  const priced = quotesPrices(caps, wording?.price_label) || rows.some((row) => row.price.trim() !== "");
  const offerExample = wording?.examples.offer_name?.trim();
  // The rows' spoken names use the business's own word for what it offers ("Plan", "Course").
  const offerLabel = wording?.offer_label ?? "What you offer";
  const priceLabel = wording?.price_label ?? "Price";
  // On a phone the price goes under its name, or a name of two words is cut to half of one.
  const columns = priced
    ? "grid-cols-[minmax(0,1fr)_2.75rem] @sm:grid-cols-[minmax(0,1fr)_8.5rem_2.75rem]"
    : "grid-cols-[minmax(0,1fr)_2.75rem]";
  const set = (index: number, row: { name: string; price: string }) =>
    onChange({
      ...answer,
      services: rows.map((existing, i) => (i === index ? row : existing)),
    });
  // A line just added is where the next words go.
  const list = useRef<HTMLUListElement>(null);
  const added = useRef(false);
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    list.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus();
  }, [rows.length]);
  return (
    <div className="@container max-w-xl">
      <div aria-hidden className={`hidden gap-x-5 @sm:grid ${columns}`}>
        <span className={FIELD_LABEL}>{offerLabel}</span>
        {priced ? <span className={FIELD_LABEL}>{priceLabel}</span> : null}
      </div>
      <ul ref={list} className="space-y-4 @sm:space-y-2">
        {rows.map((row, index) => (
          <li key={index} className={`grid items-end gap-x-5 gap-y-1 ${columns}`}>
            <div className="min-w-0">
              <label htmlFor={`${base}-name-${index}`} className="sr-only">
                {offerLabel} {index + 1}
              </label>
              <input
                id={`${base}-name-${index}`}
                value={row.name}
                maxLength={120}
                placeholder={index === 0 ? (offerExample ? `e.g. ${offerExample}` : "What callers ask about") : "Another one"}
                onChange={(event) => set(index, { ...row, name: event.target.value })}
                className={LIST_INPUT}
              />
            </div>
            {priced ? (
              <div className="relative min-w-0 @max-sm:row-start-2 @max-sm:max-w-40">
                <label htmlFor={`${base}-price-${index}`} className="sr-only">
                  {priceLabel} {index + 1}, in rupees
                </label>
                <span aria-hidden className="pointer-events-none absolute left-0 top-2 text-heading font-normal! text-ink-muted">
                  ₹
                </span>
                <input
                  id={`${base}-price-${index}`}
                  value={row.price}
                  inputMode="decimal"
                  maxLength={12}
                  placeholder="0"
                  onChange={(event) => set(index, { ...row, price: event.target.value })}
                  className={`${LIST_INPUT} pl-5 tabular-nums`}
                />
              </div>
            ) : null}
            {rows.length > 1 ? (
              <button
                type="button"
                aria-label={`Remove ${row.name || `${offerLabel} ${index + 1}`}`}
                className={`${QUIET_ICON_BUTTON} justify-self-end @max-sm:col-start-2 @max-sm:row-start-1`}
                onClick={() =>
                  onChange({
                    ...answer,
                    services: rows.filter((_, i) => i !== index),
                  })
                }
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        {rows.length < MAX_SERVICES ? (
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            onClick={() => {
              added.current = true;
              onChange({
                ...answer,
                services: [...rows, { name: "", price: "" }],
              });
            }}
          >
            <Plus aria-hidden className="h-3.5 w-3.5" />
            Add another
          </button>
        ) : null}
        {priced ? <span className="text-meta text-ink-muted">Leave a price empty if it depends.</span> : null}
      </div>
    </div>
  );
}
