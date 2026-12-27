import clsx from "clsx";
import type { ReactNode } from "react";
import { User } from "lucide-react";

import { CallCard, CallLine, CardBox, CardFoot, CardMark, CardRows } from "@/components/onboarding/callCard";
import { FIELD_NOTE } from "@/components/controls";
import { initialsOf } from "@/components/small";
import { clientConsoleUrl } from "@/lib/consoleOrigin";

/** What the set-up form knows of the business so far, for the card on the light. */
export interface Plate {
  name: string;
  /** Its address, or empty while the name makes none. */
  address: string;
  /** What its agent will ask every caller, in the server's words. */
  leads: readonly string[];
  /** Who made it, once it is made. */
  madeBy: string | null;
}
export const BLANK_PLATE: Plate = { name: "", address: "", leads: [], madeBy: null };

/** On every lead, whatever the business. */
const EVERY_LEAD = ["Name", "Phone number"] as const;

/** Where the business's own pages stand. */
export function businessAddress(slug: string): string {
  const host =
    clientConsoleUrl("").replace(/^https?:\/\//, "") || (typeof window === "undefined" ? "" : window.location.host);
  return `${host}/c/${slug}`;
}

/**
 * THE BUSINESS ON THE CARD that becomes its agent's: its name and address fill in as they are typed,
 * and the kind of business says what a call will bring back. Made, it stands alone.
 */
export function PlateCard({ plate }: { plate: Plate }) {
  const { name, address, leads, madeBy } = plate;
  if (madeBy !== null)
    return (
      <CardBox>
        <div className="stage-in flex flex-col items-center px-5 pt-10 pb-9 text-center lg:pt-14 lg:pb-12">
          <span className="relative">
            <CardMark className="size-24" />
            <span
              aria-hidden
              className="absolute inset-4 grid place-items-center rounded-full bg-surface text-xl font-emphasis text-brand-strong"
            >
              {initialsOf(name)}
            </span>
          </span>
          <p className="mt-5 max-w-full text-2xl leading-8 tracking-[-0.015em] text-balance text-ink [overflow-wrap:anywhere]">{name}</p>
          <p className="mt-1 max-w-full text-base leading-6 text-ink-muted [overflow-wrap:anywhere]">{businessAddress(address)}</p>
        </div>
        <div className="border-t border-line px-5 py-3.5">
          <CardFoot done title="Free trial started">
            You are its {madeBy}.
          </CardFoot>
        </div>
      </CardBox>
    );
  return (
    <CallCard
      mark={name}
      name={name.trim() || "Your business"}
      status={address ? businessAddress(address) : "Its web address is made from the name."}
      live={address !== ""}
      foot={
        <CardFoot icon={<User />} title="A lead from a call">
          Your agent asks and fills these in.
        </CardFoot>
      }
    >
      <CardRows rows={leads.length > 0 ? leads : EVERY_LEAD} />
    </CallCard>
  );
}

/** The same on a phone, over a form: one line. */
export function PlateLine({ plate }: { plate: Plate }) {
  return (
    <CallLine
      mark={plate.name}
      name={plate.name.trim() || "Your business"}
      status={plate.address ? businessAddress(plate.address) : "Then you meet your agent"}
      live={plate.address !== ""}
    />
  );
}

/**
 * The one line under a box: what the box is for, or in the same place what is wrong with it, so
 * neither one moves the form. `two` keeps room for a second line.
 */
export function LineUnder({ id, two = false, children }: { id?: string; two?: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      className={clsx("mt-2 text-ink-muted [overflow-wrap:anywhere] *:mt-0", FIELD_NOTE, two && "sm:min-h-10")}
    >
      {children}
    </div>
  );
}
