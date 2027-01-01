"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Bot, Check, Clock, Minus, Pencil, PhoneCall, RotateCw, UserX } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { CardName, LightBand, LightTile, TintCard } from "@/components/console/lightCards";
import { FIELD, ProblemNotice, SECONDARY_BUTTON_SM, formatCount, formatIST, formatPhone } from "@/components/ui";
import { callsAtOnce, useMyCallLines, type MyCallLines } from "@/lib/api/callLines";
import { useUpdateCampaign, type CampaignProgress } from "@/lib/api/campaigns";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { clockWords } from "@/lib/clock";

import { CallsTogether, DayLine, TrySteps, WeekDots } from "./CallingPictures";
import { gapWords } from "./NewCampaignSteps";
import { daysWords, resolvedWindow } from "./callingWindow";
import { atOnceNote } from "./campaignProgress";
import { CALL_SETTINGS_SECTION, useOpenCampaignSection } from "./campaignSections";
import { callKindWord } from "./campaignStatus";

/**
 * WHAT THE CAMPAIGN DIALS UNDER: when it calls, what happens when nobody answers and how many calls
 * go out together stand first, each with its picture, then who calls and who is left out. It is
 * read here and changed in Call settings, but for the skip, which is changed where it stands.
 */
export function CampaignSettings({
  slug,
  campaignId,
  progress,
}: {
  slug: string;
  campaignId: string;
  progress: CampaignProgress;
}) {
  const window = resolvedWindow(progress);
  const tries = progress.retry_policy.max_attempts;
  const atOnce = progress.effective_concurrency;
  const kind = callKindWord(progress.classification);
  return (
    // The fold around it carries the name, so it is not said a second time here.
    <section aria-label="How it calls" className="min-w-0 space-y-3">
      <LightBand light="green" className="md:grid-cols-[1.15fr_1fr_0.9fr]">
        <LightTile>
          <CardName icon={Clock} place="green">
            When it calls
          </CardName>
          <Headline under={`${daysWords(window.days) ?? "Every day"}${(progress.holidays_ahead ?? []).length > 0 ? " but your holidays" : ""}, India time`}>{`${clockWords(window.start)} to ${clockWords(window.end)}`}</Headline>
          <div className="mt-4 space-y-3">
            <DayLine start={window.start} end={window.end} />
            <WeekDots days={window.days} />
          </div>
        </LightTile>
        <LightTile>
          <CardName icon={RotateCw} place="sunrise">
            If nobody answers
          </CardName>
          <Headline under={triesApart(progress.retry_policy)}>{tries === 1 ? "1 try" : `${formatCount(tries)} tries`}</Headline>
          <div className="mt-4">
            <TrySteps tries={tries} />
          </div>
          <p className="mt-auto pt-3.5 text-meta text-ink-muted">
            {/* A machine the agent talks to is an answered call, and is not tried again. */}
            {progress.hangs_up_on_machines ? "No answer, busy or a machine" : "No answer or busy"}
          </p>
        </LightTile>
        <LightTile>
          <CardName icon={PhoneCall} place="sea">
            Calls at once
          </CardName>
          <Headline under={atOnce === 1 ? "One person at a time" : "People called at the same time"}>
            {atOnce === 1 ? "1" : `Up to ${formatCount(atOnce)}`}
          </Headline>
          <div className="mt-4">
            <CallsTogether calls={atOnce} />
          </div>
          <AtOnceHint progress={progress} className="mt-auto block pt-3 text-meta text-ink-muted" />
        </LightTile>
      </LightBand>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <TintCard icon={Bot} place="evening" title="Who calls">
          <p className="mt-3 text-[1.25rem] leading-[1.6875rem] font-semibold text-ink [overflow-wrap:anywhere]">{progress.agent_name}</p>
          <p className="mt-0.5 text-body text-ink-muted">
            From {progress.number_e164 ? formatPhone(progress.number_e164) : "the agent's own number"}
          </p>
          <Written label="Why it calls" words={progress.purpose} />
          <Written label="Goal" words={progress.goal} />
          <p className="mt-auto pt-3 text-body text-ink-muted">
            {progress.launched_at ? (
              <>
                {kind}, started <span className="whitespace-nowrap">{formatIST(progress.launched_at)}</span>
              </>
            ) : (
              kind
            )}
          </p>
        </TintCard>
        <SkipCard campaignId={campaignId} progress={progress} />
      </div>
      <div className="flex justify-end">
        <ChangeThese slug={slug} campaignId={campaignId} progress={progress} />
      </div>
    </section>
  );
}

