"use client";

import { useMemo } from "react";

/** One phrase of speech, in percent of the line's height: louder in the middle, quieter at its ends. */
const PHRASE = [18, 30, 44, 34, 56, 78, 50, 66, 92, 62, 40, 74, 100, 68, 50, 84, 56, 34, 60, 44, 26, 48, 32, 20] as const;

/**
 * THE VOICE LINE, the one thing that moves in the first run. It moves only while `live` is true, and
 * a caller passes true only for a sound being played, a reply being written or a call being talked on.
 * `flat` is a line with nobody on it yet. Each bar keeps its own time, so they never move in step.
 *
 * Decoration beside words that say the same, so it is hidden from assistive technology; under reduced
 * motion the bars stand still and the words carry it.
 */
export function VoiceBars({
  live = false,
  flat = false,
  bars = 48,
  className = "h-8",
}: {
  live?: boolean;
  flat?: boolean;
  /** More than the space holds is cut evenly at both ends. */
  bars?: number;
  className?: string;
}) {
  const levels = useMemo(() => Array.from({ length: bars }, (_, index) => PHRASE[index % PHRASE.length]), [bars]);
  return (
    <span aria-hidden className={`flex min-w-0 items-center justify-center gap-[3px] overflow-hidden ${className}`}>
      {levels.map((level, index) => (
        <span
          key={index}
          className={`block w-[3px] shrink-0 rounded-full transition-colors duration-(--duration-slow) ${
            live ? "stage-level bg-brand" : flat ? "bg-ink/20" : "bg-brand/45"
          }`}
          style={
            live
              ? {
                  height: `${level}%`,
                  animationDuration: `${460 + ((index * 83) % 300)}ms`,
                  animationDelay: `-${(index * 137) % 700}ms`,
                }
              : { height: flat ? "3px" : `${level}%` }
          }
        />
      ))}
    </span>
  );
}
