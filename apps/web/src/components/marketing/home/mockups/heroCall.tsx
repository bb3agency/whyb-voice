import { CALL_TURNS, type CallTurn } from "./callCards";
import { HeroWave } from "./heroWave";
import { MockStage } from "./stage";

/**
 * The hero's picture: our logo's speech bubble, alive, and one exchange of a Telugu call under
 * it that ends in a saved lead.
 *
 * The bubble's light is our own drawing (`public/brand/home/voice.webp`), turning slowly behind
 * the wave. The spoken lines are the founder's (`demoCall.json`). The caller's question is
 * painted at once; the answer and the lead follow (`mk-sim-step`), once. Every end frame is the
 * resting state, so a reduced-motion reader gets the finished picture.
 */
function Said({ turn, className = "" }: { turn: CallTurn; className?: string }) {
  const agent = turn.who === "Agent";
  return (
    <span className={`flex ${agent ? "justify-end" : "justify-start"} ${className}`}>
      <span
        className={`flex max-w-[90%] flex-col gap-0.5 rounded-2xl px-4 py-2.5 ${
          agent ? "rounded-br-sm bg-brand-soft" : "rounded-bl-sm border border-line bg-surface"
        }`}
      >
        <span lang="te" className="text-base leading-normal text-ink">
          {turn.te}
        </span>
        <span className="text-sm leading-snug text-ink-muted">{turn.en}</span>
      </span>
    </span>
  );
}

export function HeroCall() {
  return (
    <MockStage
      label="Example: a caller asks a coaching centre about a batch and its fees in Telugu. The AI agent answers in Telugu and offers a demo class, and a new lead is saved."
      className="w-full max-w-sm"
    >
      <span className="relative mx-auto block aspect-square w-[min(9rem,60vw)] overflow-hidden rounded-[34%] rounded-br-none sm:w-60">
        <picture>
          <source media="(max-width: 639px)" srcSet="/brand/home/voice-small.webp" width={400} height={400} />
          <img
            src="/brand/home/voice.webp"
            alt=""
            width={720}
            height={720}
            className="mk-drift absolute -inset-1/4 size-[150%] max-w-none"
          />
        </picture>
        <HeroWave className="absolute inset-0 m-auto w-[54%]" />
      </span>
      <span className="mt-6 flex flex-col gap-2 sm:mt-10">
        <Said turn={CALL_TURNS[1]!} />
        <Said turn={CALL_TURNS[2]!} className="mk-sim-step mk-d3" />
        <span className="mk-sim-step mk-d5 mt-1 flex justify-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface py-1.5 pr-4 pl-3 text-sm font-emphasis text-ink">
            <span className="size-2 rounded-full bg-brand" />
            New lead saved
          </span>
        </span>
      </span>
    </MockStage>
  );
}
