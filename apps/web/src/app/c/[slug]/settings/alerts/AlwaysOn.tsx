import { Lock } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { CardName } from "@/components/console/lightCards";
import { Panel } from "@/components/console/panel";
import type { AlertKindRow, AlertPreferences } from "@/lib/api/alertPreferences";

import { CHANNELS, cellOf, type Channel } from "./channels";

/** Left to right, the one everybody has first. */
const ORDER: readonly Channel[] = ["bell", "computer", "phone", "email", "whatsapp"];

/**
 * What nobody can switch off, and where each goes. A phone or a computer that is not set up gets
 * nothing, so its mark is faint and says so: a full one would promise an alert that never comes.
 */
export function AlwaysOn({
  prefs,
  label,
  devices,
}: {
  prefs: AlertPreferences;
  label: (row: AlertKindRow) => string;
  devices: { phone: boolean; computer: boolean };
}) {
  const rows = prefs.kinds.filter((row) => row.always);
  if (rows.length === 0) return null;
  const waits = (channel: Channel) => (channel === "phone" && !devices.phone) || (channel === "computer" && !devices.computer);
  const faint = rows.some((row) => ORDER.some((channel) => cellOf(row, channel) === "always" && waits(channel)));
  return (
    <Panel>
      <CardName icon={Lock} place="green">
        Always on
      </CardName>
      <ul aria-label="Always on" className="mt-2.5 grid grid-cols-1 gap-x-12 md:grid-cols-2">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center gap-3 border-t border-line py-2.5">
            <span className="min-w-0 flex-1 text-body text-ink">{label(row)}</span>
            <span data-place="green" className="flex shrink-0 items-center gap-2.5 text-(--place)">
              {ORDER.filter((channel) => cellOf(row, channel) === "always").map((channel) => {
                const { label: name, icon: Icon } = CHANNELS[channel];
                const words = waits(channel) ? `${name}, once it is on` : name;
                return (
                  <span key={channel} title={words} className={waits(channel) ? "text-ink-faint opacity-50" : ""}>
                    <span aria-hidden>
                      <Icon className="size-4.5" />
                    </span>
                    <span className="sr-only">{words}</span>
                  </span>
                );
              })}
              {row.why ? (
                <InfoTip label={`${label(row)}, always on`} align="end">
                  <p>{row.why}</p>
                </InfoTip>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {faint ? <p className="border-t border-line pt-3 text-meta text-ink-muted">A faint one starts once that phone or computer is on.</p> : null}
    </Panel>
  );
}
