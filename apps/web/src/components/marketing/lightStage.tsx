import type { CSSProperties, ReactNode } from "react";

import { LightField } from "@/components/light/lightField";
import { lightStill, type LightName } from "@/lib/light/palettes";

import { lightTray, TRAY } from "./home/frame";

/** The agent's bubble inside takes the light it stands on (`VoiceBubble`). */
const bubble = (light: LightName) => ({ "--bubble": `url(${lightStill(light)})` }) as CSSProperties;

/** The lights in the order a list of pictures wears them, so neighbours differ. */
const IN_TURN = ["sea", "evening", "festival", "garden", "sunrise", "green"] as const satisfies readonly LightName[];
export const lightInTurn = (at: number): LightName => IN_TURN[((at % IN_TURN.length) + IN_TURN.length) % IN_TURN.length]!;

/**
 * The picture that opens a page, on a light that flows, in the place and shape the home page's has.
 * One to a page; the pictures under it stand on `LightTray`.
 */
export function LightStage({ light, children }: { light: LightName; children: ReactNode }) {
  return (
    <div className="flex px-1.5 pb-1.5 sm:px-3 sm:pb-3 lg:pt-3 lg:pl-0">
      <div className="relative flex w-full items-center justify-center overflow-hidden rounded-2xl px-3 pt-9 pb-14 sm:px-8" style={bubble(light)}>
        <LightField light={light} />
        {children}
      </div>
    </div>
  );
}

/** A picture lower on a page, on a light that stands still. `part` shows a different side of it. It
 *  covers, because a tray on a phone can be tall enough for a set width to repeat with a seam. */
export function LightTray({ light, part = 0, className = "", children }: { light: LightName; part?: number; className?: string; children: ReactNode }) {
  return (
    <div className={`${TRAY} ${className}`} style={{ ...lightTray(light, part, "cover"), ...bubble(light) }}>
      {children}
    </div>
  );
}
