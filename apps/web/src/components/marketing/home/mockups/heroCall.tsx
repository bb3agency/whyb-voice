"use client";

import { Building2, Check, GraduationCap, Pause, Play, Stethoscope, User, Utensils, type LucideIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { LightField } from "@/components/light/lightField";
import { useMotion } from "@/components/marketing/motion";
import type { LightName } from "@/lib/light/palettes";
import { lookup } from "@/lib/lookup";

import { BAR_MS, beatAt, callClock, layOut, wordsOf, type Beat, type Speaker, type Timeline } from "./callTimeline";
import heroCalls from "./heroCalls.json";

/**
 * The hero's picture: a phone call happening, in one white card on our light. It rings, the agent
 * answers, each word is written as it is said, and what the caller tells it goes on the
 * lead under the call. Then another kind of business rings, and a visitor can pick one.
 *
 * Several businesses, each named as an example, because one made-up business standing alone here
 * read as whose site this is (D-1314).
 *
 * One clock runs all of it: the sound strip is a single `transform` animation as long as the call,
 * and the words, the timer and the lead read that animation's own time. Pausing it pauses the
 * call; there is nothing else to keep in step. The spoken lines are the founder's
 * (`heroCalls.json`).
 *
 * The server paints the call with its greeting said, and the clock starts from there, so nothing
 * already on screen is taken away when the script arrives, and without it the picture still
 * reads. A reduced-motion reader gets the finished call, still.
 *
 * It moves for longer than five seconds beside the words, so it carries a pause button (WCAG
 * 2.2.2). The button is beside the picture in the markup, not inside it: everything inside
 * `role="img"` is hidden from assistive technology.
 */
const LOOKS: Readonly<Record<string, { light: LightName; Icon: LucideIcon }>> = {
  Clinic: { light: "sea", Icon: Stethoscope },
  Property: { light: "evening", Icon: Building2 },
  Restaurant: { light: "festival", Icon: Utensils },
  Coaching: { light: "sunrise", Icon: GraduationCap },
};

const STEP = 6;
const TALL = 40;
/** A silent line before the ring, wider than the card, so the strip is never seen to begin. */
const LEAD_IN = 456;
const travel = ({ hungUp }: Timeline) => (hungUp / BAR_MS) * STEP;
const slid = (call: Timeline, at: number) => `translateX(${-(Math.min(at, call.hungUp) / BAR_MS) * STEP}px)`;

/** The strip as three paths, not two hundred elements: silence, the agent, the caller. */
function bars({ sounds }: Timeline, of: Speaker | null): string {
  let d = "";
  if (of === null) for (let x = 3; x < LEAD_IN; x += STEP) d += `M${x} 20v.01`;
  sounds.forEach(({ who, level }, i) => {
    if (who !== of) return;
    if (who === null) {
      d += `M${LEAD_IN + i * STEP + 3} 20v.01`;
      return;
    }
    const half = level * (TALL / 2 - 2);
    d += `M${LEAD_IN + i * STEP + 3} ${(TALL / 2 - half).toFixed(1)}v${(half * 2 + 0.01).toFixed(2)}`;
  });
  return d;
}

/** `heard`: a run of words, counted from 0 and both ends included, that puts a detail on the lead. */
type Turn = { who: Speaker; lang: string; says: string; heard?: readonly { from: number; to: number; value: string }[] };

const CALLS = heroCalls.calls.map(({ turns: spoken, ...call }) => {
  const turns = spoken as readonly Turn[];
  const time = layOut(turns);
  return {
    ...call,
    ...lookup(LOOKS, call.trade)!,
    turns,
    lines: turns.map((turn) => wordsOf(turn.says)),
    time,
    strip: { quiet: bars(time, null), agent: bars(time, "Agent"), caller: bars(time, "Caller") },
    finished: time.beats.findIndex((beat) => beat.phase === "ended"),
  };
});
type Call = (typeof CALLS)[number];
/** In the first call, the greeting said and the caller about to speak. */
const FIRST = CALLS[0]!.time.beats.findIndex((beat) => beat.phase === "live" && beat.turn === 1) - 1;

function said({ lines }: Call, beat: Beat, turn: number): number {
  if (beat.phase === "ringing" || turn > beat.turn) return 0;
  return turn < beat.turn ? lines[turn]!.length : beat.words;
}

function Line({ call, turn, count, live, gone }: { call: Call; turn: number; count: number; live: boolean; gone: boolean }) {
  const { who, lang, heard = [] } = call.turns[turn]!;
  const words = call.lines[turn]!;
  const agent = who === "Agent";
  const ref = useRef<HTMLSpanElement>(null);

  // The bubble is as tall as the words said so far. Its width is the whole line's from its first
  // word, so no word already written moves; CSS cannot fit a box to balanced lines, so it is
  // measured. 14 and 10 are the bubble's padding.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (count === 0) el.style.width = "";
    if (!live || count === 0) {
      el.style.height = "";
      return;
    }
    const all = [...el.querySelectorAll<HTMLElement>("[data-said]")];
    // A line first met finished is the one the server painted, and stays as painted.
    if (el.style.width === "" && count < all.length) el.style.width = `${Math.max(...all.map((word) => word.offsetLeft + word.offsetWidth)) + 15}px`;
    const word = all[count - 1];
    if (word) el.style.height = `${word.offsetTop + word.offsetHeight + 10}px`;
  }, [count, live]);

  const word = (i: number) => (
    <span className="mk-word" data-said={i < count ? "yes" : "no"}>
      {words[i]}
    </span>
  );
  const parts = [];
  for (let i = 0; i < words.length; i++) {
    const run = heard.find(({ from }) => from === i);
    if (!run) {
      parts.push(<Fragment key={i}>{word(i)} </Fragment>);
      continue;
    }
    parts.push(
      <Fragment key={i}>
        <span className={`mk-heard ${agent ? "mk-heard-agent" : ""}`} data-on={count > run.to ? "yes" : "no"}>
          {words.slice(run.from, run.to + 1).map((_, n) => (
            <Fragment key={n}>
              {n > 0 ? " " : null}
              {word(run.from + n)}
            </Fragment>
          ))}
        </span>{" "}
      </Fragment>,
    );
    i = run.to;
  }
  return (
    <span
      ref={ref}
      lang={lang}
      data-line={count === 0 ? "wait" : gone ? "gone" : "said"}
      className={`mk-line relative mt-2 block max-w-[88%] shrink-0 rounded-2xl text-base leading-[1.6] text-balance text-ink ${
        agent ? "origin-bottom-right self-end rounded-br-sm bg-brand-soft" : "origin-bottom-left self-start rounded-bl-sm bg-app"
      }`}
    >
      <span className="block px-3.5 py-2.5">{parts}</span>
    </span>
  );
}

