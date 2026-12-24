import { CALL_TURNS, SAMPLE_BUSINESS, type CallTurn } from "./callCards";
import { MaskedPhone, Waveform } from "./kit";
import { MockStage } from "./stage";

/**
 * The phone hero's picture: a caller asks in Telugu, the agent answers, a lead is saved.
 *
 * Drawn for a phone rather than scaled down from `HeroProduct`: a table at 328px is
 * unreadable, and the call card there spends its first screen on labels. This one opens on
 * the caller's question. One deep green field, edge to edge, because it is the one thing on
 * the first screen that has to be seen.
 *
 * The spoken lines are the founder's (`demoCall.json`): the caller's question, the agent's
 * answer and the caller's reply. The lead's rows say only what that caller said.
 *
 * The caller's question is painted at once; the answer, the reply and the lead follow
 * (`mk-sim-step`), once. Every end frame is the resting state, so a reduced-motion reader
 * gets the finished picture.
 */

const SHOWN: readonly { turn: CallTurn; step: string }[] = [
  { turn: CALL_TURNS[1]!, step: "" },
  { turn: CALL_TURNS[2]!, step: "mk-sim-step mk-d2" },
  { turn: CALL_TURNS[3]!, step: "mk-sim-step mk-d3" },
];

const LEAD = [
  ["Name", "Kavya"],
  ["Wants", "EAMCET long-term batch"],
  ["Demo class", "Saturday morning"],
] as const;

function Bubble({ turn, step }: { turn: CallTurn; step: string }) {
  const agent = turn.who === "Agent";
  return (
    <span className={`flex ${agent ? "justify-end" : "justify-start"} ${step}`}>
      <span
        className={`flex max-w-[88%] flex-col gap-1 rounded-2xl px-4 py-3 ${
          agent ? "rounded-br-sm bg-surface" : "rounded-bl-sm bg-white/12"
        }`}
      >
        <span
          className={`text-sm font-semibold ${agent ? "text-brand-strong dark:text-brand-bright" : "text-white"}`}
        >
          {agent ? "Your AI agent" : "Caller"}
        </span>
        <span lang="te" className={`text-[1.0625rem] leading-normal ${agent ? "text-ink" : "text-white"}`}>
          {turn.te}
        </span>
        <span className={`text-sm leading-snug ${agent ? "text-ink-muted" : "text-white/85"}`}>
          {turn.en}
        </span>
      </span>
    </span>
  );
}

export function HeroCall({ className = "" }: { className?: string }) {
  return (
    <div className={`bg-brand-deep px-5 pt-5 pb-8 ${className}`}>
      <MockStage label="Example: a caller asks a coaching centre about a batch in Telugu. The AI agent answers in Telugu, and the caller is saved as a lead with their name, the course and a Saturday demo class.">
        <span className="flex items-center justify-between gap-4">
          <span className="flex min-w-0 flex-col">
            <span className="text-base font-semibold text-white">{SAMPLE_BUSINESS}</span>
            <span className="text-sm text-white/85">Example of an incoming call</span>
          </span>
          <Waveform live size="sm" tone="inverse" bars={14} />
        </span>

        <span className="mt-4 flex flex-col gap-2.5">
          {SHOWN.map(({ turn, step }) => (
            <Bubble key={turn.en} turn={turn} step={step} />
          ))}
        </span>

        <span className="mk-sim-step mk-d4 mt-5 flex flex-col gap-3 rounded-2xl bg-surface p-4">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-lg font-semibold text-ink">New lead saved</span>
            <MaskedPhone />
          </span>
          <span className="flex flex-col gap-2">
            {LEAD.map(([label, value]) => (
              <span key={label} className="flex items-baseline justify-between gap-4 text-base">
                <span className="shrink-0 text-ink-muted">{label}</span>
                <span className="text-right font-semibold text-ink">{value}</span>
              </span>
            ))}
          </span>
        </span>
      </MockStage>
    </div>
  );
}
