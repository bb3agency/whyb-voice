"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { CalendarClock, PhoneForwarded, PhoneOutgoing, Plus, Wallet } from "lucide-react";

import { ActionButton, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { useCallbackWhen } from "@/components/calls/followUpActions";
import { PageTop } from "@/components/console/pageTop";
import { FORM_SENTENCE, PickChip, RowInfo, SettingLine } from "@/components/callSentence";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { PaperworkButton } from "@/components/paperwork/PaperworkButton";
import { paperworkKinds, usePaperwork } from "@/components/paperwork/context";
import {
  FIELD,
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatIST,
  formatPhone,
} from "@/components/ui";
import { canDialOut } from "@/lib/agentState";
import { useAgents } from "@/lib/api/agents";
import { useBusinessCopy } from "@/lib/api/businessCopy";
import { useCancelCallback } from "@/lib/api/callbacks";
import { ApiProblem } from "@/lib/api/client";
import { useCall, useCallbackEligibility } from "@/lib/api/hooks";
import { useLead } from "@/lib/api/leads";
import {
  DETAILS_MAX,
  NAME_MAX,
  REASON_MAX,
  useMakeCall,
  type OneCallInput,
  type OneCallResult,
} from "@/lib/api/oneCall";
import { useClientRealm } from "@/lib/api/session";
import { useOwnWords } from "@/lib/api/ownWords";
import { useFromHere } from "@/lib/useWayBack";
import { pageMemory } from "@/lib/pageMemory";
import { normalizePhone } from "@/lib/phoneNumber";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { say, sayGiven } from "@/lib/words/say";

import { AnswersOnlyNotice } from "../CallingOutNotice";
import { fixDestination } from "../campaigns/blockerCopy";
import { HEARS_IT_AGAIN } from "../calls/[callId]/CallBackAction";
import { AskedRows, CallStatusCard, personWords, useArrival, type Asked, type Person } from "./CallStatusCard";
import { RecentOneCalls, useBookedPanel } from "./RecentOneCalls";
import { StillWaiting } from "./StillWaiting";
import { windowWords } from "../campaigns/callingWindow";

/**
 * MAKE A CALL — the one form for one call to one person (founder, 5 Nov 2026).
 *
 * PRIMARY JOB: have an agent ring one person, now or at a time, and watch it happen.
 *
 * - The form is one sentence: which agent calls whom, to tell them what, then when; the primary button names the act
 *   ("Call now" / "Book the call"). A lead's or a call's Call button arrives pre-filled and
 *   shows the person instead of the number field.
 * - Only agents that can place calls are offered (`canDialOut`), the first chosen.
 * - Every refusal is the server's own sentence (the dial gate), never a paraphrase, plus the
 *   one thing it cannot say: where to fix a money refusal, and the next allowed time as a
 *   button when calling hours are the reason.
 * - After "Call now", the live card follows the call to its end and links to it.
 */

type When = "now" | "later";

const WHEN_OPTIONS = [
  { value: "now", label: "Now" },
  { value: "later", label: "At a time" },
];

/** The refusals fixed with money, which carry the wallet icon on their button. */
const MONEY_RULES = new Set(["no_credits", "spend_cap"]);

export function MakeCallScreen({
  leadId,
  callId,
  agentId,
  later = false,
}: {
  leadId?: string;
  callId?: string;
  agentId?: string;
  later?: boolean;
}) {
  const { session, href } = useClientRealm();
  const agents = useAgents(session);
  const own = useOwnWords();
  const lead = useLead(session, callId ? "" : (leadId ?? ""));
  const call = useCall(session, callId ?? "");
  const eligibility = useCallbackEligibility(session, callId ?? "");
  const copy = useBusinessCopy(session);
  const make = useMakeCall(session);
  const feedback = useActionFeedback(make, { errorDisplay: "inline" });
  const when = useCallbackWhen(undefined, { day: "Within 30 days", time: windowWords() });

  const dialers = agents.data?.filter(canDialOut) ?? [];
  const [chosenAgent, setChosenAgent] = useState(agentId ?? "");
  const agent = dialers.find((a) => a.id === chosenAgent) ?? dialers[0];
  const [mode, setMode] = useState<When>(later ? "later" : "now");
  const [byNumber, setByNumber] = useState(!leadId && !callId);
  // What was typed for a call that was refused, so clearing the refusal on another page (adding
  // credit, verifying the business) and coming back finds it.
  const typedKey = `make-a-call:${session.orgSlug}:${callId ?? leadId ?? ""}`;
  const [typed] = useState(() => JSON.parse(pageMemory.getItem(typedKey) ?? "{}") as Partial<Record<"phone" | "name" | "reason" | "details", string>>);
  const [phone, setPhone] = useState(typed.phone ?? "");
  const [name, setName] = useState(typed.name ?? "");
  const [reason, setReason] = useState(typed.reason ?? "");
  const [details, setDetails] = useState(typed.details ?? "");
  const [tried, setTried] = useState(false);
  const [more, setMore] = useState(Boolean(typed.details));
  // The box was just asked for, so it takes the focus its button had.
  const opened = useRef(false);
  const [result, setResult] = useState<OneCallResult | null>(null);
  // Who and what was sent: the form can be typed in while the answer is on its way, and the result
  // names the call that was made.
  const [sent, setSent] = useState<{ person: Person; asked: Asked[]; plays: boolean } | null>(null);

  const ownCountry = phone.trimStart().startsWith("+");
  const fromCall = Boolean(callId) && !byNumber;
  const fromLead = Boolean(leadId) && !callId && !byNumber;
  const example = copy.data?.placeholders?.outbound_purpose?.trim() || null;

  const phoneError = tried && byNumber && !phone.trim() ? "Enter the number to call." : null;
  const reasonError = tried && !fromCall && !reason.trim() ? "Say why you are calling, in one line." : null;
  const serverFieldError = (field: string): string | null => {
    const problem = make.error instanceof ApiProblem ? make.error : null;
    // The server names the field; its sentence (`message`, the problem's `detail`) is shown there.
    return problem?.fields?.some((f) => f.field === field) ? problem.message : null;
  };

  const input = (at?: string): OneCallInput | null => {
    const base: OneCallInput = fromCall
      ? { call_id: callId }
      : {
        ...(fromLead ? { lead_id: leadId } : { phone: phone.trim(), name: name.trim() || null }),
        agent_id: agent?.id ?? null,
        reason: reason.trim(),
        details: details.trim() || null,
      };
    return at ? { ...base, at } : base;
  };

  const offerPaperwork = usePaperwork();
  const form = useRef<HTMLFormElement>(null);
  // The answer takes the form's place and its height, so nothing under it jumps.
  const panel = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(0);
  // The button is at the foot of a long form, so a fault above it is brought to the person.
  // In an effect, so the boxes are already marked: for our own check and for the server's refusal.
  const [faults, setFaults] = useState(0);
  const goToFault = () => setFaults((n) => n + 1);
  useEffect(() => {
    if (faults || make.error) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [faults, make.error]);

  // A second press before the button shows it is working would be answered "already on its way",
  // over the first one's call.
  const onePress = useOnePress();
  const send = (body: OneCallInput) =>
    onePress((release) => {
      setResult(null);
      setSent({ person, asked, plays });
      setHeld(panel.current?.offsetHeight ?? 0);
      make.mutate(body, {
        onSuccess: (out) => {
          setResult(out);
          // Refused for paperwork: accept it in place, then this same call is asked again.
          offerPaperwork(out, () => send(body));
        },
        onSettled: release,
      });
    });

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    setTried(true);
    if ((byNumber && !phone.trim()) || (!fromCall && !reason.trim()) || (!fromCall && !agent)) {
      goToFault();
      return;
    }
    if (mode === "later") {
      const at = when.check();
      if (!at) {
        goToFault();
        return;
      }
      const body = input(at);
      if (body) send(body);
      return;
    }
    const body = input();
    if (body) send(body);
  };

  // A refusal is about the call that was asked: another number, agent or time is another call.
  const askedAnew = () => {
    if (result?.status === "blocked") setResult(null);
    if (make.error) make.reset();
  };

  const startOver = () => {
    make.reset();
    setResult(null);
    setTried(false);
    setPhone("");
    setName("");
    setReason("");
    setDetails("");
    setMore(false);
    setByNumber(true);
    setMode("now");
  };

  const plays = fromCall && eligibility.data?.plays_message === true;
  // With no message to play, waiting does not help either.
  const cantCallBack =
    fromCall &&
    eligibility.data &&
    !eligibility.data.eligible &&
    (mode === "now" || eligibility.data.rule?.startsWith("message_"));
  // Every fault stands under its own box, so the notice above the button would repeat it.
  const allAtFields =
    make.error instanceof ApiProblem &&
    Boolean(make.error.fields?.length) &&
    make.error.fields?.every((f) => (f.field === "phone" && byNumber) || (f.field === "reason" && !fromCall));
  const noDialer = !fromCall && agents.data !== undefined && dialers.length === 0;
  const busy = make.isPending;
  const booked = useBookedPanel();
  const recent = <RecentOneCalls />;
  const person: Person = fromCall
    ? { name: call.data?.lead_name?.trim() || null, phone: call.data?.caller_e164 ?? null }
    : fromLead
      ? { name: lead.data?.name?.trim() || null, phone: lead.data?.phone_e164 ?? null }
      : { name: name.trim() || null, phone: numberTyped(phone) };
  const asked: Asked[] = fromCall
    ? []
    : [
        { term: "Agent", value: agent?.name ?? "" },
        { term: "Why you are calling", value: reason.trim() },
        { term: "Also told", value: details.trim() },
      ].filter((row) => row.value);
  const placed = result?.status === "queued" && result.call_id ? result.call_id : null;
  const refused = result?.status === "blocked";
  useEffect(() => {
    if (refused) pageMemory.setItem(typedKey, JSON.stringify({ phone, name, reason, details }));
    else pageMemory.removeItem(typedKey);
  }, [refused, typedKey, phone, name, reason, details]);
  useUnsavedGuard(
    !placed && !refused && result?.status !== "scheduled" && [byNumber ? phone + name : "", reason, details].some((typed) => typed.trim() !== ""),
  );

  return (
    <PageStack>
      <PageTop
        // Opened from one person's page, most often to go down a list of them.
        back={
          fromCall
            ? { href: href(`/c/${session.orgSlug}/calls/${callId}`), label: "Back to the call" }
            : fromLead
              ? { href: href(`/c/${session.orgSlug}/leads/${leadId}`), label: `Back to the ${own.person}` }
              : undefined
        }
      />
      <AnswersOnlyNotice />
          <div ref={panel} style={{ "--held": placed || result?.status === "scheduled" ? `${held}px` : "0px" } as CSSProperties}>
          {placed ? (
            // The call just placed takes the form's place: one thing to watch, where the
            // press was, and the way to the next call under it.
            <div className="space-y-4">
              <CallStatusCard callId={placed} person={sent?.person ?? person} asked={sent?.asked ?? asked} plays={sent?.plays} followUpNumber={result?.follow_up_number} onAnother={startOver} />
              <StillWaiting key={placed} leadId={result?.lead_id ?? null} phone={(sent?.person ?? person).phone} />
            </div>
          ) : (
            <section aria-labelledby="make-call-form">
              <Panel className="min-h-(--held)">
                <h2 id="make-call-form" className="sr-only">
                  Call details
                </h2>
                {result?.status === "scheduled" ? (
                  <Booked result={result} person={sent?.person ?? person} asked={sent?.asked ?? asked} onAnother={startOver} />
                ) : (
                  <form ref={form} noValidate onSubmit={submit} className="space-y-5">
                    <div className={FORM_SENTENCE}>
                      {fromCall ? null : agents.isLoading ? (
                        <Skeleton rows={1} label="Loading your agents" />
                      ) : agents.data && agent ? (
                        <>
                          <PickChip
                            label="Agent"
                            value={agent.id}
                            options={dialers.map((a) => ({ value: a.id, label: a.name }))}
                            onChange={(next) => {
                              setChosenAgent(next);
                              askedAnew();
                            }}
                          />
                          <span data-word aria-hidden>
                            calls
                          </span>
                        </>
                      ) : null}
                      {byNumber ? (
                        <>
                          <Field
                            label="Phone number"
                            hideLabel
                            className="max-sm:basis-full sm:w-56"
                            error={phoneError ?? serverFieldError("phone")}
                          >
                            {(control) => (
                              <div className="relative">
                                {/* A number typed with its own "+" names its country; "+91" beside
                              it would read as "+91 +44…". */}
                                {ownCountry ? null : (
                                  <span
                                    aria-hidden
                                    className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-body text-ink-muted"
                                  >
                                    +91
                                  </span>
                                )}
                                <input
                                  {...control}
                                  type="tel"
                                  inputMode="tel"
                                  autoComplete="tel-national"
                                  value={phone}
                                  maxLength={20}
                                  placeholder="their number"
                                  onChange={(event) => {
                                    setPhone(event.target.value);
                                    askedAnew();
                                  }}
                                  className={`${FIELD} mt-0! ${ownCountry ? "" : "pl-11"} tabular-nums`}
                                />
                              </div>
                            )}
                          </Field>
                          <span data-word aria-hidden>
                            and greets them as
                          </span>
                          <Field label={say("Name (optional)")} hideLabel className="max-sm:basis-full sm:w-56">
                            {(control) => (
                              <input
                                {...control}
                                value={name}
                                maxLength={NAME_MAX}
                                autoComplete="off"
                                placeholder="their name (optional)"
                                onChange={(event) => setName(event.target.value)}
                                className={`${FIELD} mt-0!`}
                              />
                            )}
                          </Field>
                        </>
                      ) : (
                        <Who
                          fromCall={fromCall}
                          busy={busy}
                          lead={lead}
                          call={call}
                          later={mode === "later"}
                          onChange={() => {
                            setByNumber(true);
                            make.reset();
                            setResult(null);
                          }}
                        />
                      )}
                      {fromCall ? null : (
                        <div className={`${FORM_SENTENCE} basis-full`}>
                          <span data-word aria-hidden>
                            to tell them
                          </span>
                          <Field
                            label="Why are you calling?"
                            hideLabel
                            className="flex-1 max-sm:basis-full sm:min-w-64"
                            error={reasonError ?? serverFieldError("reason")}
                          >
                            {(control) => (
                              <input
                                {...control}
                                value={reason}
                                maxLength={REASON_MAX}
                                placeholder={example ? `For example: ${example}` : "why you are calling, in one line"}
                                onChange={(event) => setReason(event.target.value)}
                                className={`${FIELD} mt-0!`}
                              />
                            )}
                          </Field>
                        </div>
                      )}
                    </div>

                    {fromCall || agents.isLoading ? null : agents.data === undefined ? (
                      <ProblemNotice what="Your agents did not load." error={agents.error ?? new Error("Your agents did not load.")} onRetry={() => void agents.refetch()} />
                    ) : noDialer ? (
                      <NoticeBox tone="warn">
                        No agent can place calls yet.{" "}
                        <Link href={href(`/c/${session.orgSlug}/agents`)} className={TEXT_ACTION}>
                          Set one up
                        </Link>
                      </NoticeBox>
                    ) : null}

                    {fromCall ? (
                      eligibility.isLoading ? (
                        <Skeleton rows={1} label="Checking what they will hear" />
                      ) : eligibility.data ? (
                        <p className="text-body text-ink-muted">{plays ? HEARS_IT_AGAIN() : "Your agent picks up where the last call stopped."}</p>
                      ) : null
                    ) : more ? (
                      <Field label="Anything else your agent should know? (optional)">
                        {(control) => (
                          <textarea
                            {...control}
                            ref={(box) => {
                              if (!box || !opened.current) return;
                              opened.current = false;
                              box.focus();
                            }}
                            value={details}
                            rows={2}
                            maxLength={DETAILS_MAX}
                            onChange={(event) => setDetails(event.target.value)}
                            className={FIELD}
                          />
                        )}
                      </Field>
                    ) : (
                      <button type="button" onClick={() => {
                          opened.current = true;
                          setMore(true);
                        }}
                        className={TEXT_ACTION}
                      >
                        <Plus aria-hidden className="h-4 w-4" />
                        Anything else your agent should know
                      </button>
                    )}

                    {mode === "later" ? when.fields : null}

                    {cantCallBack && eligibility.data?.reason ? (
                      <NoticeBox tone="warn" role="status">
                        {sayGiven(eligibility.data.reason)}
                      </NoticeBox>
                    ) : null}

                    {result?.status === "blocked" ? (
                      <Refusal
                        result={result}
                        onRetry={() => make.variables && send(make.variables)}
                        agentId={fromCall ? (call.data?.agent_id ?? null) : (agent?.id ?? null)}
                        busy={busy}
                        onBookAt={(at) => {
                          const body = input(at);
                          if (body) send(body);
                        }}
                      />
                    ) : null}
                    {allAtFields ? null : <ProblemNotice error={make.error} shownAtField={["phone", "reason"]} />}

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                      {/* The switch has its own name for a screen reader. */}
                      <SegmentedControl
                        label="When to call"
                        options={WHEN_OPTIONS}
                        value={mode}
                        onValueChange={(value) => {
                          setMode(value === "later" ? "later" : "now");
                          askedAnew();
                        }}
                      />
                      <ActionButton
                        type="submit"
                        status={result?.status === "blocked" ? "idle" : feedback.status}
                        pendingLabel={make.variables?.at ? "Booking…" : "Calling…"}
                        successLabel={mode === "now" ? "Calling" : "Booked"}
                        disabled={busy || (!fromCall && !agent) || Boolean(cantCallBack)}
                        className="justify-center max-[25rem]:w-full"
                      >
                        {mode === "now" ? (
                          <PhoneOutgoing aria-hidden className="h-4 w-4" />
                        ) : (
                          <CalendarClock aria-hidden className="h-4 w-4" />
                        )}
                        {mode === "now" ? "Call now" : "Book the call"}
                      </ActionButton>
                    </div>
                  </form>
                )}
              </Panel>
              {result?.status === "scheduled" ? null : (
                <div className="mt-2 px-1">
                  <SettingLine className="text-meta leading-snug! text-ink-muted!">
                    Do-not-call, calling hours and credit are checked first.
                    {byNumber ? (
                      <RowInfo about="the call">
                        <p>Type a 10-digit mobile number, or start with + for another country.</p>
                        <p>Your agent greets them by the name, and tells them why you are calling.</p>
                      </RowInfo>
                    ) : null}
                  </SettingLine>
                </div>
              )}
            </section>
          )}
          </div>
      {booked}
      {recent}
    </PageStack>
  );
}

/** What was typed, as it is dialled; the words themselves where that cannot be read. */
function numberTyped(typed: string): string | null {
  return normalizePhone(typed) ?? (typed.trim() || null);
}

/** The person a lead or a call named, in the form's sentence. */
function Who({
  fromCall,
  lead,
  call,
  onChange,
  later,
  busy,
}: {
  fromCall: boolean;
  /** The call is being placed: who it is to is settled until the answer is in. */
  busy: boolean;
  lead: ReturnType<typeof useLead>;
  call: ReturnType<typeof useCall>;
  onChange: () => void;
  later: boolean;
}) {
  const read = fromCall ? call : lead;
  if (read.isLoading) return <Skeleton rows={1} label="Loading who to call" />;
  if (!read.data) {
    return (
      <div className="space-y-2">
        <ProblemNotice what="This person did not load." error={read.error ?? new Error("We could not find this person.")} onRetry={() => void read.refetch()} />
        <button type="button" onClick={onChange} className={SECONDARY_BUTTON_SM}>
          Enter a number instead
        </button>
      </div>
    );
  }
  const who = fromCall
    ? { name: call.data?.lead_name ?? null, phone: call.data?.caller_e164 ?? null }
    : { name: lead.data?.name ?? null, phone: lead.data?.phone_e164 ?? null };
  const named = who.name?.trim();
  return (
    <>
      <span data-word className="min-w-0 [overflow-wrap:anywhere]">
        {fromCall ? (later ? "Call back " : "Calling back ") : null}
        <span className="font-semibold">{named || formatPhone(who.phone)}</span>
        {named && who.phone ? <span className="tabular-nums text-ink-muted"> {formatPhone(who.phone)}</span> : null}
      </span>
      <ActionButton variant="text" onClick={onChange} disabled={busy} className="my-1 shrink-0">
        Someone else
      </ActionButton>
    </>
  );
}

/** The gate's refusal in its own words, plus the one thing it cannot say: where to act. */
function Refusal({
  result,
  agentId,
  busy,
  onBookAt,
  onRetry,
}: {
  result: OneCallResult;
  /** Asks the refused call again, once a paperwork refusal is accepted in place. */
  onRetry: () => void;
  /** The agent the call was asked of, for a refusal fixed on that agent's page. */
  agentId: string | null;
  busy: boolean;
  onBookAt: (at: string) => void;
}) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const paperwork = paperworkKinds(result).length > 0;
  const fix =
    result.blocked_rule && !paperwork
      ? fixDestination(result.blocked_rule, (path) => from(href(`/c/${session.orgSlug}${path}`)), agentId)
      : undefined;
  return (
    <NoticeBox tone="warn" role="status">
      <span className="block">{result.blocked_reason ?? "This call was not allowed."}</span>
      {result.opens_at ? (
        <ActionButton
          variant="secondary-sm"
          status={busy ? "pending" : "idle"}
          onClick={() => result.opens_at && onBookAt(result.opens_at)}
          className="mt-2"
        >
          <CalendarClock aria-hidden className="h-3.5 w-3.5" />
          Book it for {formatIST(result.opens_at)}
        </ActionButton>
      ) : null}
      {paperwork && result.blocked_rule ? (
        <PaperworkButton rule={result.blocked_rule} retry={onRetry} className={`${SECONDARY_BUTTON_SM} mt-2`}>
          Read and accept
        </PaperworkButton>
      ) : null}
      {fix ? (
        <Link href={fix.href} className={`${SECONDARY_BUTTON_SM} mt-2`}>
          {MONEY_RULES.has(result.blocked_rule ?? "") ? <Wallet aria-hidden className="h-3.5 w-3.5" /> : null}
          {fix.label}
        </Link>
      ) : null}
    </NoticeBox>
  );
}

