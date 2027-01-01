"use client";

import Link from "next/link";
import { PhoneCall } from "lucide-react";

import { useElapsedSeconds } from "@/components/console/liveCallPanel";
import { LiveDot } from "@/components/console/liveCalls";
import { FlashValue } from "@/components/console/valueFlash";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { TaskSteps } from "@/components/interior/task-steps";
import { SECONDARY_BUTTON_SM, formatCount, formatDuration, formatIST, formatPhone, shareText } from "@/components/ui";
import { useCallingNow, type CampaignProgress, type ContactResult } from "@/lib/api/campaigns";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { serverNow } from "@/lib/serverClock";

import { AtOnceHint } from "./CampaignSettings";
import { campaignRun, firstRoundLine, nextTryWords, runSentence } from "./campaignProgress";
import { BASED_ON, endWords, fastest, rangeWords, SPEED_WORDS } from "./finishTime";

/**
 * THE LIVE PANEL OF A LAUNCHED CAMPAIGN: how far through the list it is, what it is doing this
 * minute, and who is on the phone right now (UX-DOCTRINE §1: while a campaign runs the screen
 * answers "is it working, and how far has it got").
 *
 * One figure and its bar, then the four an owner asks of a running dialler. The steps the run goes
 * through are in "How it went" under this (`RunSteps`).
 *
 * Everything is the progress read (polled, and refetched by the live stream on every
 * campaign change, D-774), except the names on a call, which are the people list filtered
 * to `calling` on a faster poll of their own.
 */
export function CampaignRun({
  progress,
  campaignId,
  plays = false,
}: {
  progress: CampaignProgress;
  campaignId: string;
  /** It plays a message (D-1335): people answer it, and nobody speaks. */
  plays?: boolean;
}) {
  const spoke = plays ? "Answered" : "Spoke";
  const run = campaignRun(progress);
  const running = progress.status === "running";
  const live = running || progress.status === "paused";
  const calling = run.hold === undefined && running && run.onCallNow > 0;
  const onCall = live && run.onCallNow > 0;
  const now = new Date(serverNow());
  const finish = progress.finish;
  // Its end is said only while it calls: a paused or waiting campaign says that instead.
  const ends = running && run.hold === undefined && !progress.waiting_for_people && finish.state === "ready" && finish.at ? endWords(finish.at, now) : null;
  const speeding = running && run.hold === undefined && !progress.waiting_for_people && progress.speed.limited_by !== "not_calling";
  const roundDone = firstRoundLine(progress, run);
  const fraction = run.callable > 0 ? Math.min(1, run.called / run.callable) : 0;

  return (
    <Panel as="section" aria-labelledby="campaign-run" className="space-y-4">
      <h2 id="campaign-run" className="sr-only">
        {live ? "Right now" : "Progress"}
      </h2>
      <div>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <p className="flex flex-wrap items-baseline gap-x-2 text-ink">
            <FlashValue value={String(run.called)} className="text-[2.25rem] font-semibold leading-none tracking-tight tabular-nums">
              {formatCount(run.called)}
            </FlashValue>
            <span className="text-body text-ink-muted">
              of {formatCount(run.callable)} called
            </span>
          </p>
          {ends ? (
            <p className="flex flex-col items-start sm:items-end">
              <span className="text-meta text-ink-muted">Done by about</span>
              <span className="text-title font-semibold tabular-nums text-ink">{ends}</span>
            </p>
          ) : speeding ? null : (
            <p role="status" className="flex items-center gap-2 text-meta font-semibold text-ink">
              {runSentence(progress, run)}
            </p>
          )}
        </div>
        <div
          role="progressbar"
          aria-label="Called at least once"
          aria-valuemin={0}
          aria-valuemax={Math.max(run.callable, 1)}
          aria-valuenow={run.called}
          aria-valuetext={shareText(fraction)}
          className="mt-3 h-2 overflow-hidden rounded-full bg-ink/[0.07]"
        >
          <div
            className={`h-full origin-left rounded-full ${progress.status === "paused" ? "bg-chart-warn" : "bg-brand"} transition-transform duration-(--duration-slow) ease-(--ease-out-strong) motion-reduce:transition-none`}
            style={{ transform: `scaleX(${fraction})` }}
          />
        </div>
        {roundDone ? <p className="mt-2 text-meta text-ink-muted">{roundDone}</p> : null}
      </div>

      {speeding ? <SpeedNow progress={progress} onCallNow={run.onCallNow} calling={calling} now={now} /> : null}

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4 md:grid-cols-3">
        {live ? (
          <>
            <Fact label="Not called" value={formatCount(run.notCalled)} flash={String(run.notCalled)} />
            <Fact label={spoke} value={formatCount(run.spoke)} flash={String(run.spoke)} />
            <Fact
              label="Next try"
              value={run.retriesWaiting > 0 && run.nextRetryAt ? capital(nextTryWords(progress, run.nextRetryAt)) : "None"}
              hint={run.retriesWaiting > 0 ? `${formatCount(run.retriesWaiting)} waiting` : undefined}
              flash={run.nextRetryAt ?? ""}
            />
          </>
        ) : (
          <>
            <Fact label={spoke} value={formatCount(run.spoke)} />
            <Fact label="Never reached" value={formatCount(Math.max(0, run.callable - run.spoke))} />
            <Fact label="Started" value={formatIST(progress.launched_at)} />
            {finish.at ? <Fact label="Finished" value={formatIST(finish.at)} /> : null}
          </>
        )}
      </dl>
      {onCall ? <OnACallNow campaignId={campaignId} count={run.onCallNow} plays={plays} /> : null}
    </Panel>
  );
}

