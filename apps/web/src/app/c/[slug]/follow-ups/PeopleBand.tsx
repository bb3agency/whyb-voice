"use client";

import { Bell, CalendarDays, ChevronRight, Clock } from "lucide-react";
import type { ReactNode } from "react";

import { CardName, LightBand, LightTile } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import type { FollowUpPeople, PeopleLens } from "@/lib/api/followUpPeople";
import { useOwnWords } from "@/lib/api/ownWords";
import { timeWord, whenWord } from "@/lib/dayWords";
import type { Place } from "@/lib/places";

import { anyMoment } from "./peopleCopy";

/** What matters first: who needs the owner, what goes out today and what comes later. Each figure opens
 *  the people it counts. */
export function PeopleBand({
  read,
  now,
  onShow,
}: {
  read: { data: FollowUpPeople | undefined; error: unknown; retry: () => void };
  now: number;
  onShow: (lens: PeopleLens) => void;
}) {
  const own = useOwnWords();
  const { data } = read;
  if (!data) {
    return (
      <LightBand light="evening">
        <LightTile>
          {read.error ? (
            <ProblemNotice what="Who is next did not load." error={read.error} onRetry={read.retry} />
          ) : (
            <Skeleton rows={4} label="Loading who is next" />
          )}
        </LightTile>
      </LightBand>
    );
  }
  const { counts, first_today: today, first_later: later } = data;
  const out = [
    counts.today_calls > 0 ? `${formatCount(counts.today_calls)} ${counts.today_calls === 1 ? "call" : "calls"}` : null,
    counts.today_messages > 0 ? `${formatCount(counts.today_messages)} ${counts.today_messages === 1 ? "message" : "messages"}` : null,
  ].filter(Boolean);
  return (
    <LightBand light="evening" className="sm:grid-cols-3">
      <Tile
        icon={Bell}
        place="festival"
        title="Needs you"
        count={counts.needs_you}
        under={counts.needs_you === 0 ? "Nobody waits for you" : counts.needs_you === 1 ? `${own.Person} waiting for you` : `${own.People} waiting for you`}
        opens="who need you"
        onOpen={() => onShow({ view: "needs_you" })}
      >
        {counts.needs_you > 0 ? (
          <button type="button" className={`${TEXT_ACTION} text-(--place)!`} data-place="festival" onClick={() => onShow({ view: "needs_you" })}>
            See them
            <ChevronRight aria-hidden className="size-4 shrink-0" />
          </button>
        ) : null}
      </Tile>
      <Tile
        icon={Clock}
        place="sea"
        title="Today"
        count={counts.today}
        under={out.length > 0 ? out.join(" and ") : "Nothing more goes out today"}
        opens="of today"
        onOpen={() => onShow({ view: "next", when: "today" })}
      >
        {today ? (
          <p className="text-body text-ink-muted">
            {anyMoment(today.at, now) ? (
              <b className="font-semibold text-ink">Next any moment</b>
            ) : (
              <>
                Next at <b className="font-semibold text-ink">{timeWord(today.at)}</b>
              </>
            )}
            {today.name ? <span className="[overflow-wrap:anywhere]">, {today.name}</span> : null}
          </p>
        ) : null}
      </Tile>
      <Tile
        icon={CalendarDays}
        place="evening"
        title="Later"
        count={counts.later}
        under={later ? `The next is ${whenWord(later.at, now)}` : "Nothing is planned after today"}
        opens="of later"
        onOpen={() => onShow({ view: "next", when: "later" })}
      >
        {counts.finished_booked > 0 ? (
          <button type="button" className={`${TEXT_ACTION} font-normal! text-ink-muted!`} onClick={() => onShow({ view: "finished", how: "booked" })}>
            {`${formatCount(counts.finished_booked)} booked ${own.aBooking} in 30 days`}
          </button>
        ) : null}
      </Tile>
    </LightBand>
  );
}

function Tile({
  icon,
  place,
  title,
  count,
  under,
  opens,
  onOpen,
  children,
}: {
  icon: typeof Bell;
  place: Place;
  title: string;
  count: number;
  under: string;
  /** After "See the 11", for somebody who hears the button and not the tile. */
  opens: string;
  onOpen: () => void;
  children?: ReactNode;
}) {
  const figure = <span className="text-figure text-ink tabular-nums">{formatCount(count)}</span>;
  return (
    <LightTile>
      <CardName icon={icon} place={place} heading="h2">
        {title}
      </CardName>
      <p className="mt-3">
        {count > 0 ? (
          <button
            type="button"
            aria-label={`See the ${formatCount(count)} ${opens}`}
            onClick={onOpen}
            className="press -mx-1.5 rounded-md px-1.5 hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
          >
            {figure}
          </button>
        ) : (
          figure
        )}
      </p>
      <p className="text-body text-ink-muted">{under}</p>
      <div className="mt-auto flex min-h-8 items-center pt-2 empty:hidden">{children}</div>
    </LightTile>
  );
}
