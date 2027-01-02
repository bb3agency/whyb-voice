"use client";

import { useCallback, useId, useRef, useState } from "react";
import { Pencil, Pin, Plus } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { PipMark } from "@/components/illustration/pip";
import { SavedTick } from "@/components/console/savedTick";
import { TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  PRIMARY_BUTTON,
  ProblemNotice,
  Skeleton,
  formatCountOf,
} from "@/components/ui";
import { VoiceButton } from "@/components/voiceButton";
import { useFormValidation } from "@/components/formValidation";
import { useBusinessCopy } from "@/lib/api/businessCopy";
import { type BusinessCapabilities, capabilitiesOf, quotesPrices } from "@/lib/businessCapabilities";
import { useClientSession } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { openAssistant } from "@/lib/copilot/launcher";
import { TAUGHT_FACT_MAX_CHARS } from "@/lib/textLimits";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { useVoiceWords } from "@/components/improvement/useVoiceWords";
import {
  isTeachingBusy,
  useDiscardTeaching,
  useOpenTeaching,
  useSaveTeaching,
  type TeachItem,
  type Teaching,
} from "@/lib/api/teach";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { useKnowledgeCopilot } from "./copilot";

/** What Pip is asked, in the words the owner sees in its ask box. */
export function teachRequest(words: string): string {
  return `Teach my agents this: ${words}`;
}
export const READ_FILE_REQUEST = "Read the photo or file I attach and teach my agents what it says.";

/** One row of the review, with what the owner decided about it. */
type ReviewItem = TeachItem & { key: number; keep: boolean };

/**
 * What is worth teaching this business's agents, lower case, by the same capability rules
 * as the starters below. The teach box's placeholder and the pinned facts' help both read it.
 */
export function factTopics(caps: BusinessCapabilities): string[] {
  return [
    ...(quotesPrices(caps) ? ["prices"] : []),
    caps.hasPremises !== false ? "timings" : "what you offer",
    ...(caps.takesOrders === true ? ["where you deliver"] : []),
    "what never to promise",
  ];
}

/**
 * Sentence starters offered before the account's own example has been written, and the box's
 * placeholder: they name what is worth teaching without putting a made-up price in the owner's
 * box. Prices only for a business not judged to quote none, delivery only for one judged to
 * take orders, opening hours only for one not judged to have no premises (G6-7).
 */
export function teachPrompts(caps: BusinessCapabilities): { starters: string[]; placeholder: string } {
  const starters = [
    ...(quotesPrices(caps) ? ["Our prices: "] : []),
    ...(caps.hasPremises !== false ? ["We are open "] : []),
    "We serve ",
    "Never promise ",
  ];
  const topics = factTopics(caps);
  const first = topics[0];
  topics[0] = first.charAt(0).toUpperCase() + first.slice(1);
  return { starters, placeholder: `${topics.join(", ")}…` };
}

