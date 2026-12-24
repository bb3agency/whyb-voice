/**
 * The wave of our logo, at the size of the hero. Heights are a fixed literal so the server and
 * the browser draw the same bars. Bars breathe with `mk-eq`; at rest each stands at its full
 * drawn height, which is what reduced motion shows. Ornament: hidden from assistive technology.
 */
const BARS = [34, 62, 46, 92, 120, 78, 104, 58, 82, 40, 26] as const;
const PHASE = ["mk-eq", "mk-eq mk-eq--b", "mk-eq mk-eq--c", "mk-eq mk-eq--d"] as const;
const BAR = 8;
const STEP = 17;
const HEIGHT = 120;

export function HeroWave({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${BARS.length * STEP - (STEP - BAR)} ${HEIGHT}`}
      className={`fill-white ${className}`}
    >
      {BARS.map((height, i) => (
        <rect
          // The list is a fixed literal that never reorders.
          key={i}
          x={i * STEP}
          y={(HEIGHT - height) / 2}
          width={BAR}
          height={height}
          rx={BAR / 2}
          className={`mk-wave-bar ${PHASE[i % PHASE.length]}`}
        />
      ))}
    </svg>
  );
}
