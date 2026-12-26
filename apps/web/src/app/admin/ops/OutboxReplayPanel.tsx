"use client";

import { InfoTip } from "@/components/console/infoTip";
import { useState, type Ref } from "react";
import { Inbox, RefreshCw } from "lucide-react";

import { openFold } from "@/app/c/[slug]/campaigns/FoldSection";

import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  SECONDARY_BUTTON_SM,
  ScrollRegion,
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { TypedConfirmation } from "@/components/typedConfirmation";
import { useReplayOutbox, type DeadLetterQueue } from "@/lib/api/admin";
import { wordsFor } from "@/lib/plainWords";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormFoot } from "./FormFoot";
import type { OpsAccess } from "./opsAccess";
import { Consequence, LockedReason } from "./opsLanguage";
import { stuckFact } from "./OpsStatusStrip";
import type { DeadLetterState } from "./opsSurfaceState";
import { ToolFold, Wrong } from "./ToolFold";
import { useInlineForm } from "./useInlineForm";

/** `""` = the operator has not chosen yet; `"*"` = every job. Neither can collide with a
 *  real job name, which the API bounds to `^[a-z][a-z0-9_]*$`. */
const EVERY_JOB = "*";

const CONFIRM_WORD = "REPLAY";

/** Why a dead letter never did its work (`ops/outbox_view.dead_letter_cause`). */
const CAUSE_COPY: Record<NonNullable<DeadLetterQueue["by_job"][number]["cause"]>, string> = {
  never_ran: "Never ran successfully",
  earlier_run_failed: "An earlier run failed. Resend after an hour",
};

/**
 * The outbox dead-letter queue: how deep it is, and its one lever —
 * `POST /v1/ops/outbox/replay`.
 *
 * `runbooks/webhook-delivery-failures.md` §3 and `campaign-escalation-refused.md` both end
 * at this endpoint with the instruction "never by hand", and until recently the only way
 * to reach it was by hand. It is cross-tenant: `replay_dead_letters` has no tenant
 * predicate at all (`outbox_messages` carries no `tenant_id`), so one click moves other
 * people's clients' messages.
 *
 * THE BLAST RADIUS IS REDELIVERY, not the flip. Every message it moves back to `pending`
 * gets a fresh attempt budget and will be delivered again — and a message can dead-letter
 * *after* its side effect landed, so "delivered twice" is the outcome to be sure about
 * before clicking, not the flag in the row.
 *
 * ## The depth, and why the panel changed shape around it
 *
 * This panel used to say, in its own words, that there was no count to show before the
 * click because no endpoint published one. So an operator confirmed a redelivery of
 * unknown size, unknown mix and unknown age — every other confirmation on this router
 * binds to something visible (a tenant id, a target mode, a direction), and this one named
 * an action whose scope was whatever the queue happened to hold. A confirmation you cannot
 * size is a habit, not a control.
 *
 * `GET /v1/ops/platform` now carries `outbox_dead_letters`, so the depth, the per-`job`
 * breakdown and the age of the oldest message are on screen BEFORE the confirmation. Four
 * consequences, each deliberate:
 *
 * 1. **A depth we could not read is not a zero.** The panel refuses to state one and says
 *    the confirmation is unsized — and the button STAYS ENABLED, because the lever must
 *    not disappear when the platform is behaving strangely. That is the same rule the
 *    gating already followed (this control is gated on the permission, never on the
 *    platform row); riding that read costs a NUMBER here, never the control.
 * 2. **A depth of 0 disables the button, with the reason beside it.** The objection is the
 *    load-shed panel's, one step earlier: the server would accept an empty replay and
 *    write an `ops.outbox_replay` audit row for a redelivery nobody performed. It is the
 *    console's guard alone — the API cannot refuse an empty queue without lying about the
 *    race between the check and the claim.
 * 3. **The panel still renders when the queue is empty.** The runbook sends operators here
 *    by name ("Console: Operations — /admin/ops → Dead-lettered outbox messages"), and a
 *    panel that vanished would make "the runbook is wrong" indistinguishable from "there
 *    is nothing parked".
 * 4. **The scope is chosen, not defaulted.** See the select below.
 */
