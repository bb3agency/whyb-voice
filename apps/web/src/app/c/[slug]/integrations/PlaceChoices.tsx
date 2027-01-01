"use client";

import { Database, Globe, Plus, type LucideIcon } from "lucide-react";

import { ServiceLogo, type ServiceLogoKey } from "@/components/console/serviceLogo";

import { AUTOMATIONS } from "./automations";
import { useOwnWords } from "@/lib/api/ownWords";
import type { DestinationKind } from "./AddDestinationDrawer";

/** `mark`: the service's own logo, or a plain sign where it has none we hold. */
const PLACES: readonly { kind: DestinationKind; name: string; mark: ServiceLogoKey | LucideIcon }[] = [
  { kind: "sheet", name: "Google Sheet", mark: "google_sheets" },
  ...AUTOMATIONS.map((app) => ({ kind: app.kind, name: app.name, mark: app.kind })),
  { kind: "leadsquared", name: "LeadSquared", mark: Database },
  { kind: "webhook", name: "Your own system", mark: Globe },
];

function Mark({ of: mark }: { of: ServiceLogoKey | LucideIcon }) {
  if (typeof mark === "string") return <ServiceLogo service={mark} className="size-5" />;
  const Icon = mark;
  return <Icon aria-hidden className="size-4.5 shrink-0 text-ink-muted" />;
}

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
  const own = useOwnWords();
  return (
    <div className="py-3">
      <p className={first ? "mb-2 text-body text-ink" : "sr-only"}>{first ? `Send your ${own.people} and call results to:` : "Add another:"}</p>
      <ul className="flex flex-wrap gap-2">
        {PLACES.map((place) => (
          <li key={place.kind}>
            <button
              type="button"
              className="press inline-flex min-h-10 items-center gap-2 rounded-[0.625rem] border border-(--button-line) bg-surface px-3 py-1.5 text-body leading-snug text-ink hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:text-ink-faint touch:min-h-11"
              disabled={disabled}
              onClick={() => onChoose(place.kind)}
            >
              <Mark of={place.mark} />
              {place.name}
              <Plus aria-hidden className="size-3.5 shrink-0 text-ink-faint" strokeWidth={2.5} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
