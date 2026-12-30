"use client";

/**
 * THE FOUR FOLLOW-UP ACTIONS on a call or a lead (founder, 24 Oct 2026; D-869): call them
 * now, mark it, call them back later, send a WhatsApp follow-up. One hook builds them, so
 * the phone swipe (`SwipeActions`), the desktop ⋯ menu (`RowMenu`) and a record's header
 * (`ButtonGroup`) all run the same code with the same checks and the same feedback.
 *
 * Which one is primary (swipe right): calling them. On both lists the reason a person opens
 * a row from a phone is to get back to the caller, so the one-swipe action is the call.
 * Everything else is swipe left.
 *
 * What each action answers with:
 * - Call now / Call back later: open Make a call, the one form for one call (founder,
 *   5 Nov 2026), with this person and agent filled in; it asks, places or books, and shows
 *   the gate's refusal in its own words. No second quick-dial UI lives here.
 * - Mark: a short choice. The change is undone from its toast by sending the previous value
 *   with the new one as the expected value, so a colleague's later change is never
 *   overwritten; a 409 says exactly that and the list refreshes.
 * - WhatsApp: the server says first whether a message may be sent and which approved
 *   messages there are; when it may not, its reason is the whole answer.
 * Calls and messages are never offered an Undo: they have already left.
 */

import Link from "next/link";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Clock, LoaderCircle, MessageCircle, PhoneOutgoing, Tag } from "lucide-react";