/** The account's own example, one tappable sentence each; at most three, so the row stays one glance. */
export function exampleSentences(note: string | null | undefined): string[] {
  return (note ?? "")
    .split(/(?<=[.!?।])\s+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .slice(0, 3);
}

/**
 * THE TEACH BOX: the "Type or say it" way of the teach card (`AddArea`), asked of Pip since
 * D-821 (founder decision 9).
 *
 * The owner types it or says it, and "Teach this" prefills Pip with the words. Pip sorts
 * them into facts (every agent gets them; how calls behave is a line's or campaign's script,
 * D-1017), and they come back HERE for review: nothing is saved until the owner keeps it. A voice note is heard
 * first and its words land in the box, so a misheard price is caught before anything is
 * sorted. The examples are buttons that write into the box rather than placeholder text,
 * because a long grey sentence reads as something already filled in and vanishes on the
 * first keystroke.
 */
export function TeachBox({ allowed, reason }: { allowed: boolean; reason: string | null }) {
  const session = useClientSession();
  const eg = useVerticalExamples();
  const copy = useBusinessCopy(session);
  const open = useOpenTeaching(session);
  const [words, setWords] = useState("");
  // Handed to Pip, the words are safe with it; typed and not sent, they are only here.
  const [given, setGiven] = useState("");
  useUnsavedGuard(words.trim() !== "" && words.trim() !== given);
  // What the last save did, said beside the box it came back to (REDESIGN-2: saves are
  // confirmed where the person is looking, never by a toast).
  const [saved, setSaved] = useState<{ note: string; at: number } | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  const valid = useFormValidation();
  const teachField = valid.field("teach", "Write what your agents should know.");

  useKnowledgeCopilot({ body: words, given: given !== "" && words.trim() === given, setBody: setWords });

  // A voice note's words go into the box for the owner to check.
  const voice = useVoiceWords(
    session,
    useCallback((heard: string) => {
      setWords((current) => [current.trim(), heard].filter(Boolean).join("\n"));
      boxRef.current?.focus();
    }, []),
  );
  const listening = voice.listening;
  const current = open.data ?? null;
  const locked = !allowed || listening;
  // Only the account's own written example is offered as sentences; the per-trade fallback
  // carries a sample price that would read as this business's own.
  const ownExample = copy.data?.placeholders?.teach_note?.trim() ? eg.teachNote : null;
  const prompts = teachPrompts(capabilitiesOf(copy.data));
  const examples = ownExample ? exampleSentences(ownExample) : prompts.starters;
  const addExample = (text: string) => {
    setWords((now) => {
      const before = now.trimEnd();
      return before ? `${before}${ownExample ? " " : "\n"}${text}` : text;
    });
    const box = boxRef.current;
    if (box) {
      box.focus();
      // After React writes the value, so the caret lands at the end of the new words.
      requestAnimationFrame(() => box.setSelectionRange(box.value.length, box.value.length));
    }
  };

  return (
    <div className="space-y-3">
      {current && current.status === "ready" ? (
        <Review
          // Another teaching (sorted in a second tab) starts from its own facts, not the last one's.
          key={current.id}
          teaching={current}
          onSaved={(saveNote) => {
            setSaved({ note: saveNote, at: Date.now() });
            // Only the words Pip sorted: others, typed while it read a file, are still to be taught.
            setWords((now) => (now.trim() === given ? "" : now));
          }}
        />
      ) : current && isTeachingBusy(current.status) ? (
        <Working />
      ) : (
        <form
          className="space-y-3"
          noValidate
          onSubmit={valid.onSubmit(() => {
            setGiven(words.trim());
            openAssistant({ prompt: teachRequest(words.trim()) });
          })}
        >
          <label htmlFor={inputId} className="sr-only">
            What should your agents know?
          </label>
          {/* One well holding the words and both ways of putting them there (form-design: the
              mic belongs to the field it fills, not to the row of actions under it). The
              well, not the bare textarea, carries the focus and invalid states. */}
          <div
            className={`rounded-[0.875rem] border transition-[border-color,box-shadow] duration-(--duration-fast) ease-out focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 ${
              locked ? "border-line bg-surface-muted" : "border-(--button-line) bg-surface"
            } has-[textarea[aria-invalid=true]]:border-danger`}
          >
            <textarea
              {...teachField}
              required
              minLength={3}
              id={inputId}
              ref={(node) => {
                teachField.ref(node);
                boxRef.current = node;
              }}
              rows={3}
              value={words}
              onChange={(event) => setWords(event.target.value)}
              disabled={locked}
              placeholder={copy.isLoading ? undefined : prompts.placeholder}
              className="block min-h-24 max-h-72 w-full resize-none rounded-t-[0.875rem] [field-sizing:content] bg-transparent px-4 pt-3.5 pb-2 text-heading font-normal! text-ink placeholder:text-ink-faint focus:outline-none disabled:cursor-not-allowed"
            />
            <div data-voice className="flex flex-wrap items-center gap-2 px-3.5 pb-3.5">
              <VoiceButton
                disabled={locked}
                onRecorded={(blob) => {
                  setSaved(null);
                  voice.record(blob);
                }}
                onTypeInstead={() => boxRef.current?.focus()}
              />
              {listening ? (
                <span role="status" className="text-meta text-ink-muted">
                  <span className="text-shimmer">Listening…</span>
                </span>
              ) : null}
              {saved ? <SavedTick at={saved.at} /> : null}
              <button
                type="submit"
                className={`${PRIMARY_BUTTON} ml-auto`}
                disabled={locked}
                title={reason ?? undefined}
              >
                Teach this
              </button>
            </div>
          </div>
          {valid.error("teach")}
          {voice.error ? <ProblemNotice what="We did not get that recording." error={voice.error} /> : null}
          {voice.failure ? (
            <p role="alert" className="text-body text-ink">
              {voice.failure}
            </p>
          ) : null}
          {copy.isLoading ? (
            // The examples of this business are on their way; general ones would change under a finger.
            <div aria-hidden className="space-y-2">
              <span className="block h-5 w-36 rounded bg-ink/[0.06] motion-safe:animate-pulse" />
              <span className="block h-[34px] w-52 max-w-full rounded-full bg-ink/[0.06] motion-safe:animate-pulse touch:h-11" />
            </div>
          ) : examples.length ? (
            <div className={ownExample ? "space-y-2" : "flex flex-wrap items-center gap-x-2.5 gap-y-2"}>
              <p id={`${inputId}-ideas`} className="text-body text-ink-muted">
                {ownExample ? "Tap an example to start" : "Start with"}
              </p>
              <ul aria-labelledby={`${inputId}-ideas`} className="flex flex-wrap gap-2">
                {examples.map((text) => (
                  <li key={text} className="min-w-0 max-w-full">
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => addExample(text)}
                      className="press inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-muted px-3 py-1.5 text-left text-meta text-ink [&:not(:disabled)]:hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:text-ink-faint touch:min-h-11"
                    >
                      <Plus aria-hidden className="h-3.5 w-3.5 shrink-0 text-brand-strong" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{text.trim()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {saved ? (
            <p className="text-meta text-ink-muted">{saved.note}</p>
          ) : (
            <p className="flex items-start gap-2 text-body text-ink">
              <PipMark size={18} className="mt-0.5 shrink-0" />
              <span>{ASSISTANT_NAME} sorts it into facts. You check each one before it is saved.</span>
            </p>
          )}
        </form>
      )}
      {open.error ? (
        <ProblemNotice
          what="We could not check for facts waiting for you."
          error={open.error}
          onRetry={() => void open.refetch()}
        />
      ) : null}
    </div>
  );
}

function Working() {
  const label = `${ASSISTANT_NAME} is sorting it…`;
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-body text-ink-muted" aria-hidden>
        <PipMark size={16} thinking className="shrink-0" />
        {label}
      </p>
      <Skeleton rows={3} label={label} />
    </div>
  );
}

function Review({
  teaching,
  onSaved,
}: {
  teaching: Teaching;
  /** Called with what the save means for the agents, in one sentence. */
  onSaved: (note: string) => void;
}) {
  const session = useClientSession();
  const save = useSaveTeaching(session);
  const discard = useDiscardTeaching(session);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const discardFeedback = useActionFeedback(discard, { errorDisplay: "inline" });
  const [items, setItems] = useState<ReviewItem[]>(() =>
    teaching.items.map((item, key) => ({ ...item, key, keep: true })),
  );
  useUnsavedGuard(
    items.some((item, at) => {
      const found = teaching.items[at];
      return !item.keep || item.text !== found?.text || Boolean(item.pinned) !== Boolean(found?.pinned);
    }) && !save.isSuccess && !discard.isSuccess,
  );
  const kept = items.filter((item) => item.keep && item.text.trim());
  const facts = kept.length;

  const update = (key: number, patch: Partial<ReviewItem>) =>
    setItems((all) => all.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  const summary = `${facts} fact${facts === 1 ? "" : "s"}`;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[0.5625rem] bg-brand-soft">
          <PipMark size={20} />
        </span>
        <div className="min-w-0">
          <h3 className="text-heading text-ink">{items.length > 0 ? `${ASSISTANT_NAME} found ${formatCountOf(items.length, "fact")}` : `${ASSISTANT_NAME} found no facts`}</h3>
          <p className="text-body text-ink-muted">Nothing is saved until you press Save.</p>
        </div>
      </div>
      {teaching.note ? <p className="text-meta text-ink-muted">{teaching.note}</p> : null}
      {items.length === 0 ? (
        <p className="text-body text-ink-muted">Nothing to keep in that.</p>
      ) : (
        <ul className="divide-y divide-line" aria-label="Check what we found">
          {items.map((item) => (
            <ReviewRow key={item.key} item={item} onChange={(patch) => update(item.key, patch)} />
          ))}
        </ul>
      )}

      {save.error ? <ProblemNotice what="Could not save the facts." error={save.error} /> : null}
      {discard.error ? <ProblemNotice what="Could not discard the facts." error={discard.error} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <ActionButton
          status={saveFeedback.status}
          pendingLabel="Saving…"
          successLabel="Saved"
          disabled={discard.isPending}
          waitingFor={
            kept.length === 0 ? "Keep at least one item." : null
          }
          onClick={() =>
            save.mutate(
              {
                id: teaching.id,
                items: kept.map(({ text, pinned }) => ({
                  kind: "fact" as const,
                  text: text.trim(),
                  pinned: Boolean(pinned),
                })),
              },
              { onSuccess: () => onSaved("Your agents know this in a minute or two.") },
            )
          }
        >
          {kept.length ? `Save ${summary}` : "Save"}
        </ActionButton>
        <ActionButton
          variant="secondary"
          status={discardFeedback.status}
          successLabel="Discarded"
          disabled={save.isPending}
          onClick={() => discardFeedback.run(teaching.id)}
        >
          Discard
        </ActionButton>
      </div>
    </div>
  );
}

function ReviewRow({
  item,
  onChange,
}: {
  item: ReviewItem;
  onChange: (patch: Partial<ReviewItem>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const id = useId();
  const mark = "size-4 shrink-0";
  return (
    <li className={`py-3 ${item.keep ? "" : "text-ink-muted"}`}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <input
          id={`${id}-keep`}
          type="checkbox"
          checked={item.keep}
          onChange={(event) => onChange({ keep: event.target.checked })}
          className="mt-0.5 touch:-mt-0.5"
          aria-label={`Keep: ${item.text}`}
        />
        <div className="min-w-0 flex-1 basis-60">
          {editing ? (
            <textarea
              aria-label="Edit"
              rows={2}
              maxLength={TAUGHT_FACT_MAX_CHARS}
              value={item.text}
              onChange={(event) => onChange({ text: event.target.value })}
              onBlur={() => setEditing(false)}
              className={`${FIELD} mt-0`}
            />
          ) : (
            <p className={`text-body [overflow-wrap:anywhere] ${item.keep ? "text-ink" : ""}`}>{item.text}</p>
          )}
          {item.pinned && item.keep ? (
            <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-meta text-ink">
              <Pin aria-hidden className="size-3.5 shrink-0 text-brand-strong" />
              On every call
            </p>
          ) : null}
        </div>
        {item.keep ? (
          <div className="-my-1 flex gap-x-4 max-sm:basis-full max-sm:pl-7">
            <button
              type="button"
              className={TEXT_ACTION}
              // Pressing Done blurred the box first, which closed it and turned this into
              // Edit before the click landed, so the click opened it again.
              onMouseDown={(event) => {
                if (editing) event.preventDefault();
              }}
              onClick={() => setEditing(!editing)}
            >
              <Pencil aria-hidden className={mark} />
              {editing ? "Done" : "Edit"}
            </button>
            <button type="button" aria-pressed={Boolean(item.pinned)} className={TEXT_ACTION} onClick={() => onChange({ pinned: !item.pinned })}>
              <Pin aria-hidden className={mark} />
              {item.pinned ? "Unpin" : "Pin"}
            </button>
          </div>
        ) : null}
      </div>
    </li>
  );
}
