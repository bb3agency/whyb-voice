"use client";

import { useState } from "react";
import { Smartphone } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import {
  usePausePhoneDevice,
  usePushStatus,
  useRemovePhoneDevice,
  useTestPhoneDevice,
  useTurnOnPhoneAlerts,
  type PauseFor,
  type PushDevice,
  type PushStatus,
} from "@/lib/api/pushAlerts";
import { useClientSession } from "@/lib/api/session";
import { leadWords, useAccountCapabilities } from "@/lib/businessCapabilities";
import {
  askNotificationPermission,
  notificationPermission,
  phoneAlertSupport,
} from "@/lib/desktopAlerts";
import { thisDeviceId } from "@/lib/phoneDevice";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED } from "../../campaigns/FoldSection";
import { DeviceRow } from "./DeviceRow";

/**
 * PHONE ALERTS (D-1054): the same urgent alerts as the Computer column, on a phone, even with
 * WHYB Voice closed. Which alerts is the Phone column of the table above; this section turns a
 * device on, pauses it and sends it a test. On iPhone the app must be on the Home Screen first,
 * and the screen says so rather than "not supported".
 */
export function PhoneAlerts() {
  const session = useClientSession();
  const status = usePushStatus(session);
  const devices = status.data?.devices ?? [];
  return (
    <FoldSection
      id="on-your-phone"
      title="On your phone"
      tone="script"
      icon={Smartphone}
      value={
        <RowValue chip={devices.some((device) => pausedWords(device) !== null) ? "Paused" : null}>
          {!status.data
            ? status.isError
              ? NOT_LOADED
              : null
            : devices.length > 0
              ? devices.map((device) => device.label ?? "Unnamed").join(", ")
              : status.data.available
                ? "Off"
                : "Not yet"}
        </RowValue>
      }
      done={devices.length > 0}
      hint="Alerts even when WHYB Voice is closed."
    >
      {status.error != null ? (
        <ProblemNotice error={status.error} what="Phone alerts did not load." onRetry={() => void status.refetch()} />
      ) : !status.data ? (
        <Skeleton rows={1} label="Loading your phone alerts" />
      ) : (
        <PhoneAlertRows status={status.data} />
      )}
    </FoldSection>
  );
}

function PhoneAlertRows({ status }: { status: PushStatus }) {
  const session = useClientSession();
  const top = leadWords(useAccountCapabilities()).hotLeads;
  const kinds = `${top.charAt(0).toUpperCase()}${top.slice(1)}, failed calls, low credit.`;
  // Read once per render from the browser; none of these change without a reload or a tap.
  const support = phoneAlertSupport();
  const permission = notificationPermission();
  const mineId = thisDeviceId(session.orgSlug);
  const mine = status.devices.find((d) => d.id === mineId) ?? null;
  const others = status.devices.filter((d) => d.id !== mine?.id);

  let hint: string = kinds;
  let showTurnOn = false;
  if (!status.available) hint = "Not switched on yet. Nothing for you to do.";
  else if (support === "needs-install")
    hint = "iPhone: tap Share, Add to Home Screen, then open it there.";
  else if (support === "unsupported") hint = "Not in this browser. Use Chrome on your phone.";
  else if (permission === "denied") hint = "Blocked. Allow notifications in your browser settings.";
  else showTurnOn = mine === null;

  return (
    <div className="divide-y divide-line">
      {mine ? (
        <ThisDevice device={mine} hint={kinds} />
      ) : (
        <DeviceRow label="This device" hint={hint} state={showTurnOn || (status.available && permission === "denied") ? "Off" : "Not yet"}>
          {showTurnOn && status.public_key ? <TurnOn publicKey={status.public_key} /> : null}
        </DeviceRow>
      )}
      {others.map((device) => (
        <OtherDevice key={device.id} device={device} />
      ))}
    </div>
  );
}

