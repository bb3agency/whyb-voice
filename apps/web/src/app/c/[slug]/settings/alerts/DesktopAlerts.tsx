"use client";

import { TEXT_ACTION } from "@/components/console/section";
import { leadWords, useAccountCapabilities } from "@/lib/businessCapabilities";
import { turnOffDesktopAlerts, turnOnDesktopAlerts, useDesktopAlertState } from "@/lib/desktopAlerts";
import { useClientSession } from "@/lib/api/session";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { DeviceRow } from "./DeviceRow";
import { LINK, type DeviceLinkProps } from "./deviceLink";

/**
 * DESKTOP ALERTS on this computer (`lib/desktopAlerts.ts`): the bell's urgent items as browser
 * notifications while the console is open. The browser's permission is asked from the
 * button and nowhere else; a denied permission is said plainly and never re-asked.
 */

/** Turns them on where that takes one press; else opens what there is to know or change. A phone is no
 *  computer: it is said there only while they are on. */
export function DesktopAlertsLink({ open, onPress }: DeviceLinkProps) {
  const session = useClientSession();
  const state = useDesktopAlertState(session.orgSlug);
  const onPhone = useMediaQuery("(pointer: coarse)");
  if (onPhone && state !== "on") return null;
  if (state === "off") {
    return (
      <button type="button" className={LINK} onClick={() => void turnOnDesktopAlerts(session.orgSlug)}>
        Turn on for this computer
      </button>
    );
  }
  return (
    <button type="button" className={LINK} aria-expanded={open} onClick={onPress}>
      {state === "on" ? "On for this computer" : "Turn on for this computer"}
    </button>
  );
}

export function DesktopAlerts() {
  const session = useClientSession();
  const state = useDesktopAlertState(session.orgSlug);
  const top = leadWords(useAccountCapabilities()).hotLeads;
  return (
    <DeviceRow
      label="On this computer, while this page is open"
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
        <button type="button" className={`${TEXT_ACTION} mx-0`} onClick={() => void turnOnDesktopAlerts(session.orgSlug)}>
          Switch on desktop alerts
        </button>
      ) : state === "on" ? (
        <button type="button" className={`${TEXT_ACTION} mx-0`} onClick={() => turnOffDesktopAlerts(session.orgSlug)}>
          Switch off
        </button>
      ) : null}
    </DeviceRow>
  );
}
