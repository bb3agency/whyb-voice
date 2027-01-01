"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, CircleAlert, MessageSquareText, Pin } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { RowMenu, type MenuItem } from "@/components/arc/menu";
import { ConfirmDialog } from "@/components/confirmDialog";
import { InfoTip } from "@/components/console/infoTip";
import { TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { useFormValidation } from "@/components/formValidation";
import { FIELD, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON, formatCount } from "@/components/ui";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import {
  useAddFact,
  useEditFact,
  useRemoveFact,
  useReorderPinned,
  type Fact,
  type PinnedNotYetOn,
} from "@/lib/api/teach";
import { FACT_MAX_CHARS, FACT_QUESTION_MAX_CHARS } from "@/lib/textLimits";
import { useDirtyReport, useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useVerticalExamples } from "@/lib/useVerticalExamples";

import { CARD_END, GoOn, TINT_ROWS, WhiteCard } from "./cards";
import { ANCHORS } from "./tally";

/** What is on every call, and its order: these win over anything else the agents know. */
export function PinnedFacts({
  facts,
  all,
  canWrite,
  filtered,
  notYetOn,
  topics,
  onHold,
  adding,
  onAdding: setAdding,
}: {
  facts: readonly Fact[];
  all: Fact[];
  canWrite: boolean;
  filtered: boolean;
  /** Agents whose live instructions do not carry these facts yet, with the server's reason. */
  notYetOn: PinnedNotYetOn[];
  /** What is worth pinning, for this business. */
  topics: string;
  onHold: Hold;
  /** The form to pin a new one is open. */
  adding: boolean;
  onAdding: (open: boolean) => void;
}) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const reorder = useReorderPinned(session);
  // The refusal is drawn above the list; the new order is the success.
  const reorderFeedback = useActionFeedback(reorder, { errorDisplay: "inline" });
  /** Which arrow was pressed, so only that one shows the move's state. */
  const [pressed, setPressed] = useState<string | null>(null);

  const move = (index: number, by: -1 | 1) => {
    const ids = all.map((f) => f.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    setPressed(`${moved}:${by}`);
    reorderFeedback.run(ids);
  };
  // The row that moved takes its button to a new place, and at either end that button goes
  // dead: focus goes with the fact, to the arrow that can still be pressed.
  const list = useRef<HTMLOListElement>(null);
  const order = all.map((f) => f.id).join();
  const lastOrder = useRef(order);
  useEffect(() => {
    if (lastOrder.current === order) return;
    lastOrder.current = order;
    if (!pressed) return;
    const [id, by] = pressed.split(":");
    const arrows = [...(list.current?.querySelectorAll<HTMLButtonElement>(`[data-moves="${id}"]`) ?? [])];
    const own = arrows[by === "-1" ? 0 : 1];
    const at = document.activeElement;
    if (at !== document.body && at !== own) return;
    const usable = (arrow: HTMLButtonElement) =>
      !arrow.disabled && arrow.getAttribute("aria-disabled") !== "true";
    (own && usable(own) ? own : arrows.find(usable))?.focus();
  }, [order, pressed]);
  const arrowStatus = (id: string, by: -1 | 1) =>
    pressed === `${id}:${by}` ? reorderFeedback.status : "idle";

  return (
    <div id={ANCHORS.pinned} className="grid min-w-0 scroll-mt-24">
      <TintCard
        icon={Pin}
        place="green"
        title="On every call, before anything else"
        end={
          <InfoTip label="pinned facts" align="end">
            <p>Every agent uses these on every call, over anything else. Keep them short: {topics}.</p>
          </InfoTip>
        }
      >
        {reorder.error ? (
          <div className="mt-3">
            <ProblemNotice what="Could not change the order." error={reorder.error} />
          </div>
        ) : null}
        {facts.length === 0 ? (
          adding ? null : (
            <p className="mt-3 text-body text-ink-muted">Nothing pinned yet. Pin what no agent may forget.</p>
          )
        ) : (
          <ol ref={list} className={`mt-2 ${TINT_ROWS}`} aria-label="Pinned facts">
            {facts.map((fact) => {
              const index = all.findIndex((f) => f.id === fact.id);
              return (
                <FactRow
                  key={fact.id}
                  fact={fact}
                  place={index >= 0 ? index + 1 : null}
                  canWrite={canWrite}
                  onHold={onHold}
                  ordering={
                    canWrite && !filtered && index >= 0 && all.length > 1
                      ? {
                          status: (by) => arrowStatus(fact.id, by),
                          up: index === 0 ? null : () => move(index, -1),
                          down: index === all.length - 1 ? null : () => move(index, 1),
                          busy: reorder.isPending,
                        }
                      : undefined
                  }
                />
              );
            })}
          </ol>
        )}
        {notYetOn.length > 0 ? (
          <ul className="mt-2 space-y-2 rounded-xl bg-surface px-3.5 py-3" aria-label="Agents that do not have these facts yet">
            {notYetOn.map((entry) => (
              <li key={entry.agent_id} className="flex items-start gap-2.5">
                <CircleAlert aria-hidden className={`mt-0.5 size-4.5 shrink-0 ${entry.reason === "on_the_way" ? "text-ink-muted" : "text-warn"}`} />
                <div className="min-w-0">
                  <p className={`text-body [overflow-wrap:anywhere] ${entry.reason === "on_the_way" ? "text-ink-muted" : "font-semibold text-ink"}`}>{entry.sentence}</p>
                  {entry.reason !== "on_the_way" ? (
                    <GoOn href={href(`/c/${session.orgSlug}/agents/${entry.agent_id}`)}>Open {entry.agent_name}</GoOn>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {adding ? (
          <div className="mt-3 rounded-xl bg-surface p-4">
            <PinnedForm onDone={() => setAdding(false)} />
          </div>
        ) : canWrite ? (
          <div className={CARD_END}>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setAdding(true)}>
              <Pin aria-hidden className="h-4 w-4" />
              Pin a fact
            </button>
          </div>
        ) : null}
      </TintCard>
    </div>
  );
}

/** Facts on the card before "See all". */
const FIRST_FACTS = 4;

/** The facts the owner wrote, and the way to the ones kept in Business details. */
export function OwnFacts({
  facts,
  total,
  state,
  inDetails,
  canWrite,
  filtered,
  onHold,
}: {
  facts: readonly Fact[];
  total: number;
  /** One state for the whole set, as the facts are published together (`/v1/kb/knows`). */
  state: string;
  /** Facts kept under their own names in Business details; null while they are not known. */
  inDetails: number | null;
  canWrite: boolean;
  filtered: boolean;
  onHold: Hold;
}) {
  const { session, href } = useClientRealm();
  const [all, setAll] = useState(false);
  const listId = useId();
  const shown = all || filtered ? facts : facts.slice(0, FIRST_FACTS);
  const more = facts.length > FIRST_FACTS && !filtered;
  return (
    <WhiteCard id={ANCHORS.facts} icon={MessageSquareText} place="sea" title="Facts you wrote" end={<FactsState state={state} any={total > 0} />}>
      {facts.length === 0 ? (
        <p className="mt-3 text-body text-ink-muted">Facts you write show here.</p>
      ) : (
        <ul id={listId} aria-label="Facts you wrote" className="mt-2 divide-y divide-line">
          {shown.map((fact) => (
            <FactRow key={fact.id} fact={fact} canWrite={canWrite} onHold={onHold} />
          ))}
        </ul>
      )}
      {more || (inDetails && !filtered) ? (
        <div className={CARD_END}>
          {more ? (
            <button type="button" className={TEXT_ACTION} aria-expanded={all} aria-controls={listId} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `See all ${formatCount(total)}`}
              <ChevronRight aria-hidden className={`size-4 shrink-0 ${all ? "-rotate-90" : ""}`} />
            </button>
          ) : null}
          {inDetails ? <GoOn href={href(`/c/${session.orgSlug}/settings/business#answers-facts`)}>{`${formatCount(inDetails)} more in Business details`}</GoOn> : null}
        </div>
      ) : null}
    </WhiteCard>
  );
}

function FactsState({ state, any }: { state: string; any: boolean }) {
  if (!any) return null;
  if (state === "publishing") return <span className="text-shimmer text-meta text-ink-muted">Reaching your agents…</span>;
  if (state === "in_review") return <StatusPill tone="warn">In review</StatusPill>;
  if (state === "live") return <StatusPill tone="ok">In use</StatusPill>;
  return null;
}

function PinnedForm({ onDone }: { onDone: () => void }) {
  const session = useClientSession();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const add = useAddFact(session);
  // The form closes on success, so the toast says it; a refusal stays here.
  const addFeedback = useActionFeedback(add, {
    errorDisplay: "inline",
    successToast: "Pinned. Agents always have it.",
  });
  const valid = useFormValidation();
  useUnsavedGuard(question.trim() !== "" || answer.trim() !== "");
  // A question and its answer written as one pair (D-827), so the answer always fits the
  // question shown above it.
  const eg = useVerticalExamples();
  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (add.isPending) return;
        add.mutate(
          { text: answer.trim(), question: question.trim() || null, pinned: true },
          { onSuccess: onDone },
        );
      })}
    >
      <div>
        <label htmlFor="pinned-question" className={FIELD_LABEL}>
          What callers ask (optional)
        </label>
        <input
          id="pinned-question"
          maxLength={FACT_QUESTION_MAX_CHARS}
          readOnly={add.isPending}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={eg.factQuestion}
          className={FIELD}
        />
      </div>
      <div>
        <label htmlFor="pinned-answer" className={FIELD_LABEL}>
          The fact
        </label>
        <textarea
          {...valid.field("fact", "Write the fact.")}
          required
          id="pinned-answer"
          maxLength={FACT_MAX_CHARS}
          rows={2}
          readOnly={add.isPending}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          placeholder={eg.factAnswer}
          className={FIELD}
        />
        {valid.error("fact")}
      </div>
      {add.error ? <ProblemNotice what="That fact was not pinned." error={add.error} /> : null}
      <div className="flex gap-2">
        <ActionButton
          type="submit"
          status={addFeedback.status}
          pendingLabel="Pinning…"
          successLabel="Pinned"
        >
          Pin it
        </ActionButton>
        <ActionButton variant="secondary" disabled={add.isPending} onClick={onDone}>
          Cancel
        </ActionButton>
      </div>
    </form>
  );
}

/** How a pinned fact is moved: `null` where it is already at that end. */
type Ordering = {
  status: (by: -1 | 1) => FeedbackStatus;
  up: (() => void) | null;
  down: (() => void) | null;
  busy: boolean;
};

/** Icon-only faces (null labels) keep an arrow its own width while it works. */
function Arrow({ id, by, ordering }: { id: string; by: -1 | 1; ordering: Ordering }) {
  const press = by === -1 ? ordering.up : ordering.down;
  const status = ordering.status(by);
  const Icon = by === -1 ? ArrowUp : ArrowDown;
  return (
    <ActionButton
      variant="text"
      className={`mx-0! px-1.5! [&:not(:disabled)]:text-ink-muted! ${press === null ? "opacity-35" : ""}`}
      aria-label={by === -1 ? "Move up" : "Move down"}
      data-moves={id}
      status={status}
      pendingLabel={null}
      successLabel={null}
      errorLabel={null}
      disabled={press === null || (ordering.busy && status !== "pending")}
      onClick={() => press?.()}
    >
      <Icon aria-hidden className="size-4.5" />
    </ActionButton>
  );
}

/**
 * A row that turns into a form and back: the form opens with the cursor in its first box, and closing it
 * gives focus back to the row's own menu.
 */
function useRowFocus(editing: boolean) {
  const row = useRef<HTMLLIElement>(null);
  const was = useRef(editing);
  useEffect(() => {
    if (was.current === editing) return;
    was.current = editing;
    row.current
      ?.querySelector<HTMLElement>(editing ? "input, textarea" : "[aria-haspopup=menu]")
      ?.focus({ preventScroll: !editing });
  }, [editing]);
  return row;
}

/** Told while a row holds typed words, so its list keeps it (`useHeldRows`). */
type Hold = (id: string, on: boolean) => void;

function FactRow({
  fact,
  place = null,
  canWrite,
  ordering,
  onHold,
}: {
  fact: Fact;
  /** Where a pinned one stands in the order agents are given them. */
  place?: number | null;
  canWrite: boolean;
  ordering?: Ordering;
  onHold: Hold;
}) {
  const session = useClientSession();
  const edit = useEditFact(session);
  const remove = useRemoveFact(session);
  // The form closes, or the row moves to the other list, so the toast says what happened.
  const editFeedback = useActionFeedback(edit, {
    errorDisplay: "inline",
    successToast: (_fact, sent) =>
      sent.pinned === undefined
        ? "Saved"
        : sent.pinned
          ? "Pinned. Agents always have it."
          : "Unpinned. It is with your other facts.",
  });
  const removeFeedback = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: "Fact removed",
  });
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(fact.text);
  const [question, setQuestion] = useState(fact.question ?? "");
  const valid = useFormValidation();
  const typed = editing && (text !== fact.text || question !== (fact.question ?? ""));
  useUnsavedGuard(typed);
  useDirtyReport(typed, (on) => onHold(fact.id, on));
  const row = useRowFocus(editing);
  const pinning = edit.isPending && !editing;
  // Each Edit starts from the fact as stored now, so text left by a Cancel, or a fact that
  // changed since (Pip, another tab, the server tidying a save), is never saved back over it.
  const startEditing = () => {
    setText(fact.text);
    setQuestion(fact.question ?? "");
    edit.reset();
    valid.reset();
    setEditing(true);
  };
  const stopEditing = () => {
    edit.reset();
    setEditing(false);
  };
  const items: MenuItem[] = [
    { id: "edit", label: "Edit", disabled: pinning, onSelect: startEditing },
    {
      id: "pin",
      label: fact.pinned ? "Unpin" : "Pin",
      disabled: pinning,
      onSelect: () => editFeedback.run({ id: fact.id, pinned: !fact.pinned }),
    },
    // The arrows stand on the row where there is room for them; on a phone they are here.
    ...(ordering
      ? [
          { id: "up", label: "Move up", disabled: !ordering.up || ordering.busy, onSelect: () => ordering.up?.() },
          { id: "down", label: "Move down", disabled: !ordering.down || ordering.busy, onSelect: () => ordering.down?.() },
        ]
      : []),
    {
      id: "remove",
      label: "Remove",
      tone: "danger",
      separated: true,
      disabled: pinning,
      onSelect: () => {
        remove.reset();
        setConfirming(true);
      },
    },
  ];

  return (
    <li ref={row} className="py-2.5">
      {editing ? (
        <form
          className="space-y-3"
          noValidate
          onSubmit={valid.onSubmit(() => {
            if (edit.isPending) return;
            edit.mutate(
              {
                id: fact.id,
                text: text.trim(),
                ...(fact.pinned ? { question: question.trim() } : {}),
              },
              { onSuccess: () => setEditing(false) },
            );
          })}
        >
          {fact.pinned ? (
            <div>
              <label htmlFor={`fact-question-${fact.id}`} className={FIELD_LABEL}>
                What callers ask (optional)
              </label>
              <input
                id={`fact-question-${fact.id}`}
                maxLength={FACT_QUESTION_MAX_CHARS}
                readOnly={edit.isPending}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                className={FIELD}
              />
            </div>
          ) : fact.question ? (
            <p className="text-meta text-ink-muted">{fact.question}</p>
          ) : null}
          <div>
            <label htmlFor={`fact-text-${fact.id}`} className={FIELD_LABEL}>
              The fact
            </label>
            <textarea
              {...valid.field("text", "Write the fact.")}
              required
              id={`fact-text-${fact.id}`}
              maxLength={FACT_MAX_CHARS}
              rows={2}
              // Words typed while it saves would go with the form when it closes.
              readOnly={edit.isPending}
              value={text}
              onChange={(event) => setText(event.target.value)}
              className={FIELD}
            />
            {valid.error("text")}
          </div>
          {edit.error ? <ProblemNotice what="Could not save that fact." error={edit.error} /> : null}
          <div className="flex gap-2">
            <ActionButton
              type="submit"
              status={editFeedback.status}
              pendingLabel="Saving…"
              successLabel="Saved"
            >
              Save
            </ActionButton>
            <ActionButton variant="secondary" disabled={edit.isPending} onClick={stopEditing}>
              Cancel
            </ActionButton>
          </div>
        </form>
      ) : (
        <div className="flex items-start gap-3">
          {place !== null ? (
            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-(--place) text-meta font-semibold tabular-nums text-surface">
              {place}
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            {fact.question ? <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{fact.question}</p> : null}
            <p className="text-body text-ink [overflow-wrap:anywhere]">
              {/* A pinned "Never" line is the owner's rule for the agents, not a fact to say. */}
              {fact.is_rule ? <b className="font-semibold">Rule: </b> : null}
              {fact.text}
            </p>
          </div>
          {canWrite ? (
            <div className="-my-1 flex shrink-0 items-center touch:-my-2.5">
              {ordering ? (
                <span className="mr-1 flex max-sm:hidden">
                  <Arrow id={fact.id} by={-1} ordering={ordering} />
                  <Arrow id={fact.id} by={1} ordering={ordering} />
                </span>
              ) : null}
              <RowMenu label={fact.question || fact.text} items={items} busy={pinning} />
            </div>
          ) : null}
        </div>
      )}
      {edit.error && !editing ? (
        <div className="mt-2">
          <ProblemNotice
            what={fact.pinned ? "That fact was not unpinned." : "That fact was not pinned."}
            error={edit.error}
          />
        </div>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title="Remove this fact?"
          confirmLabel="Remove it"
          pendingLabel="Removing…"
          status={removeFeedback.status}
          successLabel="Removed"
          error={remove.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => remove.mutate(fact.id, { onSuccess: () => setConfirming(false) })}
        >
          <p className="[overflow-wrap:anywhere]">{fact.text}</p>
          <p>Your agents stop using it.</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

