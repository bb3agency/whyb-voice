"use client";

/**
 * CALLS AT ONCE (F7): how many calls this client may have in progress together.
 *
 * The most, not a share (D-1210): every client is guaranteed a few and gets more while lines are
 * free, up to this. An operator may set another most. Our dial gate counts, and holds only the calls the client places. A failed
 * read offers no control, so an operator never saves over a value they could not see.
 *
 * When the client has asked for more, the request sits beside the control: who asked, how
 * many, their note. Saving more than they had when they asked answers it. Decline closes it with a reason the client reads.
 * The account-wide ceiling sits beside the limit, so a grant past it is visible. The console bell and the operators'
 * email link here with `?focus=call-lines`, which opens the control at the number asked for.
 */

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PhoneCall } from "lucide-react";

import { SavedNote } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { NumberField } from "@/components/arc/number-field";
import { RowBody } from "@/components/console/rowValue";
import { TEXT_ACTION } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { ModalDialog } from "@/components/modalDialog";
import { FIELD, NoticeBox, ProblemNotice, SECONDARY_BUTTON, Skeleton, formatIST } from "@/components/ui";
import {
  callsAtOnce,
  useCallLines,
  useDeclineCallLinesRequest,
  useSetCallLines,
  type CallLines,
} from "@/lib/api/callLines";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useAdminAccess } from "@/app/admin/access";
import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { ClientRow, useClientName } from "../clientRows";
import { ROW } from "../tenantSections";

/** The query the bell's and the email's link carry (`core/console_links.CALL_LINES_FOCUS_QUERY`). */
const FOCUS = "call-lines";

/** Calls at once, as a row: the limit, and what the client asked for, which waits on us. */
export function CallLinesRow({ tenantId }: { tenantId: string }) {
  const state = useCallLines(tenantId);
  const write = useAdminAccess("admin:tenants", "record, attach or release a number");
  const asked = state.data?.open_request;
  return (
    <ClientRow
      id={ROW.callLines}
      title="Calls at once"
      tone="people"
      icon={PhoneCall}
      failed={state.isError && !state.data}
      value={
        state.data
          ? `${state.data.call_lines}${asked ? `, asked for ${asked.wanted_lines ?? "more"}` : ""}`
          : null
      }
      chip={asked ? "Answer them" : undefined}
    >
      <CallLinesPanel tenantId={tenantId} canWrite={write.allowed} />
    </ClientRow>
  );
}

