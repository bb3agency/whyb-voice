"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";

import { StatusPill, sentenceCase } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RadioGroup } from "@/components/arc/radio-group";
import { Drawer } from "@/components/console/drawer";
import { CopyButton } from "@/components/interior/copy-button";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import {
  Disclosure,
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatISTDate,
  type NoticeTone,
} from "@/components/ui";
import {
  useMarkDeletionSent,
  useRecordDeletionAnswer,
  useVendorDeletions,
  type VendorAnswer,
  type VendorDeletion,
} from "@/lib/api/vendorDeletions";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { DRAWER_FIELDS, DRAWER_FORM, FormFoot } from "./FormFoot";
import type { OpsAccess } from "./opsAccess";
import { ToolFold, Wrong } from "./ToolFold";
import { useNextRow } from "./useNextRow";

/**
 * COPIES ONLY A VENDOR CAN DELETE. Primary job: *ask for each one, then record the answer.*
 *
 * An erasure removes everything we hold and leaves a row here for each vendor whose copy no API
 * reaches (`runbooks/processor-erasure.md`). Nothing is sent from here: the operator sends the
 * message, so the drawer gives them its words and the vendor's ids to paste, then the two steps
 * in the order the server accepts them.
 */
export function VendorDeletionsPanel({ access }: { access: OpsAccess }) {
  const board = useVendorDeletions(access.allowed);
  const [openId, setOpenId] = useState<string | null>(null);
  const waiting = board.data?.waiting ?? [];
  const next = useNextRow(
    waiting.map((row) => row.task_id),
    openId,
    () => setOpenId(null),
  );
  if (!access.allowed) return null;
  const open = waiting.find((row) => row.task_id === openId);
  return (
    <ToolFold
      id="vendor-deletions"
      title="Deletions to ask for"
      read={board.error ? "failed" : board.data ? "read" : "reading"}
      tone="results"
      icon={Trash2}
      value={waiting.length === 0 ? "Nothing to ask for" : <Waiting rows={waiting} />}
      chip={waiting.some(isLate) ? "Late" : waiting.length > 0 ? "Look" : null}
      done={waiting.length === 0}
      description="Copies only the vendor can delete. Ask in writing, then record the answer."
      info={
        <p>
          We have deleted everything we hold for these people and clients. Do not tell anyone a
          vendor&apos;s copy is gone until it is confirmed here.
        </p>
      }
    >
      {board.data && <ReadAgainFailed className="mb-4" what="The deletions did not refresh." read={board} />}
      {!board.data ? (
        board.error ? (
          <ProblemNotice error={board.error} what="The deletions to ask for did not load." onRetry={() => void board.refetch()} />
        ) : (
          <Skeleton rows={2} />
        )
      ) : (
        <div className="space-y-4">
          {waiting.length === 0 ? (
            <p ref={next.empty} tabIndex={-1} className="text-body text-ink-muted outline-none">
              Nothing to ask for.
            </p>
          ) : (
            <ul className="divide-y divide-line" aria-label="Deletions to ask for">
              {waiting.map((row) => (
                <li key={row.task_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 basis-full sm:flex-1 sm:basis-60">
                    <p className="text-body font-semibold text-ink">{row.holder}</p>
                    <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
                      {sentenceCase(scopeWords(row))}. Erased here {formatISTDate(row.opened_at)}.
                    </p>
                  </div>
                  <StatusPill tone={stateOf(row).tone}>{stateOf(row).text}</StatusPill>
                  <button
                    type="button"
                    ref={next.control(row.task_id)}
                    className={SECONDARY_BUTTON_SM}
                    aria-label={`${row.status === "open" ? "Ask" : "Record the answer of"} ${row.holder} about ${scopeWords(row)}`}
                    onClick={() => setOpenId(row.task_id)}
                  >
                    {row.status === "open" ? "Ask" : "Record the answer"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {board.data.answered.length > 0 && (
            <Disclosure
              variant="inline"
              // The panel's own foot follows, so the fold adds none.
              className="[&>div]:pb-0!"
              headingLevel={3}
              title={`Answered in the last ${board.data.answered_shown_days} days (${board.data.answered.length})`}
            >
              <ul className="mt-2 divide-y divide-line">
                {board.data.answered.map((row) => (
                  <li key={row.task_id} className="space-y-1 py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <p className="text-body text-ink">
                        {row.holder}, {scopeWords(row)}
                      </p>
                      <StatusPill tone={row.status === "confirmed" ? "ok" : "stop"}>
                        {row.status === "confirmed" ? "Deleted" : "Refused"}
                      </StatusPill>
                      <span className="text-meta text-ink-muted">{formatISTDate(row.answered_at)}</span>
                    </div>
                    {row.note && (
                      <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{row.note}</p>
                    )}
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
        </div>
      )}
      {open && <DeletionDrawer key={open.task_id} row={open} onClose={() => setOpenId(null)} />}
    </ToolFold>
  );
}

function scopeWords(row: VendorDeletion): string {
  return row.scope === "one_person" ? `one caller of ${row.client}` : `everything of ${row.client}`;
}

const isLate = (row: VendorDeletion) => new Date(row.due_at).getTime() < Date.now();

/** "1 not asked, 2 no answer": red where the asking itself is late or may not have gone. */
function Waiting({ rows }: { rows: VendorDeletion[] }) {
  const unsure = rows.filter((row) => row.email_unconfirmed).length;
  const unasked = rows.filter((row) => row.status === "open" && !row.email_unconfirmed);
  const asked = rows.length - unsure - unasked.length;
  const words = unasked.length > 0 ? `${unasked.length} not asked` : null;
  return (
    <>
      {unsure > 0 ? <Wrong>{unsure} may not have been sent</Wrong> : null}
      {unsure > 0 && words ? ", " : null}
      {words && unasked.some(isLate) ? <Wrong>{words}</Wrong> : words}
      {asked > 0 ? `${unsure > 0 || words ? ", " : ""}${asked} no answer` : null}
    </>
  );
}

function stateOf(row: VendorDeletion): { text: string; tone: NoticeTone } {
  const late = isLate(row);
  if (row.email_unconfirmed) return { text: "Email may not have gone", tone: "stop" };
  if (row.status === "open") return { text: late ? "Not asked, late" : "Not asked", tone: late ? "stop" : "warn" };
  return { text: late ? "No answer, late" : "Waiting for an answer", tone: late ? "warn" : "neutral" };
}

function messageOf(row: VendorDeletion): string {
  return row.vendor_refs.length === 0 ? row.ask : `${row.ask}\n\n${row.vendor_refs.join("\n")}`;
}

function DeletionDrawer({ row, onClose }: { row: VendorDeletion; onClose: () => void }) {
  const holder = row.holder.replace(/^The /, "the ");
  // Recording that it was sent turns this same drawer into the next step.
  const [openedOn] = useState(row.status);
  return (
    <Drawer
      open
      onClose={onClose}
      title={row.status === "open" ? `Ask ${holder}` : `The answer from ${holder}`}
      description={`About ${scopeWords(row)}.`}
    >
      {row.status === "open" ? (
        <SentStep row={row} onClose={onClose} />
      ) : (
        <AnswerStep row={row} onClose={onClose} arrived={openedOn === "open"} />
      )}
    </Drawer>
  );
}

function AskedMessage({ row }: { row: VendorDeletion }) {
  return (
    <section aria-labelledby="deletion-message" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id="deletion-message" className="text-body font-semibold text-ink">
          {row.status === "open" ? "What to send" : "What was asked"}
        </h3>
        <CopyButton value={messageOf(row)} label="Copy the message" variant="text" />
      </div>
      <p className="text-body text-ink">{row.ask}</p>
      {row.vendor_refs.length > 0 && (
        <ul
          aria-label="Ids to quote"
          className="max-h-40 space-y-0.5 overflow-y-auto border-l-2 border-line pl-3 font-mono text-meta text-ink-muted [overflow-wrap:anywhere]"
        >
          {row.vendor_refs.map((ref) => (
            <li key={ref}>{ref}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SentStep({ row, onClose }: { row: VendorDeletion; onClose: () => void }) {
  const sent = useMarkDeletionSent(row);
  const feedback = useActionFeedback(sent, { errorDisplay: "inline" });
  const [reference, setReference] = useState("");
  useUnsavedGuard(reference.trim() !== "");
  return (
    <form
      className={DRAWER_FORM}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!sent.isPending) sent.mutate(reference);
      }}
    >
      <div className={DRAWER_FIELDS}>
        <AskedMessage row={row} />
        {row.email_unconfirmed && (
          <p className="text-meta text-ink-muted">
            Not sure this email went. Check sent mail for {row.task_id}; if missing, send it
            yourself. It is not emailed again by itself.
          </p>
        )}
        <label className="block">
          <span className={FIELD_LABEL}>Their ticket number (optional)</span>
          <input
            className={FIELD}
            value={reference}
            maxLength={200}
            onChange={(event) => setReference(event.target.value)}
          />
        </label>
      </div>
      <FormFoot problem={sent.error ? <ProblemNotice error={sent.error} /> : null} onCancel={onClose}>
        <ActionButton type="submit" status={feedback.status} pendingLabel="Saving…" successLabel="Saved">
          I have sent it
        </ActionButton>
      </FormFoot>
    </form>
  );
}

function AnswerStep({
  row,
  onClose,
  arrived,
}: {
  row: VendorDeletion;
  onClose: () => void;
  /** True when this step took the place of the one before it, under the reader's finger. */
  arrived: boolean;
}) {
  const answer = useRecordDeletionAnswer(row);
  const feedback = useActionFeedback(answer, {
    errorDisplay: "inline",
    successToast: (_data, sent) => (sent.outcome === "confirmed" ? "Recorded as deleted" : "Recorded as refused"),
  });
  const [outcome, setOutcome] = useState<VendorAnswer["outcome"] | null>(null);
  const [note, setNote] = useState("");
  useUnsavedGuard(outcome !== null || note.trim() !== "");
  const sentLine = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (arrived) sentLine.current?.focus();
  }, [arrived]);
  const missing =
    outcome === null ? "Choose what they answered." : note.trim().length < 3 ? "Add the proof." : null;
  return (
    <form
      className={DRAWER_FORM}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (outcome === null || missing !== null || answer.isPending) return;
        answer.mutate({ outcome, note: note.trim() }, { onSuccess: onClose });
      }}
    >
      <div className={DRAWER_FIELDS}>
        <p ref={sentLine} tabIndex={-1} className="text-meta text-ink-muted outline-none">
          Sent {formatISTDate(row.requested_at)}
          {row.emailed_to ? ` by email to ${row.emailed_to}` : ""}
          {row.vendor_reference ? `, ticket ${row.vendor_reference}` : ""}.
        </p>
        <AskedMessage row={row} />
        <RadioGroup
          label="What they answered"
          options={[
            { value: "confirmed", label: "Deleted", hint: "They wrote that it is gone." },
            { value: "refused", label: "Refused", hint: "They said they cannot. Tell the client." },
          ]}
          value={outcome}
          onChange={(value) => setOutcome(value === "confirmed" ? "confirmed" : "refused")}
        />
        <label className="block">
          <span className={FIELD_LABEL}>Proof</span>
          <textarea
            className={FIELD}
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <span className={FIELD_HINT}>What they wrote, the date, and where the message is kept. Cannot be changed later.</span>
        </label>
      </div>
      <FormFoot
        problem={answer.error ? <ProblemNotice error={answer.error} /> : null}
        note={missing}
        onCancel={onClose}
      >
        <ActionButton
          type="submit"
          status={feedback.status}
          pendingLabel="Saving…"
          successLabel="Saved"
          disabled={missing !== null}
        >
          Save the answer
        </ActionButton>
      </FormFoot>
    </form>
  );
}
