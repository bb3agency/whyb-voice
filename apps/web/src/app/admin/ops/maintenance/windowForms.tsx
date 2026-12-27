"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";

import { configHref } from "@/app/admin/ops/config/configSections";
import { IstDateTimeField } from "@/components/admin/istDateTimeField";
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
  ProblemNotice,
  istInputToInstant,
} from "@/components/ui";
import {
  useAmendMaintenance,
  useScheduleMaintenance,
  type MaintenanceWindow,
} from "@/lib/api/maintenance";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { DRAWER_FIELDS, DRAWER_FORM, FormFoot } from "../FormFoot";
import { amendmentOf, draftOf, hasChanges, type WindowDraft } from "./windowDraft";
import { serverNow } from "@/lib/serverClock";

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

/** An emptied box would be sent as 0 minutes. */
function drainProblem(drain: string): string | null {
  const minutes = Number(drain);
  return drain === "" || minutes < DRAIN_MIN || minutes > DRAIN_MAX
    ? `Wait between ${DRAIN_MIN} and ${DRAIN_MAX} minutes.`
    : null;
}

/** What the API refuses too (`apps/api/ops/maintenance.py`): the shortest window, and how far ahead one may be. */
const SHORTEST_MIN = 5;
const FURTHEST_DAYS = 90;
const LONGEST_HOURS = 24;

/** What is still missing from the window's times, or null. `opens`: its start is being chosen now. */
export function timesProblem(starts: string | null, ends: string | null, opens: boolean): string | null {
  if (starts === null) return "Choose when it opens.";
  const start = Date.parse(starts);
  if (opens && start <= serverNow()) return "Choose an opening time still to come.";
  if (opens && start - serverNow() > FURTHEST_DAYS * 86_400_000) return `Open it within ${FURTHEST_DAYS} days.`;
  if (ends === null) return "Choose when it ends.";
  if (Date.parse(ends) <= start) return "It must end after it opens.";
  if (Date.parse(ends) - start < SHORTEST_MIN * 60_000) return `Give it at least ${SHORTEST_MIN} minutes.`;
  // An open window is measured from now, so one that runs over can be given another day.
  return Date.parse(ends) - (opens ? start : Math.max(start, Date.now())) > LONGEST_HOURS * 3_600_000
    ? `At most ${LONGEST_HOURS} hours: every client is locked out until it ends. Check the day it ends.`
    : null;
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
  // What moved is measured against the window as this drawer opened. It is read again every few
  // seconds, and an end somebody else moves meanwhile must not be sent back to where it was.
  const [opened] = useState(current);
  const [draft, setDraft] = useState<WindowDraft>(() => draftOf(opened));
  const set = (patch: Partial<WindowDraft>) => setDraft((held) => ({ ...held, ...patch }));
  const amendment = amendmentOf({ ...opened, state: current.state }, draft);
  const dirty = hasChanges(amendment);
  const problem =
    timesProblem(istInputToInstant(draft.startsAt), istInputToInstant(draft.endsAt), amendment.startsAt !== undefined) ??
    reasonProblem(draft.reason) ??
    drainProblem(draft.drain);
  const movable = current.state === "scheduled";
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (dirty && problem === null) amendFeedback.run({ windowId: current.id, ...amendment });
  };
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
    >
      <form className={DRAWER_FORM} noValidate onSubmit={save}>
        <div className={DRAWER_FIELDS}>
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
        </div>
        <FormFoot
          problem={amend.error != null && <ProblemNotice error={amend.error} />}
          note={dirty ? problem : "Nothing to save yet."}
          onCancel={onClose}
        >
          <ActionButton
            type="submit"
            status={amendFeedback.status}
            disabled={!dirty || problem !== null}
            pendingLabel="Saving…"
          >
            Save changes
          </ActionButton>
        </FormFoot>
      </form>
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
  const missing = timesProblem(start, finish, true) ?? reasonProblem(reason) ?? drainProblem(drain);
  const dirty = startsAt !== "" || endsAt !== "" || reason !== "" || drain !== DEFAULT_DRAIN;
  useUnsavedGuard(dirty);
  const plan = (event: FormEvent) => {
    event.preventDefault();
    if (start === null || finish === null || missing !== null) return;
    scheduleFeedback.run({ startsAt: start, endsAt: finish, reason: reason.trim(), maxDrainMinutes: Number(drain) });
  };

  return (
    <Drawer
      open
      dirty={dirty}
      onClose={onClose}
      title="Schedule a window"
      description="It lets running work finish, then closes the client portals until it ends."
    >
      <form className={DRAWER_FORM} noValidate onSubmit={plan}>
        <div className={DRAWER_FIELDS}>
          {/* The lead comes from the server: it is a dial an operator sets, not a constant. */}
          <IstDateTimeField
            label="Opens at"
            min={todayIST()}
            value={startsAt}
            onChange={setStartsAt}
            hint={`Clients are emailed ${leadHours} ${leadHours === 1 ? "hour" : "hours"} ahead. Closer than that, they get less notice.`}
          />
          <p className="-mt-2 text-meta text-ink-muted touch:mb-0 touch:-mt-4">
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
        </div>
        <FormFoot
          problem={schedule.error != null && <ProblemNotice error={schedule.error} />}
          note={missing}
          onCancel={onClose}
        >
          <ActionButton
            type="submit"
            status={scheduleFeedback.status}
            disabled={missing !== null}
            pendingLabel="Scheduling…"
            successLabel="Scheduled"
          >
            Schedule it
          </ActionButton>
        </FormFoot>
      </form>
    </Drawer>
  );
}
