"use client";

import { Bell, MessageCircle, Pencil, Phone, PhoneForwarded, Plus, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { FloatBar } from "@/components/console/floatBar";
import { TEXT_ACTION } from "@/components/console/section";
import { NoticeBox, ProblemNotice, QUIET_ICON_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useChangeSituation, type OfferedMessage, type Situation, type SituationChange } from "@/lib/api/followUpPeople";
import type { FollowUpOut } from "@/lib/api/followUps";
import { useClientRealm } from "@/lib/api/session";
import { whatsappConnectPath } from "@/lib/api/whatsapp";
import { languageName } from "@/lib/callReview";
import { lengthWords } from "@/lib/dayWords";
import { plainWords } from "@/lib/plainWords";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { withSaved } from "@/lib/withSaved";

import { stepLines } from "../followUpCopy";
import { timesMore } from "../situationCopy";
import { HereTag } from "./StepsTab";
import { useNewMessage } from "./useNewMessage";
import { firstCall, firstWait, heldByDraft, messagesOf, waitMinutes, type PlannedMessage } from "./situationSteps";

/** The most messages a card takes (`follow_ups/deciding.MAX_MESSAGES`). */
export const MAX_MESSAGES = 5;

const DAY_CHOICES = [1, 2, 3, 5, 7, 10, 14, 21, 30] as const;
const TRY_CHOICES = [0, 1, 2, 3] as const;
const GAP_CHOICES = [15, 30, 60, 120, 180, 240] as const;
const WAIT_CHOICES = [2, 5, 10, 15, 30, 60] as const;

const PILL =
  "mx-1 inline-block max-w-full [field-sizing:content] cursor-pointer truncate rounded-[0.625rem] border border-line bg-surface py-1 pl-2.5 pr-1 text-body font-semibold text-ink touch:min-h-11 focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/25 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-muted";

export interface HereProps {
  here: ReadonlyMap<string, number> | undefined;
  onHere: (stepIds: readonly string[], words: string) => void;
}

function Pill<V extends string | number>({ label, value, options, disabled, onPick }: { label: string; value: V; options: readonly { value: V; words: string; disabled?: boolean }[]; disabled: boolean; onPick: (value: V) => void }) {
  return (
    <select
      aria-label={label}
      className={PILL}
      value={value}
      disabled={disabled}
      onChange={(event) => {
        const chosen = options.find((option) => String(option.value) === event.target.value);
        if (chosen) onPick(chosen.value);
      }}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.words}
        </option>
      ))}
    </select>
  );
}

function StepRow({ icon: Icon, line, body, end, last = false }: { icon: LucideIcon; line: ReactNode; body?: ReactNode; end?: ReactNode; last?: boolean }) {
  return (
    <li className={`relative flex flex-wrap gap-x-3.5 sm:flex-nowrap ${last ? "" : "pb-5 before:absolute before:bottom-0 before:left-4 before:top-8 before:w-0.5 before:-translate-x-1/2 before:bg-(--place-tint)"}`}>
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-(--place-tint) text-(--place)">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.5rem)]">
        <div className="text-body leading-9 text-ink touch:leading-11">{line}</div>
        {body ? <div className="text-body text-ink-muted [overflow-wrap:anywhere]">{body}</div> : null}
      </div>
      {end ? <div className="shrink-0 empty:hidden max-sm:basis-full max-sm:pl-11.5">{end}</div> : null}
    </li>
  );
}

/**
 * The choices of a card, kept until Save. What is on the server can change meanwhile: untouched choices
 * follow it, and choices made over an older one are not saved over what somebody else did since.
 */
function useChoices<T>(saved: T, stamp: string | null) {
  const [draft, setDraft] = useState<T | null>(null);
  const began = useRef(stamp);
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => {
    if (!dirty) began.current = stamp;
  }, [dirty, stamp]);
  useUnsavedGuard(dirty);
  return { value: draft ?? saved, set: setDraft, dirty, overtaken: dirty && began.current !== stamp, forget: () => setDraft(null) };
}

