"use client";

import { Tag } from "lucide-react";
import { useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import { inSentence } from "@/components/businessProfile/SectionEditor";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Panel } from "@/components/console/panel";
import { useFormValidation, type FieldProps, type FormValidation, FieldMessage } from "@/components/formValidation";
import {
  FIELD,
  FIELD_LABEL,
  ProblemNotice,
  Skeleton,
} from "@/components/ui";
import {
  showsPrice,
  stepCopy,
  typedPrice,
  useBusinessProfile,
  useChangeProfileList,
  type BusinessProfile,
  type FaqItem,
  type ProfileWording,
  type ServiceItem,
} from "@/lib/api/businessProfile";
import { useWriteAccess } from "@/lib/api/hooks";
import { formatPayableINR } from "@/lib/numberDisplay";
import { useClientSession } from "@/lib/api/session";
import { useHeldRows } from "@/lib/useHeldRows";
import { useDirtyReport, useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { EditInDetails, Group, NONE_YET, Part, useRowFocus } from "./KnowledgeGroup";

/**
 * WHAT THE BUSINESS OFFERS AND WHAT CALLERS OFTEN ASK, on the knowledge screen (D-968).
 *
 * Both have ONE home, the business profile, and this screen is a second view of it: every
 * row here is a row of Business details, and every change made here is a change to them,
 * through the same `PATCH /v1/business-profile`. Nothing is copied into facts, so the two
 * screens cannot disagree.
 *
 * The labels are the business's own (`wording`): a business that sells plans says "Plan",
 * and one that quotes no prices has no price field. Editing needs `org:manage`, the profile's
 * own gate; everyone who may read the page sees the rows.
 */

/** The access the profile's rows need, said in the words of this screen. */
export function useProfileWrite() {
  return useWriteAccess(useClientSession(), "org:manage", "change your business profile");
}

/** What the offer choice is called: "Service and price", "Plan and monthly fee", "Course". */
export function offerChoiceLabel(wording: ProfileWording): string {
  return wording.price_label
    ? `${wording.offer_label} and ${inSentence(wording.price_label)}`
    : wording.offer_label;
}

const PRICE = /^\d+(\.\d{1,2})?$/;

const same = <T,>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);

/** Thrown when the row being changed is no longer in the profile as it was shown. */
const MOVED_ON = "This changed elsewhere. Reload the page.";

/** A row that moved on is not cured by pressing again, so its own way out leads the notice. */
const notSaved = (error: Error) => (error.message === MOVED_ON ? MOVED_ON : "Could not save that.");

function replaceOne<T>(list: T[], before: T, after: T | null): T[] {
  const index = list.findIndex((item) => same(item, before));
  if (index < 0) throw new Error(MOVED_ON);
  return after === null
    ? list.filter((_, i) => i !== index)
    : list.map((item, i) => (i === index ? after : item));
}

function clean(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

const matches = (query: string, ...values: (string | null | undefined)[]) => {
  const q = query.trim().toLocaleLowerCase();
  return !q || values.some((value) => value?.toLocaleLowerCase().includes(q));
};

export function profileMatchCount(profile: BusinessProfile | undefined, query: string): number {
  if (!profile) return 0;
  return (
    profile.services.filter((s) => matches(query, s.name, s.notes, s.price_inr)).length +
    profile.faqs.filter((f) => matches(query, f.question, f.answer)).length
  );
}

/** A row's name in its list: what it holds, and which of them it is where two are the same. */
function named<T>(items: readonly T[]): { key: string; item: T }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const words = JSON.stringify(item);
    const nth = seen.get(words) ?? 0;
    seen.set(words, nth + 1);
    return { key: nth === 0 ? words : `${words} ${nth}`, item };
  });
}

const rowKey = (row: { key: string }) => row.key;

/** The profile's two lists as the page shows them, with an entry being typed held in place. Read by the
 *  page itself, because the row of the common questions also holds the facts. */
export function useProfileRows(profile: BusinessProfile | undefined, query: string) {
  const offers = useHeldRows(
    profile &&
      named(profile.services).filter(({ item }) => matches(query, item.name, item.notes, item.price_inr)),
    rowKey,
  );
  const questions = useHeldRows(
    profile && named(profile.faqs).filter(({ item }) => matches(query, item.question, item.answer)),
    rowKey,
  );
  return { offers, questions };
}
type ProfileRows = ReturnType<typeof useProfileRows>;

