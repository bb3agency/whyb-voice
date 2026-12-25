"use client";

import { Check, Pause, Play, User } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useMotion } from "@/components/marketing/motion";

import { CALL_TURNS, SAMPLE_BUSINESS, type CallTurn } from "./callCards";
import { BAR_MS, beatAt, callClock, layOut, wordsOf, type Beat } from "./callTimeline";

/**
 * The hero's picture: a phone call happening, in one white card on our light. It rings, the agent
 * answers in Telugu, each word is written as it is said, and what the caller tells it goes on the
 * lead under the call. Then it plays again.
 *
 * One clock runs all of it: the sound strip is a single `transform` animation as long as the call,
 * and the words, the timer and the lead read that animation's own time. Pausing it pauses the
 * call; there is nothing else to keep in step. The spoken lines are the founder's
 * (`demoCall.json`).
 *
 * The server paints the call with its greeting said, and the clock starts from there, so nothing
 * already on screen is taken away when the script arrives, and without it the picture still
 * reads. A reduced-motion reader gets the finished call, still.
 *
 * It moves for longer than five seconds beside the words, so it carries a pause button (WCAG
 * 2.2.2). The button is beside the picture in the markup, not inside it: everything inside
 * `role="img"` is hidden from assistive technology.
 */
const CALL = layOut(CALL_TURNS);
const { beats: BEATS, sounds: SOUNDS } = CALL;
const LINES = CALL_TURNS.map((turn) => wordsOf(turn.te));
/** The greeting said, the caller about to speak. */
const FIRST = BEATS.findIndex((beat) => beat.phase === "live" && beat.turn === 1) - 1;
const FINISHED = BEATS.findIndex((beat) => beat.phase === "ended");

const STEP = 6;
const TALL = 40;
/** A silent line before the ring, wider than the card, so the strip is never seen to begin. */
const LEAD_IN = 456;
const TRAVEL = (CALL.hungUp / BAR_MS) * STEP;
const slid = (at: number) => `translateX(${-(Math.min(at, CALL.hungUp) / BAR_MS) * STEP}px)`;