function SaveChoices({
  situation,
  runs,
  choices,
  change,
  problem,
}: {
  situation: Situation;
  /** Saving changes what goes out at once, rather than what will once it is on. */
  runs: boolean;
  choices: { dirty: boolean; overtaken: boolean; forget: () => void };
  change: () => SituationChange;
  problem: string | null;
}) {
  const save = useChangeSituation(useClientRealm().session, situation.key);
  const feedback = useActionFeedback(save, {
    errorDisplay: "inline",
    successToast: "Saved",
    successDescription: runs ? "Anybody who starts now gets this. Those already in it keep theirs." : "It is used once this is on.",
  });
  if (!choices.dirty && feedback.status !== "success" && !save.error) return null;
  return (
    <div className="mt-4">
      <FloatBar>
        {choices.overtaken ? (
          <NoticeBox
            tone="warn"
            title="Somebody changed this while you were choosing"
            action={
              <button type="button" className={SECONDARY_BUTTON_SM} onClick={choices.forget}>
                Show theirs
              </button>
            }
          />
        ) : null}
        {problem && choices.dirty ? <p className="text-body text-danger">{problem}</p> : null}
        <ProblemNotice error={save.error} />
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            status={feedback.status}
            retryable={retryCanCure(save.error)}
            pendingLabel="Saving…"
            successLabel="Saved"
            disabled={choices.overtaken || problem !== null || (!choices.dirty && feedback.status === "idle")}
            className="max-sm:flex-1"
            onClick={() => save.mutate(change(), { onSuccess: choices.forget })}
          >
            Save
          </ActionButton>
          {choices.dirty && feedback.status !== "pending" ? (
            <ActionButton
              variant="secondary"
              className="max-sm:flex-1"
              onClick={() => {
                save.reset();
                choices.forget();
              }}
            >
              Cancel
            </ActionButton>
          ) : null}
        </div>
      </FloatBar>
    </div>
  );
}

/** Whether a situation's steps can be chosen on its card at all. */
export function isSimple(situation: Situation, followUp: FollowUpOut | null): boolean {
  if (!followUp) return true;
  if (situation.key === "deciding") return messagesOf(followUp.steps) !== null;
  return (situation.key === "new" || situation.key === "missed") && firstCall(followUp.steps) !== undefined;
}

export function SimpleSteps({ situation, followUp, canEdit, ...here }: { situation: Situation; followUp: FollowUpOut | null; canEdit: boolean } & HereProps) {
  const held = followUp !== null && heldByDraft(situation.key, followUp);
  const shown = { situation, followUp, locked: !canEdit || held, ...here };
  return (
    <>
      {held && canEdit ? (
        <p className="mb-3 text-body text-ink">
          {followUp.status === "off" ? "Changes are waiting. Switching it on uses them." : "Publish the changes above first, then choose here."}
        </p>
      ) : null}
      {situation.key === "deciding" ? <MessageSteps {...shown} /> : <CallSteps {...shown} />}
    </>
  );
}

interface StepsProps extends HereProps {
  situation: Situation;
  followUp: FollowUpOut | null;
  locked: boolean;
}

// --- Still deciding ----------------------------------------------------------------------------------

type Chosen = Pick<PlannedMessage, "afterDays" | "templateId" | "values">;

/** What is wrong with these messages, in the server's own rules (`deciding.definition_for`). */
function messagesProblem(messages: readonly Chosen[]): string | null {
  if (messages.some((message, at) => at > 0 && message.afterDays <= messages[at - 1]!.afterDays)) return "Each message needs a later day than the one before it.";
  return null;
}

