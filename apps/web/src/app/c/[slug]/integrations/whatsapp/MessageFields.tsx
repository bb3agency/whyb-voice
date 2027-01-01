"use client";

/**
 * What a WhatsApp message is made of, with the customer's view beside it (D-1162): its title, its
 * words with the details put in by a button, its small last line and what is tapped under it: one
 * button, or the two replies of a Follow-up (D-1418).
 *
 * AI IS ALWAYS AT HAND, and does one of three things the owner can see: writes the whole message,
 * tidies up what they typed, or fixes what Meta refused or would. They may say what they want in
 * their own words. What it writes is shown first, with anything it doubts, and goes into the box
 * only when the owner takes it; nothing reaches Meta but by Send to Meta (`MessageEditor`).
 */

import { Bold, Italic, Plus, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { PressPill } from "@/components/console/pressPill";
import { FieldMessage } from "@/components/formValidation";
import { FIELD, FIELD_HINT, FIELD_LABEL, NoticeBox, ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import { MessagePreview } from "@/components/whatsapp/MessagePreview";
import type { Session } from "@/lib/api/client";
import { useAskForWording, type WhatsAppAccount, type WordingRequest } from "@/lib/api/whatsapp";
import { lookup } from "@/lib/lookup";
import {
  BODY_MAX,
  BUTTON_TEXT_MAX,
  FOLLOW_UP_REPLIES,
  REPLY_TEXT_MAX,
  TITLE_MAX,
  buttonProblem,
  detailsIn,
  inserted,
  mark,
  problemOf,
  toggled,
  type Detail,
  type MessageButton,
  type MessageDraft,
} from "@/lib/whatsappMessage";

const TOOL =
  "press inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md border border-line px-2 text-meta font-semibold text-ink [&:not(:disabled)]:hover:bg-ink/[0.04] disabled:cursor-default disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 touch:min-w-11";

/** The words: styles, the details to put in, and the first thing wrong with them. */
function WordsBox({
  value,
  onChange,
  details,
  problem,
  onAddDetail,
}: {
  value: string;
  onChange: (next: string) => void;
  details: readonly Detail[];
  problem: string | null;
  onAddDetail?: (detail: Detail) => void;
}) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [adding, setAdding] = useState(false);
  const used = new Set(detailsIn(value, details).map((d) => d.label));
  const put = (text: string, from: number, to = from) => {
    onChange(text);
    // After the new words are drawn; before, the cursor jumps to their end.
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(from, to);
    });
  };
  const chosen = () =>
    [box.current?.selectionStart ?? value.length, box.current?.selectionEnd ?? value.length] as const;
  const style = (sign: string) => {
    const next = toggled(value, ...chosen(), sign);
    put(next.text, next.from, next.to);
  };
  const insert = (label: string) => {
    const next = inserted(value, ...chosen(), mark(label));
    put(next.text, next.at);
  };
  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <label htmlFor={id} className={FIELD_LABEL}>
          The message
        </label>
        <div className="flex gap-1.5 pb-1.5">
          <button type="button" className={TOOL} aria-label="Bold" onClick={() => style("*")}>
            <Bold aria-hidden className="h-4 w-4" />
          </button>
          <button type="button" className={TOOL} aria-label="Italic" onClick={() => style("_")}>
            <Italic aria-hidden className="h-4 w-4" />
          </button>
        </div>
      </div>
      <textarea
        ref={box}
        id={id}
        className={`${FIELD} min-h-44 leading-relaxed`}
        value={value}
        maxLength={BODY_MAX + 400}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {problem && <FieldMessage id={`${id}-problem`}>{problem}</FieldMessage>}
      {(details.length > 0 || onAddDetail) && (
        <div className="mt-3">
          <p className="text-meta text-ink-muted">Tap to add a detail that changes for each customer.</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {details.map((d) => (
              <button
                key={d.label}
                type="button"
                className={TOOL}
                disabled={used.has(d.label)}
                onClick={() => insert(d.label)}
              >
                {!used.has(d.label) && <Plus aria-hidden className="h-3.5 w-3.5" />}
                {d.label}
              </button>
            ))}
            {onAddDetail && !adding && (
              <button type="button" className={TOOL} onClick={() => setAdding(true)}>
                <Plus aria-hidden className="h-3.5 w-3.5" />
                Another detail
              </button>
            )}
          </div>
          {onAddDetail && adding && (
            <NewDetail
              taken={details}
              onCancel={() => setAdding(false)}
              onAdd={(detail) => {
                onAddDetail(detail);
                setAdding(false);
                insert(detail.label);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function NewDetail({
  taken,
  onAdd,
  onCancel,
}: {
  taken: readonly Detail[];
  onAdd: (detail: Detail) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState("");
  const [example, setExample] = useState("");
  const name = label.replace(/[[\]{}\n]/g, "").trim();
  const ready = Boolean(name && example.trim()) && !taken.some((d) => d.label === name);
  return (
    <div className="mt-3 grid gap-3 rounded-card border border-line p-3 grid-cols-1 sm:grid-cols-2">
      <label className="block min-w-0">
        <span className={FIELD_LABEL}>What is it?</span>
        <input
          className={FIELD}
          value={label}
          maxLength={40}
          placeholder="Order number"
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <label className="block min-w-0">
        <span className={FIELD_LABEL}>An example</span>
        <input
          className={FIELD}
          value={example}
          maxLength={60}
          placeholder="A-1042"
          onChange={(e) => setExample(e.target.value)}
        />
      </label>
      <div className="flex gap-2 sm:col-span-2">
        <button
          type="button"
          className={SECONDARY_BUTTON_SM}
          disabled={!ready}
          onClick={() => onAdd({ label: name, example: example.trim() })}
        >
          Add it
        </button>
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** What is put under the words. Two reply buttons are given to a message as it is first made: Meta
 *  approves them with it, and the server takes none added later. */
const KINDS = [
  { kind: "", label: "No button" },
  { kind: "replies", label: "Two reply buttons" },
  { kind: "call", label: "Call us" },
  { kind: "link", label: "Open a web page" },
] as const;

/** What a tap on each of the two does, by its place (`follow_ups/replies`). */
const REPLY_JOBS = [
  { label: "First button", does: "Books a call for them, as they asked." },
  { label: "Second button", does: "Ends the Follow-up for them, kindly." },
] as const;

function ReplyFields({ value, problem, problemId, onChange }: { value: Extract<MessageButton, { kind: "replies" }>; problem: string | null; problemId: string; onChange: (next: MessageButton) => void }) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {REPLY_JOBS.map(({ label, does }, i) => (
          <label key={label} className="block min-w-0">
            <span className={FIELD_LABEL}>{label}</span>
            <input
              className={FIELD}
              value={value.texts[i] ?? ""}
              maxLength={REPLY_TEXT_MAX}
              aria-invalid={problem ? true : undefined}
              aria-describedby={`${problemId}-job-${i}${problem ? ` ${problemId}-problem` : ""}`}
              onChange={(e) => onChange({ ...value, texts: value.texts.map((was, k) => (k === i ? e.target.value : was)) })}
            />
            <span id={`${problemId}-job-${i}`} className={FIELD_HINT}>
              {does}
            </span>
          </label>
        ))}
      </div>
      {problem ? <FieldMessage id={`${problemId}-problem`}>{problem}</FieldMessage> : <p className={FIELD_HINT}>They work when a Follow-up sends this message.</p>}
    </div>
  );
}

function ButtonFields({
  value,
  onChange,
  phone,
  replies,
}: {
  value: MessageButton | null;
  onChange: (next: MessageButton | null) => void;
  phone: string;
  /** `new`: it can be given the two. `held`: it has the two, and keeps them. Null: neither. */
  replies: "new" | "held" | null;
}) {
  const id = useId();
  const problem = buttonProblem(value);
  if (value?.kind === "replies" && replies === "held") {
    return (
      <fieldset className="rounded-[1.125rem] bg-(--place-tint) p-4" data-place="evening">
        <legend className="float-left mb-3 text-body font-semibold text-(--place)">Buttons under it</legend>
        <div className="clear-both">
          <ReplyFields value={value} problem={problem} problemId={id} onChange={onChange} />
        </div>
      </fieldset>
    );
  }
  if (value?.kind === "replies" && replies === null) {
    return (
      <fieldset className="space-y-3">
        <legend className={FIELD_LABEL}>Buttons your customer can tap</legend>
        {value.texts.map((text, i) => (
          <input
            key={i}
            className={FIELD}
            value={text}
            maxLength={REPLY_TEXT_MAX}
            aria-label={`Button ${i + 1}`}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(e) =>
              onChange({ ...value, texts: value.texts.map((was, k) => (k === i ? e.target.value : was)) })
            }
          />
        ))}
        {problem ? (
          <FieldMessage id={`${id}-problem`}>{problem}</FieldMessage>
        ) : (
          <p className={FIELD_HINT}>Change the words only. Each button keeps its job.</p>
        )}
      </fieldset>
    );
  }
  const choose = (kind: string) => {
    if (kind === "call") onChange({ kind, text: "Call us", value: phone });
    else if (kind === "link") onChange({ kind, text: "Open our page", value: "" });
    else if (kind === "replies") onChange(FOLLOW_UP_REPLIES);
    else onChange(null);
  };
  return (
    <div className="space-y-3.5 rounded-[1.125rem] bg-(--place-tint) p-4" data-place="evening">
      <fieldset>
        <legend className="mb-3 text-body font-semibold text-(--place)">Buttons under it</legend>
        <div className="flex flex-wrap gap-2">
          {KINDS.filter(({ kind }) => kind !== "replies" || replies === "new").map(({ kind, label }) => (
            <PressPill key={kind} type="radio" name={`${id}-kind`} pressed={(value?.kind ?? "") === kind} onPress={() => choose(kind)}>
              {label}
            </PressPill>
          ))}
        </div>
      </fieldset>
      {value?.kind === "replies" ? <ReplyFields value={value} problem={problem} problemId={id} onChange={onChange} /> : null}
      {value && value.kind !== "replies" && (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2">
          <label className="block min-w-0">
            <span className={FIELD_LABEL}>Button words</span>
            <input
              className={FIELD}
              value={value.text}
              maxLength={BUTTON_TEXT_MAX}
              onChange={(e) => onChange({ ...value, text: e.target.value })}
            />
          </label>
          <div className="min-w-0">
            <label htmlFor={id} className={FIELD_LABEL}>
              {value.kind === "call" ? "Phone number" : "Web address"}
            </label>
            <input
              id={id}
              className={FIELD}
              value={value.value}
              inputMode={value.kind === "call" ? "tel" : "url"}
              placeholder={value.kind === "call" ? "+91 98765 43210" : "https://yourbusiness.in"}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${id}-problem` : undefined}
              onChange={(e) => onChange({ ...value, value: e.target.value })}
            />
            {problem && <FieldMessage id={`${id}-problem`}>{problem}</FieldMessage>}
          </div>
        </div>
      )}
    </div>
  );
}

const FAILED: Record<string, string> = {
  allowance: "This month's AI help is used up.",
  not_written: "AI could not write this one. Add more words and try again.",
};

type Ask = WordingRequest["ask"];

/** Asks, waits, and shows what came back for the owner to take or leave. */
function AiHelp({
  session,
  state,
  request,
  details,
  button,
  onTake,
}: {
  session: Session;
  /** Nothing typed yet, something wrong, or words that could be sent. */
  state: "empty" | "wrong" | "right";
  request: (ask: Ask, wish: string) => WordingRequest;
  details: readonly Detail[];
  button: MessageButton | null;
  onTake: (words: Pick<MessageDraft, "title" | "message" | "footer">) => void;
}) {
  const help = useAskForWording(session);
  const id = useId();
  const [wish, setWish] = useState("");
  const [doing, setDoing] = useState<Ask>("write");
  const written = help.answer?.state === "ready" ? help.answer : null;
  const answer = useRef<HTMLDivElement>(null);
  const arrived = written?.id;
  // On a phone the answer is longer than the box it replaces, and its buttons land under the footer.
  useEffect(() => {
    if (arrived) answer.current?.scrollIntoView?.({ block: "nearest" });
  }, [arrived]);
  if (written) {
    const words = {
      title: written.title ?? "",
      message: written.message ?? "",
      footer: written.footer ?? "",
    };
    return (
      <div ref={answer} role="status" className="space-y-3 rounded-card border border-line p-3">
        <MessagePreview draft={{ ...words, button }} details={details} label="AI suggests" />
        {(written.check ?? []).length > 0 && (
          <div className="text-meta text-ink">
            <p className="font-semibold">Please check:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {(written.check ?? []).map((doubt) => (
                <li key={doubt}>{doubt}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            onClick={() => {
              onTake(words);
              help.clear();
            }}
          >
            Use this
          </button>
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={help.clear}>
            Keep mine
          </button>
        </div>
      </div>
    );
  }
  const offers: readonly (readonly [Ask, string])[] =
    state === "empty"
      ? [["write", "Write it for me"]]
      : state === "wrong"
        ? [["fix", "Fix it"], ["write", "Write a new one"]]
        : [["tidy", "Tidy it up"], ["write", "Write a new one"]];
  return (
    <div className="space-y-3 rounded-card border border-line p-3">
      <div>
        <label htmlFor={id} className={`${FIELD_LABEL} flex items-center gap-1.5`}>
          <Sparkles aria-hidden className="h-4 w-4 text-brand-strong dark:text-brand-bright" />
          Ask AI
        </label>
        <input
          id={id}
          className={FIELD}
          value={wish}
          maxLength={500}
          placeholder="Say parking is free. Keep it short."
          disabled={help.waiting}
          onChange={(e) => setWish(e.target.value)}
          // Enter asks; it must never send the message to Meta.
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (!help.waiting) {
              setDoing(offers[0][0]);
              help.ask(request(offers[0][0], wish.trim()));
            }
          }}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {offers.map(([ask, words]) => (
          <button
            key={ask}
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={help.waiting}
            onClick={() => {
              setDoing(ask);
              help.ask(request(ask, wish.trim()));
            }}
          >
            {help.waiting && doing === ask ? "Writing and checking…" : words}
          </button>
        ))}
      </div>
      {help.answer?.state === "failed" && (
        <p role="status" className="text-meta text-ink">
          {lookup(FAILED, help.answer.failure) ?? "AI did not answer. Try again in a minute."}
        </p>
      )}
      {help.error != null && <ProblemNotice error={help.error} />}
    </div>
  );
}

export function MessageFields({
  session,
  account,
  draft,
  onDraft,
  known,
  keep,
  takenOut = [],
  category,
  language,
  purpose,
  refused,
  onAddDetail,
  before,
  replies,
}: {
  session: Session;
  account: WhatsAppAccount;
  draft: MessageDraft;
  onDraft: (next: MessageDraft) => void;
  /** Every detail this message may hold. */
  known: readonly Detail[];
  /** The details it may not lose. */
  keep: readonly Detail[];
  /** The details the owner has taken out since opening it. */
  takenOut?: readonly Detail[];
  category: WordingRequest["category"];
  language: string;
  purpose: string;
  /** Why Meta refused the words as they stand, or null. */
  refused: string | null;
  onAddDetail?: (detail: Detail) => void;
  before?: ReactNode;
  /** Whether it can be given the two reply buttons of a Follow-up, or has them. */
  replies: "new" | "held" | null;
}) {
  const problem = problemOf(draft, { known, keep });
  const wrong = problem ?? refused;
  const state = !draft.message.trim() ? "empty" : wrong ? "wrong" : "right";
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,17rem)]">
      <div className="min-w-0 space-y-5">
        {refused && (
          <NoticeBox tone="stop" title="Meta did not approve this message." role="status">
            {refused}
          </NoticeBox>
        )}
        {before}
        <label className="block">
          <span className={FIELD_LABEL}>Title (optional)</span>
          <input
            className={FIELD}
            value={draft.title}
            maxLength={TITLE_MAX}
            onChange={(e) => onDraft({ ...draft, title: e.target.value })}
          />
        </label>
        <WordsBox
          value={draft.message}
          onChange={(message) => onDraft({ ...draft, message })}
          details={known}
          problem={problem}
          onAddDetail={onAddDetail}
        />
        {takenOut.length > 0 && (
          <p role="status" className="text-meta text-ink-muted">
            {`Taken out: ${takenOut.map((d) => d.label).join(", ")}. You can put it back any time.`}
          </p>
        )}
        {purpose && (
          <AiHelp
            key={language}
            session={session}
            state={state}
            details={known}
            button={draft.button}
            request={(ask, wish) => ({
              account_id: account.id,
              ask,
              wish,
              category,
              language,
              purpose,
              title: draft.title,
              message: draft.message,
              footer: draft.footer,
              keep: keep.map((d) => d.label),
              offer: known.filter((d) => !keep.includes(d)).map((d) => d.label),
              problem: wrong ?? "",
            })}
            onTake={(words) => onDraft({ ...draft, ...words })}
          />
        )}
        <label className="block">
          <span className={FIELD_LABEL}>Small last line (optional)</span>
          <input
            className={FIELD}
            value={draft.footer}
            maxLength={TITLE_MAX}
            onChange={(e) => onDraft({ ...draft, footer: e.target.value })}
          />
        </label>
        <ButtonFields
          value={draft.button}
          replies={replies}
          phone={account.display_phone_number ?? ""}
          onChange={(button) => onDraft({ ...draft, button })}
        />
      </div>
      <div className="min-w-0 lg:sticky lg:top-0 lg:self-start">
        <MessagePreview draft={draft} details={known} />
      </div>
    </div>
  );
}
