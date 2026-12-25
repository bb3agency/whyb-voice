"use client";

import { Headphones } from "lucide-react";
import { useState } from "react";

import { RowMenu, type MenuItem } from "@/components/arc/menu";
import { Drawer } from "@/components/console/drawer";
import { EMPTY_REHEARSAL, RehearsePanel, type Rehearsal } from "@/components/rehearse/RehearsePanel";
import { ToldView } from "@/components/rehearse/ToldView";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import type { ScriptHolder } from "@/lib/api/scriptChecks";

/**
 * The Script tab's dock (W3.2, W3.15), for a campaign's and an inbound line's script alike:
 * Rehearse opens a chat with the saved script, What it is told opens the owner's part of the
 * agent's instructions. Both closed by default: a panel from the right on a wide screen, a
 * sheet on a phone (`Drawer`).
 *
 * "Fix this in the script" hands the request to the holder's own Pip ask (`onFix`) and
 * closes the panel, so the owner watches Pip's change arrive in the Script section.
 */
export function RehearseDock({
  session,
  holder,
  script,
  canWrite,
  refusal,
  onFix,
  phoneMenu,
  menu,
}: {
  session: Session;
  holder: ScriptHolder;
  /** The saved script; nothing to rehearse while there is none. */
  script: unknown;
  canWrite: boolean;
  refusal?: string;
  onFix?: (instruction: string) => void;
  /** On a phone only Rehearse stays out: What it is told goes behind a ⋯, with these after it. */
  phoneMenu?: MenuItem[];
  /** The same at every width: Rehearse and one ⋯ holding What it is told and these. */
  menu?: MenuItem[];
}) {
  const [open, setOpen] = useState<"rehearse" | "told" | null>(null);
  const [rehearsal, setRehearsal] = useState<Rehearsal>(EMPTY_REHEARSAL);
  if (script == null) return null;
  return (
    <>
      <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpen("rehearse")}>
        {menu ? <Headphones aria-hidden className="h-3.5 w-3.5" /> : null}
        Rehearse
      </button>
      {menu ? (
        <RowMenu
          label="the script"
          className="mr-0! size-8.5! border border-line bg-surface touch:size-11!"
          items={[{ id: "told", label: "What it is told", onSelect: () => setOpen("told") }, ...menu]}
        />
      ) : (
        <button
          type="button"
          className={`${SECONDARY_BUTTON_SM} ${phoneMenu ? "max-sm:hidden" : ""}`}
          onClick={() => setOpen("told")}
        >
          What it is told
        </button>
      )}
      {phoneMenu ? (
        <RowMenu
          label="the script"
          className="border border-line sm:hidden"
          items={[{ id: "told", label: "What it is told", onSelect: () => setOpen("told") }, ...phoneMenu]}
        />
      ) : null}
      <Drawer
        open={open === "rehearse"}
        onClose={() => setOpen(null)}
        title="Rehearse"
        dirty={false}
      >
        <RehearsePanel
          session={session}
          holder={holder}
          rehearsal={rehearsal}
          onChange={setRehearsal}
          canWrite={canWrite}
          refusal={refusal}
          onFix={
            onFix
              ? (instruction) => {
                  setOpen(null);
                  onFix(instruction);
                }
              : undefined
          }
        />
      </Drawer>
      <Drawer
        open={open === "told"}
        onClose={() => setOpen(null)}
        title="What it is told"
        description="Your script as the agent reads it. Our safety lines are added but not shown."
        initialFocus="container"
      >
        <ToldView session={session} holder={holder} script={script} />
      </Drawer>
    </>
  );
}
