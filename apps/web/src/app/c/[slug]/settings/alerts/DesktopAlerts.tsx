"use client";

import { Monitor } from "lucide-react";

import { TEXT_ACTION } from "@/components/console/section";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { useClientSession } from "@/lib/api/session";
import { leadWords, useAccountCapabilities } from "@/lib/businessCapabilities";
import { turnOffDesktopAlerts, turnOnDesktopAlerts, useDesktopAlertState } from "@/lib/desktopAlerts";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection } from "../../campaigns/FoldSection";
import { DeviceRow } from "./DeviceRow";

/**
 * DESKTOP ALERTS on this computer (`lib/desktopAlerts.ts`): the bell's urgent items as browser
 * notifications while the console is open. The browser's permission is asked from the
 * button and nowhere else; a denied permission is said plainly and never re-asked.
 */
export function DesktopAlerts() {
  const session = useClientSession();
  const state = useDesktopAlertState(session.orgSlug);
  const top = leadWords(useAccountCapabilities()).hotLeads;

  return (
    <FoldSection
      id="on-this-computer"
      title="On this computer"
      tone="materials"
      icon={Monitor}
      value={<RowValue>{state === "on" ? "On" : state === "off" ? "Off" : "Not available"}</RowValue>}
      done={state === "on"}
      hint="Pop-ups while this page is open."
    >
      <DeviceRow
        label="Desktop alerts"
        hint={
          state === "denied"
            ? "Blocked by your browser. Allow it in site settings."
            : state === "unsupported"
              ? "This browser cannot show them."
              : `${top.charAt(0).toUpperCase()}${top.slice(1)}, failed calls, low credit.`
        }
        state={state === "on" ? "On" : state === "off" ? "Off" : "Not available"}
      >
        {state === "off" ? (
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => void turnOnDesktopAlerts(session.orgSlug)}>
            Switch on desktop alerts
          </button>
        ) : state === "on" ? (
          <button type="button" className={`${TEXT_ACTION} mx-0`} onClick={() => turnOffDesktopAlerts(session.orgSlug)}>
            Switch off
          </button>
        ) : null}
      </DeviceRow>
    </FoldSection>
  );
}
