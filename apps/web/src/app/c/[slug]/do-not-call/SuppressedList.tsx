"use client";

import { memo, useEffect, useState } from "react";
import { Lock, PhoneOff } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { PickChip } from "@/components/callSentence";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { PlainCard } from "@/components/console/lightCards";
import { TEXT_ACTION, TEXT_ACTION_DANGER } from "@/components/console/section";
import {
  MonoValue,
  ProblemNotice,
  Skeleton,
  formatCount,
  formatIST,
  formatPhone,
} from "@/components/ui";
import { leavesDoubt } from "@/lib/api/afterWrite";
import { type Session } from "@/lib/api/client";
import { useActAccess } from "@/lib/api/hooks";
import {
  DNC_LIST_LIMIT,
  useDncList,
  useRemoveDncEntry,
  type DncEntry,
} from "@/lib/api/dnc";
import { lookup } from "@/lib/lookup";

import { RestoreDialog } from "./RestoreDialog";
import { SOURCE_COPY } from "./sources";
import { DNC_COPY as COPY, entriesLabel, showingLatest } from "./copy";
import { plainWords } from "@/lib/plainWords";

/** The empty list's picture: a number and why it is there, with no state. Lengths only, never shown. */
const PLAIN_ROWS = [
  { title: "xxxxxxxxxxxxxxx", meta: "xxxxxxxxxxxxxxxxx" },
  { title: "xxxxxxxxxxxxxxx", meta: "xxxxxxxxxxxx" },
];

/** Rows drawn before "Show all": the list can hold 500, and one number is checked above, not found here. */
const FIRST = 25;

/** Why the number is on the list. Fails VISIBLE: a source this build cannot name still shows its raw value. */
function reasonOf(entry: DncEntry): string {
  return lookup(SOURCE_COPY, entry.source)?.label ?? (entry.source ? plainWords(entry.source) : COPY.unknownReason);
}

const newestFirst = (a: DncEntry, b: DncEntry) => b.added_at.localeCompare(a.added_at);

const ORDERS = {
  newest: { label: "Newest first", compare: newestFirst },
  oldest: { label: "Oldest first", compare: (a: DncEntry, b: DncEntry) => newestFirst(b, a) },
  number: { label: "By number", compare: (a: DncEntry, b: DncEntry) => a.phone_e164.localeCompare(b.phone_e164) },
  reason: { label: "By reason", compare: (a: DncEntry, b: DncEntry) => reasonOf(a).localeCompare(reasonOf(b)) || newestFirst(a, b) },
} as const;
type Order = keyof typeof ORDERS;
const ORDER_OPTIONS = (Object.keys(ORDERS) as Order[]).map((value) => ({ value, label: ORDERS[value].label }));

/**
 * Every number this account will not dial, and the one control that takes one off.
 *
 * **Each row says whether it may be undone.** A `global` entry is a WHYB Voice
 * platform-wide suppression — a number we will not dial for ANY account, on a regulator
 * or operator instruction or on our own permanent refusal after a complaint. It is
 * emphatically NOT the national DND register: `compliance/dnc.py` says so in terms
 * ("deliberately NOT the national DND register"), and SEC-COMP §152 repeats it, because
 * NCPR preferences are category-scoped and expire daily and the national scrub is a
 * different mechanism entirely (`preference_scrub.py`). This screen called it "the
 * national list" in three places, which told the one audience that quotes us back to a
 * complaining caller that our internal refusal was a statutory registration. An entry
 * that records a consumer's opt-out is never REMOVED; when the server marks it `restorable`
 * it gets a Restore action instead, which shows what was recorded and asks why it should
 * come off (`RestoreDialog`). Both are SHOWN — a number you cannot un-suppress is still a
 * number you should know is suppressed — and neither gets a Remove button, because the API
 * refuses those (`dnc_global_entry`, `dnc_consumer_optout`) and a button that 400s teaches
 * a client that our compliance rules are a bug.
 *
 * WHERE A NUMBER MAY GO, which D-436 changed in one direction only. The list renders
 * numbers IN FULL — a client checking "did we suppress the person shouting at me?"
 * cannot do it against dots. What has NOT changed is the URL rule (hard rule 6).
 *
 * In a `memo` because the numbers box above it is typed into: without one each letter drew all
 * 500 rows again.
 */
