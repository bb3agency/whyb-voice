import { CALL_TURNS, type CallTurn } from "./callCards";
import { HeroWave } from "./heroWave";
import { StatusPill } from "./kit";
import { MockStage } from "./stage";

/**
 * The hero's picture: one exchange of a Telugu call on our light. The call's own row is above it
 * and the lead it leaves is below, all on the same two edges, so it reads as one call.
 *
 * The light (`public/brand/home/light.webp`) turns slowly. It is a square wider than the tile's
 * diagonal, so no corner shows as it turns. The spoken lines are the founder's (`demoCall.json`).
 * The caller's question is painted at once; the answer and the lead follow (`mk-sim-step`), once.
 * Every end frame is the resting state, so a reduced-motion reader gets the finished picture.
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
        <span lang="te" className="text-base leading-normal text-balance text-ink">
          {turn.te}
        </span>
        <span className="text-sm leading-snug text-pretty text-ink-muted">{turn.en}</span>
      </span>
    </span>
  );
}

/** What the console shows of the call: its row while it runs, and the lead after. */
const ROW = "flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3";

export function HeroCall() {
  return (
    <MockStage
      label="Example: a caller asks a coaching centre about a batch and its fees in Telugu. The AI agent answers in Telugu and offers a demo class, and a new lead is saved."
      className="relative flex w-full flex-col justify-center overflow-hidden rounded-2xl p-4 sm:px-8 sm:py-12"
    >
      <img
        src="/brand/home/light.webp"
        alt=""
        width={560}
        height={560}
        className="mk-drift absolute top-1/2 left-1/2 -mt-[max(75vw,20rem)] -ml-[max(75vw,20rem)] size-[max(150vw,40rem)] max-w-none lg:-mt-[31rem] lg:-ml-[31rem] lg:size-[62rem]"
      />
      <span className="relative mx-auto flex w-full max-w-[25rem] flex-col gap-2.5">
        <span className={ROW}>
          <span className="min-w-0 flex-1">
            <span className="block text-base leading-6 font-emphasis text-ink">Front desk</span>
            <span className="block text-sm leading-5 text-ink-muted">On the line</span>
          </span>
          <HeroWave className="h-9 w-auto shrink-0 fill-brand" />
        </span>
        <Said turn={CALL_TURNS[1]!} />
        <Said turn={CALL_TURNS[2]!} className="mk-sim-step mk-d3" />
        <span className={`${ROW} mk-sim-step mk-d5`}>
          <span className="min-w-0 flex-1">
            <span className="block text-base leading-6 font-emphasis text-ink">New lead saved</span>
            <span className="block text-sm leading-5 text-ink-muted">EAMCET long-term batch</span>
          </span>
          <StatusPill status="new" />
        </span>
      </span>
    </MockStage>
  );
}
