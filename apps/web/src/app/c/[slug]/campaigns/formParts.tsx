"use client";

import { Globe, Inbox, Megaphone, PhoneCall } from "lucide-react";
import type { ReactNode } from "react";

import { LightBand, LightTile } from "@/components/console/lightCards";
import type { LinkedForm } from "@/lib/api/linkedForms";
import type { Place } from "@/lib/places";

import { sourceLabel } from "../lead-sources/sourceKinds";

export type FormKind = LinkedForm["kind"];

const TILE = "grid size-10 shrink-0 place-items-center rounded-lg";

/** Google Forms' own mark. */
function GoogleFormMark() {
  return (
    <span aria-hidden className={`${TILE} border border-line bg-surface`}>
      <svg viewBox="0 0 24 24" className="size-5">
        <path fill="#673AB7" d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" />
        <path fill="#B39DDB" d="M14 2l5 5h-5z" />
        <path fill="#fff" d="M7 11h1.6v1.6H7zm3 0h6v1.6h-6zM7 14h1.6v1.6H7zm3 0h6v1.6h-6zM7 17h1.6v1.6H7zm3 0h6v1.6h-6z" />
      </svg>
    </span>
  );
}

export function PlaceMark({ place, icon: Icon }: { place: Place; icon: typeof Globe }) {
  return (
    <span aria-hidden data-place={place} className={`${TILE} bg-(--place-tint) text-(--place)`}>
      <Icon className="size-5" />
    </span>
  );
}

export function FormMark({ kind }: { kind: FormKind }) {
  if (kind === "google_form") return <GoogleFormMark />;
  return <PlaceMark place="sea" icon={kind === "website" ? Globe : Inbox} />;
}

/** What its owner calls it, else what kind it is. */
export const formName = (form: { name?: string | null; source: string }) =>
  form.name ?? (form.source === "google_form" ? "Google Form" : sourceLabel(form.source));

/** What linking it does, as a picture: nothing here has to be read to be understood. */
export function FormRoute({ kind }: { kind: FormKind }) {
  const stops: { mark: ReactNode; label: string }[] = [
    { mark: <FormMark kind={kind} />, label: "Form filled" },
    { mark: <PlaceMark place="rose" icon={Megaphone} />, label: "This campaign" },
    { mark: <PlaceMark place="green" icon={PhoneCall} />, label: "One call" },
  ];
  return (
    <LightBand light="green">
      <LightTile>
        <ol className="flex items-start justify-between">
          {stops.map((stop, at) => (
            <li key={stop.label} className="contents">
              {at ? <span aria-hidden className="mt-5 h-0.5 min-w-4 flex-1 rounded-full bg-line" /> : null}
              <span className="flex w-20 shrink-0 flex-col items-center gap-1.5 text-center text-meta font-semibold text-ink">
                {stop.mark}
                {stop.label}
              </span>
            </li>
          ))}
        </ol>
      </LightTile>
    </LightBand>
  );
}
