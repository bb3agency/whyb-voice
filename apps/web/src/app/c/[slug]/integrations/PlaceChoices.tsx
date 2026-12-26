"use client";

import { Webhook } from "lucide-react";

import { ServiceLogo } from "@/components/console/serviceLogo";
import { SECONDARY_BUTTON_SM } from "@/components/ui";

import { AUTOMATIONS } from "./automations";
import type { DestinationKind } from "./AddDestinationDrawer";

const PLACES: readonly { kind: DestinationKind; name: string; logo: string | null }[] = [
  { kind: "sheet", name: "Google Sheet", logo: "google_sheets" },
  ...AUTOMATIONS.map((app) => ({ kind: app.kind, name: app.name, logo: app.kind })),
  { kind: "leadsquared", name: "LeadSquared", logo: null },
  { kind: "webhook", name: "Your own system", logo: null },
];

/** Every place results can go, one press each: the row says what it can do, not only that it is empty. */
export function PlaceChoices({
  first,
  disabled,
  onChoose,
}: {
  /** Nothing is added yet. */
  first: boolean;
  disabled: boolean;
  onChoose: (kind: DestinationKind) => void;
}) {
  return (
    <div>
      <p className="text-meta text-ink-muted">{first ? "Send your leads and call results to:" : "Add another:"}</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {PLACES.map((place) => (
          <li key={place.kind}>
            <button type="button" className={SECONDARY_BUTTON_SM} disabled={disabled} onClick={() => onChoose(place.kind)}>
              {place.logo ? (
                <ServiceLogo service={place.logo} className="h-4 w-4" />
              ) : (
                <Webhook aria-hidden className="h-4 w-4 text-ink-muted" />
              )}
              {place.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
