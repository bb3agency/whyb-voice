import type { TaskStep, TaskStepHold } from "@/components/interior/task-steps";
import { formatCount, formatIST } from "@/components/ui";
import type { CampaignProgress } from "@/lib/api/campaigns";
import { serverNow } from "@/lib/serverClock";
import { say } from "@/lib/words/say";
import { whenWords } from "./callingWindow";

/**
 * WHERE A LAUNCHED CAMPAIGN IS, as steps (D-773, founder 15 Oct 2026: the steps stay on
 * screen the whole time the campaign runs).
 *
 * Every step is read from `GET /v1/campaigns/{id}` and nothing is estimated:
 *
 * - **List ready**: the people on it, and how many the do-not-call scrub took off
 *   (`contacts.dnc_blocked`).
 * - **Compliance checks passed**: a campaign only has a `launched_at` once the launch gate
 *   let it through, so this step is done for every launched campaign.
 * - **Calling everyone once**: people not yet tried are `pending` minus `retries_waiting`, and
 *   `first_round_at` is when the last of them had been called (D-1315).
 * - **Trying again**: only when the campaign retries at all (`retry_policy.max_attempts`).
 * - **All calls made**: the server's `completed`. One with a linked form waits here for whoever fills
 *   it in next (`waiting_for_people`), and never gets there by itself.
 *
 * A paused campaign, a running one the gate will not let dial (`not_calling`), one outside
 * its calling hours and one on a business holiday are HELD on the step they reached, not
 * spinning: nothing is being called, and a spinner would say otherwise. A stopped campaign is held for good.
 */
export type CampaignRun = {
  steps: TaskStep[];
  current: number;
  hold: TaskStepHold | undefined;
  /** Everyone the campaign may call: the list minus the do-not-call matches. */
  callable: number;
  /** Of those, tried at least once or on a call right now. */
  called: number;
  notCalled: number;
  onCallNow: number;
  retriesWaiting: number;
  nextRetryAt: string | null;
  spoke: number;
};

function count(progress: CampaignProgress, status: string): number {
  return progress.contacts[status] ?? 0;
}

/** Nothing is being called: paused, refused by the gate, outside its hours, or on a holiday. */
function isHeld(progress: CampaignProgress): boolean {
  return (
    progress.status === "paused" ||
    (progress.status === "running" &&
      (progress.not_calling.length > 0 || progress.waiting_for_calling_hours || Boolean(progress.holiday_today)))
  );
}

/**
 * When somebody is tried again, after "Next try". The server's time is the earliest the wait after
 * the last try allows, so it means nothing while the campaign is paused, and one that has passed is
 * a try that goes out as soon as it calls.
 */
export function nextTryWords(progress: CampaignProgress, at: string): string {
  const passed = Date.parse(at) <= serverNow();
  if (progress.status === "paused" || (passed && isHeld(progress))) return "when it starts again";
  return passed ? "soon" : formatIST(at);
}

/**
 * Its people are shown sorted once it calls nobody: finished, stopped (which Stop makes a person's
 * own pause), or waiting for whoever fills in its form. While it calls, most are only not reached yet.
 */
export function showsSorted(progress: Pick<CampaignProgress, "status" | "pause_reason" | "waiting_for_people">): boolean {
  if (progress.status === "paused") return progress.pause_reason === "person";
  return progress.status === "completed" || progress.status === "cancelled" || (progress.status === "running" && progress.waiting_for_people);
}

export function campaignRun(progress: CampaignProgress): CampaignRun {
  const dnc = count(progress, "dnc_blocked");
  const pending = count(progress, "pending");
  const onCallNow = count(progress, "dialing");
  const retriesWaiting = Math.min(progress.retries_waiting ?? 0, pending);
  const notCalled = pending - retriesWaiting;
  const callable = Math.max(0, progress.total - dnc);
  const called = Math.max(0, callable - notCalled);
  const spoke = count(progress, "connected") + count(progress, "completed");
  const retries = progress.retry_policy.max_attempts > 1;
  const finished = progress.status === "completed";
  const stopped = progress.status === "cancelled";

  const steps: TaskStep[] = [
    {
      id: "list",
      label: `List ready: ${formatCount(progress.total)} ${progress.total === 1 ? "person" : "people"}`,
      meta: dnc > 0 ? `${formatCount(dnc)} on do-not-call, skipped` : "Nobody on do-not-call",
    },
    {
      id: "checks",
      label: "Checks passed",
      meta: progress.launched_at ? `Started ${formatIST(progress.launched_at)}` : undefined,
    },
    {
      id: "first",
      label: "Calling everyone once",
      meta:
        notCalled === 0 && progress.first_round_at
          ? `Everyone called by ${formatIST(progress.first_round_at)}`
          : `${formatCount(called)} of ${formatCount(callable)}${onCallNow > 0 ? ` · ${formatCount(onCallNow)} on a call now` : ""}`,
    },
    ...(retries
      ? [
          {
            id: "retry",
            label: "Trying again: no answer",
            meta:
              retriesWaiting > 0
                ? `${formatCount(retriesWaiting)} waiting${progress.next_retry_at ? ` · next ${nextTryWords(progress, progress.next_retry_at)}` : ""}`
                : undefined,
          },
        ]
      : []),
    {
      id: "done",
      label: stopped ? "Stopped" : finished ? "All calls made" : progress.waiting_for_people ? "Waiting for new people" : "Wrapping up",
    },
  ];

  const retryIndex = steps.findIndex((s) => s.id === "retry");
  const lastIndex = steps.length - 1;
  let current: number;
  if (finished) current = steps.length;
  else if (stopped) current = lastIndex;
  else if (notCalled > 0) current = 2;
  else if (retryIndex >= 0 && (retriesWaiting > 0 || onCallNow > 0)) current = retryIndex;
  else if (onCallNow > 0) current = 2;
  else current = lastIndex;

  const hold: TaskStepHold | undefined = stopped ? "stopped" : isHeld(progress) ? "paused" : undefined;

  return {
    steps,
    current,
    hold,
    callable,
    called,
    notCalled,
    onCallNow,
    retriesWaiting,
    nextRetryAt: progress.next_retry_at ?? null,
    spoke,
  };
}