function MessageSteps({ situation, followUp, locked, here, onHere }: StepsProps) {
  const { session, href } = useClientRealm();
  const { offered } = situation.choices;
  const planned = followUp ? messagesOf(followUp.steps) : null;
  const saved: PlannedMessage[] =
    planned?.messages ?? situation.choices.messages.map((message) => ({ afterDays: message.after_days, templateId: message.template_id, values: null, stepIds: [] }));
  const choices = useChoices<Chosen[]>(
    saved.map(({ afterDays, templateId, values }) => ({ afterDays, templateId, values })),
    followUp?.updated_at ?? situation.updated_at,
  );
  const messages = choices.value;
  const dayLimit = (followUp?.day_limit ?? 31) - 1;
  const set = (at: number, change: Partial<Chosen>) => choices.set(messages.map((message, n) => (n === at ? { ...message, ...change } : message)));
  const unused = offered.filter((one) => one.fills_itself && !messages.some((message) => message.templateId === one.template_id));
  const lastDay = messages.at(-1)?.afterDays ?? 0;
  const nextDay = Math.min(DAY_CHOICES.find((day) => day > lastDay) ?? lastDay + 7, dayLimit);

  const room = messages.length < MAX_MESSAGES && nextDay > lastDay;
  const add = (templateId: string) => choices.set([...messages, { afterDays: nextDay, templateId, values: null }]);
  const fresh = useNewMessage({ enabled: !locked, offered, used: messages.map((message) => message.templateId), onUse: room ? add : null });

  if (messages.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-body text-ink">It sends your own WhatsApp messages, and none can be sent yet.</p>
        {locked ? null : fresh.write ? (
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={fresh.write}>
            <Plus aria-hidden className="size-4" />
            Add a message
          </button>
        ) : (
          <Link href={href(whatsappConnectPath(session.orgSlug))} className={SECONDARY_BUTTON_SM}>
            Open WhatsApp
          </Link>
        )}
        {fresh.standing}
        {fresh.drawer}
      </div>
    );
  }
  return (
    <>
      <ol aria-label="What happens">
        {messages.map((message, at) => {
          const about = offered.find((one) => one.template_id === message.templateId);
          const stepIds = saved.find((one) => one.templateId === message.templateId)?.stepIds ?? [];
          const words = `After ${lengthWords(message.afterDays * 1440)}`;
          return (
            <StepRow
              key={at}
              icon={MessageCircle}
              line={
                <>
                  After
                  <Pill
                    label={`When message ${at + 1} goes`}
                    value={message.afterDays}
                    disabled={locked}
                    options={withSaved(DAY_CHOICES, message.afterDays)
                      .filter((day) => day <= dayLimit || day === message.afterDays)
                      .map((day) => ({ value: day, words: lengthWords(day * 1440) }))}
                    onPick={(afterDays) => set(at, { afterDays })}
                  />{" "}
                  send
                  <Pill
                    label={`Message ${at + 1}`}
                    value={message.templateId}
                    disabled={locked}
                    options={messageOptions(offered, messages, message.templateId)}
                    onPick={(templateId) => set(at, { templateId, values: saved.find((one) => one.templateId === templateId)?.values ?? null })}
                  />
                </>
              }
              body={about ? aboutMessage(about) : "WhatsApp does not allow this message any more. Choose another."}
              end={
                <span className="flex items-center gap-1 sm:pt-1">
                  <HereTag count={stepIds.reduce((sum, id) => sum + (here?.get(id) ?? 0), 0)} where={words} onPress={() => onHere(stepIds, words)} />
                  {!locked && messages.length > 1 ? (
                    <button type="button" className={QUIET_ICON_BUTTON} aria-label={`Take out message ${at + 1}`} onClick={() => choices.set(messages.filter((_, n) => n !== at))}>
                      <X aria-hidden className="size-4" />
                    </button>
                  ) : null}
                </span>
              }
            />
          );
        })}
        <StepRow
          icon={Bell}
          last
          line="Then you are told, and it stops"
          body="You decide whether to ring them yourself."
          end={planned ? <HereTag count={here?.get(planned.toldId) ?? 0} where="Then you are told" onPress={() => onHere([planned.toldId], "Then you are told")} /> : undefined}
        />
      </ol>
      {/* An approved one that no day sends yet goes straight in; with none left, a new one is written. */}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 empty:hidden">
        {!locked && room && (unused.length > 0 || fresh.write) ? (
          <button type="button" className={TEXT_ACTION} onClick={() => (unused.length > 0 ? add(unused[0]!.template_id) : fresh.write?.())}>
            <Plus aria-hidden className="size-4" />
            Add a message
          </button>
        ) : null}
        {!locked && fresh.write && (unused.length > 0 || !room) ? (
          <button type="button" className={TEXT_ACTION} onClick={fresh.write}>
            <Pencil aria-hidden className="size-4" />
            Write a new one
          </button>
        ) : null}
      </div>
      {fresh.standing}
      {fresh.drawer}
      <p className="mt-2 text-meta text-ink-muted">Nobody gets the same message twice.</p>
      <SaveChoices
        situation={situation}
        runs={situation.on}
        choices={choices}
        problem={messagesProblem(messages)}
        change={() => ({
          messages: messages.map((message) => ({ after_days: message.afterDays, template_id: message.templateId, ...(message.values ? { values: message.values } : {}) })),
        })}
      />
    </>
  );
}

/** The approved messages a day may send: none that another day sends, and none with a blank only a
 *  person can fill. The one chosen stays, whatever became of it. */
function messageOptions(offered: readonly OfferedMessage[], messages: readonly Chosen[], chosen: string) {
  const free = offered.filter((one) => one.template_id === chosen || !messages.some((message) => message.templateId === one.template_id));
  // Its language stands under it, and in its name only where two share one.
  const twins = (name: string) => offered.filter((one) => one.name === name).length > 1;
  const options = free.map((one) => ({
    value: one.template_id,
    words: `${plainWords(one.name)}${twins(one.name) ? ` · ${languageName(one.language) ?? one.language}` : ""}${one.fills_itself ? "" : " · has a blank to fill"}`,
    disabled: !one.fills_itself && one.template_id !== chosen,
  }));
  return free.some((one) => one.template_id === chosen) ? options : [{ value: chosen, words: "Choose a message", disabled: true }, ...options];
}

function aboutMessage(message: OfferedMessage): string {
  const [callMe, notNow] = message.replies;
  const language = languageName(message.language) ?? message.language;
  return callMe && notNow ? `On WhatsApp, in ${language}. Two buttons: “${callMe}” and “${notNow}”.` : `On WhatsApp, in ${language}.`;
}