export const SuppressedList = memo(function SuppressedList({
  session,
  canTakeOff,
  onTakenOff,
}: {
  session: Session;
  canTakeOff: boolean;
  /** A number was removed or restored: an answer about it elsewhere on the page is old. */
  onTakenOff: () => void;
}) {
  const entries = useDncList(session);
  // Restoring an opt-out is an attestation by someone at the business, so a view-as session
  // is refused it by name (`compliance.dnc_optout_restore`) though it may dispatch.
  const restoreAccess = useActAccess(session, "leads:dispatch", "compliance.dnc_optout_restore", "restore an opt-out");
  const remove = useRemoveDncEntry(session);
  // A refusal is said inside the dialog (or above the list once it is closed); the toast
  // confirms the removal after the dialog has gone, since the row simply disappears.
  const removeFeedback = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: COPY.removedToast,
    successDescription: COPY.removedToastBody,
  });

  /**
   * The entry a client has asked to un-suppress, held until they confirm it. 🔒
   *
   * "Remove" used to call `remove.mutate(entry.id)` on one click, and the consequence is
   * that agents will dial that person again — this screen's own header says the list is
   * checked live before every single call, so a removal takes effect just as immediately
   * as an addition does. Under TCCCPR a wrongly-removed suppression is a call that should
   * not have happened.
   *
   * The friction on this lane was inverted before this: `/data-rights` makes a client type
   * the word ERASE, so destroying a person's data was harder than putting a person back in
   * the dial pool. This does not equalise them — a typed keyword is still the heavier
   * ceremony, and erasure deserves it — but it stops the consequential action being the
   * cheaper one.
   *
   * A modal rather than an inline two-step row swap, which was the other candidate: this
   * console has exactly one dialog idiom (`components/confirmDialog.tsx`, focus-trapped
   * per the WAI-ARIA APG), and a bespoke per-row interaction would be a second answer to
   * "how does this product ask are-you-sure" — the drift CLAUDE.md's one-way-per-problem
   * rule is about. The dialog names the number, so it confirms target as well as intent.
   */
  const [unsuppressing, setUnsuppressing] = useState<DncEntry | null>(null);
  /** The opt-out a client has asked to restore, held while the dialog shows its evidence. */
  const [restoring, setRestoring] = useState<DncEntry | null>(null);

  /* `entries.data`, not `entries.data ?? []`: the difference between "the server said
     none" and "the server did not answer" is the whole of this screen's honesty, and an
     empty array erases it. */
  const rows = entries.data;
  // The reply was lost, or another tab was first: the list, read again after such a failure, no
  // longer holds the number, so it is off and there is nothing to try again.
  const { toast } = useToast();
  const { reset: forgetRemoval } = remove;
  const isOff =
    unsuppressing !== null &&
    leavesDoubt(remove.error) &&
    rows !== undefined &&
    !rows.some((row) => row.id === unsuppressing.id);
  useEffect(() => {
    if (!isOff) return;
    setUnsuppressing(null);
    forgetRemoval();
    onTakenOff();
    toast({ kind: "success", title: COPY.removedToast, description: COPY.removedToastBody });
  }, [isOff, forgetRemoval, onTakenOff, toast]);
  /* At the endpoint's ceiling the row count stops being a total (no offset, clamped
     limit), so the header says which of the two it is showing. */
  const truncated = rows !== undefined && rows.length >= DNC_LIST_LIMIT;

  const [order, setOrder] = useState<Order>("newest");
  const [all, setAll] = useState(false);
  const sorted = rows ? [...rows].sort(ORDERS[order].compare) : [];
  const shown = all ? sorted : sorted.slice(0, FIRST);

  return (
    <>
      {/* No count until the server has sent one: "0 entries" while the first request is in
          flight is a statement about the client's compliance posture. */}
      <PlainCard
        icon={PhoneOff}
        place="sea"
        title={rows && rows.length > 0 && !truncated ? `${entriesLabel(rows.length, formatCount(rows.length))} on your list` : COPY.listHeading}
        end={
          rows && rows.length > 1 ? (
            <PickChip
              label="Order of the list"
              value={order}
              options={ORDER_OPTIONS}
              onChange={(next) => setOrder(ORDER_OPTIONS.find((option) => option.value === next)?.value ?? "newest")}
            />
          ) : null
        }
      >
        {rows && rows.length > 10 ? <p className="mt-1 text-meta text-ink-muted">{COPY.listFind}</p> : null}
        {/* While the dialog is open the refusal belongs INSIDE it, where the decision is
            being made. */}
        {(remove.error != null && unsuppressing == null) || entries.error != null ? (
          <div className="space-y-3 py-3">
            {remove.error != null && unsuppressing == null && <ProblemNotice error={remove.error} />}
            {entries.error != null && <ProblemNotice error={entries.error} what="Your do-not-call list did not load." onRetry={() => entries.refetch()} />}
          </div>
        ) : null}

        {/* Loading is a skeleton, failure is the notice above and NOTHING ELSE, and the empty
            state is reached only through rows the server actually sent: "Nobody is
            suppressed yet" under a failed request would be a compliance claim made on no
            evidence. */}
        {entries.isLoading ? (
          <div className="py-3">
            <Skeleton rows={5} />
          </div>
        ) : !rows ? null : rows.length ? (
          <>
          <ul aria-label={COPY.listHeading} className="mt-3 grid grid-cols-1 gap-x-12 border-b border-line md:grid-cols-2">
            {shown.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-4 border-t border-line py-2.5">
                <div className="min-w-0 text-body text-ink">
                {/* IN FULL (D-436): a list a client cannot read back is one they cannot check
                    against the caller complaining that we rang them again. */}
                <span className="font-semibold whitespace-nowrap tabular-nums">{formatPhone(entry.phone_e164)}</span>
                <span className="mt-0.5 block text-meta text-ink-muted">
                  {reasonOf(entry)}, {formatIST(entry.added_at, { year: true })}
                </span>
                {entry.scope === "global" && (
                  // Shown, never removable: it is not this account's entry, and hiding it would
                  // leave a client wondering why a number they can't find is never dialled.
                  <span className="mt-0.5 block text-meta text-ink-muted">{COPY.platformWide}</span>
                )}
                </div>
                <div className="shrink-0 max-sm:max-w-32">
                  <RowAction
                    entry={entry}
                    canTakeOff={canTakeOff}
                    canRestore={restoreAccess.allowed}
                    removing={removeFeedback.status === "pending" && remove.variables === entry.id}
                    onRemove={() => setUnsuppressing(entry)}
                    onRestore={() => setRestoring(entry)}
                  />
                </div>
              </li>
            ))}
          </ul>
          {truncated || rows.length > shown.length ? (
            <div className="flex flex-wrap items-center gap-x-4 pt-2">
              {rows.length > shown.length ? (
                <button type="button" className={TEXT_ACTION} onClick={() => setAll(true)}>
                  Show all {formatCount(rows.length)}
                </button>
              ) : null}
              {truncated ? (
                <p className="py-1 text-meta text-ink-muted">{showingLatest(formatCount(DNC_LIST_LIMIT))}</p>
              ) : null}
            </div>
          ) : null}
          </>
        ) : (
          <div className="py-3">
            <EmptyState
              illustration={<EmptySketch rows={PLAIN_ROWS} />}
              message={COPY.emptyTitle}
              action={<p className="max-w-md text-meta text-ink-muted">{COPY.emptyHint}</p>}
            />
          </div>
        )}
      </PlainCard>

      {/* The consequence, not a restatement of the command (NN/g, *Preventing User
          Errors*, read 25 Aug 2026). Closes only on success: a failed removal leaves the
          number suppressed, and closing would imply it no longer was. */}
      {unsuppressing && (
        <ConfirmDialog
          title={COPY.unsuppressTitle}
          confirmLabel={COPY.unsuppressConfirm}
          pendingLabel={COPY.removing}
          cancelLabel={COPY.unsuppressKeep}
          status={removeFeedback.status}
          error={remove.error}
          onCancel={() => {
            remove.reset();
            setUnsuppressing(null);
          }}
          onConfirm={() =>
            remove.mutate(unsuppressing.id, {
              onSuccess: () => {
                setUnsuppressing(null);
                onTakenOff();
              },
            })
          }
        >
          <p>
            <MonoValue className="tabular-nums text-ink">
              {formatPhone(unsuppressing.phone_e164)}
            </MonoValue>{" "}
            {COPY.unsuppressLine}
          </p>
          <p>
            <strong className="font-semibold text-ink">{COPY.unsuppressEffect}</strong>, straight away.
          </p>
          <p>{COPY.unsuppressSure}</p>
        </ConfirmDialog>
      )}
      {restoring && (
        <RestoreDialog
          session={session}
          entry={restoring}
          onRestored={onTakenOff}
          onClose={() => setRestoring(null)}
        />
      )}
    </>
  );
});