function TurnOn({ publicKey }: { publicKey: string }) {
  const session = useClientSession();
  const turnOn = useTurnOnPhoneAlerts(session);
  const feedback = useActionFeedback(turnOn, {
    errorTitle: "Could not switch on phone alerts",
    successToast: (result) =>
      result.state === "on"
        ? "Phone alerts are on for this device"
        : result.state === "denied"
          ? "Blocked. Allow notifications in your browser settings."
          : "Nothing changed. Tap again and choose Allow.",
  });
  return (
    <ActionButton
      variant="secondary-sm"
      status={feedback.status}
      successLabel="On"
      retryable={feedback.retryable}
      // The permission prompt starts inside the tap itself (Safari's rule); the rest follows.
      onClick={() => feedback.run({ permission: askNotificationPermission(), publicKey })}
    >
      Switch on phone alerts
    </ActionButton>
  );
}

function pausedWords(device: PushDevice): string | null {
  if (!device.paused_until) return null;
  return new Date(device.paused_until).getTime() > Date.now() ? `Paused until ${formatIST(device.paused_until)}` : null;
}

function ThisDevice({ device, hint }: { device: PushDevice; hint: string }) {
  const session = useClientSession();
  const pause = usePausePhoneDevice(session);
  const pauseFeedback = useActionFeedback(pause, { errorTitle: "Could not change the pause" });
  const test = useTestPhoneDevice(session);
  const testFeedback = useActionFeedback(test, { errorTitle: "Could not send a test" });
  // A second press within a minute sends nothing, so it wears no tick.
  const held = test.data !== undefined && !test.data.queued;
  const remove = useRemovePhoneDevice(session);
  const removeFeedback = useActionFeedback(remove, {
    errorTitle: "Could not switch off phone alerts",
    successToast: "Phone alerts are off for this device",
  });
  const [chosen, setChosen] = useState<PauseFor | null>(null);
  const paused = pausedWords(device);
  const pauseStatus = (which: PauseFor) => (chosen === which ? pauseFeedback.status : "idle");
  const runPause = (which: PauseFor) => {
    setChosen(which);
    pauseFeedback.run({ deviceId: device.id, pause: which });
  };

  return (
    <DeviceRow
      label={`This device · ${device.label ?? "Unnamed"}`}
      hint={paused ?? hint}
      state={paused ? "Paused" : "On"}
    >
        {paused ? (
          <ActionButton variant="secondary-sm" status={pauseStatus("off")} successLabel="Resumed" onClick={() => runPause("off")}>
            Resume
          </ActionButton>
        ) : (
          <>
            <ActionButton variant="secondary-sm" status={pauseStatus("hour")} successLabel="Paused" onClick={() => runPause("hour")}>
              Pause 1 hour
            </ActionButton>
            <ActionButton variant="secondary-sm" status={pauseStatus("today")} successLabel="Paused" onClick={() => runPause("today")}>
              Pause for today
            </ActionButton>
          </>
        )}
        <ActionButton variant="secondary-sm" status={held ? "idle" : testFeedback.status} successLabel="Sent" onClick={() => testFeedback.run(device.id)}>
          Send a test
        </ActionButton>
        {held ? (
          <span role="status" className="text-meta text-ink-muted">
            Sent a moment ago. Try again in a minute.
          </span>
        ) : null}
        <ActionButton variant="text" status={removeFeedback.status} successLabel="Off" onClick={() => removeFeedback.run(device.id)}>
          Switch off
        </ActionButton>
    </DeviceRow>
  );
}

function OtherDevice({ device }: { device: PushDevice }) {
  const session = useClientSession();
  const remove = useRemovePhoneDevice(session);
  const feedback = useActionFeedback(remove, { errorTitle: "Could not remove the device", successToast: `${device.label ?? "The device"} removed` });
  const paused = pausedWords(device);
  return (
    <DeviceRow
      label={device.label ?? "Another device"}
      hint={paused ?? `Added ${formatIST(device.created_at)}`}
      state={paused ? "Paused" : "On"}
    >
      <ActionButton variant="text" status={feedback.status} successLabel="Removed" onClick={() => feedback.run(device.id)}>
        Remove
      </ActionButton>
    </DeviceRow>
  );
}