// --- Somebody new, You missed their call --------------------------------------------------------------

interface CallChoices {
  tries: number | null;
  gap: number | null;
  wait: number | null;
}

function CallSteps({ situation, followUp, locked, here, onHere }: StepsProps) {
  const steps = followUp?.steps ?? [];
  const call = firstCall(steps);
  const wait = firstWait(steps);
  const given = situation.choices;
  // The console can leave new people without a second try; then there is nothing to choose.
  const saved: CallChoices = {
    tries: given.tries === null ? null : (call?.retries ?? given.tries),
    gap: given.retry_minutes === null ? null : (call?.retry_minutes ?? given.retry_minutes),
    wait: situation.key === "missed" ? (wait ? waitMinutes(wait) : followUp ? null : given.wait_minutes) : null,
  };
  const choices = useChoices(saved, followUp?.updated_at ?? situation.updated_at);
  const now = choices.value;
  const set = (change: Partial<CallChoices>) => choices.set({ ...now, ...change });
  const count = (ids: readonly (string | undefined)[]) => ids.reduce((sum, id) => sum + (id ? (here?.get(id) ?? 0) : 0), 0);
  const ids = (situation.key === "missed" ? [wait?.id, call?.id] : [call?.id]).filter((id): id is string => id !== undefined);
  const before = call?.wait_minutes ?? 0;
  const first = situation.key === "missed" ? "Call them back" : before > 0 ? `After ${lengthWords(before)}, call them` : "Call them at once";
  const others = stepLines([...steps]).filter((line) => line.type === "step" && !ids.includes(line.step.id) && !leadsNowhere(line.step));

  return (
    <>
      <ol aria-label="What happens">
        <StepRow
          icon={Phone}
          last={now.tries === null && others.length === 0}
          line={
            now.wait === null ? (
              first
            ) : (
              <>
                After
                <Pill
                  label="How soon to call back"
                  value={now.wait}
                  disabled={locked}
                  options={withSaved(WAIT_CHOICES, now.wait).map((minutes) => ({ value: minutes, words: lengthWords(minutes) }))}
                  onPick={(minutes) => set({ wait: minutes })}
                />{" "}
                call them back
              </>
            )
          }
          body="Inside your calling hours."
          end={<HereTag count={count(ids)} where={first} onPress={() => onHere(ids, first)} />}
        />
        {now.tries !== null ? (
          <StepRow
            icon={PhoneForwarded}
            last={others.length === 0}
            line={
              <>
                If nobody picks up, call
                <Pill
                  label="How many more times to call"
                  value={now.tries}
                  disabled={locked}
                  options={withSaved(TRY_CHOICES, now.tries).map((tries) => ({ value: tries, words: tries === 0 ? "not again" : timesMore(tries) }))}
                  onPick={(tries) => set({ tries })}
                />
                {now.tries > 0 && now.gap !== null ? (
                  <>
                    {now.tries === 1 ? " after" : " with"}
                    <Pill
                      label="How long between two tries"
                      value={now.gap}
                      disabled={locked}
                      options={withSaved(GAP_CHOICES, now.gap).map((minutes) => ({ value: minutes, words: lengthWords(minutes) }))}
                      onPick={(minutes) => set({ gap: minutes })}
                    />
                    {now.tries === 1 ? null : " between"}
                  </>
                ) : null}
              </>
            }
          />
        ) : null}
        {others.map((line, at) =>
          line.type === "step" ? (
            <StepRow
              key={line.step.id}
              icon={line.step.kind === "whatsapp" ? MessageCircle : line.step.kind === "call" ? Phone : Bell}
              last={at === others.length - 1}
              line={line.step.summary}
              body={line.branch ? `If: ${line.branch.toLowerCase()}` : undefined}
              end={<HereTag count={here?.get(line.step.id) ?? 0} where={line.step.summary} onPress={() => onHere([line.step.id], line.step.summary)} />}
            />
          ) : null,
        )}
      </ol>
      <SaveChoices
        situation={situation}
        runs={situation.on}
        choices={choices}
        problem={null}
        change={() => ({
          ...(now.tries !== saved.tries && now.tries !== null ? { tries: now.tries } : {}),
          ...(now.gap !== saved.gap && now.gap !== null ? { retry_minutes: now.gap } : {}),
          ...(now.wait !== saved.wait && now.wait !== null ? { wait_minutes: now.wait } : {}),
        })}
      />
    </>
  );
}

/** A question whose every answer ends there, or the end itself: nothing to say of it. */
function leadsNowhere(step: FollowUpOut["steps"][number]): boolean {
  if (step.kind === "end") return true;
  return step.kind === "decide" && !step.other && Object.values(step.on ?? {}).every((target) => target === null);
}
