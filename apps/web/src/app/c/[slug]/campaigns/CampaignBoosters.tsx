"use client";

/**
 * WHAT MAKES A CAMPAIGN WORK BETTER (D-992, item 8): hear the script on your own phone before
 * Start, test a second opening line, call at the hours people answer, call the unanswered
 * again, and follow up on WhatsApp. Each card has its own colour so the eye keeps them apart;
 * status colours stay reserved for status.
 */

import {
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { X, PhoneCall } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useRef } from "react";

import { ActionButton, problemToast, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import { OpenUnder, RowCards, SentenceList, SentenceRow, ValueChip } from "@/components/callSentence";
import { ConfirmDialog } from "@/components/confirmDialog";
import { TEXT_ACTION } from "@/components/console/section";
import { BestHoursCard } from "@/components/improve/BestHoursCard";
import { CallAgainCard } from "@/components/improve/CallAgainCard";
import { DiagnoseCards } from "@/components/improve/DiagnoseCards";
import { GiveCallersTimeCard } from "@/components/improve/GiveCallersTimeCard";
import { ImproveCard as Card } from "@/components/improve/ImproveCard";
import { OpeningTestCard } from "@/components/improve/OpeningTestCard";
import { RetrySpreadCard } from "@/components/improve/RetrySpreadCard";
import { TestCallsPausedNote, useTestCallsPaused } from "@/components/phoneService";
import { OwnNumberTick, useOwnNumberTick } from "@/components/ownNumberTick";
import { ScriptFixActions } from "@/components/scriptChecks/ScriptNeedsFix";
import {
  FIELD,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  formatCount,
} from "@/components/ui";
import { isAssignable } from "@/lib/agentState";
import { CAMPAIGN_TEST_ANCHOR } from "@/lib/api/agentJobs";
import { useAgents } from "@/lib/api/agents";
import { useUpdateCampaign } from "@/lib/api/campaigns";
import {
  useCampaignInsights,
  useCampaignTestCall,
  useSaveTestNumbers,
  useTestNumbers,
  workspaceKey,
} from "@/lib/api/campaignWorkspace";
import {
  useCampaignWhatsApp,
  useSetUpCampaignWhatsApp,
  useSwitchCampaignWhatsApp,
  type CampaignWhatsAppMade,
} from "@/lib/api/followUps";
import { useActAccess } from "@/lib/api/hooks";
import { TEST_CALLS_PAUSED } from "@/lib/api/phoneService";
import { SCRIPT_NEEDS_FIX } from "@/lib/api/scriptChecks";
import { useClientRealm } from "@/lib/api/session";
import { useTestRingsFrom, type RingsFrom } from "@/lib/api/trialCalls";
import { whatsappConnectPath } from "@/lib/api/whatsapp";

import { FirstWordsPlayer } from "../agents/first/FirstWordsPlayer";
import { AgentName } from "@/components/console/agentMark";
import { FoldSection, NOT_LOADED } from "./FoldSection";
import { agentSectionId } from "./campaignSections";
import { AgentChoice } from "./NewCampaignSteps";
import { TestCallList } from "./TestCallList";
import { asciiDigits } from "@/lib/phoneNumber";

type Common = {
  slug: string;
  campaignId: string;
  canWrite: boolean;
  refusal?: string;
  agentId?: string;
};

function errorText(error: unknown, fallback: string): string {
  return problemToast(error, fallback).description ?? fallback;
}

/** After Start: what the calls teach, and the next moves. */
export function ImproveTab(props: Common & { status?: string | null }) {
  const { session } = useClientRealm();
  const insights = useCampaignInsights(session, props.campaignId);
  if (insights.isLoading)
    return <Skeleton rows={4} label="Reading what the calls teach" />;
  if (!insights.data)
    return (
      <ProblemNotice
        what="What the calls teach did not load."
        error={insights.error}
        onRetry={() => insights.refetch()}
      />
    );
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <DiagnoseCards {...props} holder={{ kind: "campaign", id: props.campaignId }} />
      <BestHoursCard {...props} data={insights.data.best_hours} />
      <OpeningTestCard {...props} data={insights.data.opening} />
      <RetrySpreadCard {...props} data={insights.data.retry} />
      <GiveCallersTimeCard
        slug={props.slug}
        holder={{ kind: "campaign", id: props.campaignId }}
        canWrite={props.canWrite}
        refusal={props.refusal}
      />
      <CallAgainCard {...props} />
      <WhatsAppFollowUp
        slug={props.slug}
        campaignId={props.campaignId}
        canWrite={props.canWrite}
        refusal={props.refusal}
      />
      <Card title="Test call" hint="The chosen agent rings your phone.">
        <HearItFirst {...props} bare />
      </Card>
    </div>
  );
}