/** Which part of the run this is (founder, 15 Oct 2026: the steps stay with the campaign). */
export function RunSteps({ progress }: { progress: CampaignProgress }) {
  const run = campaignRun(progress);
  return <TaskSteps size="md" steps={run.steps} current={run.current} hold={run.hold} label="Where this campaign is" />;
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function Fact({ label, value, hint, flash }: { label: string; value: string; hint?: string; flash?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className="text-body font-semibold tabular-nums text-ink">
        {flash === undefined ? value : <FlashValue value={flash}>{value}</FlashValue>}
        {hint ? <span className="block text-meta font-normal text-ink-muted">{hint}</span> : null}
      </dd>
    </div>
  );
}

/** The most squares drawn: past it they are too thin to count, and the words say the number. */
const MOST_SQUARES = 20;

/**
 * How fast it is calling: a square for each call it could have at once, filled for the calls on now,
 * paler for the lines it has and is about to use. Why it has no more, and between which times it
 * most likely ends (`campaigns/speed`, `campaigns/finish`; D-1210).
 */
function SpeedNow({
  progress,
  onCallNow,
  calling,
  now,
}: {
  progress: CampaignProgress;
  onCallNow: number;
  calling: boolean;
  now: Date;
}) {
  const { speed, finish } = progress;
  const most = Math.max(fastest(progress), speed.up_to, onCallNow);
  const upTo = Math.max(speed.up_to, onCallNow);
  const words = lookup(SPEED_WORDS, speed.limited_by);
  const range = finish.state === "ready" && finish.from && finish.to ? rangeWords(finish.from, finish.to, now) : null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line pt-4">
      {most <= MOST_SQUARES ? (
        <span aria-hidden className="flex gap-1">
          {Array.from({ length: most }, (_, i) => (
            <span
              key={i}
              className={`h-6 w-2.5 rounded-[3px] transition-colors ${i < onCallNow ? "bg-brand" : i < upTo ? "bg-brand/35" : "bg-ink/10"}`}
            />
          ))}
        </span>
      ) : null}
      <div className="min-w-0 flex-1 basis-48">
        <p role="status" className="flex items-center gap-2 text-body font-semibold tabular-nums text-ink">
          {calling ? <LiveDot /> : null}
          <FlashValue value={String(onCallNow)}>
            {`${formatCount(onCallNow)} of ${formatCount(upTo)} ${upTo === 1 ? "call" : "calls"} at once`}
          </FlashValue>
        </p>
        <p className="text-meta text-ink-muted">
          {words}
          {speed.limited_by === "client_limit" ? (
            <InfoTip label="Calls at once" align="start" afterWords>
              <AtOnceHint progress={progress} className="block" />
            </InfoTip>
          ) : null}
        </p>
      </div>
      <div className="flex min-w-0 items-center gap-3">
        {range ? (
          <p className="flex flex-col sm:items-end">
            <span className="text-meta text-ink-muted">Most likely between</span>
            <span className="text-body tabular-nums text-ink">{range}</span>
          </p>
        ) : (
          <p className="text-meta text-ink-muted">Finish time after a few more calls</p>
        )}
        <InfoTip label="the finish time" align="end">
          {range && finish.based_on ? (
            <p>
              Worked out from {lookup(BASED_ON, finish.based_on) ?? "past calls"}: how many pick up, how long calls last and when people are tried
              again.
            </p>
          ) : null}
          <p>It changes as our lines fill and free up. India time.</p>
        </InfoTip>
      </div>
    </div>
  );
}

/** Who is on the phone now, each with how long the call has run and a way into it. */
function OnACallNow({ campaignId, count, plays }: { campaignId: string; count: number; plays: boolean }) {
  const { session } = useClientRealm();
  const now = useCallingNow(session, campaignId, true);
  // The list is a moment behind the count; it says so rather than showing an empty box.
  if (!now.data || now.data.items.length === 0) {
    return (
      <div className="min-w-0 border-t border-line pt-3">
        <h3 className="sr-only">On a call now</h3>
        <p className="text-meta text-ink-muted">{now.error ? "Who is on a call did not load." : "Connecting…"}</p>
      </div>
    );
  }
  const people = now.data.items;
  return (
    <div className="min-w-0 border-t border-line pt-1">
      <h3 className="sr-only">On a call now</h3>
      <ul className="divide-y divide-line">
        {people.map((person) => (
          <OnACallRow key={person.id} person={person} opens={!plays} />
        ))}
      </ul>
      {count > people.length ? (
        <p className="text-meta text-ink-muted">and {formatCount(count - people.length)} more</p>
      ) : null}
      {/* A poll that failed after the list arrived keeps the people it had, and says so. */}
      {now.error ? <p className="text-meta text-ink-muted">Who is on a call did not refresh.</p> : null}
    </div>
  );
}

function OnACallRow({ person, opens }: { person: ContactResult; /** There is something to see on its page while it runs. */ opens: boolean }) {
  const { session, href } = useClientRealm();
  const elapsed = useElapsedSeconds(person.last_attempt_at);
  const who = person.name?.trim() || formatPhone(person.phone_e164);
  return (
    <li className="flex items-center gap-3 py-2">
      <LiveDot />
      <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 text-body text-ink-muted">
        <span className="font-semibold text-ink [overflow-wrap:anywhere]" title={formatPhone(person.phone_e164)}>{who}</span>
        <span className="tabular-nums">{elapsed === null ? "Calling" : formatDuration(elapsed)}</span>
      </p>
      {opens && person.call_id ? (
        <Link
          href={href(`/c/${session.orgSlug}/calls/${person.call_id}`)}
          className={SECONDARY_BUTTON_SM}
          aria-label={`Open the call with ${who}`}
        >
          <PhoneCall aria-hidden className="h-3.5 w-3.5" />
          Open
        </Link>
      ) : null}
    </li>
  );
}
