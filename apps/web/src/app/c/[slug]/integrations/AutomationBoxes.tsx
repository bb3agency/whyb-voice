"use client";

import { ActionButton } from "@/components/arc/feedback";
import { StatusPill } from "@/components/console/statusPill";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import type { Endpoint } from "@/lib/api/integrations";
import { useOwnWords } from "@/lib/api/ownWords";

import { AUTOMATIONS, connectedTo, type AutomationKind } from "./automations";
import { SEND_RESULTS } from "./anchors";
import { ServiceBox } from "./ProviderBox";

/**
 * Zapier, Make and Pabbly beside the accounts, each its own box (D-1222). Connect opens the drawer on
 * that service; a connected one is a row of "Results go to", so Manage leads there.
 */
export function AutomationBoxes({
  endpoints,
  disabled,
  onConnect,
}: {
  /** Undefined while they load, and after a failed read: then no box says whether it is connected. */
  endpoints: readonly Endpoint[] | undefined;
  disabled: boolean;
  onConnect: (kind: AutomationKind) => void;
}) {
  const own = useOwnWords();
  return AUTOMATIONS.map((app) => {
    const mine = connectedTo(app, endpoints);
    const paused = mine.length > 0 && mine.every((e) => e.paused_at);
    return (
      <ServiceBox
        key={app.kind}
        service={app.kind}
        name={app.name}
        about={
          <>
            <p>Sends your {own.people} and call results on to any app you use.</p>
            {app.note ? <p>{app.note}</p> : null}
          </>
        }
        state={
          mine.length === 0 ? null : paused ? (
            <StatusPill tone="warn">Paused</StatusPill>
          ) : (
            <StatusPill tone="ok">Connected</StatusPill>
          )
        }
        action={
          mine.length > 0 ? (
            <a href={`#${SEND_RESULTS}`} className={SECONDARY_BUTTON_SM} aria-label={`Manage ${app.name}`}>
              Manage
            </a>
          ) : (
            <ActionButton
              variant="secondary-sm"
              disabled={disabled}
              onClick={() => onConnect(app.kind)}
              aria-label={`Connect ${app.name}`}
            >
              Connect
            </ActionButton>
          )
        }
      />
    );
  });
}