export function OutboxReplayPanel({
  access,
  queue,
}: {
  access: OpsAccess;
  queue: DeadLetterState;
}) {
  const replay = useReplayOutbox();
  const form = useInlineForm();
  // The server answers with the job's own name; its plain one leaves the list with the messages.
  const [sentLabel, setSentLabel] = useState<string | null>(null);

  const sized = queue.status === "read" ? queue.queue : null;
  // An older server omits the count: no box here, and the status strip marks its zero unknown.
  const stalled = sized !== null && (sized.stalled_pending ?? 0) > 0;
  const replayable = queue.status === "unreadable" || (sized !== null && sized.depth > 0);
  // WHY the control is dead, in the order the operator can act on: their permission, then
  // ours to answer, then the queue's own answer. Rendered beside the button it explains.
  const deadReason = !access.allowed
    ? access.reason
    : queue.status === "loading"
      ? "Counting stuck messages first."
      : sized !== null && sized.depth === 0
        ? // During an outage nothing has failed yet and everything waits, so "nothing is stuck"
          // beside the button would be the all-clear the box above refuses to give.
          sized.deferred > 0
          ? `Nothing failed, so there is nothing to resend. ${formatCount(sized.deferred)} ` +
            (sized.deferred === 1 ? "is retrying on its own." : "are retrying on their own.")
          : stalled
            ? "Nothing failed, so there is nothing to resend. Waiting ones are above."
            : "Nothing is stuck, so there is nothing to resend."
        : null;

  // Said on the row whole, because each kind asks for something else: a resend, a look at the worker, or
  // only time.
  const waiting = sized === null ? 0 : sized.deferred + (sized.held_for_release ?? 0) + (sized.held_for_bulk_worker ?? 0);
  const clear = sized !== null && stuckFact(sized).tone === "ok" && waiting === 0;
  const others = [
    stalled ? `${formatCount(sized.stalled_pending)} not sent` : null,
    waiting > 0 ? `${formatCount(waiting)} waiting` : null,
  ].filter(Boolean).join(", ");

  return (
    <ToolFold
      id="stuck"
      title="Stuck messages"
      tone="test"
      icon={Inbox}
      read={queue.status === "loading" ? "reading" : sized ? "read" : "failed"}
      value={
        sized !== null && sized.depth > 0 ? (
          <>
            <Wrong>{formatCount(sized.depth)} stuck</Wrong>
            {others ? `, ${others}` : ""}
          </>
        ) : (
          others || "None"
        )
      }
      chip={stalled && sized.depth === 0 ? "Look" : null}
      done={clear}
      action={
        access.allowed && sized !== null && sized.depth > 0 && !form.open ? (
          <button
            type="button"
            // On a phone it would leave no room for the count beside it; the same button is in the row.
            className={`${SECONDARY_BUTTON_SM} max-sm:hidden`}
            onClick={() => {
              openFold("stuck");
              replay.reset();
              form.show();
            }}
          >
            <RefreshCw aria-hidden className="h-3.5 w-3.5" />
            Resend
          </button>
        ) : null
      }
      description="Resending retries them for every client at once, oldest first, up to 100 at a time."
      info={
        <p>
          Messages that failed after several tries and are now stuck, such as a lead sent to a
          client&apos;s own system or a hot-lead alert.
        </p>
      }
    >
      <div className="space-y-4">
        {queue.status === "loading" && <Skeleton rows={2} />}

        {/* The refusal. NOT "0 parked" and NOT a hidden panel: an operator who cannot see
            the queue is exactly the one who must be told that the confirmation below is
            unsized, rather than reassured by a number nobody sent. */}
        {queue.status === "unreadable" && (
          <NoticeBox
            tone="warn"
            title="We do not know how many messages are stuck"
            info="The count is read with the platform's switches, and that read failed."
            infoLabel="the unknown count"
          >
            {access.allowed ? (
              <>
                The button below still works and resends <span className="font-semibold">every type</span>, up to 100,
                oldest first.
              </>
            ) : null}
          </NoticeBox>
        )}

        {/* THE ALL-CLEAR, AND THE CASE THAT IS NOT ONE.
            `depth === 0` used to render "Nothing is dead-lettered" unconditionally, and
            during a queue outage that sentence was TRUE and the screen it produced was a
            lie: `defer_outbox_claim` holds a failing batch as `pending` with a lease into
            the future, so for the whole five minutes of tolerated downtime the DLQ really
            is empty while the backlog grows behind it. An operator opening this screen
            mid-incident read a green box. `deferred` is the same aggregate's answer to
            "and how many are waiting", so the tone follows the queue's actual health
            rather than the one state this panel happens to act on. */}
        {sized !== null && sized.depth === 0 && sized.deferred === 0 && !stalled && !(replay.data?.replayed ?? 0) && (
          <NoticeBox
            tone="ok"
            title="Nothing is stuck"
          >
            <p>No message has failed. Refreshes every 30 seconds.</p>
          </NoticeBox>
        )}

        {/* A stopped worker fails nothing: the queue just stops. Resending acts on failed
            messages only, so this box says where to look instead. */}
        {sized !== null && stalled && (
          <NoticeBox
            tone="warn"
            title={`${formatCountOf(sized.stalled_pending, "message")} ${sized.stalled_pending === 1 ? "has" : "have"} not been sent for over ${formatCountOf(sized.stalled_after_minutes, "minute")}`}
          >
            <p>
              Oldest waiting since{" "}
              <span className="font-semibold">{formatIST(sized.oldest_pending_at)}</span>. The
              worker may be stopped. Resending does nothing for these.
            </p>
          </NoticeBox>
        )}

        {/* Held on purpose (D-972): resending moves none of these; a deploy or the bulk
            worker does. */}
        {sized !== null && (sized.held_for_release ?? 0) > 0 && (
          <NoticeBox
            tone="info"
            title={`${formatCountOf(sized.held_for_release, "message")} ${sized.held_for_release === 1 ? "waits" : "wait"} for a newer release`}
          >
            <p>
              Finish the deploy that queued them. Resending does nothing here.
            </p>
          </NoticeBox>
        )}
        {sized !== null && (sized.held_for_bulk_worker ?? 0) > 0 && (
          <NoticeBox
            tone="warn"
            title={`${formatCountOf(sized.held_for_bulk_worker, "message")} ${sized.held_for_bulk_worker === 1 ? "waits" : "wait"} for the bulk worker`}
          >
            <p>
              Start or update the bulk worker. Resending does nothing here.
            </p>
          </NoticeBox>
        )}

        {/* Deferred messages are NOT this panel's lever — replay acts on `failed` rows
            only and would move none of them — so this box states the situation and
            explicitly says not to click, rather than implying the button is the answer. */}
        {sized !== null && sized.deferred > 0 && (
          <NoticeBox
            tone="warn"
            title={sized.deferred === 1
                ? "1 message is waiting to retry on its own"
                : `${formatCount(sized.deferred)} messages are waiting to retry on their own`}
          >
            <p>
              Not stuck: they retry by themselves shortly. Resending does nothing for these.{" "}
              <InfoTip label="messages waiting to retry">
                Resending acts only on messages that have already failed. If these run out of
                retries before the queue recovers, they become stuck and resending applies. A
                number that keeps climbing means the whole queue is unreachable, a separate
                alert covered by the webhook-delivery runbook.
              </InfoTip>
            </p>
          </NoticeBox>
        )}

        {/* THE SIZE OF THE ACT, before the confirmation. The breakdown is the half a total
            cannot give: 142 CRM webhooks and 142 hot-lead emails are different things to
            re-send, and the oldest timestamp is what separates a retry from a client's CRM
            receiving a lead they closed last week. Counts and job names only — outbox
            payloads are JSONB carrying phone numbers and extraction output (hard rule 6),
            and the API publishes none of it. */}
        {sized !== null && sized.depth > 0 && (
          <NoticeBox
            tone="warn"
            title={`${formatCountOf(sized.depth, "message")} ${sized.depth === 1 ? "is" : "are"} stuck`}
          >
            <p>
              Oldest: <span className="font-semibold">{formatIST(sized.oldest_at)}</span>. An old
              one may reach a client who already dealt with it another way.
            </p>
            {/* The scroll container every other table in this repo already has. Its
                three columns (a job name, a count, an IST timestamp) do not fit 320px,
                and inside the shell's `overflow-hidden` the excess was CLIPPED rather
                than scrollable — the "Oldest" column was simply unreachable. */}
            <ScrollRegion label="Stuck message types" className="mt-3">
            <table className="w-full text-left text-meta">
              <caption className="sr-only">Stuck message types</caption>
              <thead className="text-[0.75rem] text-ink-faint">
                <tr>
                  <th scope="col" className="pb-1 font-semibold">Type</th>
                  <th scope="col" className="pb-1 text-right font-semibold">Stuck</th>
                  <th scope="col" className="pb-1 text-right font-semibold">Oldest</th>
                </tr>
              </thead>
              <tbody>
                {sized.by_job.map((entry) => (
                  <tr key={entry.job} className="align-top">
                    <th scope="row" className="py-0.5 pr-2 text-left font-normal">
                      <span className="block text-ink">{entry.label ?? entry.job}</span>
                      {entry.cause && (
                        <span className="block font-semibold text-warn">{wordsFor(CAUSE_COPY, entry.cause)}</span>
                      )}
                      {/* Already redacted when it was stored; the payload is never sent. */}
                      {entry.last_error ? (
                        <span className="block break-words text-ink-muted">
                          Last error: {entry.last_error}
                        </span>
                      ) : null}
                    </th>
                    <td className="py-0.5 text-right tabular-nums">
                      {formatCount(entry.depth)}
                    </td>
                    <td className="whitespace-nowrap py-0.5 pl-2 text-right">{formatIST(entry.oldest_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </ScrollRegion>
          </NoticeBox>
        )}

        {/* The SERVER's count, rendered as the result it is. A toast would put the one
            number this control produces on a timer. */}
        {replay.data && !form.open && (
          <div ref={(at) => void (form.landing.current = at)} tabIndex={-1} className="scroll-mt-16 outline-none">
            <NoticeBox
              tone={replay.data.replayed > 0 ? "ok" : "neutral"}
              title={
                replay.data.replayed > 0
                  ? `${formatCountOf(replay.data.replayed, "message")} queued again`
                  : "Nothing was stuck"
              }
            >
              {/* The scope the SERVER applied, not the one this form thinks it sent. */}
              <p>
                {replay.data.job === null ? "Every type" : `Only ${sentLabel ?? replay.data.job}`}.{" "}
                {replay.data.replayed > 0
                  ? "Each gets a fresh set of attempts."
                  : "No message had failed, so nothing was resent."}
              </p>
              {/* The run is capped at 100 (`replay_dead_letters`), so a full batch is the
                  one result that does NOT mean the queue is now empty. */}
              {replay.data.replayed === 100 && (
                <p className="mt-2 font-semibold">
                  That is the per-run limit, so there may be more waiting. Run it again.
                </p>
              )}
            </NoticeBox>
          </div>
        )}

        {form.open ? (
          <ReplayForm
            sized={sized}
            replay={replay}
            form={form.form}
            onCancel={form.cancel}
            onSend={setSentLabel}
            onSaved={form.saved}
          />
        ) : (
          <div className="space-y-2">
            <ActionButton
              ref={form.opener}
              variant="secondary"
              title={deadReason ?? undefined}
              disabled={!access.allowed || !replayable}
              onClick={() => {
                // An earlier answer, or an earlier refusal, is not about this run.
                replay.reset();
                form.show();
              }}
            >
              <RefreshCw aria-hidden className="h-4 w-4" />
              Resend stuck messages
            </ActionButton>
            <LockedReason reason={deadReason} />
          </div>
        )}
      </div>
    </ToolFold>
  );
}

function ReplayForm({
  sized,
  replay,
  form,
  onCancel,
  onSend,
  onSaved,
}: {
  /** Null when the queue could not be read: the run is then unsized and covers every type. */
  sized: DeadLetterQueue | null;
  replay: ReturnType<typeof useReplayOutbox>;
  form: Ref<HTMLFormElement>;
  onCancel: () => void;
  onSend: (label: string | null) => void;
  onSaved: () => void;
}) {
  const feedback = useActionFeedback(replay, { errorDisplay: "inline" });
  const [confirm, setConfirm] = useState("");
  // Opens on NO CHOICE, for the load-shed panel's reason applied to a bigger blast
  // radius: a select preloaded with "every job" would make "click the obvious button" a
  // cross-tenant redelivery of everything, chosen by nobody.
  const [scope, setScope] = useState("");
  const job = scope === "" || scope === EVERY_JOB ? null : scope;
  // Nothing to choose FROM when the queue could not be read.
  const scopeChosen = sized === null || scope !== "";
  const chosen = sized?.by_job.find((entry) => entry.job === job);
  const depth = job === null ? sized?.depth : chosen?.depth;
  useUnsavedGuard(confirm !== "");
  return (
    <form
      ref={form}
      className="space-y-4"
      // No constraint attributes here: the scope select and the typed word are gates,
      // not answers a rule can be read off. `noValidate` all the same, so no later
      // edit hands this form back to the browser.
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (replay.isPending || !scopeChosen || confirm !== CONFIRM_WORD) return;
        onSend(job === null ? null : (chosen?.label ?? job));
        replay.mutate(job, { onSuccess: onSaved });
      }}
    >
      {/* THE SCOPE, offered only when we can enumerate it.
          `outbox_messages` has no `tenant_id` (infra table: the ids live inside the
          JSONB payload), so per-client scoping is impossible without a migration and
          `job` is the only bound available. It is not a consolation prize: the run
          takes the 100 OLDEST rows, so an operator recovering a client's webhooks out
          of a queue full of dead-lettered emails replays 100 emails, reads "100 moved"
          as success, and leaves every webhook parked. */}
      {sized !== null && (
        <label className="block">
          <span className={FIELD_LABEL}>What to resend</span>
          <select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              // The confirmation authorises THIS scope — the header carries it
              // (`outboxReplayConfirmation`) — so a word typed for one selection must
              // not survive a change of selection and submit against another.
              setConfirm("");
            }}
            className={FIELD}
          >
            <option value="">Choose</option>
            <option value={EVERY_JOB}>Every type ({formatCount(sized.depth)} stuck)</option>
            {sized.by_job.map((entry) => (
              <option key={entry.job} value={entry.job}>
                {entry.label ?? entry.job} ({formatCount(entry.depth)} stuck)
              </option>
            ))}
          </select>
          <span className={FIELD_HINT}>A type still covers every client.</span>
        </label>
      )}

      <Consequence title="This resends stuck messages for EVERY client, not one">
        <p className="text-ink-muted">
          Some may arrive twice, such as a WhatsApp alert or a delivery to a client&apos;s own system. This
          cannot be undone.
        </p>
        {/* What THIS submission will send, in numbers, immediately above the
            confirmation it is asking for. */}
        {depth !== undefined && scopeChosen && (
          <p className="font-semibold text-ink">
            About to resend up to {formatCount(Math.min(depth, 100))} of the {formatCount(depth)} stuck{" "}
            {job !== null ? `“${chosen?.label ?? job}” ` : ""}messages, oldest first.
          </p>
        )}
      </Consequence>

      <TypedConfirmation
        match="exact"
        phrase={CONFIRM_WORD}
        value={confirm}
        onChange={setConfirm}
      />

      <FormFoot
        problem={replay.error ? <WriteFailure error={replay.error} actionLabel="Resend stuck messages" /> : null}
        note={
          !scopeChosen
            ? "Choose what to resend first. There is no default."
            : confirm === CONFIRM_WORD
              ? null
              : `Type ${CONFIRM_WORD} to go on.`
        }
        onCancel={onCancel}
      >
        <ActionButton
          type="submit"
          variant="danger"
          disabled={!scopeChosen || confirm !== CONFIRM_WORD}
          status={feedback.status}
          pendingLabel="Resending…"
          successLabel="Queued"
        >
          Resend stuck messages
        </ActionButton>
      </FormFoot>
    </form>
  );
}
