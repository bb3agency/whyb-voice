"use client";

import { Plus } from "lucide-react";

import { AUTOMATIONS } from "./automations";
import { useOwnWords } from "@/lib/api/ownWords";
import type { DestinationKind } from "./AddDestinationDrawer";

const PLACES: readonly { kind: DestinationKind; name: string }[] = [
  { kind: "sheet", name: "Google Sheet" },
  ...AUTOMATIONS.map((app) => ({ kind: app.kind, name: app.name })),
  { kind: "leadsquared", name: "LeadSquared" },
  { kind: "webhook", name: "Your own system" },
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
  const own = useOwnWords();
  return (
    <div className="py-3">
      <p className={first ? "mb-2 text-body text-ink" : "sr-only"}>{first ? `Send your ${own.people} and call results to:` : "Add another:"}</p>
      <ul className="flex flex-wrap gap-2">
        {PLACES.map((place) => (
          <li key={place.kind}>
            <button
              type="button"
              className="press inline-flex min-h-9 items-center gap-1.5 rounded-[0.625rem] border border-(--button-line) bg-surface px-3 py-1.5 text-body leading-snug text-ink hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:text-ink-faint touch:min-h-11"
              disabled={disabled}
              onClick={() => onChoose(place.kind)}
            >
              <Plus aria-hidden className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
              {place.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