export function HeroCall() {
  const { reduced } = useMotion();
  const tile = useRef<HTMLDivElement>(null);
  const strip = useRef<SVGSVGElement>(null);
  const clock = useRef<Animation | null>(null);
  /** Which call is up, and the beat it starts from: only the first is met with its greeting said. A
   *  new object each time, so choosing the call already playing starts it over. */
  const [take, setTake] = useState({ which: 0, start: FIRST });
  const [now, setNow] = useState(FIRST);
  const [paused, setPaused] = useState(false);
  const [seen, setSeen] = useState(false);

  // Only while somebody can see it: on screen, in the tab that is open.
  useEffect(() => {
    const el = tile.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let onScreen = false;
    const tell = () => setSeen(onScreen && document.visibilityState === "visible");
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? false;
      tell();
    });
    observer.observe(el);
    document.addEventListener("visibilitychange", tell);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", tell);
    };
  }, []);

  const { which } = take;
  const call = CALLS[which]!;
  const { time } = call;
  const show = useCallback(
    (next: number) => {
      setNow(reduced ? CALLS[next]!.finished : 0);
      setTake({ which: next, start: 0 });
    },
    [reduced],
  );

  useEffect(() => {
    const { finished, time } = CALLS[take.which]!;
    const start = reduced ? finished : take.start;
    setNow(start);
    const el = strip.current;
    if (!el || typeof el.animate !== "function") return;
    const run = el.animate(
      [
        { transform: slid(time, 0), offset: 0 },
        { transform: slid(time, time.hungUp), offset: time.hungUp / time.total },
        { transform: slid(time, time.hungUp), offset: 1 },
      ],
      { duration: time.total, fill: "both" },
    );
    run.pause();
    run.currentTime = time.beats[start]!.at;
    clock.current = run;
    return () => {
      run.cancel();
      clock.current = null;
    };
  }, [reduced, take]);

  useEffect(() => {
    const run = clock.current;
    if (!run || reduced || paused || !seen) return;
    const { time } = CALLS[take.which]!;
    let timer = 0;
    const tick = () => {
      const at = Number(run.currentTime ?? 0);
      if (at >= time.total - 1) {
        show((take.which + 1) % CALLS.length);
        return;
      }
      const i = beatAt(time.beats, at);
      setNow(i);
      timer = window.setTimeout(tick, Math.max(16, (time.beats[i + 1]?.at ?? time.total) - at));
    };
    run.play();
    tick();
    return () => {
      window.clearTimeout(timer);
      run.pause();
    };
  }, [reduced, paused, seen, take, show]);

  const beat = time.beats[now]!;
  const ringing = beat.phase === "ringing";
  const over = beat.phase === "ended" || beat.phase === "clearing";
  const speaking = beat.words > 0 || beat.turn > 0;
  const status = over ? "Call ended" : !speaking ? "Connected" : call.turns[beat.turn]!.who === "Agent" ? "Agent speaking" : "Caller speaking";
  const lead = call.turns.flatMap(({ heard = [] }, t) => heard.filter(({ to }) => said(call, beat, t) > to).map(({ value }) => value));
  // Everything but the light leaves before it rings again, so nothing changes its words in view.
  const answered = `transition-opacity duration-300 ${ringing || beat.phase === "clearing" ? "opacity-0" : ""}`;
  // The corner fills once the light has arrived in it, not while it is still passing over.
  const corner = `${answered} ${beat.phase === "live" ? "delay-300" : ""}`;

  return (
    <div
      ref={tile}
      {...(seen ? {} : { "data-offscreen": "" })}
      {...(paused ? { "data-paused": "" } : {})}
      className="relative flex w-full flex-col justify-center overflow-hidden rounded-2xl px-3 py-7 sm:px-8 sm:py-12"
    >
      <LightField light={call.light} paused={paused} />
      <div className="relative mx-auto w-full max-w-[25rem]">
        <div
          role="img"
          aria-label={call.label}
          className="@container relative flex flex-col overflow-hidden rounded-3xl bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.06),0_24px_48px_-20px_rgb(0_0_0/0.28)]"
        >
          <span className="flex items-center gap-3 px-4 pt-4 max-[21.25rem]:gap-2 sm:px-5 sm:pt-5">
            <span className="mk-caller relative size-11 shrink-0 max-[21.25rem]:size-9" data-ringing={ringing ? "yes" : "no"}>
              {ringing ? <span className="mk-ping absolute inset-1 rounded-full bg-brand/40" /> : null}
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-brand-soft text-brand-strong dark:text-brand-bright">
                <call.Icon key={which} className="mk-arrive size-5" />
              </span>
            </span>
            <span className={`min-w-0 grow ${corner}`}>
              <span className="block text-base leading-6 font-emphasis whitespace-nowrap text-ink max-[21.25rem]:text-[15px]">
                Example: <span className="max-sm:hidden">{call.example}</span>
                <span className="sm:hidden">{call.trade.toLowerCase()}</span>
              </span>
              <span key={status} className="mk-arrive flex items-center gap-1.5 text-sm leading-5 text-ink-muted">
                <span className={`size-2 rounded-full ${over ? "bg-ink-faint" : "bg-brand"}`} />
                {status}
              </span>
            </span>
            <span className={`mr-12 text-sm text-ink-muted tabular-nums max-[23.5rem]:hidden ${corner}`}>{callClock(time, beat.at)}</span>
          </span>
          {ringing ? (
            <span className="mk-arrive absolute inset-x-0 top-[15.75rem] flex flex-col items-center gap-1 text-center">
              <span className="text-xl leading-7 font-emphasis text-ink">Example: {call.example}</span>
              <span className="text-base text-ink-muted">Incoming call</span>
            </span>
          ) : null}
          <span className={`mk-now-edge ${answered} relative mx-4 mt-4 block h-10 overflow-hidden sm:mx-5`}>
            <svg
              key={which}
              ref={strip}
              width={LEAD_IN + travel(time)}
              height={TALL}
              className="absolute top-0 left-full max-w-none fill-none"
              style={{ marginLeft: -LEAD_IN, transform: slid(time, time.beats[take.start]!.at) }}
              strokeWidth={3}
              strokeLinecap="round"
            >
              <path d={call.strip.quiet} className="stroke-line" />
              <path d={call.strip.agent} className="stroke-brand" />
              <path d={call.strip.caller} className="stroke-ink-faint" />
            </svg>
          </span>
          <span className="mk-log-top mt-1 flex h-60 flex-col justify-end overflow-hidden px-4 sm:px-5">
            <span className={`flex shrink-0 flex-col pt-2 pb-4 ${answered}`}>
              {call.turns.map((_, t) => (
                <Line key={`${which}.${t}`} call={call} turn={t} count={said(call, beat, t)} live={t === beat.turn && !over} gone={beat.turn - t > 2} />
              ))}
            </span>
            <span className="grow" />
          </span>
          <span className={`flex items-center gap-3 border-t border-line px-4 py-3.5 max-[21.25rem]:gap-2 sm:px-5 ${answered}`}>
            <span
              className={`flex size-9 shrink-0 items-center max-[21.25rem]:size-8 justify-center rounded-full transition-colors duration-300 ${
                over ? "bg-action text-on-action" : "bg-brand-soft text-brand-strong dark:text-brand-bright"
              }`}
            >
              {over ? <Check className="mk-arrive size-5" strokeWidth={2.5} /> : <User className="size-[1.125rem]" />}
            </span>
            <span className="min-w-0 grow">
              <span className="block text-base leading-6 font-emphasis text-ink">{over ? "New lead saved" : "New lead"}</span>
              <span className="block min-h-5 text-sm leading-5 whitespace-nowrap text-ink-muted max-[23.5rem]:text-[13px]">
                {lead.length === 0
                  ? "Listening"
                  : lead.map((value, i) => (
                      <span key={value} className="mk-arrive inline-block whitespace-pre">
                        {i < lead.length - 1 ? `${value}, ` : value}
                      </span>
                    ))}
              </span>
            </span>
          </span>
        </div>
        <button
          type="button"
          onClick={() => setPaused((was) => !was)}
          aria-label={paused ? "Play the example call" : "Pause the example call"}
          className="absolute top-4 right-3 flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-app hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong motion-reduce:hidden sm:top-5 sm:right-4"
        >
          {paused ? <Play className="size-4 fill-current" aria-hidden /> : <Pause className="size-4 fill-current" aria-hidden />}
        </button>
        <div role="group" aria-label="Example calls" className="relative mt-3 flex flex-wrap justify-center gap-1 max-[23.5rem]:gap-0.5 sm:gap-1.5">
          {CALLS.map(({ trade }, i) => (
            <button
              key={trade}
              type="button"
              aria-pressed={i === which}
              onClick={() => {
                setPaused(false);
                show(i);
              }}
              className="group flex h-11 cursor-pointer items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
            >
              <span className="flex h-9 items-center rounded-full bg-surface/55 px-2.5 text-[13px] font-emphasis whitespace-nowrap text-ink transition-colors duration-150 group-hover:bg-surface/80 group-aria-pressed:bg-surface group-aria-pressed:shadow-[0_1px_3px_rgb(0_0_0/0.15)] max-[23.5rem]:px-2 sm:px-3 sm:text-sm">
                {trade}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