import { ActionButton, failureToast, retryCanCure, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import type { GroupAction } from "@/components/arc/button-group";
import type { MenuItem } from "@/components/arc/menu";
import type { SwipeAction } from "@/components/arc/swipe-actions";
import { useToast } from "@/components/arc/toast";
import { Field } from "@/components/arc/field";
import { DatePicker } from "@/components/arc/calendar";
import { RadioGroup } from "@/components/arc/radio-group";
import { addDays, todayIST, type ISODate } from "@/components/arc/ist-dates";
import { useOpenPage } from "@/components/leaveGuard";
import { ModalDialog } from "@/components/modalDialog";
import {
  FIELD,
  NoticeBox,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  SECONDARY_BUTTON,
  Skeleton,
} from "@/components/ui";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import { ApiProblem, type Session } from "@/lib/api/client";
import { makeCallHref } from "@/lib/api/oneCall";
import { useClientRealm } from "@/lib/api/session";
import { useWriteAccess } from "@/lib/api/hooks";
import { useStageLabel } from "@/lib/api/leadStages";
import { WHATSAPP_ANCHOR } from "@/lib/api/whatsapp";
import { minuteOfDayWords } from "@/lib/clock";
import { serverNow } from "@/lib/serverClock";
import {
  SWIPE_LEAD_STATUS,
  useMarkCallFollowUp,
  useMarkLeadStatus,
  useSendWhatsApp,
  useWhatsAppOptions,
  type CallFollowUpState,
  type LeadStatus,
} from "@/lib/api/swipe";
import { PLATFORM_WINDOW, minutesOf } from "@/app/c/[slug]/campaigns/callingWindow";
import { say, sayGiven, sayWith } from "@/lib/words/say";

/** One row or record the actions are about. */
export type FollowUpTarget = {
  /** The row's own id: the call's on the call log, the lead's on the leads list. */
  key: string;
  /** Who, as the row shows them: a name, or the number. */
  name: string;
  phone?: string | null;
  /** Calls, call-backs and messages are about a lead; a call with none cannot have them. */
  leadId: string | null;
  /** Present on a call: "Mark" then sets the call's follow-up mark. */
  callId?: string;
  /** That call played a campaign's message: calling them back is about it, and needs neither a record
   *  of them nor an agent. */
  played?: boolean;
  followUpState?: CallFollowUpState | null;
  /** Present on a lead: "Mark" then sets the lead's stage. */
  leadStatus?: string;
  /** The agent that handled the call, preferred for calling back when it places calls. */
  agentId?: string | null;
};

export type Dialer = { id: string; name: string };

/** The swipe's three lead outcomes, in the order offered, each under the business's own stage name. */
const LEAD_MARKS: { status: LeadStatus; hint: string }[] = [
  { status: SWIPE_LEAD_STATUS.won, get hint() { return say("They went ahead: the call did what it was for."); } },
  { status: SWIPE_LEAD_STATUS.lost, get hint() { return say("They are not going ahead."); } },
  { status: SWIPE_LEAD_STATUS.followUp, get hint() { return say("Not decided yet. Worth another call."); } },
];

const CALL_MARKS: { state: CallFollowUpState | null; label: string; hint: string }[] = [
  { state: "resolved", get label() { return say("Done"); }, get hint() { return say("Nothing more to do on this call."); } },
  { state: "needs_you", get label() { return say("Needs you"); }, get hint() { return say("Someone should look at this call."); } },
  { state: null, get label() { return say("No mark"); }, get hint() { return say("Take the mark off."); } },
];

function callMarkWords(state: CallFollowUpState | null): string {
  return CALL_MARKS.find((m) => m.state === state)?.label ?? say("No mark");
}

// --- the time a call-back may be booked for -----------------------------------------------

/** The window and step the server accepts (`crm/swipe.check_schedule_time`): the calling window. */
const OPENS_MIN = minutesOf(PLATFORM_WINDOW.start);
const CLOSES_MIN = minutesOf(PLATFORM_WINDOW.end);
const STEP_MIN = 15;
/** The server wants at least two minutes; a slot this close is gone before the form is sent. */
const SOONEST_MIN = 10;
const MAX_DAYS_AHEAD = 30;

/** Minutes since midnight India time, now. IST has no daylight saving, so a fixed offset is exact. */
function istMinutesNow(): number {
  const ist = new Date(serverNow() + 330 * 60_000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Every bookable slot on `day`, India time; today's start a little after now. */
export function callbackSlots(day: ISODate, today: ISODate = todayIST(), nowMin: number = istMinutesNow()): number[] {
  const out: number[] = [];
  const earliest = day === today ? nowMin + SOONEST_MIN : OPENS_MIN;
  for (let m = OPENS_MIN; m < CLOSES_MIN; m += STEP_MIN) if (m >= earliest) out.push(m);
  return out;
}

/** The first sensible choice: a slot later today, or 10am tomorrow once today has closed. */
export function defaultCallbackSlot(today: ISODate = todayIST(), nowMin: number = istMinutesNow()) {
  const later = callbackSlots(today, today, nowMin);
  if (later.length > 0) return { day: today, minutes: later[0] };
  return { day: addDays(today, 1), minutes: 10 * 60 };
}

/** The slot a booked call-back is moved from: its own day, at its time or the next one offered.
 *  One whose time has passed starts from the first sensible choice instead. */
function slotOf(at: string, today: ISODate): { day: ISODate; minutes: number } {
  const ist = new Date(Date.parse(at) + 330 * 60_000);
  const day = ist.toISOString().slice(0, 10);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (day < today) return defaultCallbackSlot(today);
  const slot = callbackSlots(day, today).find((m) => m >= minutes);
  return slot === undefined ? defaultCallbackSlot(today) : { day, minutes: slot };
}

/**
 * The day and time of a call-back, offering only the slots the server accepts. `check()`
 * shows what is missing and returns the instant (`…+05:30`) or null; `fields` is the pair
 * of controls, side by side from `sm`. Shared by "Call back later" and the Call-backs
 * screen's Move, so both offer the same times. `from` is the booked time being moved.
 */
export function useCallbackWhen(
  from?: string,
  /** One line over each box, or neither: a line over only one leaves the boxes at two heights. */
  hint?: { day: string; time: string },
): { fields: ReactNode; check: () => string | null } {
  const today = todayIST();
  const [initial] = useState(() => (from ? slotOf(from, today) : defaultCallbackSlot(today)));
  const [day, setDay] = useState<ISODate | null>(initial.day);
  const [minutes, setMinutes] = useState<number>(initial.minutes);
  const [tried, setTried] = useState(false);
  const slots = day ? callbackSlots(day, today) : [];
  const chosen = slots.includes(minutes) ? minutes : (slots[0] ?? null);
  const dayError =
    tried && !day
      ? say("Choose the day to call back.")
      : tried && day && chosen === null
        ? say("No times left today. Pick another day.")
        : null;
  const fields = (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <DatePicker
        label={say("Day")}
        value={day}
        onChange={setDay}
        min={today}
        max={addDays(today, MAX_DAYS_AHEAD)}
        error={dayError}
        hint={hint?.day}
      />
      <Field label={say("Time (India time)")} hint={hint?.time}>
        {(control) => (
          <select
            {...control}
            value={chosen ?? ""}
            disabled={slots.length === 0}
            onChange={(event) => setMinutes(Number(event.target.value))}
            className={FIELD}
          >
            {slots.length === 0 ? <option value="">{say("No time left that day")}</option> : null}
            {slots.map((slot) => (
              <option key={slot} value={slot}>
                {minuteOfDayWords(slot)}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
  );
  return {
    fields,
    check: () => {
      setTried(true);
      return day && chosen !== null ? `${day}T${hhmm(chosen)}:00+05:30` : null;
    },
  };
}

// --- the hook -----------------------------------------------------------------------------

type Dialog = { kind: "mark"; target: FollowUpTarget } | { kind: "whatsapp"; target: FollowUpTarget };

type ActionSet = { primary: SwipeAction; secondary: SwipeAction[] };

/**
 * A row's actions for a long list. These stay the same functions until who may act, or who rings, changes,
 * so a row that is handed them is drawn again only for its own reasons; how its mark is getting on
 * (`FollowUpActions.marking`) is handed to it apart.
 */
export type RowActions = {
  /** The swipe's actions for one row: right = primary, left = the rest. */
  actionsFor: (target: FollowUpTarget, marking: FeedbackStatus | undefined) => ActionSet;
  menuItems: (target: FollowUpTarget, marking: FeedbackStatus | undefined) => MenuItem[];
  groupActions: (target: FollowUpTarget, marking: FeedbackStatus | undefined) => GroupAction[];
  callHref: (target: FollowUpTarget) => string;
};

export type FollowUpActions = {
  rows: RowActions;
  /** How far the last mark made on this row or record has come; undefined for any other. */
  marking: (target: FollowUpTarget) => FeedbackStatus | undefined;
  /** The same actions as ⋯ menu items, for a row on a desktop. */
  menuItems: (target: FollowUpTarget) => MenuItem[];
  /** The same actions for a record's header `ButtonGroup`, primary first. */
  groupActions: (target: FollowUpTarget) => GroupAction[];
  /** Make a call, pre-filled with this row's person and agent (a row's own Call button). */
  callHref: (target: FollowUpTarget) => string;
  /** Mount once, anywhere on the screen. */
  dialogs: ReactNode;
};

/** Why Call is held when no agent of the account makes calls; a screen showing it offers
 *  the way to set one up beside it (`NO_DIALER_SETUP`). */
export const NO_DIALER_REASON = () => say("No agent makes calls yet. Set one up first.");
/** The button that answers `NO_DIALER_REASON`: the Agents page, where one is switched on. */
export const NO_DIALER_SETUP = { get label() { return say("Set up an agent"); }, path: (slug: string) => `/c/${slug}/agents` };

export function useFollowUpActions(
  session: Session,
  {
    dialerFor,
    noDialerReason = NO_DIALER_REASON(),
  }: {
    /** The agent that places a call for this row, or null when none can. The same function while the
     *  answers are the same, or every row is drawn again (`RowActions`). */
    dialerFor: (target: FollowUpTarget) => Dialer | null;
    noDialerReason?: string;
  },
): FollowUpActions {
  const toasts = useToast();
  const client = useQueryClient();
  const openPage = useOpenPage();
  const { href } = useClientRealm();
  // The swipe hooks refresh the lists; a lead's own screen and its history are kept apart.
  const refreshLead = (leadId: string) => {
    void client.invalidateQueries({ queryKey: ["lead", session.orgSlug, leadId] });
    void client.invalidateQueries({ queryKey: ["lead-timeline", session.orgSlug, leadId] });
  };
  const stageLabel = useStageLabel();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => setDialog(null);
  /** Closed once its own answer is in, and never a dialog opened for somebody else meanwhile. */
  const closeFor = (target: FollowUpTarget) =>
    setDialog((open) => (open?.kind === "mark" && open.target.key === target.key ? null : open));

  const mayWrite = useWriteAccess(session, "leads:write", say("mark calls and people"));
  // One permission, three acts: each says its own when it is held.
  const mayDispatch = useWriteAccess(session, "calls:place", say("call people"));
  const mayBook = useWriteAccess(session, "calls:place", say("book a call-back"));
  const maySend = useWriteAccess(session, "leads:dispatch", say("send messages"));

  // --- call now, call back later: both open Make a call, the one form (founder, 5 Nov 2026) ---
  // By the LEAD, with this screen's agent, as these buttons always dialled; following up a
  // call's own conversation is the call screen's "Call back" (`?call=`).
  const { orgSlug } = session;
  const callHref = useCallback(
    (target: FollowUpTarget, later = false) =>
      href(
        makeCallHref(
          orgSlug,
          target.played ? { call: target.callId, later } : { lead: target.leadId ?? undefined, agent: dialerFor(target)?.id, later },
        ),
      ),
    [href, orgSlug, dialerFor],
  );

  // --- mark (and its undo, kept apart so an undo's toast does not offer another undo) ---
  const conflict = (error: unknown, fallback: string, retry: () => void) => {
    if (error instanceof ApiProblem && error.status === 409) {
      // The hooks refresh the lists on settle, so the row already shows what it is now.
      toasts.toast({
        kind: "warning",
        title: say("A colleague changed this first"),
        description: say("Nothing was changed. The list now shows what it is set to."),
      });
      return;
    }
    toasts.toast({
      kind: "error",
      ...failureToast(error, fallback),
      action: retryCanCure(error) && !outcomeUnknown(error) ? { label: say("Try again"), onClick: retry } : undefined,
    });
  };
  const previousLead = useRef(new Map<string, string>());

  const markLead = useMarkLeadStatus(session);
  const undoLeadMutation = useMarkLeadStatus(session);
  const leadMark = useActionFeedback(markLead, {
    errorDisplay: "inline",
    successToast: (_lead, vars) => say("Marked as {status}", { status: stageLabel(vars.status) }),
    undo: (_lead, vars) => {
      const before = previousLead.current.get(vars.leadId);
      if (!before) return;
      runUndoLead({ leadId: vars.leadId, status: before as LeadStatus, expectedStatus: vars.status });
    },
  });
  // An undo answers in its toast alone; there is no control of its own to show it on.
  useActionFeedback(undoLeadMutation, {
    errorDisplay: "inline",
    // Won and Lost end the person's Follow-ups (D-940), and going back does not start them again.
    successToast: (_lead, vars) => {
      const back = say("Changed back to {status}", { status: stageLabel(vars.status) });
      const stopped = vars.expectedStatus === "won" || vars.expectedStatus === "lost";
      return stopped ? `${back}. A Follow-up it stopped stays stopped` : back;
    },
  });
  const runUndoLead = (vars: { leadId: string; status: LeadStatus; expectedStatus: LeadStatus }) =>
    // mutateAsync, not mutate with per-call callbacks: TanStack drops an earlier call's
    // callbacks when a newer one starts first, so a refusal on one row would be lost.
    void undoLeadMutation
      .mutateAsync(vars)
      .catch((error: unknown) => conflict(error, say("Could not change it back"), () => runUndoLead(vars)))
      .finally(() => refreshLead(vars.leadId));

  /** Who each marked call was with: the mark is often made from a long list. */
  const callNames = useRef(new Map<string, string>());
  const markCall = useMarkCallFollowUp(session);
  const undoCallMutation = useMarkCallFollowUp(session);
  const callMark = useActionFeedback(markCall, {
    errorDisplay: "inline",
    successToast: (out) => {
      if (!out.changed) return null;
      const who = callNames.current.get(out.call_id) ?? say("This call");
      return out.state ? say("{who}: marked {toLowerCase}", { who, toLowerCase: callMarkWords(out.state).toLowerCase() }) : say("{who}: mark taken off", { who });
    },
    undo: (out) => runUndoCall({ callId: out.call_id, state: out.previous_state, expectedState: out.state }),
  });
  useActionFeedback(undoCallMutation, {
    errorDisplay: "inline",
    successToast: (out) => (out.state ? say("Changed back to {state}", { state: callMarkWords(out.state) }) : say("Mark taken off again")),
  });
  const runUndoCall = (vars: { callId: string; state: CallFollowUpState | null; expectedState: CallFollowUpState | null }) =>
    void undoCallMutation
      .mutateAsync(vars)
      .catch((error: unknown) => conflict(error, say("Could not change it back"), () => runUndoCall(vars)));

  const chooseLeadMark = (target: FollowUpTarget, status: LeadStatus) => {
    if (!target.leadId) return;
    const leadId = target.leadId;
    if (target.leadStatus) previousLead.current.set(leadId, target.leadStatus);
    const vars = { leadId, status };
    void markLead
      .mutateAsync(vars)
      .catch((error: unknown) => conflict(error, say("Could not mark this person"), () => chooseLeadMark(target, status)))
      .finally(() => {
        closeFor(target);
        refreshLead(leadId);
      });
  };
  const chooseCallMark = (target: FollowUpTarget, state: CallFollowUpState | null) => {
    if (!target.callId) return;
    callNames.current.set(target.callId, target.name);
    const vars = { callId: target.callId, state };
    void markCall
      .mutateAsync(vars)
      .catch((error: unknown) => conflict(error, say("Could not mark this call"), () => chooseCallMark(target, state)))
      .finally(() => closeFor(target));
  };

  // --- WhatsApp ---
  const sendMutation = useSendWhatsApp(session);
  const send = useActionFeedback(sendMutation, {
    errorDisplay: "inline",
    successToast: (out) => (out.status === "sent" ? say("WhatsApp message sent") : null),
  });

  // --- the actions ---
  const { reset: resetSend } = sendMutation;
  const [callHeld, callWhy] = [!mayDispatch.allowed, mayDispatch.reason ?? undefined];
  const [markHeld, markWhy] = [!mayWrite.allowed, mayWrite.reason ?? undefined];
  const [bookHeld, bookWhy] = [!mayBook.allowed, mayBook.reason ?? undefined];
  const [sendHeld, sendWhy] = [!maySend.allowed, maySend.reason ?? undefined];
  const rows = useMemo<RowActions>(() => {
    const leadless = say("Nobody was saved from this call to contact.");
    const forTarget = (target: FollowUpTarget, marking: FeedbackStatus | undefined) => {
      const dialer = dialerFor(target);
      const reachable = target.played === true || target.leadId !== null;
      const callDisabledHint = !reachable ? leadless : callHeld ? callWhy : !dialer && !target.played ? noDialerReason : undefined;
      const callNow: SwipeAction = {
        id: "call",
        label: target.callId ? say("Call back") : say("Call now"),
        icon: <PhoneOutgoing className="h-4 w-4" />,
        disabled: callDisabledHint !== undefined,
        hint: callDisabledHint,
        onSelect: () => {
          if (target.played || (target.leadId && dialer)) openPage(callHref(target));
        },
      };
      const markHint = markHeld ? markWhy : target.callId || target.leadId ? undefined : leadless;
      const mark: SwipeAction = {
        id: "mark",
        label: say("Mark"),
        icon: <Tag className="h-4 w-4" />,
        disabled: markHint !== undefined,
        hint: markHint,
        status: marking,
        onSelect: () => setDialog({ kind: "mark", target }),
      };
      const laterHint = !reachable ? leadless : bookHeld ? bookWhy : undefined;
      const sendHint = !target.leadId ? leadless : sendHeld ? sendWhy : undefined;
      const laterAction: SwipeAction = {
        id: "later",
        // Two short words: the swipe's button is 76px wide. The menu and header say it in full.
        label: say("Call later"),
        icon: <Clock className="h-4 w-4" />,
        disabled: laterHint !== undefined,
        hint: laterHint,
        onSelect: () => {
          if (reachable) openPage(callHref(target, true));
        },
      };
      const whatsapp: SwipeAction = {
        id: "whatsapp",
        label: say("Send WhatsApp"),
        icon: <MessageCircle className="h-4 w-4" />,
        disabled: sendHint !== undefined,
        hint: sendHint,
        onSelect: () => {
          resetSend();
          setDialog({ kind: "whatsapp", target });
        },
      };
      return { callNow, mark, laterAction, whatsapp };
    };
    return {
      actionsFor: (target, marking) => {
        const a = forTarget(target, marking);
        return { primary: a.callNow, secondary: [a.mark, a.laterAction, a.whatsapp] };
      },
      menuItems: (target, marking) => inFull(target, forTarget(target, marking)).map((action) => ({
        id: action.id,
        label: action.label,
        icon: action.icon,
        disabled: action.disabled || action.status === "pending",
        hint: action.hint,
        onSelect: action.onSelect,
      })),
      groupActions: (target, marking) => inFull(target, forTarget(target, marking)).map((action) => ({
        id: action.id,
        label: action.label,
        icon: action.icon,
        onSelect: action.onSelect,
        status: action.status,
        disabled: action.disabled,
        hint: action.hint,
      })),
      callHref: (target) => callHref(target),
    };
  }, [dialerFor, noDialerReason, callHref, openPage, resetSend, callHeld, callWhy, markHeld, markWhy, bookHeld, bookWhy, sendHeld, sendWhy]);
  const [markedCall, callMarking] = [markCall.variables?.callId, callMark.status];
  const [markedLead, leadMarking] = [markLead.variables?.leadId, leadMark.status];
  const marking = useCallback(
    (target: FollowUpTarget) =>
      target.callId
        ? markedCall === target.callId ? callMarking : undefined
        : markedLead === target.leadId ? leadMarking : undefined,
    [markedCall, callMarking, markedLead, leadMarking],
  );

  const dialogs = dialog ? (
    dialog.kind === "mark" ? (
      <MarkDialog
        target={dialog.target}
        pending={markLead.isPending || markCall.isPending}
        onClose={close}
        onLead={(status) => chooseLeadMark(dialog.target, status)}
        onCall={(state) => chooseCallMark(dialog.target, state)}
      />
    ) : (
      <WhatsAppDialog
        session={session}
        target={dialog.target}
        status={send.status}
        result={sendMutation.data}
        error={sendMutation.error}
        onClose={close}
        onSend={(templateId, values) => {
          if (!dialog.target.leadId) return;
          sendMutation.mutate(
            { leadId: dialog.target.leadId, templateId, values },
            {
              onSuccess: (out) => {
                if (out.status === "sent") close();
              },
              onSettled: () => {
                if (dialog.target.leadId) refreshLead(dialog.target.leadId);
              },
            },
          );
        }}
      />
    )
  ) : null;

  const actions = useMemo(
    () => ({
      rows,
      marking,
      menuItems: (target: FollowUpTarget) => rows.menuItems(target, marking(target)),
      groupActions: (target: FollowUpTarget) => rows.groupActions(target, marking(target)),
      callHref: rows.callHref,
    }),
    [rows, marking],
  );
  return { ...actions, dialogs };
}

/** Where there is room for a label's every word: the ⋯ menu and a record's header. */
function inFull(
  target: FollowUpTarget,
  a: Record<"callNow" | "mark" | "laterAction" | "whatsapp", SwipeAction>,
): SwipeAction[] {
  return [
    a.callNow,
    { ...a.mark, label: target.callId ? say("Mark this call") : say("Mark this person") },
    { ...a.laterAction, label: say("Call back later") },
    a.whatsapp,
  ];
}

// --- the dialogs --------------------------------------------------------------------------

const CHOICE =
  "press flex w-full items-start justify-between gap-3 rounded-md border border-line px-3 py-2.5 text-left hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 aria-[current=true]:border-brand";

function MarkDialog({
  target,
  pending,
  onClose,
  onLead,
  onCall,
}: {
  target: FollowUpTarget;
  /** The chosen mark is on its way: the dialog stays, with its spinner, until the answer. */
  pending: boolean;
  onClose: () => void;
  onLead: (status: LeadStatus) => void;
  onCall: (state: CallFollowUpState | null) => void;
}) {
  const stageLabel = useStageLabel();
  const isCall = Boolean(target.callId);
  const [chosen, setChosen] = useState<string | null>(null);
  const current = isCall ? (target.followUpState ?? null) : (target.leadStatus ?? null);
  const choices = isCall
    ? CALL_MARKS.filter((m) => m.state !== null || current !== null).map((m) => ({
        id: m.state ?? "none",
        label: m.label,
        hint: m.hint,
        current: m.state === current,
        pick: () => onCall(m.state),
      }))
    : LEAD_MARKS.map((m) => ({
        id: m.status,
        label: stageLabel(m.status),
        hint: m.hint,
        current: m.status === current,
        pick: () => onLead(m.status),
      }));
  return (
    <ModalDialog
      title={isCall ? say("Mark this call") : say("Mark this person")}
      description={
        <>
          <span className="block break-words font-semibold text-ink">{target.name}</span>
          {isCall
            ? say("For your team. It doesn't change how the call ended.")
            : say("Where do they stand? You can undo it.")}
        </>
      }
      onClose={onClose}
      actions={
        <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
          {say("Cancel")}
        </button>
      }
    >
      <ul className="mt-4 space-y-2">
        {choices.map((choice) => (
          <li key={choice.id}>
            <button
              type="button"
              aria-current={choice.current || undefined}
              // Choosing what it already is changes nothing, so it is not offered as a change.
              disabled={choice.current}
              aria-disabled={pending || undefined}
              aria-busy={(pending && chosen === choice.id) || undefined}
              onClick={() => {
                if (pending) return;
                setChosen(choice.id);
                choice.pick();
              }}
              className={CHOICE}
            >
              <span>
                <span className="block text-body font-semibold text-ink">{choice.label}</span>
                <span className="block text-meta text-ink-muted">{choice.hint}</span>
              </span>
              {choice.current ? (
                <span className="shrink-0 text-meta font-emphasis text-ink-muted">{say("Now")}</span>
              ) : pending && chosen === choice.id ? (
                <span role="status" className="inline-flex shrink-0 items-center gap-1 text-meta text-ink-muted">
                  <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
                  {say("Saving…")}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </ModalDialog>
  );
}

/** The message as it will arrive: each blank holds what was typed, or its own name until then. */
export function filledMessage(
  body: string,
  variables: readonly { label?: string | null }[],
  values: readonly string[],
): string {
  const seen: string[] = [];
  return body.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_mark, name: string) => {
    // Numbered blanks count from 1; named ones are taken in the order they first appear.
    if (!seen.includes(name)) seen.push(name);
    const index = /^\d+$/.test(name) ? Number(name) - 1 : seen.indexOf(name);
    return values[index]?.trim() || `[${variables[index]?.label ?? `Blank ${index + 1}`}]`;
  });
}

function WhatsAppDialog({
  session,
  target,
  status,
  result,
  error,
  onClose,
  onSend,
}: {
  session: Session;
  target: FollowUpTarget;
  status: ReturnType<typeof useActionFeedback>["status"];
  result: { status: string; reason?: string | null } | undefined;
  error: unknown;
  onClose: () => void;
  onSend: (templateId: string, values: string[]) => void;
}) {
  const options = useWhatsAppOptions(session, target.leadId ?? undefined);
  const { href } = useClientRealm();
  const templates = options.data?.templates ?? [];
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string[]>>({});
  const [tried, setTried] = useState(false);
  const template = templates.find((t) => t.id === templateId) ?? (templates.length === 1 ? templates[0] : undefined);
  const filled = template ? (values[template.id] ?? template.variables.map(() => "")) : [];
  const missing = template ? template.variables.map((_, i) => !(filled[i] ?? "").trim()) : [];
  const answered = result && result.status !== "sent";
  const canSend = options.data?.available === true && templates.length > 0;

  const blanks = useRef<(HTMLInputElement | null)[]>([]);
  const submit = () => {
    setTried(true);
    if (!template || missing.some(Boolean)) {
      blanks.current[missing.indexOf(true)]?.focus();
      return;
    }
    onSend(template.id, filled.map((v) => v.trim()));
  };

  let body: ReactNode;
  if (options.isLoading) body = <Skeleton rows={3} label={say("Checking whether a message can be sent")} />;
  else if (options.error) body = <ProblemNotice what={say("Your WhatsApp messages did not load.")} error={options.error} onRetry={() => void options.refetch()} />;
  else if (!options.data) body = null;
  else if (!options.data.available)
    body = (
      <NoticeBox tone="neutral" role="status">
        {sayGiven(options.data.reason) ?? say("A WhatsApp message cannot be sent to this person right now.")}
      </NoticeBox>
    );
  else if (templates.length === 0)
    body = (
      <NoticeBox tone="neutral" role="status">
        <p>{say("No approved WhatsApp messages yet.")}</p>
        <Link href={href(`/c/${session.orgSlug}/integrations#${WHATSAPP_ANCHOR}`)} className={`${PRIMARY_BUTTON_SM} mt-2`}>
          {say("Add a message")}
        </Link>
      </NoticeBox>
    );
  else
    body = (
      <div className="space-y-4">
        {templates.length > 1 ? (
          <RadioGroup
            label={say("Message")}
            options={templates.map((t) => ({
              value: t.id,
              label: t.name,
              hint: <span className="line-clamp-2">{t.body}</span>,
            }))}
            value={template?.id ?? null}
            onChange={setTemplateId}
            error={tried && !template ? say("Choose a message to send.") : null}
          />
        ) : null}
        {template ? (
          <>
            <div>
              <p className="text-meta text-ink-muted">{say("What they receive")}</p>
              <p className="mt-1 whitespace-pre-line break-words rounded-md bg-ink/[0.03] px-3 py-2 text-body text-ink">
                {filledMessage(template.body, template.variables, filled)}
              </p>
            </div>
            {template.variables.map((variable, index) => (
              <Field
                key={`${template.id}-${index}`}
                label={variable.label ?? say("Blank {index}", { index: index + 1 })}
                error={tried && missing[index] ? say("Fill this in before sending.") : null}
              >
                {(control) => (
                  <input
                    {...control}
                    ref={(box) => {
                      blanks.current[index] = box;
                    }}
                    value={filled[index] ?? ""}
                    placeholder={variable.example ?? undefined}
                    onChange={(event) =>
                      setValues((prev) => {
                        const next = [...filled];
                        next[index] = event.target.value;
                        return { ...prev, [template.id]: next };
                      })
                    }
                    className={FIELD}
                  />
                )}
              </Field>
            ))}
          </>
        ) : null}
      </div>
    );

  return (
    <ModalDialog
      title={say("Send WhatsApp")}
      description={
        <>
          {sayWith("{part}Approved messages only, from your WhatsApp number.", { part: <span className="block break-words font-semibold text-ink">{target.name}</span> })}
        </>
      }
      // As `ConfirmDialog`: closed while it sends, nobody would learn whether the message went.
      onClose={() => {
        if (status !== "pending") onClose();
      }}
      actions={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={status === "pending"}>
            {canSend ? say("Cancel") : say("Close")}
          </ActionButton>
          {canSend ? (
            <ActionButton status={answered ? "idle" : status} successLabel={say("Sent")} pendingLabel={say("Sending…")} onClick={submit}>
              {say("Send")}
            </ActionButton>
          ) : null}
        </>
      }
    >
      <div className="mt-4 space-y-4">
        {body}
        {answered ? (
          <NoticeBox tone="warn" role="status">
            {sayGiven(result?.reason) ?? say("Could not send the message.")}
          </NoticeBox>
        ) : null}
        <ProblemNotice error={error} />
      </div>
    </ModalDialog>
  );
}