/** What a tile says in one look, and the line under it. */
function Headline({ under, children }: { under: ReactNode; children: ReactNode }) {
  return (
    <>
      <p className="mt-3 text-figure text-ink tabular-nums">{children}</p>
      <p className="text-body text-ink-muted">{under}</p>
    </>
  );
}

/** What the owner wrote of the campaign, where they wrote it. */
function Written({ label, words }: { label: string; words: string | null | undefined }) {
  if (!words) return null;
  return (
    <p className="mt-2 text-body text-ink [overflow-wrap:anywhere]">
      <span className="font-semibold">{label}:</span> {words}
    </p>
  );
}

/** "One a day, until they pick up", "30 min apart" or "30 min, then 2 hours apart". */
export function triesApart(retry: { max_attempts: number; gaps_minutes?: number[] }): string {
  const gaps = (retry.gaps_minutes ?? []).map(gapWords);
  if (retry.max_attempts === 1 || gaps.length === 0) return "Nobody is called again";
  const same = new Set(gaps).size === 1;
  if (same && gaps[0] === gapWords(24 * 60)) return "One a day, until they pick up";
  return `${same ? gaps[0] : gaps.join(", then ")} apart`;
}

/** A draft is changed in its steps, a launched campaign in Call settings; an archived one is not. */
function ChangeThese({ slug, campaignId, progress }: { slug: string; campaignId: string; progress: CampaignProgress }) {
  const { href } = useClientRealm();
  const openSection = useOpenCampaignSection();
  const words = (
    <>
      <Pencil aria-hidden className="size-3.5" />
      Change these
    </>
  );
  if (progress.archived_at != null) return null;
  if (progress.status === "draft")
    return (
      <Link href={href(`/c/${slug}/campaigns/${campaignId}/edit`)} className={`${SECONDARY_BUTTON_SM} max-sm:w-full`}>
        {words}
      </Link>
    );
  return (
    <button type="button" className={`${SECONDARY_BUTTON_SM} max-sm:w-full`} onClick={() => openSection(CALL_SETTINGS_SECTION)}>
      {words}
    </button>
  );
}

/** The day counts offered; a saved value outside them (1 to 30 is allowed) is offered too. */
const SKIP_DAYS = [1, 3, 7, 14, 30];
/** Statuses that still call someone, so the skip can still change who is called. */
const SKIP_CHANGEABLE = new Set(["draft", "scheduled", "running", "paused"]);

function skipChoices(current: number | null | undefined): number[] {
  return current != null && !SKIP_DAYS.includes(current)
    ? [...SKIP_DAYS, current].sort((a, b) => a - b)
    : SKIP_DAYS;
}

/**
 * Who is never called, and "Skip people we called in the last N days" (D-1046): any campaign or call
 * that reached the person counts, this campaign's own tries do not. Saved on change; a running
 * campaign uses the new value from its next round of calls.
 */
