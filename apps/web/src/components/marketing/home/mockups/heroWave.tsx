/**
 * The voice in the phone hero's bubble: our logo's wave, at the width of the screen.
 *
 * Two turns of a call, drawn as speech is: the caller's in the lighter green, a breath, then
 * the agent's in the button's green. Heights are a fixed literal so the server and the
 * browser draw the same bars. Bars breathe with `mk-eq`; at rest each stands at its full
 * drawn height, which is what reduced motion shows. Ornament: hidden from assistive
 * technology. The two words under it are what make it a call and not a pattern.
 */

const CALLER = [10, 22, 40, 64, 34, 72, 50, 26, 44, 18, 10] as const;
const AGENT = [12, 30, 56, 84, 60, 96, 70, 38, 62, 88, 52, 74, 40, 58, 28, 14] as const;

const HEIGHT = 96;
const BAR = 5;
const STEP = 11;
const PHASE = ["mk-eq", "mk-eq mk-eq--b", "mk-eq mk-eq--c", "mk-eq mk-eq--d"] as const;

export function HeroWave({ className = "" }: { className?: string }) {
  const bars = [
    ...CALLER.map((height) => ({ height, tone: "fill-brand-bright/60" })),
    { height: BAR, tone: "fill-brand-bright/60" },
    { height: BAR, tone: "fill-action" },
    ...AGENT.map((height) => ({ height, tone: "fill-action" })),
  ];
  const width = bars.length * STEP - (STEP - BAR);
  return (
    <div aria-hidden className={className}>
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} className="block h-auto w-full max-w-md">
        {bars.map(({ height, tone }, i) => (
          <rect
            // The list is a fixed literal that never reorders.
            key={i}
            x={i * STEP}
            y={(HEIGHT - height) / 2}
            width={BAR}
            height={height}
            rx={BAR / 2}
            className={`mk-wave-bar ${tone} ${PHASE[i % PHASE.length]}`}
          />
        ))}
      </svg>
      <span className="mt-2 flex max-w-md justify-between text-base font-emphasis text-ink">
        <span>Your caller</span>
        <span>Your AI agent</span>
      </span>
    </div>
  );
}