function HearItFirst({
  slug,
  campaignId,
  canWrite,
  refusal,
  agentId,
  press,
  bare,
  firstWords = true,
}: Common & { press?: number; bare?: boolean; firstWords?: boolean }) {
  const { session } = useClientRealm();
  const call = useCampaignTestCall(session, campaignId);
  useActionFeedback(call, { errorDisplay: "inline" });
  const saved = useTestNumbers(session, campaignId);
  const saveNumbers = useSaveTestNumbers(session, campaignId);
  useActionFeedback(saveNumbers, { errorDisplay: "inline" });
  return (
    <TestCallForm
      slug={slug}
      call={call}
      saved={saved}
      saveNumbers={saveNumbers}
      canWrite={canWrite}
      refusal={refusal}
      ringsFrom={{ agentId, campaignId }}
      firstWords={firstWords}
      press={press}
      bare={bare}
    />
  );
}

/** The account's saved test numbers as read: a failed read is shown, never taken as none. */
type SavedTestNumbers = Pick<
  UseQueryResult<{ numbers: string[] }>,
  "data" | "error" | "refetch"
>;

/** What a test call answers, from a campaign's route or a line's. */
type TestCallAnswer = {
  status: "queued" | "blocked";
  blocked_reason?: string | null;
  blocked_rule?: string | null;
  call_id?: string | null;
};

/**
 * THE TEST CALL FORM, shared by a campaign and an inbound line, as one sentence: which number
 * it rings, which it rings from, "This number is mine", and Call me. The number opens the saved
 * ones to pick from and the box for another. The account's saved numbers are
 * one list; only a screen that can change it passes `saveNumbers`. The screen that makes
 * `call` gives it its feedback (`useActionFeedback`), as it does every mutation it starts.
 */