function SkipCard({ campaignId, progress }: { campaignId: string; progress: CampaignProgress }) {
  const { session } = useClientRealm();
  const update = useUpdateCampaign(session, campaignId);
  useActionFeedback(update, { errorDisplay: "inline", successToast: "Skip recent calls saved" });
  const write = useWriteAccess(session, "leads:dispatch", "change this campaign");
  const days = progress.skip_recent_days ?? null;
  const waiting = progress.recently_called_waiting;
  const changeable = SKIP_CHANGEABLE.has(progress.status) && progress.archived_at == null;
  const Sign = days == null ? Minus : Check;
  return (
    <TintCard icon={UserX} place="festival" title="Who it skips">
      <ul className="mt-3.5 space-y-2 text-body text-ink">
        <li className="flex items-start gap-2.5">
          <Check aria-hidden className="mt-0.75 size-4 shrink-0 text-(--place)" />
          Everyone on your do-not-call list
        </li>
        <li className="flex flex-wrap items-center gap-2.5">
          <Sign aria-hidden className={`size-4 shrink-0 ${days == null ? "text-ink-faint" : "text-(--place)"}`} />
          {days == null ? "Called recently" : "Called in the last"}
          <select
            aria-label="Skip people called recently"
            className={`${FIELD} w-auto! max-w-full font-semibold`}
            value={days ?? "off"}
            disabled={!changeable || !write.allowed || update.isPending}
            onChange={(e) => update.mutate({ skip_recent_days: e.target.value === "off" ? null : Number(e.target.value) })}
          >
            <option value="off">Not skipped</option>
            {skipChoices(days).map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "day" : `${n} days`}
              </option>
            ))}
          </select>
        </li>
      </ul>
      <p className="mt-auto pt-3 text-meta text-ink-muted">
        {days == null
          ? "People other campaigns reached are called anyway."
          : waiting > 0
            ? `${formatCount(waiting)} waiting: called in the last ${days === 1 ? "day" : `${days} days`}.`
            : "Calls nobody answered don't count."}
      </p>
      {update.error != null && (
        <div className="mt-2">
          <ProblemNotice error={update.error} />
        </div>
      )}
    </TintCard>
  );
}

/**
 * Why fewer calls run at once than the campaign asked for, under the figure. The account's
 * call lines are read only when the campaign is held below its own setting, so a campaign
 * that gets what it asked for costs no extra request.
 */
export function AtOnceHint({
  progress,
  className = "block text-meta text-ink-muted",
}: {
  progress: Pick<CampaignProgress, "concurrency" | "effective_concurrency">;
  className?: string;
}) {
  if (progress.effective_concurrency >= progress.concurrency) return null;
  return <HeldBelowSetting progress={progress} className={className} />;
}

function HeldBelowSetting({
  progress,
  className,
}: {
  progress: Pick<CampaignProgress, "concurrency" | "effective_concurrency">;
  className: string;
}) {
  const { session, href } = useClientRealm();
  const lines = useMyCallLines(session);
  // Said once the lines have answered (or failed), so the cause does not change under the reader.
  if (lines.isLoading) return null;
  const data = lines.data;
  const accountIsLimit = data !== undefined && data.call_lines === progress.effective_concurrency;
  return (
    <span className={className}>
      {atOnceNote(progress, data?.call_lines)}
      {accountIsLimit ? <MoreLines lines={data} phoneHref={href(`/c/${session.orgSlug}/phone-number`)} /> : null}
    </span>
  );
}

/**
 * How to get more, when the account's lines are what holds the campaign back. The number is
 * ours to raise, so a paying account asks on the Phone number screen (`AskForMoreLines`); a
 * trial has one line until it pays, and an account already at the most gets no offer.
 */
function MoreLines({ lines, phoneHref }: { lines: MyCallLines; phoneHref: string }) {
  if (lines.on_trial) return <> Trial: {callsAtOnce(lines.call_lines)}. More once you pay.</>;
  if (lines.call_lines >= lines.max_lines) return null;
  return (
    <>
      {" "}
      {/* Inline in the sentence, so not TEXT_ACTION's padded block; ink, not brand, since
          brand is kept for done and money. */}
      <Link
        href={phoneHref}
        className="rounded-sm font-emphasis text-ink underline decoration-ink-faint underline-offset-2 hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
      >
        Ask for more lines
      </Link>
    </>
  );
}
