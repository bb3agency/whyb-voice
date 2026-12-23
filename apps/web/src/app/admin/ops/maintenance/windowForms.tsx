"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { configHref } from "@/app/admin/ops/config/configSections";
import { IstDateTimeField } from "@/components/admin/istDateTimeField";
import { FormEnd } from "@/components/admin/writeEnd";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { NumberField } from "@/components/arc/number-field";
import { todayIST } from "@/components/arc/ist-dates";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  istInputToInstant,
} from "@/components/ui";
import {
  useAmendMaintenance,
  useScheduleMaintenance,
  type MaintenanceWindow,
} from "@/lib/api/maintenance";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { amendmentOf, draftOf, hasChanges, type WindowDraft } from "./windowDraft";

/** The drain bound the API accepts, in minutes. */
const DRAIN_MIN = 1;
const DRAIN_MAX = 240;
/** What the API accepts as the words clients read. */
const REASON_MIN = 10;
const REASON_MAX = 500;

/** Why the API would refuse these words, or null. */
function reasonProblem(reason: string): string | null {
  return reason.trim().length < REASON_MIN
    ? `Write at least ${REASON_MIN} characters for what clients are told.`
    : null;
}

/** What is still missing from the window's times, or null. */
function timesProblem(starts: string | null, ends: string | null): string | null {
  if (starts === null) return "Choose when it opens.";
  if (ends === null) return "Choose when it ends.";
  return new Date(ends) <= new Date(starts) ? "It must end after it opens." : null;
}

/** The draft keeps the drain as text (what `windowDraft` compares); the field works in numbers. */
function DrainField({ value, onChange, hint }: { value: string; onChange: (next: string) => void; hint: string }) {
  return (
    <NumberField
      label="Longest wait"
      unit="minutes"
      min={DRAIN_MIN}
      max={DRAIN_MAX}
      step={1}
      largeStep={15}
      value={value === "" ? null : Number(value)}
      onChange={(next) => onChange(next === null ? "" : String(next))}
      hint={hint}
      className="max-w-xs"
    />
  );
}

/**
 * Amend the open window. The start is absent once the window has begun (it is history
 * and the API refuses it by name); a `scheduled` window moves freely, announced or not,
 * because the commitment is kept by re-announcing rather than by freezing.
 */
