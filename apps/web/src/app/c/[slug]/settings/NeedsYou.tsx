"use client";

import Link from "next/link";
import { Check, ChevronRight, CircleCheck, Clock3 } from "lucide-react";

import { LightTile } from "@/components/console/lightCards";
import { PRIMARY_BUTTON_SM, SECONDARY_BUTTON_SM, Skeleton, formatCount } from "@/components/ui";

import type { Need, Needs } from "./needs";

const SIZE = "text-[1.5rem] leading-7.5 font-semibold text-ink";

/** What waits on this person, or that nothing does, once every check behind that has answered. */
export function NeedsYou({ all, className = "" }: { all: Needs; className?: string }) {
  const { state, needs, standings, calls, firstDay, failed, retry } = all;
  if (state === "waiting") {
    return (
      <LightTile className={className}>
        <h2 className="sr-only">What needs you</h2>
        <Skeleton rows={5} label="Checking what needs you" />
      </LightTile>
    );
  }
  if (needs.length === 0 && state === "known") {
    return (
      <LightTile className={className}>
        <div className="flex items-center gap-3.5">
          <span aria-hidden className="grid size-11.5 shrink-0 place-items-center rounded-full bg-brand-strong text-white">
            <Check className="size-6" />
          </span>
          <div className="min-w-0">
            <h2 className={SIZE}>Nothing needs you</h2>
            {calls ? <p className="text-body text-ink-muted">{calls}</p> : null}
          </div>
        </div>
        <ul className="mt-auto divide-y divide-line pt-3.5" aria-label="Your papers">
          {standings.map(({ key, says, done, href }) => (
            <li key={key}>
              <Link href={href} className="flex min-h-10.5 items-center gap-3 rounded-sm py-2 text-body text-ink hover:text-brand-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11">
                {done ? (
                  <CircleCheck aria-hidden className="size-4.75 shrink-0 text-brand-strong dark:text-brand-bright" />
                ) : (
                  <Clock3 aria-hidden className="size-4.75 shrink-0 text-ink-muted" />
                )}
                <span className="min-w-0 flex-1">{says}</span>
                <ChevronRight aria-hidden className="size-4.5 shrink-0 text-ink-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </LightTile>
    );
  }
  return (
    <LightTile className={className}>
      <h2 className={SIZE}>{headingFor(needs.length, firstDay)}</h2>
      {needs.length > 0 ? (
        <ul className="mt-2 divide-y divide-line">
          {needs.map((need, at) => (
            <NeedRow key={need.key} need={need} first={at === 0} />
          ))}
        </ul>
      ) : null}
      {failed.length > 0 ? (
        <p role="alert" className="mt-auto border-t border-line pt-3 text-body text-ink">
          We could not check {inOneLine(failed)}.{" "}
          <button type="button" className={`${SECONDARY_BUTTON_SM} ml-1`} onClick={retry}>
            Try again
          </button>
        </p>
      ) : null}
    </LightTile>
  );
}

/** The number is the rows under it, never more and never fewer. */
function headingFor(count: number, firstDay: boolean): string {
  if (count === 0) return "We could not check everything";
  if (firstDay) return count === 1 ? "Start with this" : `Start with these ${formatCount(count)}`;
  return count === 1 ? "1 thing needs you" : `${formatCount(count)} things need you`;
}

const inOneLine = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;

/** On a phone the first need has its button at full width, and the whole of any other row opens it. */
const ROW_IS_THE_LINK =
  "max-sm:min-h-0! max-sm:min-w-0! max-sm:border-0! max-sm:bg-transparent! max-sm:p-0! max-sm:shadow-none! max-sm:after:absolute max-sm:after:inset-0 max-sm:after:content-['']";

function NeedRow({ need: { icon: Icon, place, title, about, button, href }, first }: { need: Need; first: boolean }) {
  return (
    <li data-place={place} className={`relative flex items-center gap-3 py-3 ${first ? "max-sm:flex-wrap" : ""}`}>
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-(--place-tint) text-(--place)">
        <Icon className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1 max-sm:basis-1/2">
        <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{title}</h3>
        <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{about}</p>
      </div>
      <Link href={href} className={`shrink-0 ${first ? `${PRIMARY_BUTTON_SM} max-sm:w-full` : `${SECONDARY_BUTTON_SM} ${ROW_IS_THE_LINK}`}`}>
        <span className={first ? "" : "max-sm:sr-only"}>{button}</span>
        <span className="sr-only">: {title}</span>
        {first ? null : <ChevronRight aria-hidden className="size-4.5 text-ink-muted sm:hidden" />}
      </Link>
    </li>
  );
}
