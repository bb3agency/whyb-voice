"use client";

import Link from "next/link";

import { useCalls, useCallsToday, useWriteAccess } from "@/lib/api/hooks";
import { liveRatePhrase, useLiveRate } from "@/lib/api/liveRate";
import { useClientRealm } from "@/lib/api/session";
import { BAR_STATUS } from "@/components/console/statusPill";
import { formatCountOf } from "@/components/ui";
import { say } from "@/lib/words/say";

/** The wire value of a call that is happening now (`calls.status`). */
export const LIVE_STATUS = "in_progress";

/**
 * How many in-progress calls the chrome asks for. The count is shown as "N+" when the
 * page comes back full, because `/v1/calls` returns a list without a total and a full
 * page means "at least this many", not "exactly this many".
 */
export const LIVE_PAGE = 20;

/**
 * The "this is happening now" mark. A solid dot with a soft ping around it; under reduced
 * motion the ping is not drawn and the solid dot carries the meaning. Decorative to a
 * screen reader — every place that draws it also says "Live" or "In progress" in text.
 */
export function LiveDot({ className = "" }: { className?: string }) {
  return (
    <span aria-hidden className={`relative inline-flex h-2 w-2 shrink-0 ${className}`}>
      <span className="absolute inset-0 rounded-full bg-brand-bright opacity-60 motion-safe:animate-ping" />
      <span className="relative inline-flex h-2 w-2 rounded-full bg-brand" />
    </span>
  );
}

export type LiveNow = {
  /** What the bar says: "1 call now", "9 calls today", or that it could not check. Null: nothing yet. */
  words: string | null;
  /** The same for a screen reader, with what the calls cost a minute. */
  label: string;
  title?: string;
  href: string;
  live: boolean;
};

/**
 * What the top bar says of the calls in progress: how many, opening the call when there is one and the
 * filtered list when there are more; and with none, how many there were today.
 *
 * Read from the existing `/v1/calls?status=in_progress` through `useCalls`, so it polls on the same
 * 20-second cadence as every other call list and adds no endpoint. Nothing while the first read is out;
 * a failed read says it could not check, because its silence would read as "no calls live".
 */
export function useLiveNow(slug: string): LiveNow {
  const { session, href } = useClientRealm();
  const live = useCalls(session, { status: LIVE_STATUS, limit: LIVE_PAGE });
  // What they cost a minute (W9.3), from the server, for a reader with billing access and
  // only while a call runs.
  const billing = useWriteAccess(session, "billing:read", say("see what calls cost")).allowed;
  const rate = useLiveRate(session, billing && (live.data?.length ?? 0) > 0);
  const money = billing ? liveRatePhrase(rate.data) : null;
  const none = live.data !== undefined && !(live.data.length > 0);
  const today = useCallsToday(session, none);
  const log = href(`/c/${slug}/calls`);
  if (live.isPending) return { words: null, label: "", href: log, live: false };
  if (live.isError) {
    return {
      words: say("Calls not checked"),
      label: say("Live calls: could not check. Open Calls to try again."),
      title: say("We could not check for calls in progress. Open Calls to try again."),
      href: log,
      live: false,
    };
  }
  // Nothing live, or an answer that is not a list: "undefined calls" is no news.
  if (none) {
    const words = today === undefined ? null : today === 0 ? say("No calls today") : say("{today} today", { today: formatCountOf(today, "call") });
    return { words, label: words ?? "", href: log, live: false };
  }
  const count = live.data.length;
  const label = count >= LIVE_PAGE ? `${LIVE_PAGE}+` : String(count);
  const noun = count === 1 ? "call" : "calls";
  // One call opens that call, where the live panel shows how long it has run; several open the
  // call log filtered to the ones in progress.
  const only = count === 1 ? live.data[0] : undefined;
  return {
    words: say("{label} {noun} now", { label, noun }),
    label: say("{label} {noun} in progress now{money}", { label, noun, money: money ? `, ${money}` : "" }),
    title: money ?? undefined,
    href: href(only ? `/c/${slug}/calls/${only.id}` : `/c/${slug}/calls?status=${LIVE_STATUS}`),
    live: true,
  };
}

/** The first part of the bar's status box. */
export function LiveCallsPill({ slug }: { slug: string }) {
  const now = useLiveNow(slug);
  if (now.words === null) return null;
  return (
    <Link href={now.href} aria-label={now.label} title={now.title} className={`${BAR_STATUS} ${now.live ? "text-ink" : "text-ink-muted"}`}>
      {now.live ? <LiveDot /> : null}
      <span className="tabular-nums">{now.words}</span>
    </Link>
  );
}
