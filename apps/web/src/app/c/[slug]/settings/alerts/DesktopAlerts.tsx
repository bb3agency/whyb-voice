"use client";

import { SECONDARY_BUTTON, ToggleSwitch } from "@/components/ui";
import { useClientSession } from "@/lib/api/session";
import { turnOffDesktopAlerts, turnOnDesktopAlerts, useDesktopAlertState } from "@/lib/desktopAlerts";
import { useMediaQuery } from "@/lib/useMediaQuery";

/**
 * DESKTOP ALERTS on this computer (`lib/desktopAlerts.ts`): the bell's urgent items as browser
 * notifications while the console is open. The browser's permission is asked from the button and
 * nowhere else; a denied permission is said plainly and never asked again.
 */

const WORD = { on: "On", off: "Off", denied: "Blocked", unsupported: "Not available" } as const;

/** A phone is no computer: there the card says nothing of one, except while it is on. */
function useHere() {
  const session = useClientSession();
  const state = useDesktopAlertState(session.orgSlug);
  const onPhone = useMediaQuery("(pointer: coarse)");
  return { slug: session.orgSlug, state, away: onPhone && state !== "on" };
}

export function useComputerWord(): (typeof WORD)[keyof typeof WORD] | null {
  const { state, away } = useHere();
  return away ? null : WORD[state];
}

export function ComputerPart() {
  const { slug, state, away } = useHere();
  if (away) return null;
  return (
    <div className="mt-auto space-y-3 pt-4">
      {state === "on" ? (
        <ToggleSwitch label="On for this computer" hint="While this page is open." checked onChange={() => turnOffDesktopAlerts(slug)} />
      ) : (
        <p className="text-meta text-ink-muted">
          {state === "denied"
            ? "Blocked by your browser. Allow it in site settings."
            : state === "unsupported"
              ? "This browser cannot show them."
              : "While this page is open."}
        </p>
      )}
      {state === "off" ? (
        <button type="button" className={`${SECONDARY_BUTTON} max-sm:w-full`} onClick={() => void turnOnDesktopAlerts(slug)}>
          Turn on for this computer
        </button>
      ) : null}
    </div>
  );
}