const SAVED_IN = <p>Saved in your business details. Change it here or there.</p>;

/** The profile's read, where it is still out or did not answer. */
export function ProfileRead() {
  const profile = useBusinessProfile(useClientSession());
  if (profile.isLoading) {
    return (
      <Panel>
        <Skeleton rows={8} label="Loading your business profile" />
      </Panel>
    );
  }
  // A later read that fails keeps the list, and with it an entry being typed.
  if (!profile.data || profile.error) {
    return (
      <Panel>
        <ProblemNotice
          what={profile.data ? "Your business profile did not load again." : "Your business profile did not load."}
          note={profile.data ? "What is below is from a moment ago." : undefined}
          error={profile.error ?? new Error("No answer yet.")}
          onRetry={() => void profile.refetch()}
        />
      </Panel>
    );
  }
  return null;
}

/** What the business offers. */
export function ProfileOffers({ id, profile, rows, searching }: { id: string; profile: BusinessProfile; rows: ProfileRows["offers"]; searching: boolean }) {
  const write = useProfileWrite();
  const { services, wording } = profile;
  return (
    <Group
      id={id}
      // A business that quotes no prices has none to look for here.
      title={wording.price_label ? "Prices and services" : stepCopy("services").short}
      tone="compliance"
      icon={Tag}
      // Their names: what one is called is the business's own word, which has no plural of ours.
      value={services.length > 0 ? services.map((service) => service.name).join(", ") : NONE_YET}
      done={services.length > 0}
      searching={searching}
      hidden={searching && rows.rows.length === 0}
      info={SAVED_IN}
    >
      {rows.rows.length === 0 ? (
        <p className="text-meta text-ink-muted">Nothing listed yet.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line" aria-label={stepCopy("services").short}>
          {rows.rows.map(({ key, item }) => (
            <ServiceRow
              key={key}
              item={item}
              onTyped={(on) => rows.hold(key, on)}
              wording={wording}
              priced={showsPrice(wording, [{ price_inr: item.price_inr ?? "" }])}
              canWrite={write.allowed}
            />
          ))}
        </ul>
      )}
      <EditInDetails />
    </Group>
  );
}

/** The questions callers often ask, as one of the two lists of their row. */
export function ProfileQuestions({ profile, rows }: { profile: BusinessProfile; rows: ProfileRows["questions"] }) {
  const write = useProfileWrite();
  return (
    <Part title={stepCopy("faqs").short} count={profile.faqs.length}>
      {rows.rows.length === 0 ? (
        <p className="text-meta text-ink-muted">No questions yet.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line" aria-label={stepCopy("faqs").short}>
          {rows.rows.map(({ key, item }) => (
            <FaqRow key={key} item={item} canWrite={write.allowed} onTyped={(on) => rows.hold(key, on)} />
          ))}
        </ul>
      )}
      <EditInDetails />
    </Part>
  );
}

/* ----------------------------------------------------------------------- the rows */

