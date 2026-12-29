"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

import { formatClock } from "@/components/ui";
import { say } from "@/lib/words/say";

/**
 * A MESSAGE TO HEAR (D-1335), on a campaign and on a call that played it: play, how loud it is
 * along its length, and how long it lasts. The bars are the way through it, as a range input over
 * them, so a key and a screen reader move it too.
 *
 * Its link is short-lived and every read of the page brings another. The sound is fetched on the
 * first press, by the newest link; one that has died since is replaced once, at the same place.
 */

/** The room one bar takes, the gap after it included. */
const BAR_PX = 7;
/** What is drawn until the width is known, and where nothing measures it. */
const FIRST_BARS = 34;
/** No bar is lower than its own round ends. */
const LOWEST = 14;

/** The mean loudness of each stretch, so that `count` bars stand for all of them. */
export function fitBars(bars: readonly number[], count: number): number[] {
  if (bars.length <= count) return [...bars];
  return Array.from({ length: count }, (_, i) => {
    const part = bars.slice(Math.floor((i * bars.length) / count), Math.floor(((i + 1) * bars.length) / count));
    return part.reduce((sum, bar) => sum + bar, 0) / part.length;
  });
}

export function MessagePlayer({
  src,
  seconds,
  bars = [],
  quiet = false,
  onExpired,
}: {
  src: string;
  seconds: number | null;
  /** 0 to 100 along its length; none draws a plain line. */
  bars?: readonly number[];
  /** It has left the page: it stops, and stays where it was. */
  quiet?: boolean;
  /** Reads a new link, or null when there is none. */
  onExpired?: () => Promise<string | null>;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const newest = useRef(src);
  const loaded = useRef<string | null>(null);
  const replaced = useRef(false);
  // Where to go on from, once the sound says it is ready.
  const from = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [measured, setMeasured] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const length = seconds ?? measured ?? 0;

  useEffect(() => {
    newest.current = src;
  }, [src]);
  useEffect(() => {
    if (quiet) audio.current?.pause();
  }, [quiet]);

  const start = (link: string | null) => {
    const el = audio.current;
    if (!el) return;
    if (link) {
      loaded.current = link;
      el.src = link;
    }
    // A sound that cannot be fetched answers through `onError`; a press refused is only not played.
    void Promise.resolve(el.play()).catch(() => undefined);
  };
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) return el.pause();
    if (failed) replaced.current = false;
    const again = failed || loaded.current === null;
    setFailed(false);
    start(again ? newest.current : null);
  };
  const lost = async () => {
    const el = audio.current;
    if (!el || loaded.current === null) return;
    from.current = at;
    const next = replaced.current
      ? null
      : newest.current !== loaded.current
        ? newest.current
        : ((await onExpired?.().catch(() => null)) ?? null);
    replaced.current = true;
    if (next) return start(next);
    setPlaying(false);
    setFailed(true);
  };
  const seek = (to: number) => {
    setAt(to);
    from.current = to;
    const el = audio.current;
    if (el && el.readyState > 0) el.currentTime = to;
  };

  const track = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(FIRST_BARS);
  useEffect(() => {
    const el = track.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // A row that is folded away has no width to fit.
    const watch = new ResizeObserver(() => el.clientWidth > 0 && setRoom(Math.max(8, Math.floor(el.clientWidth / BAR_PX))));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const drawn = useMemo(() => fitBars(bars, room), [bars, room]);
  const heard = length > 0 ? Math.min(1, at / length) : 0;

  return (
    <div>
      <div className="flex items-center gap-3.5 rounded-[14px] border border-line bg-app/60 px-3.5 py-3">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- the words it says are typed beside it, or are the owner's own recording */}
        <audio
          ref={audio}
          preload="none"
          className="hidden"
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            if (Number.isFinite(el.duration)) setMeasured(el.duration);
            if (from.current > 0) el.currentTime = from.current;
          }}
          onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setAt(0);
            from.current = 0;
          }}
          onError={() => void lost()}
        />
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? say("Pause the message") : say("Play the message")}
          className="press inline-flex size-10.5 shrink-0 items-center justify-center rounded-full bg-action text-on-action hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11"
        >
          {playing ? <Pause aria-hidden className="size-4 fill-current" /> : <Play aria-hidden className="ml-0.5 size-4 fill-current" />}
        </button>
        <div
          ref={track}
          className="relative flex h-9 min-w-0 flex-1 items-center gap-0.5 rounded-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-app"
        >
          {drawn.length > 0 ? (
            drawn.map((loud, i) => (
              <span
                key={i}
                aria-hidden
                data-bar
                className={`max-w-1.25 min-w-0 flex-1 rounded-full ${at > 0 && (i + 0.5) / drawn.length <= heard ? "bg-brand" : "bg-brand/45"}`}
                style={{ height: `${Math.max(LOWEST, Math.min(100, loud))}%` }}
              />
            ))
          ) : (
            <span aria-hidden className="h-1.5 w-full overflow-hidden rounded-full bg-brand/30">
              <span className="block h-full origin-left bg-brand" style={{ transform: `scaleX(${heard})` }} />
            </span>
          )}
          <input
            type="range"
            min={0}
            max={Math.max(1, Math.ceil(length))}
            step={1}
            value={Math.floor(at)}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label={say("Where in the message")}
            aria-valuetext={say("{current} of {duration}", { current: formatClock(at), duration: formatClock(length) })}
            className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>
        <span className="min-w-8 shrink-0 text-right text-body font-semibold tabular-nums text-ink">
          {length > 0 ? formatClock(at > 0 ? at : length) : "—"}
        </span>
      </div>
      {failed ? (
        <p role="alert" className="mt-2 text-meta text-danger">
          {say("The message did not play. Try again.")}
        </p>
      ) : null}
    </div>
  );
}
