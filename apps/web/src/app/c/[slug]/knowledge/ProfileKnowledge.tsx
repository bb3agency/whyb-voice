"use client";

import { useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { inSentence } from "@/components/businessProfile/SectionEditor";
import { useFormValidation, type FieldProps, type FormValidation, FieldMessage } from "@/components/formValidation";
import { FIELD, FIELD_LABEL, ProblemNotice, Skeleton } from "@/components/ui";
import {
  showsPrice,
  typedPrice,
  useBusinessProfile,
  useChangeProfileList,
  type FaqItem,
  type ProfileWording,
  type ServiceItem,
} from "@/lib/api/businessProfile";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/**
 * ADDING WHAT THE BUSINESS OFFERS, OR A QUESTION AND ITS ANSWER, from the teaching card (D-968).
 *
 * Both have ONE home, the business details, saved through the same `PATCH /v1/business-profile` as that
 * screen. Nothing is copied into facts, so the two cannot disagree.
 *
 * The labels are the business's own (`wording`): a business that sells plans says "Plan", and one that
 * quotes no prices has no price box.
 */

/** The access the business details need, said in the words of this screen. */
export function useProfileWrite() {
  return useWriteAccess(useClientSession(), "org:manage", "change your business details");
}

/** What the offer choice is called: "Service and price", "Plan and monthly fee", "Course". */
export function offerChoiceLabel(wording: ProfileWording): string {
  return wording.price_label ? `${wording.offer_label} and ${inSentence(wording.price_label)}` : wording.offer_label;
}

const PRICE = /^\d+(\.\d{1,2})?$/;

function clean(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

type AddMutation = ReturnType<typeof useChangeProfileList>;

/** A labelled box whose refusal stands right under it (`useFormValidation`). */
function TextField({
  label,
  value,
  onChange,
  multiline,
  field,
  message,
  className = "",
  wide = "",
  ...input
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  field?: FieldProps;
  /** The refusal, drawn after the box. */
  message?: ReactNode;
  required?: boolean;
  /** While it saves: words typed then would go when the form empties. */
  readOnly?: boolean;
  maxLength: number;
  placeholder?: string;
  inputMode?: "decimal";
  className?: string;
  /** Its share of the row it is on. */
  wide?: string;
}) {
  const own = useId();
  const props = { id: own, ...field, value, className: `${FIELD} ${className}`, ...input } as InputHTMLAttributes<HTMLInputElement> &
    TextareaHTMLAttributes<HTMLTextAreaElement>;
  return (
    <div className={`min-w-0 ${wide}`}>
      <label htmlFor={props.id} className={FIELD_LABEL}>
        {label}
      </label>
      {multiline ? (
        <textarea {...props} rows={2} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...props} onChange={(e) => onChange(e.target.value)} />
      )}
      {message}
    </div>
  );
}

function AddButton({ status }: { status: ReturnType<typeof useActionFeedback>["status"] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <ActionButton type="submit" status={status} pendingLabel="Saving…" successLabel="Added">
        Add
      </ActionButton>
      <p className="text-meta text-ink-muted">Goes into Business details</p>
    </div>
  );
}

/** The form stays open for the next one: empty it and put the cursor back in its first box. */
function useAddAnother(valid: FormValidation) {
  const form = useRef<HTMLFormElement>(null);
  return {
    form,
    next: () => {
      valid.reset();
      form.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    },
  };
}

/** One thing the business offers, in its own words; the price only where it gives one. */
function OfferForm({
  wording,
  priced,
  add,
  status,
  disabled,
  onSubmit,
}: {
  wording: ProfileWording;
  priced: boolean;
  add: AddMutation;
  status: ReturnType<typeof useActionFeedback>["status"];
  disabled: boolean;
  onSubmit: (item: ServiceItem, clear: () => void) => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [notes, setNotes] = useState("");
  const amount = typedPrice(price);
  const badPrice = amount !== null && !PRICE.test(amount);
  const valid = useFormValidation();
  const { form, next } = useAddAnother(valid);
  useUnsavedGuard(name !== "" || price !== "" || notes !== "");
  const priceId = useId();
  const submit = () => {
    if (disabled || add.isPending) return;
    if (badPrice) {
      document.getElementById(priceId)?.focus();
      return;
    }
    onSubmit({ name: name.trim(), price_inr: priced ? amount : null, notes: clean(notes) }, () => {
      setName("");
      setPrice("");
      setNotes("");
      next();
    });
  };
  return (
    <form ref={form} className="@container max-w-2xl space-y-3.5" noValidate onSubmit={valid.onSubmit(submit)}>
      <fieldset disabled={disabled} className="grid grid-cols-1 gap-3 @md:grid-cols-3">
        <TextField
          label={wording.offer_label}
          value={name}
          onChange={setName}
          field={valid.field("name", `Write the ${inSentence(wording.offer_label)}.`)}
          message={valid.error("name")}
          required
          readOnly={add.isPending}
          maxLength={120}
          placeholder={wording.examples.offer_name ?? undefined}
          wide={priced ? "@md:col-span-2" : "@md:col-span-3"}
        />
        {priced ? (
          <TextField
            label={`${wording.price_label ?? "Price"} (₹)`}
            value={price}
            onChange={setPrice}
            readOnly={add.isPending}
            maxLength={20}
            inputMode="decimal"
            className="tabular-nums"
            field={
              {
                id: priceId,
                ...(badPrice ? { "aria-invalid": true, "aria-describedby": `${priceId}-error` } : {}),
              } as FieldProps
            }
            message={badPrice ? <FieldMessage id={`${priceId}-error`}>Digits only, like 1500 or 1500.50.</FieldMessage> : null}
            placeholder={wording.examples.offer_price ?? undefined}
          />
        ) : null}
        <TextField
          label="Note, if any"
          value={notes}
          onChange={setNotes}
          readOnly={add.isPending}
          maxLength={200}
          placeholder={wording.examples.offer_note ?? undefined}
          wide="@md:col-span-3"
        />
      </fieldset>
      {add.error ? <ProblemNotice what="Could not save that." error={add.error} /> : null}
      <AddButton status={status} />
    </form>
  );
}

/** A question callers ask and the answer to give. */
function QuestionForm({
  add,
  status,
  disabled,
  placeholder,
  onSubmit,
}: {
  add: AddMutation;
  status: ReturnType<typeof useActionFeedback>["status"];
  disabled: boolean;
  placeholder?: string;
  onSubmit: (item: FaqItem, clear: () => void) => void;
}) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const valid = useFormValidation();
  const { form, next } = useAddAnother(valid);
  useUnsavedGuard(question !== "" || answer !== "");
  const submit = () => {
    if (disabled || add.isPending) return;
    onSubmit({ question: question.trim(), answer: answer.trim() }, () => {
      setQuestion("");
      setAnswer("");
      next();
    });
  };
  return (
    <form ref={form} className="max-w-2xl space-y-3.5" noValidate onSubmit={valid.onSubmit(submit)}>
      <fieldset disabled={disabled} className="space-y-3">
        <TextField
          label="What callers ask"
          value={question}
          onChange={setQuestion}
          field={valid.field("question", "Write the question.")}
          message={valid.error("question")}
          required
          readOnly={add.isPending}
          maxLength={300}
          placeholder={placeholder}
        />
        <TextField
          label="The answer"
          value={answer}
          onChange={setAnswer}
          field={valid.field("answer", "Write the answer.")}
          message={valid.error("answer")}
          required
          readOnly={add.isPending}
          maxLength={1000}
          multiline
        />
      </fieldset>
      {add.error ? <ProblemNotice what="Could not save that." error={add.error} /> : null}
      <AddButton status={status} />
    </form>
  );
}

/** Each form adds one entry to the end of its list. */
export function AddToProfile({ kind, allowed }: { kind: "offer" | "question"; allowed: boolean }) {
  const session = useClientSession();
  const profile = useBusinessProfile(session);
  const add = useChangeProfileList(session);
  const { status } = useActionFeedback(add, { errorDisplay: "inline" });
  if (profile.isLoading) return <Skeleton rows={2} label="Loading your business details" />;
  // A later read that fails keeps the form and what is typed in it.
  if (!profile.data) {
    return (
      <ProblemNotice what="Your business details did not load." error={profile.error ?? new Error("No answer yet.")} onRetry={() => void profile.refetch()} />
    );
  }
  const { wording, services } = profile.data;
  return kind === "offer" ? (
    <OfferForm
      wording={wording}
      priced={showsPrice(wording, services.map((s) => ({ price_inr: s.price_inr ?? "" })))}
      add={add}
      status={status}
      disabled={!allowed}
      onSubmit={(item, clear) => add.mutate({ section: "services", change: (list) => [...list, item] }, { onSuccess: clear })}
    />
  ) : (
    <QuestionForm
      add={add}
      status={status}
      disabled={!allowed}
      placeholder={wording.examples.faq_question ?? undefined}
      onSubmit={(item, clear) => add.mutate({ section: "faqs", change: (list) => [...list, item] }, { onSuccess: clear })}
    />
  );
}
