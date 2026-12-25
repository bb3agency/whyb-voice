import { Check } from "lucide-react";

import { CALL_TURNS, SAMPLE_BUSINESS, type CallTurn } from "./callCards";
import { MockStage } from "./stage";

/**
 * The hero's picture: one call, in one white card on our light. Who is being rung, the sound of
 * the call as it plays, one question and its answer in Telugu, and the lead it leaves.
 *
 * The light is our own drawing (`public/brand/home/voice.webp`), turning slowly. It is a square
 * wider than the tile's diagonal, so no corner shows as it turns. The spoken lines are the
 * founder's (`demoCall.json`). The caller's question is painted at once; the answer and the lead
 * follow (`mk-sim-step`), once. Every end frame is the resting state, so a reduced-motion reader
 * gets the finished picture.
 */
function Said({ turn, className = "" }: { turn: CallTurn; className?: string }) {
  const agent = turn.who === "Agent";
  return (
    <span
      className={`flex max-w-[88%] flex-col gap-0.5 rounded-2xl px-3.5 py-2.5 ${
        agent ? "self-end rounded-br-sm bg-brand-soft" : "self-start rounded-bl-sm bg-app"
      } ${className}`}
    >
      <span lang="te" className="text-base leading-normal text-balance text-ink">
        {turn.te}
      </span>
      <span className="text-sm leading-snug text-pretty text-ink-muted">{turn.en}</span>
    </span>
  );
}

/** Fixed heights in a fixed order, so the server and the browser draw the same. */
const SOUND = [
  22, 38, 60, 34, 72, 48, 90, 56, 30, 66, 100, 74, 42, 58, 84, 50, 26, 44, 70, 92, 62, 36, 54, 80, 46, 28, 64, 88, 52, 40, 76, 58, 32, 48,
  68, 38, 24, 42, 30, 20,
] as const;
const PHASE = ["mk-eq", "mk-eq mk-eq--b", "mk-eq mk-eq--c", "mk-eq mk-eq--d"] as const;

function Sound({ className }: { className: string }) {
  return (
    <svg viewBox={`0 0 ${SOUND.length * 8 - 4} 36`} className={`block h-auto w-full ${className}`}>
      {SOUND.map((level, i) => {
        const height = level * 0.36;
        return <rect key={i} x={i * 8} y={(36 - height) / 2} width={4} height={height} rx={2} className={`mk-wave-bar ${PHASE[(i * 7) % PHASE.length]}`} />;
      })}
    </svg>
  );
}

export function HeroCall() {
  return (
    <MockStage
      label="Example: a caller asks a coaching centre about a batch and its fees in Telugu. The AI agent answers in Telugu and offers a demo class, and a new lead is saved."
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
      <span className="relative mx-auto flex w-full max-w-[25rem] flex-col overflow-hidden rounded-3xl bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.06),0_24px_48px_-20px_rgb(0_0_0/0.28)]">
        <span className="flex flex-wrap items-center gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
          <span className="size-11 shrink-0 overflow-hidden rounded-[34%] rounded-br-none">
            <img src="/brand/home/voice-small.webp" alt="" width={400} height={400} className="size-full" />
          </span>
          <span className="min-w-0 grow">
            <span className="block text-base leading-6 font-emphasis text-ink">{SAMPLE_BUSINESS}</span>
            <span className="flex items-center gap-1.5 text-sm leading-5 text-ink-muted">
              <span className="size-2 rounded-full bg-brand" />
              On the line
            </span>
          </span>
          <span className="text-sm text-ink-muted tabular-nums max-[21.25rem]:hidden">0:14</span>
        </span>
        <span className="relative mx-4 mt-4 block sm:mx-5">
          <Sound className="fill-brand/25" />
          <span className="mk-play absolute inset-0">
            <Sound className="fill-brand" />
          </span>
        </span>
        <span className="flex flex-col gap-2 px-4 py-4 sm:px-5">
          <Said turn={CALL_TURNS[1]!} />
          <Said turn={CALL_TURNS[2]!} className="mk-sim-step mk-d3" />
        </span>
        <span className="mk-sim-step mk-d5 flex flex-wrap items-center gap-3 border-t border-line px-4 py-3.5 sm:px-5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-strong">
            <Check className="size-4" strokeWidth={2.5} />
          </span>
          <span className="min-w-0 grow text-base leading-6 font-emphasis text-ink">New lead saved</span>
          <span className="text-sm text-ink-muted max-[21.25rem]:hidden">EAMCET batch</span>
        </span>
      </span>
    </MockStage>
  );
}