export function AmendWindowDrawer({
  window: current,
  onClose,
}: {
  window: MaintenanceWindow;
  onClose: () => void;
}) {
  const amend = useAmendMaintenance();
  const amendFeedback = useActionFeedback(amend, {
    errorDisplay: "inline",
    successToast: "Window changed",
  });
  const [draft, setDraft] = useState<WindowDraft>(() => draftOf(current));
  const set = (patch: Partial<WindowDraft>) => setDraft((held) => ({ ...held, ...patch }));
  const amendment = amendmentOf(current, draft);
  const dirty = hasChanges(amendment);
  const problem =
    timesProblem(istInputToInstant(draft.startsAt), istInputToInstant(draft.endsAt)) ??
    reasonProblem(draft.reason);
  const movable = current.state === "scheduled";
  useUnsavedGuard(dirty);
  // Closed from an effect, after the feedback hook has raised its toast, rather than from
  // `onSuccess`, which would unmount the drawer before the hook saw the success.
  useEffect(() => {
    if (amendFeedback.status === "success") onClose();
  }, [amendFeedback.status, onClose]);

  return (
    <Drawer
      open
      dirty={dirty}
      onClose={onClose}
      title="Change window"
      description="Only what you change is saved."
      footer={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={amend.isPending}>
            Cancel
          </ActionButton>
          <ActionButton
            status={amendFeedback.status}
            disabled={!dirty}
            waitingFor={dirty ? problem : null}
            pendingLabel="Saving…"
            onClick={() => amendFeedback.run({ windowId: current.id, ...amendment })}
          >
            Save changes
          </ActionButton>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className={FIELD_LABEL}>What clients are told</span>
          <textarea
            value={draft.reason}
            rows={3}
            maxLength={REASON_MAX}
            onChange={(event) => set({ reason: event.target.value })}
            className={FIELD}
          />
          <span className={FIELD_HINT}>
            Shown as written in the email and lockout page. Changing it emails clients again.
          </span>
        </label>
        {movable && (
          <IstDateTimeField
            label="Opens at"
            value={draft.startsAt}
            onChange={(startsAt) => set({ startsAt })}
            hint="Movable until the window opens. After that, end it instead."
          />
        )}
        <IstDateTimeField
          label="Ends at"
          value={draft.endsAt}
          onChange={(endsAt) => set({ endsAt })}
          hint="Clients are told to come back at this time."
        />
        <DrainField
          value={draft.drain}
          onChange={(drain) => set({ drain })}
          hint="How long to wait for running calls and queued work. After that the portals close anyway."
        />
        {current.announced && (
          <NoticeBox
            tone="neutral"
            title="Clients have already been told about this window"
          >
            <p>Changing the time or wording emails every client again.</p>
          </NoticeBox>
        )}
        <FormEnd error={amend.error}>{null}</FormEnd>
      </div>
    </Drawer>
  );
}

const DEFAULT_DRAIN = "15";

export function ScheduleWindowDrawer({
  leadHours,
  onScheduled,
  onClose,
}: {
  leadHours: number;
  onScheduled: () => void;
  onClose: () => void;
}) {
  const schedule = useScheduleMaintenance();
  const scheduleFeedback = useActionFeedback(schedule, {
    errorDisplay: "inline",
    successToast: "Window scheduled",
  });
  useEffect(() => {
    if (scheduleFeedback.status !== "success") return;
    onScheduled();
    onClose();
  }, [scheduleFeedback.status, onScheduled, onClose]);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [reason, setReason] = useState("");
  const [drain, setDrain] = useState(DEFAULT_DRAIN);
  const start = istInputToInstant(startsAt);
  const finish = istInputToInstant(endsAt);
  const missing = timesProblem(start, finish) ?? reasonProblem(reason);
  const dirty = startsAt !== "" || endsAt !== "" || reason !== "" || drain !== DEFAULT_DRAIN;
  useUnsavedGuard(dirty);

  return (
    <Drawer
      open
      dirty={dirty}
      onClose={onClose}
      title="Schedule a window"
      description="It lets running work finish, then closes the client portals until it ends."
      footer={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={schedule.isPending}>
            Cancel
          </ActionButton>
          <ActionButton
            status={scheduleFeedback.status}
            waitingFor={missing}
            pendingLabel="Scheduling…"
            successLabel="Scheduled"
            onClick={() => {
              if (start === null || finish === null) return;
              scheduleFeedback.run({
                startsAt: start,
                endsAt: finish,
                reason: reason.trim(),
                maxDrainMinutes: Number(drain),
              });
            }}
          >
            Schedule it
          </ActionButton>
        </>
      }
    >
      <div className="space-y-4">
        {/* The lead comes from the server: it is a dial an operator sets, not a constant. */}
        <IstDateTimeField
          label="Opens at"
          min={todayIST()}
          value={startsAt}
          onChange={setStartsAt}
          hint={`Clients are emailed ${leadHours} ${leadHours === 1 ? "hour" : "hours"} ahead. Closer than that, they get less notice.`}
        />
        <p className="-mt-2 text-meta text-ink-muted">
          <Link
            href={configHref("notifications", { setting: "maintenance_notice_lead_hours" })}
            className={TEXT_ACTION}
          >
            Change how far ahead
          </Link>
        </p>
        <IstDateTimeField
          label="Ends at"
          min={startsAt.split("T")[0] || todayIST()}
          value={endsAt}
          onChange={setEndsAt}
          hint="Clients are told to come back at this time, so leave room to finish."
        />
        <label className="block">
          <span className={FIELD_LABEL}>What clients are told</span>
          <textarea
            value={reason}
            rows={3}
            maxLength={REASON_MAX}
            placeholder="We are upgrading the telephony stack. Nothing is deleted."
            onChange={(event) => setReason(event.target.value)}
            className={FIELD}
          />
          <span className={FIELD_HINT}>
            Written for a business owner, not an engineer. It is the email and the lockout page.
          </span>
        </label>
        <DrainField
          value={drain}
          onChange={setDrain}
          hint="How long to wait for running calls and queued work. After that the portals close anyway."
        />
        <FormEnd error={schedule.error}>{null}</FormEnd>
      </div>
    </Drawer>
  );
}