export function CallLinesPanel({ tenantId, canWrite }: { tenantId: string; canWrite: boolean }) {
  const state = useCallLines(tenantId);
  const save = useSetCallLines(tenantId);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [editing, setEditing] = useState(false);
  // `null` is "no choice of this client's own", sent as null so the default applies. The
  // field holds the value inside min..max itself, so there is no out-of-range draft to refuse.
  const [value, setValue] = useState<number | null>(null);
  useUnsavedGuard(editing && value !== (state.data?.call_lines_chosen ?? null));
  const [declining, setDeclining] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const focused = useSearchParams().get("focus") === FOCUS;
  const opened = useRef(false);

  const data = state.data;
  const asked = data?.open_request ?? null;

  // Arriving from the bell or the email: open the control once, at the number asked for.
  useEffect(() => {
    if (!focused || opened.current || !data) return;
    opened.current = true;
    anchor.current?.scrollIntoView?.({ block: "start" });
    if (!canWrite) return;
    setValue(data.open_request?.wanted_lines ?? data.call_lines_chosen ?? data.call_lines + 1);
    setEditing(true);
  }, [focused, data, canWrite]);

  return (
    <div ref={anchor} className="scroll-mt-24">
      <RowBody>
        {state.error && !data ? (
          <ProblemNotice what="Calls at once did not load." error={state.error} onRetry={() => void state.refetch()} />
        ) : state.isLoading || !data ? (
          <Skeleton rows={1} />
        ) : (
          <div className="space-y-3">
            {asked && (
              <NoticeBox
                tone="info"
                title={`Asked for ${asked.wanted_lines ?? "more"} (had ${asked.lines_at_request})`}
                role="status"
                action={
                  canWrite ? (
                    <button type="button" className={SECONDARY_BUTTON} onClick={() => setDeclining(true)}>
                      Decline
                    </button>
                  ) : undefined
                }
              >
                {asked.requested_by ?? "Someone at the account"}, {formatIST(asked.created_at)}.
                {asked.note ? ` “${asked.note}”` : ""}
                <span className="mt-1 block">Saving more than {asked.lines_at_request} answers it.</span>
              </NoticeBox>
            )}
            <SettingRows>
              <div>
              <SettingRow
                label="Limit"
                hint={
                  data.source === "organization"
                    ? "Set for this client"
                    : `WHYB Voice default (${data.on_trial ? "free trial" : "paying client"})`
                }
                info={
                  <p>
                    The most calls this client can have in progress together, in and out. The default is{" "}
                    {data.paid_default} for a paying client and {data.trial_default} on a free trial.
                    {" "}{data.guaranteed} are always theirs; the rest are shared with every client. While
                    their lines are busy, calls this client places wait. People who ring in are still answered.
                  </p>
                }
                value={callsAtOnce(data.call_lines)}
                action={
                  editing || !canWrite ? undefined : (
                    <button
                      type="button"
                      className={TEXT_ACTION}
                      onClick={() => {
                        setValue(data.call_lines_chosen);
                        resetIfSettled(save);
                        setEditing(true);
                      }}
                    >
                      Change
                    </button>
                  )
                }
              />
              {editing && (
                <form
                  className="space-y-2 pb-4"
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (save.isPending) return;
                    save.mutate({ call_lines: value }, { onSuccess: () => setEditing(false) });
                  }}
                >
                  <NumberField
                    label="Calls at once"
                    hint={limitHint(data)}
                    value={value}
                    onChange={setValue}
                    min={data.min_lines}
                    max={data.max_lines}
                    optional
                  />
                  {data.account_ceiling !== null && value !== null && value > data.account_ceiling ? (
                    <p role="status" className="text-meta text-warn">
                      All clients together have {data.account_ceiling}, so {value} can never ring at once.
                    </p>
                  ) : null}
                  <div className="flex items-center gap-3">
                    <ActionButton type="submit" status={saveFeedback.status} successLabel="Saved">
                      Save
                    </ActionButton>
                    <button
                      type="button"
                      className={TEXT_ACTION}
                      onClick={() => {
                        // A refusal belongs to the attempt it answered, not to the next one.
                        resetIfSettled(save);
                        setEditing(false);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                  {save.error && <ProblemNotice error={save.error} />}
                </form>
              )}
              {saveFeedback.status === "success" && !editing && (
                <SavedNote className="pb-3.5" />
              )}
              </div>
              {data.account_ceiling !== null && (
                <SettingRow
                  label="Limit for all clients"
                  hint="Shared by every client on the voice platform"
                  value={accountLine(data.account_ceiling, data.lines_elsewhere_at_most)}
                />
              )}
            </SettingRows>
            {declining && asked && (
              <DeclineDialog tenantId={tenantId} data={data} requestId={asked.id} onClose={() => setDeclining(false)} />
            )}
          </div>
        )}
      </RowBody>
    </div>
  );
}

/** "20 in all; other clients are set to use up to 14". Exported for the test. */
export function accountLine(ceiling: number, elsewhere: number): string {
  return `${ceiling} in all; other clients are set to use up to ${elsewhere}`;
}

/** The field's hint: its range, and the room left on the account when it is known. */
export function limitHint(data: CallLines): string {
  const range = `${data.min_lines} to ${data.max_lines}. Leave empty for the default.`;
  if (data.account_ceiling === null) return range;
  const room = data.account_ceiling - data.lines_elsewhere_at_most;
  return room > 0
    ? `${range} At least ${room} free on the account.`
    : `${range} Other clients may already use the whole account.`;
}

function DeclineDialog({
  tenantId,
  data,
  requestId,
  onClose,
}: {
  tenantId: string;
  data: CallLines;
  requestId: string;
  onClose: () => void;
}) {
  const clientName = useClientName(tenantId);
  const decline = useDeclineCallLinesRequest(tenantId);
  const feedback = useActionFeedback(decline, { errorDisplay: "inline", successToast: "Declined. The client is told." });
  const [reason, setReason] = useState("");
  const pending = decline.isPending;
  const blank = reason.trim() === "";
  // Closed from the outcome, not a per-call `onSuccess`: only `run` raises the toast from
  // its own promise, which still settles after this dialog has unmounted.
  useEffect(() => {
    if (feedback.status === "success") onClose();
  }, [feedback.status, onClose]);

  return (
    <ModalDialog
      title="Decline the request"
      description={`For ${clientName}. They keep ${callsAtOnce(data.call_lines)}. They read your reason on their bell.`}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </ActionButton>
          <ActionButton
            variant="danger"
            status={feedback.status}
            pendingLabel="Declining…"
            successLabel="Declined"
            disabled={blank}
            onClick={() => {
              if (pending || blank) return;
              feedback.run({ requestId, reason: reason.trim() });
            }}
          >
            Decline
          </ActionButton>
        </>
      }
    >
      <div className="mt-4 space-y-3">
        <Field label="Why" hint="One sentence, written to the client.">
          {(control) => (
            <textarea
              {...control}
              className={FIELD}
              rows={3}
              maxLength={280}
              value={reason}
              disabled={pending}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        {decline.error != null && <ProblemNotice error={decline.error} />}
      </div>
    </ModalDialog>
  );
}