/** The strip as three paths, not two hundred elements: silence, the agent, the caller. */
function bars(of: CallTurn["who"] | null): string {
  let d = "";
  if (of === null) for (let x = 3; x < LEAD_IN; x += STEP) d += `M${x} 20v.01`;
  SOUNDS.forEach(({ who, level }, i) => {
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
const STRIP = { quiet: bars(null), agent: bars("Agent"), caller: bars("Caller") };

function said(beat: Beat, turn: number): number {
  if (beat.phase === "ringing" || turn > beat.turn) return 0;
  return turn < beat.turn ? LINES[turn]!.length : beat.words;
}

function Line({ turn, count, live, gone }: { turn: number; count: number; live: boolean; gone: boolean }) {
  const { who, heard = [] } = CALL_TURNS[turn]!;
  const words = LINES[turn]!;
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
      lang="te"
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

  useEffect(() => {
    const start = reduced ? FINISHED : FIRST;
    setNow(start);
    const el = strip.current;
    if (!el || typeof el.animate !== "function") return;
    const run = el.animate(
      [
        { transform: slid(0), offset: 0 },
        { transform: slid(CALL.hungUp), offset: CALL.hungUp / CALL.total },
        { transform: slid(CALL.hungUp), offset: 1 },
      ],
      { duration: CALL.total, fill: "both" },
    );
    run.pause();
    run.currentTime = BEATS[start]!.at;
    clock.current = run;
    return () => {
      run.cancel();
      clock.current = null;
    };
  }, [reduced]);

  useEffect(() => {
    const run = clock.current;
    if (!run || reduced || paused || !seen) return;
    let timer = 0;
    const tick = () => {
      let at = Number(run.currentTime ?? 0);
      if (at >= CALL.total - 1) {
        at = 0;
        run.currentTime = 0;
        run.play();
      }
      const i = beatAt(BEATS, at);
      setNow(i);
      timer = window.setTimeout(tick, Math.max(16, (BEATS[i + 1]?.at ?? CALL.total) - at));
    };
    run.play();
    tick();
    return () => {
      window.clearTimeout(timer);
      run.pause();
    };
  }, [reduced, paused, seen]);

  const beat = BEATS[now]!;
  const ringing = beat.phase === "ringing";
  const over = beat.phase === "ended" || beat.phase === "clearing";
  const speaking = beat.words > 0 || beat.turn > 0;
  const status = over ? "Call ended" : !speaking ? "Connected" : CALL_TURNS[beat.turn]!.who === "Agent" ? "Agent speaking" : "Caller speaking";
  const lead = CALL_TURNS.flatMap(({ heard = [] }, t) => heard.filter(({ to }) => said(beat, t) > to).map(({ value }) => value));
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
      <picture>
        <source media="(max-width: 639px)" srcSet="/brand/home/voice-small.webp" width={400} height={400} />
        <img
          src="/brand/home/voice.webp"
          alt=""
          width={720}
          height={720}
          className="mk-drift absolute top-1/2 left-1/2 -mt-[max(75vw,23rem)] -ml-[max(75vw,23rem)] size-[max(150vw,46rem)] max-w-none lg:-mt-[31rem] lg:-ml-[31rem] lg:size-[62rem]"
        />
      </picture>
      <div className="relative mx-auto w-full max-w-[25rem]">
        <div
          role="img"
          aria-label="Example: a caller asks a coaching centre in Telugu about its EAMCET batch and fees. The AI agent answers, offers a demo class and notes it for Saturday at 10 AM, and a new lead is saved."
          className="@container relative flex flex-col overflow-hidden rounded-3xl bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.06),0_24px_48px_-20px_rgb(0_0_0/0.28)]"
        >
          <span className="flex items-center gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
            <span className="mk-caller relative size-11 shrink-0" data-ringing={ringing ? "yes" : "no"}>
              {ringing ? <span className="mk-ping absolute inset-1 rounded-full bg-brand/40" /> : null}
              <span className="absolute inset-0 overflow-hidden rounded-[34%] rounded-br-none">
                <img src="/brand/home/voice-small.webp" alt="" width={400} height={400} className="mk-drift size-full scale-150" />
              </span>
            </span>
            <span className={`min-w-0 grow ${corner}`}>
              <span className="block text-base leading-6 font-emphasis text-ink">{SAMPLE_BUSINESS}</span>
              <span key={status} className="mk-arrive flex items-center gap-1.5 text-sm leading-5 text-ink-muted">
                <span className={`size-2 rounded-full ${over ? "bg-ink-faint" : "bg-brand"}`} />
                {status}
              </span>
            </span>
            <span className={`mr-12 text-sm text-ink-muted tabular-nums max-[21.25rem]:hidden ${corner}`}>{callClock(CALL, beat.at)}</span>
          </span>
          {ringing ? (
            <span className="mk-arrive absolute inset-x-0 top-[15.75rem] flex flex-col items-center gap-1 text-center">
              <span className="text-xl leading-7 font-emphasis text-ink">{SAMPLE_BUSINESS}</span>
              <span className="text-base text-ink-muted">Incoming call</span>
            </span>
          ) : null}
          <span className={`mk-now-edge ${answered} relative mx-4 mt-4 block h-10 overflow-hidden sm:mx-5`}>
            <svg
              ref={strip}
              width={LEAD_IN + TRAVEL}
              height={TALL}
              className="absolute top-0 left-full max-w-none fill-none"
              style={{ marginLeft: -LEAD_IN, transform: slid(BEATS[FIRST]!.at) }}
              strokeWidth={3}
              strokeLinecap="round"
            >
              <path d={STRIP.quiet} className="stroke-line" />
              <path d={STRIP.agent} className="stroke-brand" />
              <path d={STRIP.caller} className="stroke-ink-faint" />
            </svg>
          </span>
          <span className="mk-log-top mt-1 flex h-60 flex-col justify-end overflow-hidden px-4 sm:px-5">
            <span className={`flex shrink-0 flex-col pt-2 pb-4 ${answered}`}>
              {CALL_TURNS.map((_, t) => (
                <Line key={t} turn={t} count={said(beat, t)} live={t === beat.turn && !over} gone={beat.turn - t > 2} />
              ))}
            </span>
            <span className="grow" />
          </span>
          <span className={`flex items-center gap-3 border-t border-line px-4 py-3.5 max-[21.25rem]:gap-2 sm:px-5 ${answered}`}>
            <span
              className={`flex size-9 shrink-0 items-center max-[21.25rem]:size-8 justify-center rounded-full transition-colors duration-300 ${
                over ? "bg-action text-on-action" : "bg-brand-soft text-brand-strong"
              }`}
            >
              {over ? <Check className="mk-arrive size-5" strokeWidth={2.5} /> : <User className="size-[1.125rem]" />}
            </span>
            <span className="min-w-0 grow">
              <span className="block text-base leading-6 font-emphasis text-ink">{over ? "New lead saved" : "New lead"}</span>
              <span className="block min-h-5 text-sm leading-5 whitespace-nowrap text-ink-muted max-[21.25rem]:text-[13px]">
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
      </div>
    </div>
  );
}