/**
 * Said under the bar once everyone has had a first call and others are still to be tried, or
 * undefined. The bar is full by then, so without it a campaign that still calls looks finished.
 */
export function firstRoundLine(progress: CampaignProgress, run: CampaignRun): string | undefined {
  if (!progress.first_round_at || run.notCalled > 0 || run.retriesWaiting === 0) return undefined;
  if (progress.status !== "running" && progress.status !== "paused") return undefined;
  const who = `${formatCount(run.retriesWaiting)} ${run.retriesWaiting === 1 ? "person" : "people"}`;
  return `Everyone was called once by ${formatIST(progress.first_round_at)}. ${who} to call again, up to ${formatCount(progress.retry_policy.max_attempts)} calls each.`;
}

/** The one line under the progress figure: what the campaign is doing this minute. */
export function runSentence(progress: CampaignProgress, run: CampaignRun): string {
  switch (progress.status) {
    case "completed":
      return "Finished. Every try has been made.";
    case "cancelled":
      return run.notCalled > 0
        ? `Stopped. ${formatCount(run.notCalled)} ${run.notCalled === 1 ? "person was" : "people were"} never called.`
        : "Stopped.";
    case "paused":
      // Stopping lets the calls that are on finish.
      if (run.onCallNow === 1) return say("Paused. 1 call is still on.");
      return run.onCallNow > 0
        ? say("Paused. {n} calls are still on.", { n: formatCount(run.onCallNow) })
        : "Paused. Nobody is being called.";
    default:
      if (progress.not_calling.length > 0) return "Not calling anyone right now.";
      if (progress.waiting_for_people) return "Waiting for new people.";
      if (progress.holiday_today) return "Holiday today. Calls go on after it.";
      if (progress.waiting_for_calling_hours) {
        return `Waiting for calling hours (${callingHoursText(progress)}).`;
      }
      if (run.onCallNow > 0) {
        return `Calling now: ${formatCount(run.onCallNow)} ${run.onCallNow === 1 ? "call" : "calls"} in progress.`;
      }
      return "Calling. More calls go out shortly.";
  }
}

/** "9am–9pm IST": the campaign's own hours and days, else its business's. */
export function callingHoursText(
  progress: Pick<CampaignProgress, "calling_hours" | "calling_days" | "business_hours">,
): string {
  return whenWords(progress, "–");
}

/**
 * Why fewer calls run at once than the campaign was set to, in one line, or undefined when
 * the campaign gets what it asked for.
 *
 * `effective_concurrency` is the least of the campaign's own setting, the plan's ceiling,
 * the lines kept free for people calling in, and the account's call lines
 * (`campaigns/service.effective_concurrency`), and the progress read does not say which
 * won. The account's lines are a read of their own (`GET /v1/call-lines`), so they are
 * named only when that read shows they are the limit; otherwise the line gives the number
 * without a cause rather than guess one.
 */
export function atOnceNote(
  progress: Pick<CampaignProgress, "concurrency" | "effective_concurrency">,
  accountLines: number | undefined,
): string | undefined {
  const allowed = progress.effective_concurrency;
  if (allowed >= progress.concurrency) return undefined;
  // "Is set to", not "You set": a new campaign begins at the most, which the owner never chose.
  const set = `This campaign is set to ${formatCount(progress.concurrency)}.`;
  if (accountLines === allowed) return `Your account's limit. ${set}`;
  return `${set} Up to ${formatCount(allowed)} can run right now.`;
}