export function TestCallForm({
  slug,
  call,
  saved,
  saveNumbers,
  canWrite,
  refusal,
  ringsFrom,
  press = 0,
  bare = false,
  firstWords = true,
}: {
  slug: string;
  /** Offers the agent's first words to hear, which a played message has none of. */
  firstWords?: boolean;
  /** The rows alone, where the place they stand in is a card already. */
  bare?: boolean;
  /** Each new value is a press of a Call me outside the form (the section's folded row). */
  press?: number;
  call: UseMutationResult<
    TestCallAnswer,
    Error,
    { number: string; numberIsMine: boolean }
  >;
  saved: SavedTestNumbers;
  saveNumbers?: UseMutationResult<unknown, Error, string[]>;
  canWrite: boolean;
  refusal?: string;
  /** What the call rings through, so the form can say which number it rings from. */
  ringsFrom?: { agentId?: string; lineId?: string; campaignId?: string };
}) {
  const { href, session } = useClientRealm();
  const from = useTestRingsFrom(session, ringsFrom ?? {});
  const { paused, errorIsPause } = useTestCallsPaused(call.error);
  // Saving replaces the whole list, so nothing is saved or removed until the list is read:
  // a Save over a pending or failed read would drop every number already saved.
  const loaded = saved.data !== undefined;
  const numbers = saved.data?.numbers ?? [];
  const [number, setNumber] = useState("");
  const [choosing, setChoosing] = useState(false);
  // Spaced as every other number on the page is, except while it is being typed.
  const [typing, setTyping] = useState(false);
  // The owner's own word (D-855), required: a test call rings only their own phone. It clears
  // when the number changes, unless this account already said the new number is its own.
  const { mine, ticked, setMine, prove, wait: ownWait } = useOwnNumberTick(number);
  // A second press before the button shows it is calling would be refused, over the first's call.
  const onePress = useOnePress();
  const result = call.data;
  const digits = asciiDigits(number);
  const typed = digits.length >= 10;
  const isSaved = numbers.some(
    (n) => n.replace(/\D/g, "").endsWith(digits.slice(-10)) && typed,
  );
  const removing = (n: string) =>
    Boolean(saveNumbers?.isPending) && saveNumbers?.variables !== undefined && !saveNumbers.variables.includes(n);
  // The first saved number is ready to call, so a test is one press.
  useEffect(() => {
    if (number === "" && numbers.length > 0) setNumber(numbers[0]);
    // With none to ring there is a number to type before anything else.
    if (saved.error != null || (saved.data && numbers.length === 0)) setChoosing(true);
    // Only when the list first arrives; a cleared box stays cleared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved.data, saved.error]);
  const callMe = () => onePress((release) => call.mutate({ number, numberIsMine: mine }, { onSettled: release }));
  const canCall = canWrite && typed && !from.data?.unavailable;
  // Only a number this person has already said is their own is rung from outside the form; any other
  // press opens the form, where the tick is asked for.
  const pressed = useRef(press);
  useEffect(() => {
    if (press === pressed.current) return;
    pressed.current = press;
    if (canCall && mine && !paused && !call.isPending) callMe();
  });
  const hearWork = ringsFrom?.lineId
    ? { kind: "line" as const, id: ringsFrom.lineId }
    : ringsFrom?.campaignId
      ? { kind: "campaign" as const, id: ringsFrom.campaignId }
      : null;
  const answer = (call.error != null && !errorIsPause) || result !== undefined || (errorIsPause && !paused);
  return (
    <SentenceList
      bare={bare}
      label="Test call"
      foot={
        firstWords && ringsFrom?.agentId && hearWork ? (
          <div className="border-t border-line py-3 empty:hidden">
            <FirstWordsPlayer session={session} agentId={ringsFrom.agentId} work={hearWork} version={null} />
          </div>
        ) : null
      }
    >
      <SentenceRow
        icon={PhoneCall}
        place="rose"
        endBelow
        end={
          <div className="flex flex-col items-start gap-1 sm:max-w-44 sm:items-end sm:text-right">
            <ActionButton
              variant="primary-sm"
              status={call.isPending ? "pending" : "idle"}
              pendingLabel="Calling…"
              // A press the server would refuse whatever is typed (no line to ring from) is not
              // offered; the words under the number say why, in the server's words (W1.7).
              disabled={!canCall}
              title={refusal}
              waitingFor={paused ? TEST_CALLS_PAUSED : typed ? ownWait : null}
              onClick={callMe}
            >
              Call me
            </ActionButton>
          </div>
        }
      >
        Ring{" "}
        <ValueChip name="Number to call" open={choosing} onPress={() => setChoosing(!choosing)}>
          {typed ? formatPhone(number) : "your phone"}
        </ValueChip>
        <RingsFromWords from={from.data} />
        <OwnNumberTick mine={ticked} prove={prove} onChange={setMine} brief />
        <OpenUnder open={choosing}>
          <div className="space-y-3">
            {saved.error != null && !loaded && (
              <ProblemNotice
                what="Your saved numbers did not load."
                error={saved.error}
                onRetry={() => void saved.refetch()}
              />
            )}
            {numbers.length > 0 && (
              <div>
                <p className={FIELD_LABEL}>Saved numbers</p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {numbers.map((n) => {
                    const chosen =
                      n.replace(/\D/g, "").endsWith(digits.slice(-10)) && typed;
                    return (
                      <span
                        key={n}
                        className={`inline-flex items-center rounded-full border text-meta ${
                          chosen
                            ? "border-transparent bg-brand-soft text-brand-strong"
                            : "border-line bg-surface text-ink"
                        }`}
                      >
                        <button
                          type="button"
                          aria-pressed={chosen}
                          className={`py-1 tabular-nums touch:min-h-11 ${saveNumbers ? "pl-3 pr-1" : "px-3"}`}
                          onClick={() => {
                            setNumber(n);
                            setChoosing(false);
                          }}
                        >
                          {formatPhone(n)}
                        </button>
                        {saveNumbers ? (
                          <ActionButton
                            variant="text"
                            status={removing(n) ? "pending" : "idle"}
                            pendingLabel=""
                            aria-label={`Remove ${formatPhone(n)} from saved numbers`}
                            title="Remove"
                            disabled={!canWrite || !loaded || (saveNumbers.isPending && !removing(n))}
                            className="mx-0! size-7 min-h-0! shrink-0 rounded-full! p-0! text-current! opacity-70 hover:opacity-100 focus-visible:ring-inset focus-visible:ring-current touch:size-11"
                            onClick={() => saveNumbers.mutate(numbers.filter((x) => x !== n))}
                          >
                            <X aria-hidden className="h-3.5 w-3.5" />
                          </ActionButton>
                        ) : null}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 grow basis-48 max-sm:basis-full">
                <span className={FIELD_LABEL}>{numbers.length > 0 ? "Number to call" : "Your number"}</span>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  className={`${FIELD} mt-1 w-full`}
                  placeholder="98765 43210"
                  value={typing ? number : formatPhone(number)}
                  onFocus={() => setTyping(true)}
                  onBlur={() => setTyping(false)}
                  onChange={(e) => setNumber(e.target.value)}
                />
              </label>
              {saveNumbers ? (
                <ActionButton
                  variant="secondary"
                  status={
                    saveNumbers.isPending && (saveNumbers.variables?.length ?? 0) > numbers.length ? "pending" : "idle"
                  }
                  pendingLabel="Saving…"
                  disabled={
                    !canWrite ||
                    !loaded ||
                    !typed ||
                    isSaved ||
                    numbers.length >= 10 ||
                    (saveNumbers.isPending && (saveNumbers.variables?.length ?? 0) <= numbers.length)
                  }
                  title={
                    isSaved
                      ? "Already saved"
                      : numbers.length >= 10
                        ? "Up to 10 saved numbers"
                        : refusal
                  }
                  onClick={() => saveNumbers.mutate([...numbers, number])}
                >
                  {isSaved ? "Saved" : "Save"}
                </ActionButton>
              ) : null}
            </div>
            <p className="text-meta text-ink-muted">A number you call is saved for next time. Up to 10.</p>
            {saveNumbers?.error != null && (
              <p role="alert" className="text-meta text-danger">
                {errorText(saveNumbers.error, "Could not save the number")}
              </p>
            )}
          </div>
        </OpenUnder>
        <OpenUnder open={answer}>
          {errorIsPause && !paused && <TestCallsPausedNote className="" />}
          {call.error != null && !errorIsPause && (
            <p role="alert" className="text-meta text-danger">
              {errorText(call.error, "Could not start the test call")}
            </p>
          )}
          {result?.status === "queued" && (
            <p role="status" className="text-meta text-ink">
              Calling you now.{" "}
              {result.call_id && (
                <Link
                  className="inline-flex items-center text-brand-strong underline touch:min-h-11"
                  href={href(`/c/${slug}/calls/${result.call_id}`)}
                >
                  Open the call
                </Link>
              )}
            </p>
          )}
          {result?.status === "blocked" && (
            <p role="alert" className="text-meta text-warn">
              {result.blocked_reason ??
                "The test call could not be placed right now."}
            </p>
          )}
          {/* On calls with an older script while the newest was refused: the reason names its lines. */}
          {result?.status === "blocked" && result.blocked_rule === SCRIPT_NEEDS_FIX && hearWork ? (
            <div role="group" aria-label="The script needs fixing" className="mt-2">
              <ScriptFixActions holder={hearWork} canWrite={canWrite} refusal={refusal} quiet />
            </div>
          ) : null}
        </OpenUnder>
      </SentenceRow>
    </SentenceList>
  );
}

/** Where the call rings from, under the number it rings: nothing until the server has said. */
function RingsFromWords({ from }: { from: RingsFrom | undefined }) {
  if (from === undefined) return null;
  if (from.unavailable) {
    return (
      <span role="status" className="block text-meta leading-snug text-warn">
        {from.unavailable}
      </span>
    );
  }
  return (
    <span className="block text-meta leading-snug text-ink-muted">
      {from.own_number ? (
        <>
          From your number <span className="whitespace-nowrap">{formatPhone(from.own_number)}</span>. Billed like any call.
        </>
      ) : (
        "From our test number."
      )}
    </span>
  );
}

/** +919876543210 as +91 98765 43210; anything else as stored. */
function formatPhone(e164: string): string {
  const m = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return m ? `+91 ${m[1]} ${m[2]}` : e164;
}

/** On a phone the row has no room for the country code, and a number cut short is another number. */
function ShortPhone({ e164 }: { e164: string }) {
  const [code, ...rest] = formatPhone(e164).split(" ");
  if (rest.length === 0) return code;
  return (
    <>
      <span className="max-sm:hidden">{code} </span>
      {rest.join(" ")}
    </>
  );
}

function waitWords(minutes: number): string {
  if (minutes <= 0) return "as soon as the call ends";
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours === 1 ? "an hour" : `${hours} hours`} after the call`;
  }
  return `${minutes === 1 ? "a minute" : `${minutes} minutes`} after the call`;
}

/**
 * D-1041 (founder, 24 Nov 2026: "make the whatsapp card set it up directly"). One press has
 * Pip write the message from this campaign and pick which of its outcomes it is for; the
 * follow-up is saved off, and nothing is sent until the owner turns the switch on. Turning
 * on is one press, as Publish is on the Follow-ups screen; turning off stops the people
 * waiting in it, so it is confirmed, as there.
 */
export function WhatsAppFollowUp({ slug, campaignId, canWrite, refusal }: Omit<Common, "agentId">) {
  const { session, href } = useClientRealm();
  const card = useCampaignWhatsApp(session, campaignId);
  const setUp = useSetUpCampaignWhatsApp(session, campaignId);
  const setUpFeedback = useActionFeedback(setUp, { errorDisplay: "inline" });
  const connectHref = href(whatsappConnectPath(slug));
  // Writing the message sends a WhatsApp template for review, which the WhatsApp screen keeps
  // to the owner (founder, 25 Nov 2026); turning a made one on or off stays with `canWrite`.
  const templates = useActAccess(
    session,
    "org:manage",
    "billing.ai_assist",
    "set up a WhatsApp follow-up",
  );
  const setUpReason = !templates.allowed ? templates.reason : null;
  // Off for everybody: nothing to set up, and one set up before sends nothing.
  if (card.data?.offered === false) return null;

  const setUpButton = (label: string) => (
    <div className="space-y-1">
      <ActionButton
        variant="secondary-sm"
        status={setUpFeedback.status}
        pendingLabel="Asking Pip…"
        disabled={!templates.allowed}
        title={setUpReason ?? undefined}
        onClick={() => setUp.mutate()}
      >
        {label}
      </ActionButton>
      {setUpReason && <p className="text-meta text-ink-muted">{setUpReason}</p>}
    </div>
  );

  return (
    <Card
      title="Follow up on WhatsApp"
      hint="A message after a call that did not finish, or where they asked for details."
      info={
        <p>
          Pip writes the message from what this campaign is for and its
          knowledge, and WhatsApp checks it before it can be sent. Nothing is
          sent until you switch it on.
        </p>
      }
    >
      {card.isLoading ? (
        <Skeleton rows={2} label="Reading the WhatsApp follow-up" />
      ) : !card.data ? (
        <ProblemNotice what="The WhatsApp follow-up did not load." error={card.error} onRetry={() => card.refetch()} />
      ) : card.data.phase === "not_connected" ? (
        <div className="space-y-2">
          <p className="text-meta text-ink-muted">Connect WhatsApp to send messages after calls.</p>
          <Link href={connectHref} className={`${SECONDARY_BUTTON_SM} inline-flex`}>
            Connect WhatsApp
          </Link>
        </div>
      ) : card.data.phase === "writing" ? (
        <div className="flex items-center gap-3">
          <span
            className="h-3 w-3 shrink-0 animate-pulse rounded-full bg-brand motion-reduce:animate-none"
            aria-hidden
          />
          <p role="status" className="text-body text-ink">
            Pip is writing the message.
          </p>
        </div>
      ) : card.data.made ? (
        <MadeFollowUp
          slug={slug}
          campaignId={campaignId}
          made={card.data.made}
          connected={card.data.connected}
          connectHref={connectHref}
          canWrite={canWrite}
          refusal={refusal}
          writeAgain={setUpButton("Write it again")}
        />
      ) : (
        <div className="space-y-2">
          {card.data.phase === "failed" && card.data.failure && (
            <p className="text-meta text-ink-muted">{card.data.failure}</p>
          )}
          {setUpButton(card.data.phase === "failed" ? "Try again" : "Set up WhatsApp follow-up")}
        </div>
      )}
      {setUp.error != null && <ProblemNotice error={setUp.error} />}
    </Card>
  );
}

function MadeFollowUp({
  slug,
  campaignId,
  made,
  connected,
  connectHref,
  canWrite,
  refusal,
  writeAgain,
}: {
  slug: string;
  campaignId: string;
  made: CampaignWhatsAppMade;
  connected: boolean;
  connectHref: string;
  canWrite: boolean;
  refusal?: string;
  writeAgain: React.ReactNode;
}) {
  const { session, href } = useClientRealm();
  const flip = useSwitchCampaignWhatsApp(session, campaignId);
  const flipFeedback = useActionFeedback(flip, {
    errorDisplay: "inline",
    successToast: (_card, on) => (on ? "WhatsApp follow-up on" : "WhatsApp follow-up off"),
  });
  const [confirmOff, setConfirmOff] = useState(false);
  const on = made.status === "live";
  const approved = made.message_status === "approved";
  const reviewing = made.message_status === "pending";
  const messageId = `wa-message-${campaignId}`;
  const outcomes = made.outcomes.map((o) => o.label).join(", ");

  return (
    <div className="space-y-3">
      {made.message ? (
        <blockquote
          id={messageId}
          lang={made.message_language ?? undefined}
          className="whitespace-pre-line break-words rounded-lg bg-surface-muted px-3 py-2 text-body text-ink"
        >
          {made.message}
        </blockquote>
      ) : (
        <p className="text-meta text-ink-muted">This follow-up has no message yet.</p>
      )}
      <p className="text-meta text-ink-muted">
        {outcomes ? `For calls that ended as: ${outcomes}. ` : ""}
        Sent {waitWords(made.wait_minutes)}.
      </p>

      {reviewing && (
        <p className="text-meta text-ink-muted">
          WhatsApp is checking the message. This can take up to a day.
        </p>
      )}
      {!approved && !reviewing && (
        <div className="space-y-2">
          <p className="text-meta text-ink-muted">WhatsApp turned this message down.</p>
          {writeAgain}
        </div>
      )}
      {!connected && (
        <p className="text-meta text-ink-muted">
          WhatsApp is not connected.{" "}
          <Link href={connectHref} className={TEXT_ACTION}>
            Connect WhatsApp
          </Link>
        </p>
      )}

      <ToggleSwitch
        label="Send after calls"
        hint={(shown) =>
          approved
            ? shown
              ? "This message goes out after this campaign's calls."
              : "Off: nothing is sent."
            : "Can be switched on once WhatsApp approves the message."
        }
        checked={on}
        disabled={!canWrite || (!on && !approved)}
        status={flipFeedback.status}
        describedBy={made.message ? messageId : undefined}
        onChange={(next) => {
          flip.reset();
          if (next) flip.mutate(true);
          else setConfirmOff(true);
        }}
      />
      {!canWrite && refusal && <p className="text-meta text-ink-muted">{refusal}</p>}
      {flip.error != null && !confirmOff && <ProblemNotice error={flip.error} />}

      {made.status !== "draft" && (
        <p className="text-meta text-ink-muted tabular-nums">
          {formatCount(made.sent)} sent · {formatCount(made.replied)} replied
        </p>
      )}
      <Link href={href(`/c/${slug}/follow-ups/${made.follow_up_id}`)} className={TEXT_ACTION}>
        Edit
      </Link>

      {confirmOff && (
        <ConfirmDialog
          title="Switch off the WhatsApp follow-up?"
          confirmLabel="Switch it off"
          pendingLabel="Switching off…"
          cancelLabel="Keep it on"
          status={flipFeedback.status}
          error={flip.error}
          onCancel={() => {
            flip.reset();
            setConfirmOff(false);
          }}
          onConfirm={() => flip.mutate(false, { onSuccess: () => setConfirmOff(false) })}
        >
          <p>No more messages are sent, including to people waiting for theirs.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/**
 * STEP 4, KEPT SIMPLE (founder, 15 Nov 2026): the agents to choose from, then a test call with
 * the chosen one speaking this campaign's script. What the call says (its opening included)
 * belongs in the script, not here. The agent can be changed while the campaign is a draft.
 */
export function AgentSection({
  campaignId,
  agentId,
  editable,
  canWrite,
}: Omit<Common, "slug"> & {
  agentId: string;
  editable: boolean;
  status?: string | null;
}) {
  const { session, href } = useClientRealm();
  const agents = useAgents(session);
  const update = useUpdateCampaign(session, campaignId);
  useActionFeedback(update, {
    errorDisplay: "inline",
    successToast: (_out, vars) => {
      const name = options.find((agent) => agent.id === vars.agent_id)?.name;
      return name ? `${name} makes these calls now` : null;
    },
  });
  const client = useQueryClient();
  const options = (agents.data ?? []).filter(isAssignable);

  // The picked agent is marked at once; a refusal gives the mark back.
  const shownAgentId = (update.isPending ? update.variables?.agent_id : null) ?? agentId;

  const shown = options.find((agent) => agent.id === shownAgentId);

  const choose = (id: string) => {
    if (id === agentId || !editable || !canWrite) return;
    update.mutate(
      { agent_id: id },
      {
        onSuccess: () =>
          void client.invalidateQueries({
            queryKey: workspaceKey(session.orgSlug, campaignId),
          }),
      },
    );
  };

  return (
    <FoldSection
      id={agentSectionId(campaignId)}
      title="Agent"
      tone="agent"
      hint="Who makes these calls."
      value={shown ? <AgentName id={shown.id} name={shown.name} className="[&>span:last-child]:truncate" /> : agents.error ? NOT_LOADED() : undefined}
      done={shown !== undefined}
    >
      <div className="space-y-4">
        {!agents.data && !agents.error && (
          <Skeleton rows={2} label="Loading your agents" />
        )}
        {agents.error != null && (
          <ProblemNotice
            what="Your agents did not load."
            error={agents.error}
            onRetry={() => agents.refetch()}
          />
        )}
        {options.length > 0 && (
          <AgentChoice
            onChange={choose}
            agentOptions={options}
            selectedAgentId={shownAgentId}
            selectedAgent={shown}
            saving={update.isPending}
            disabled={!canWrite || !editable || update.isPending}
          />
        )}
        {!editable && (
          <p className="text-meta text-ink-muted">
            It is archived. Restore it to change the agent.
          </p>
        )}
        {update.error != null && <ProblemNotice error={update.error} />}
        <Link
          href={href(`/c/${session.orgSlug}/agents/${agentId}?section=settings`)}
          className={TEXT_ACTION}
        >
          Voice and call settings
        </Link>
      </div>
    </FoldSection>
  );
}

/**
 * The chosen agent rings the owner's phone with this campaign's script, from the campaign's
 * calling number once the account has paid and holds one, else from our test number
 * (D-1020); the form says which before the call.
 */
export function TestCallSection({ plays = false, ...props }: Common & { /** It plays the message (D-1335). */ plays?: boolean }) {
  const { session } = useClientRealm();
  const saved = useTestNumbers(session, props.campaignId);
  const first = saved.data?.numbers[0];
  const [press, setPress] = useState(0);
  return (
    <FoldSection
      id={CAMPAIGN_TEST_ANCHOR}
      title="Test call"
      tone="test"
      hint={plays ? "Your phone rings and the message plays." : "The chosen agent rings your phone."}
      info={
        plays
          ? "It plays the message, so you hear exactly what people will hear."
          : "It rings with this campaign's own script and settings, so you hear exactly what people will hear. The agent's own script is not changed."
      }
      value={first ? <ShortPhone e164={first} /> : saved.error ? NOT_LOADED() : "Hear it on your phone"}
      reveal={press}
      actionWhileShut
      action={
        <button
          type="button"
          className={SECONDARY_BUTTON_SM}
          disabled={!props.canWrite}
          title={props.refusal}
          aria-label="Call me: test call"
          onClick={(event) => {
            // The press opens the row, which takes this button away: the keyboard stays on the row.
            event.currentTarget.closest("section")?.querySelector<HTMLElement>("h2 button")?.focus({ preventScroll: true });
            setPress((n) => n + 1);
          }}
        >
          <PhoneCall aria-hidden className="h-3.5 w-3.5" />
          <span className="max-sm:sr-only">Call me</span>
        </button>
      }
    >
      <RowCards>
        <HearItFirst {...props} press={press} firstWords={!plays} />
        <TestCallList {...props} />
      </RowCards>
    </FoldSection>
  );
}