function RowShell({
  name,
  editing,
  form,
  view,
  canWrite,
  onEdit,
  remove,
}: {
  /** What the row holds, named in its menu and in the question before it goes. */
  name: string;
  editing: boolean;
  form: ReactNode;
  view: ReactNode;
  canWrite: boolean;
  onEdit: () => void;
  remove: {
    title: string;
    run: (done: () => void) => void;
    reset: () => void;
    status: ReturnType<typeof useActionFeedback>["status"];
    error: Error | null;
  };
}) {
  const row = useRowFocus(editing);
  const [confirming, setConfirming] = useState(false);
  return (
    <li ref={row} className="py-3">
      {editing ? (
        form
      ) : (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">{view}</div>
          {canWrite ? (
            <RowMenu
              label={name}
              className="-my-1 touch:-my-2.5"
              items={[
                { id: "edit", label: "Edit", onSelect: onEdit },
                {
                  id: "remove",
                  label: "Remove",
                  tone: "danger",
                  separated: true,
                  onSelect: () => {
                    remove.reset();
                    setConfirming(true);
                  },
                },
              ]}
            />
          ) : null}
        </div>
      )}
      {confirming ? (
        <ConfirmDialog
          title={remove.title}
          confirmLabel="Remove it"
          pendingLabel="Removing…"
          status={remove.status}
          successLabel="Removed"
          error={remove.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => remove.run(() => setConfirming(false))}
        >
          <p className="[overflow-wrap:anywhere]">{name}</p>
          <p>It leaves your business profile, and calls stop using it.</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

function ServiceRow({
  item,
  wording,
  priced,
  canWrite,
  onTyped,
}: {
  item: ServiceItem;
  wording: ProfileWording;
  priced: boolean;
  canWrite: boolean;
  onTyped: (on: boolean) => void;
}) {
  const session = useClientSession();
  const change = useChangeProfileList(session);
  const changeFeedback = useActionFeedback(change, { errorDisplay: "inline", successToast: () => `Saved: ${item.name}` });
  const remove = useChangeProfileList(session);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline", successToast: () => `Removed: ${item.name}` });
  const [editing, setEditing] = useState(false);
  return (
    <RowShell
      name={item.name}
      editing={editing}
      canWrite={canWrite}
      onEdit={() => {
        change.reset();
        setEditing(true);
      }}
      remove={{
        title: `Remove this ${inSentence(wording.offer_label)}?`,
        run: (done) =>
          remove.mutate(
            { section: "services", change: (list) => replaceOne(list, item, null) },
            { onSuccess: done },
          ),
        reset: remove.reset,
        status: removeFeedback.status,
        error: remove.error,
      }}
      view={
        <>
          <p className="flex flex-wrap items-baseline gap-x-2 text-body text-ink">
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
            {item.price_inr ? (
              <span className="tabular-nums text-ink-muted">{formatPayableINR(item.price_inr)}</span>
            ) : null}
          </p>
          {item.notes ? <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{item.notes}</p> : null}
        </>
      }
      form={
        <OfferForm
          wording={wording}
          priced={priced}
          initial={item}
          mutation={change}
          feedback={changeFeedback}
          submitLabel="Save"
          onSubmit={(next) =>
            change.mutate(
              { section: "services", change: (list) => replaceOne(list, item, next) },
              { onSuccess: () => setEditing(false) },
            )
          }
          onCancel={() => setEditing(false)}
          onTyped={onTyped}
        />
      }
    />
  );
}

function FaqRow({
  item,
  canWrite,
  onTyped,
}: {
  item: FaqItem;
  canWrite: boolean;
  onTyped: (on: boolean) => void;
}) {
  const session = useClientSession();
  const change = useChangeProfileList(session);
  const changeFeedback = useActionFeedback(change, { errorDisplay: "inline", successToast: () => `Saved: ${item.question}` });
  const remove = useChangeProfileList(session);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline", successToast: () => `Removed: ${item.question}` });
  const [editing, setEditing] = useState(false);
  return (
    <RowShell
      name={item.question}
      editing={editing}
      canWrite={canWrite}
      onEdit={() => {
        change.reset();
        setEditing(true);
      }}
      remove={{
        title: "Remove this question?",
        run: (done) =>
          remove.mutate(
            { section: "faqs", change: (list) => replaceOne(list, item, null) },
            { onSuccess: done },
          ),
        reset: remove.reset,
        status: removeFeedback.status,
        error: remove.error,
      }}
      view={
        <>
          <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{item.question}</p>
          <p className="text-body text-ink [overflow-wrap:anywhere]">{item.answer}</p>
        </>
      }
      form={
        <QuestionForm
          initial={item}
          mutation={change}
          feedback={changeFeedback}
          submitLabel="Save"
          onSubmit={(next) =>
            change.mutate(
              { section: "faqs", change: (list) => replaceOne(list, item, next) },
              { onSuccess: () => setEditing(false) },
            )
          }
          onCancel={() => setEditing(false)}
          onTyped={onTyped}
        />
      }
    />
  );
}

/* ---------------------------------------------------------------------- the forms */

type ChangeMutation = ReturnType<typeof useChangeProfileList>;
type Feedback = Pick<ReturnType<typeof useActionFeedback>, "status">;

/** A labelled box whose refusal stands right under it (`useFormValidation`). */
function TextField({
  label,
  value,
  onChange,
  multiline,
  field,
  message,
  className = "",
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
  /** While it saves: words typed then would go with the form when it closes. */
  readOnly?: boolean;
  maxLength: number;
  placeholder?: string;
  inputMode?: "decimal";
  className?: string;
}) {
  const own = useId();
  const props = { id: own, ...field, value, className: `${FIELD} ${className}`, ...input } as InputHTMLAttributes<HTMLInputElement> &
    TextareaHTMLAttributes<HTMLTextAreaElement>;
  return (
    <div className="min-w-0">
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

function FormButtons({
  status,
  submitLabel,
  onCancel,
}: {
  status: ReturnType<typeof useActionFeedback>["status"];
  submitLabel: string;
  onCancel?: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionButton
        type="submit"
        // The Add form's one button is as tall as the other ways' ("Teach this", "Save link").
        variant={submitLabel === "Add" ? "primary" : "primary-sm"}
        status={status}
        pendingLabel="Saving…"
        successLabel={submitLabel === "Add" ? "Added" : "Saved"}
      >
        {submitLabel}
      </ActionButton>
      {onCancel ? (
        <ActionButton variant="secondary-sm" disabled={status === "pending"} onClick={onCancel}>
          Cancel
        </ActionButton>
      ) : null}
    </div>
  );
}

/** For an Add form that stays open: empty it and put the cursor back in its first box. */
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
export function OfferForm({
  wording,
  priced,
  initial,
  mutation,
  feedback,
  submitLabel,
  onSubmit,
  onCancel,
  onTyped,
  disabled = false,
}: {
  wording: ProfileWording;
  priced: boolean;
  initial?: ServiceItem;
  mutation: ChangeMutation;
  feedback: Feedback;
  submitLabel: string;
  /** `clear` empties the form, for an Add form that stays open for the next one. */
  onSubmit: (item: ServiceItem, clear: () => void) => void;
  onCancel?: () => void;
  /** Told while it holds words that are not saved. */
  onTyped?: (on: boolean) => void;
  disabled?: boolean;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [price, setPrice] = useState(initial?.price_inr ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const amount = typedPrice(price);
  const badPrice = amount !== null && !PRICE.test(amount);
  const valid = useFormValidation();
  const { form, next } = useAddAnother(valid);
  const typed =
    name !== (initial?.name ?? "") || price !== (initial?.price_inr ?? "") || notes !== (initial?.notes ?? "");
  useUnsavedGuard(typed);
  useDirtyReport(typed, onTyped);
  const priceId = useId();
  const submit = () => {
    if (disabled || mutation.isPending) return;
    if (badPrice) {
      document.getElementById(priceId)?.focus();
      return;
    }
    onSubmit(
      { name: name.trim(), price_inr: priced ? amount : (initial?.price_inr ?? null), notes: clean(notes) },
      () => {
        setName("");
        setPrice("");
        setNotes("");
        next();
      },
    );
  };
  return (
    <form ref={form} className="@container max-w-2xl space-y-3" noValidate onSubmit={valid.onSubmit(submit)}>
      <fieldset disabled={disabled} className="grid grid-cols-1 gap-3 @md:grid-cols-3">
        <TextField
          label={wording.offer_label}
          value={name}
          onChange={setName}
          field={valid.field("name", `Write the ${inSentence(wording.offer_label)}.`)}
          message={valid.error("name")}
          required
          readOnly={mutation.isPending}
          maxLength={120}
          placeholder={wording.examples.offer_name ?? undefined}
        />
        {priced ? (
          <TextField
            label={`${wording.price_label ?? "Price"} (₹)`}
            value={price}
            onChange={setPrice}
            readOnly={mutation.isPending}
          maxLength={20}
            inputMode="decimal"
            className="font-mono"
            field={
              {
                id: priceId,
                ...(badPrice ? { "aria-invalid": true, "aria-describedby": `${priceId}-error` } : {}),
              } as FieldProps
            }
            message={
              badPrice ? (
                <FieldMessage id={`${priceId}-error`}>Digits only, like 1500 or 1500.50.</FieldMessage>
              ) : null
            }
            placeholder={wording.examples.offer_price ?? undefined}
          />
        ) : null}
        <TextField
          label="Note (optional)"
          value={notes}
          onChange={setNotes}
          readOnly={mutation.isPending}
          maxLength={200}
          placeholder={wording.examples.offer_note ?? undefined}
        />
      </fieldset>
      {mutation.error ? <ProblemNotice what={notSaved(mutation.error)} error={mutation.error} /> : null}
      <FormButtons
        status={feedback.status}
        submitLabel={submitLabel}
        onCancel={onCancel}
      />
    </form>
  );
}

/** A question callers ask and the answer to give. */
export function QuestionForm({
  initial,
  mutation,
  feedback,
  submitLabel,
  onSubmit,
  onCancel,
  onTyped,
  disabled = false,
  placeholder,
}: {
  initial?: FaqItem;
  mutation: ChangeMutation;
  feedback: Feedback;
  submitLabel: string;
  /** `clear` empties the form, for an Add form that stays open for the next one. */
  onSubmit: (item: FaqItem, clear: () => void) => void;
  onCancel?: () => void;
  /** Told while it holds words that are not saved. */
  onTyped?: (on: boolean) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [question, setQuestion] = useState(initial?.question ?? "");
  const [answer, setAnswer] = useState(initial?.answer ?? "");
  const valid = useFormValidation();
  const { form, next } = useAddAnother(valid);
  const typed = question !== (initial?.question ?? "") || answer !== (initial?.answer ?? "");
  useUnsavedGuard(typed);
  useDirtyReport(typed, onTyped);
  const submit = () => {
    if (disabled || mutation.isPending) return;
    onSubmit({ question: question.trim(), answer: answer.trim() }, () => {
      setQuestion("");
      setAnswer("");
      next();
    });
  };
  return (
    <form ref={form} className="max-w-2xl space-y-3" noValidate onSubmit={valid.onSubmit(submit)}>
      <fieldset disabled={disabled} className="space-y-3">
        <TextField
          label="What callers ask"
          value={question}
          onChange={setQuestion}
          field={valid.field("question", "Write the question.")}
          message={valid.error("question")}
          required
          readOnly={mutation.isPending}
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
          readOnly={mutation.isPending}
          maxLength={1000}
          multiline
        />
      </fieldset>
      {mutation.error ? <ProblemNotice what={notSaved(mutation.error)} error={mutation.error} /> : null}
      <FormButtons
        status={feedback.status}
        submitLabel={submitLabel}
        onCancel={onCancel}
      />
    </form>
  );
}

/** The Add area's two profile forms: each adds one entry to the end of its list. */
export function AddToProfile({ kind, allowed }: { kind: "offer" | "question"; allowed: boolean }) {
  const session = useClientSession();
  const profile = useBusinessProfile(session);
  const add = useChangeProfileList(session);
  const addFeedback = useActionFeedback(add, { errorDisplay: "inline" });
  if (profile.isLoading) return <Skeleton rows={2} label="Loading your business profile" />;
  // A later read that fails keeps the form and what is typed in it.
  if (!profile.data) {
    return (
      <ProblemNotice
        what="Your business profile did not load."
        error={profile.error ?? new Error("No answer yet.")}
        onRetry={() => void profile.refetch()}
      />
    );
  }
  const { wording, services } = profile.data;
  return kind === "offer" ? (
    <OfferForm
      wording={wording}
      priced={showsPrice(wording, services.map((s) => ({ price_inr: s.price_inr ?? "" })))}
      mutation={add}
      feedback={addFeedback}
      submitLabel="Add"
      disabled={!allowed}
      onSubmit={(item, clear) =>
        add.mutate({ section: "services", change: (list) => [...list, item] }, { onSuccess: clear })
      }
    />
  ) : (
    <QuestionForm
      mutation={add}
      feedback={addFeedback}
      submitLabel="Add"
      disabled={!allowed}
      placeholder={wording.examples.faq_question ?? undefined}
      onSubmit={(item, clear) =>
        add.mutate({ section: "faqs", change: (list) => [...list, item] }, { onSuccess: clear })
      }
    />
  );
}