/** A call booked for later, with the way to cancel it (its undo) and to the next call. */
function Booked({
  result,
  person,
  asked,
  onAnother,
}: {
  result: OneCallResult;
  person: Person;
  asked: Asked[];
  onAnother: () => void;
}) {
  const { session } = useClientRealm();
  const cancel = useCancelCallback(session);
  const cancelFeedback = useActionFeedback(cancel, { errorDisplay: "inline" });
  const cancelled = cancel.isSuccess;
  const box = useArrival<HTMLDivElement>();
  const who = personWords(person);
  return (
    <div ref={box} tabIndex={-1} className="scroll-mt-4 space-y-4 rounded-md outline-none" role="status">
      <NoticeBox tone={cancelled ? "neutral" : "ok"}>
        {cancelled
          ? "Cancelled. Nobody will call them for it."
          : `${result.rescheduled ? "Moved" : "Booked"}${who ? ` for ${who},` : " for"} ${formatIST(result.requested_at)}.`}
      </NoticeBox>
      <ProblemNotice what="It was not cancelled." error={cancel.error} />
      <AskedRows asked={asked} />
      <div className="flex flex-wrap gap-2">
        {!cancelled && result.callback_id ? (
          <ActionButton
            variant="secondary"
            status={cancelFeedback.status}
            pendingLabel="Cancelling…"
            onClick={() => result.callback_id && cancelFeedback.run(result.callback_id)}
          >
            Cancel it
          </ActionButton>
        ) : null}
        <button type="button" onClick={onAnother} className={SECONDARY_BUTTON}>
          <PhoneForwarded aria-hidden className="h-4 w-4" />
          Make another call
        </button>
      </div>
    </div>
  );
}