function RowAction({
  entry,
  canTakeOff,
  canRestore,
  removing,
  onRemove,
  onRestore,
}: {
  entry: DncEntry;
  canTakeOff: boolean;
  canRestore: boolean;
  removing: boolean;
  onRemove: () => void;
  onRestore: () => void;
}) {
  // `removable` and `restorable` are the server's own verdicts (`is_removable()`,
  // `is_restorable()`), RENDERED rather than re-derived from `scope`/`source`: the
  // direction a second rule drifts in is a Remove button on a consumer opt-out.
  if (!entry.removable && entry.restorable) {
    // A person's opt-out: never removed, but restorable with a stated reason when it was
    // recorded by mistake or they have since asked to be called.
    if (!canTakeOff || !canRestore) {
      return (
        <span className="inline-flex max-w-40 items-center gap-1.5 text-meta text-ink-faint">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {COPY.ownerCanRestore}
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={onRestore}
        aria-label={`Restore ${formatPhone(entry.phone_e164)}. Check why it was added first`}
        className={`${TEXT_ACTION} mx-0 -mr-2`}
      >
        {COPY.restore}
      </button>
    );
  }
  if (!entry.removable) {
    return (
      <span className="inline-flex max-w-40 items-center gap-1.5 text-meta text-ink-faint">
        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {entry.scope === "global" ? COPY.opsOnly : COPY.permanent}
      </span>
    );
  }
  if (!canTakeOff) return null;
  return (
    <button
      type="button"
      disabled={removing}
      onClick={onRemove}
      // Named for the row: forty buttons called "Remove" are forty identical announcements.
      aria-label={`Remove ${formatPhone(entry.phone_e164)} from the do-not-call list`}
      className={`${TEXT_ACTION_DANGER} mx-0 -mr-2`}
    >
      {removing ? COPY.removing : COPY.remove}
    </button>
  );
}
