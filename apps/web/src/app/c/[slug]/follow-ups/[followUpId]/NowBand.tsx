"use client";

import { LightBand, LightTile } from "@/components/console/lightCards";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import { useFollowUpNow, type HowEnded } from "@/lib/api/followUpPeople";
import type { FollowUpRunsFilter } from "@/lib/api/followUps";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";
import type { LightName } from "@/lib/light/palettes";

/** The people one figure counts: how they are called, and the lists that together are them. */
export interface PeopleOf {
  words: string;
  filters: readonly FollowUpRunsFilter[];
}

export const IN_IT_NOW: PeopleOf = { words: "In it now", filters: [{ status: "waiting" }, { status: "running" }] };

/** How many are in it now and how those who left it lately did. Each figure opens its people. */
export function NowBand({ followUpId, light, onShow }: { followUpId: string; light: LightName; onShow: (who: PeopleOf) => void }) {
  const own = useOwnWords();
  const read = useFollowUpNow(useClientSession(), followUpId);
  const { data } = read;
  if (!data) {
    return (
      <LightBand light={light}>
        <LightTile>
          {read.error ? (
            <ProblemNotice what="How many are in it did not load." error={read.error} onRetry={() => void read.refetch()} />
          ) : (
            <Skeleton rows={2} label="Counting who is in it" />
          )}
        </LightTile>
      </LightBand>
    );
  }
  const { ended } = data;
  const left = (how: HowEnded, words: string, opens: string) => ({ count: ended[how], words, who: { words: opens, filters: [{ how }] } satisfies PeopleOf });
  // A business that takes no bookings is not told of one.
  const booked = own.takesBookings || ended.booked > 0 ? [left("booked", `booked ${own.aBooking}`, `Booked ${own.aBooking}`)] : [];
  const tiles = [
    { count: data.in_it, words: "in it now", who: IN_IT_NOW },
    ...booked,
    left("said_no", "said no", "Said no"),
    left("no_answer", "ended with no answer", "Ended with no answer"),
  ];
  const rest = [
    left("asked_for_person", "asked for you", "Asked for you"),
    left("goal", "reached the goal", "Reached the goal"),
    left("with_colleague", "with a colleague", "With a colleague"),
    left("stopped", "stopped by you", "Stopped by you"),
    left("other", "ended another way", "Ended another way"),
  ].filter((each) => each.count > 0);
  return (
    <div>
      <LightBand light={light} className={`grid-cols-2! ${tiles.length === 4 ? "sm:grid-cols-4!" : "sm:grid-cols-3!"}`}>
        {tiles.map(({ count, words, who }) =>
          count > 0 ? (
            <button
              key={words}
              type="button"
              aria-label={`${formatCount(count)} ${words}: see them`}
              onClick={() => onShow(who)}
              className="press min-w-0 rounded-[0.9375rem] bg-surface px-4 py-3.5 text-left hover:bg-surface/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
            >
              <Figure count={count} words={words} />
            </button>
          ) : (
            <div key={words} className="min-w-0 rounded-[0.9375rem] bg-surface px-4 py-3.5">
              <Figure count={count} words={words} />
            </div>
          ),
        )}
      </LightBand>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 px-1 text-meta text-ink-muted">
        <p>{`All but the first are of the last ${data.days} days.`}</p>
        {rest.map(({ count, words, who }) => (
          <button key={words} type="button" className={`${TEXT_ACTION_SM} px-1!`} onClick={() => onShow(who)}>
            {`${formatCount(count)} ${words}`}
          </button>
        ))}
      </div>
    </div>
  );
}

function Figure({ count, words }: { count: number; words: string }) {
  return (
    <>
      <span className="block text-figure text-ink tabular-nums">{formatCount(count)}</span>
      <span className="block text-body text-ink-muted [overflow-wrap:anywhere]">{words}</span>
    </>
  );
}
