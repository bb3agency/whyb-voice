import { CALL_TURNS, type CallTurn } from "./callCards";
import { HeroWave } from "./heroWave";
import { StatusPill } from "./kit";
import { MockStage } from "./stage";

/**
 * The hero's picture: one Telugu call from the caller's question to the lead it leaves behind.
 *
 * Our logo's speech bubble is the agent, its light our own drawing (`public/brand/home/voice.webp`).
 * The spoken lines are the founder's (`demoCall.json`), and the lead says only what those lines
 * say. The question is painted at once and the rest follows (`mk-sim-step`), once. Every end
 * frame is the resting state, so a reduced-motion reader gets the finished picture.
 */
function Said({ turn, className = "" }: { turn: CallTurn; className?: string }) {
  const agent = turn.who === "Agent";
  return (
    <span className={`flex ${agent ? "justify-end" : "justify-start"} ${className}`}>
      <span
        className={`flex max-w-[92%] flex-col gap-0.5 rounded-2xl px-3.5 py-2 ${
          agent ? "rounded-br-sm bg-brand-soft" : "rounded-bl-sm bg-app"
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

const LEAD = [
  ["Name", "Kavya"],
  ["Wants", "EAMCET long-term batch"],
  ["Demo class", "Saturday, 10 am"],
] as const;

export function HeroCall() {
  return (
    <MockStage
      label="Example: a caller asks a coaching centre about a batch and its fees in Telugu. The AI agent answers in Telugu and offers a demo class. The caller, Kavya, picks Saturday morning, and a new lead is saved with her name, the batch and the time."
      className="w-full max-w-md"
    >
      <span className="block rounded-3xl border border-line bg-surface p-3 sm:p-4">
        <span className="flex items-center gap-3 px-1 pb-3">
          <span className="relative block size-14 shrink-0 overflow-hidden rounded-[34%] rounded-br-none">
            <img
              src="/brand/home/voice.webp"
              alt=""
              width={720}
              height={720}
              className="mk-drift absolute -inset-1/4 size-[150%] max-w-none"
            />
            <HeroWave className="absolute inset-0 m-auto w-[62%]" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-base font-emphasis text-ink">Akshara Coaching</span>
            <span className="text-sm text-ink-muted">Your agent is on the call</span>
          </span>
        </span>
        <span className="flex flex-col gap-1.5">
          <Said turn={CALL_TURNS[1]!} />
          <Said turn={CALL_TURNS[2]!} className="mk-sim-step mk-d2" />
          <Said turn={CALL_TURNS[3]!} className="mk-sim-step mk-d4" />
        </span>
      </span>
      <span className="mk-sim-step mk-d5 mt-2 block rounded-3xl border border-line bg-surface p-4 sm:px-5">
        <span className="flex items-center justify-between gap-3 text-base font-emphasis text-ink">
          New lead saved
          <StatusPill status="new" />
        </span>
        {LEAD.map(([name, value]) => (
          <span key={name} className="mt-1.5 flex justify-between gap-4 text-base leading-6">
            <span className="text-ink-muted">{name}</span>
            <span className="text-right text-ink">{value}</span>
          </span>
        ))}
      </span>
    </MockStage>
  );
}
