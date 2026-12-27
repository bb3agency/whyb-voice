"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";

import { useToast } from "@/components/arc/toast";
import { useLatePart } from "@/lib/latePart";

import { PaperworkContext, paperworkKinds, type PaperworkKind, type PaperworkOffer } from "./context";

const load = () => import("./PaperworkDialog").then((module) => module.PaperworkDialog);

/** `PaperworkDialog`, fetched after the page: the frame is on every screen and the dialog on few. */
export function LatePaperworkDialog({
  dialog,
}: {
  dialog: { kinds: readonly PaperworkKind[]; retry?: () => void; updated?: boolean; onClose: () => void } | null;
}) {
  const { toast } = useToast();
  const Dialog = useLatePart(load, dialog !== null, () => {
    // Nobody pressed for a dialog that opens by itself; the next page asks again.
    if (dialog?.updated) return;
    dialog?.onClose();
    toast({ kind: "error", title: "This did not open", description: "Check your connection and try again." });
  });
  return Dialog && dialog ? <Dialog {...dialog} /> : null;
}

type Open = { kinds: PaperworkKind[]; retry?: () => void };

/**
 * THE ONE PLACE A PAPERWORK REFUSAL IS RESOLVED (the client realm). A refused action whose
 * reason is an unaccepted agreement, the no-cold-calls pledge or unconfirmed calling numbers
 * opens this dialog where the person is, instead of sending them to a screen the short trial
 * sidebar may hide; accepting runs the refused action again. `useActionFeedback` offers every
 * mutation's refusal here, so a screen wires nothing beyond passing its mutation through it.
 *
 * One refusal is offered once: the same refusal offered again (a screen's own offer, then the
 * feedback hook's for the same failure) keeps the first, whose `retry` is the fuller one.
 */
export function PaperworkProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const offered = useRef<unknown>(null);
  const offer = useCallback<PaperworkOffer>((source, retry) => {
    const kinds = paperworkKinds(source);
    if (kinds.length === 0) return false;
    if (source !== null && typeof source === "object" && offered.current === source) return true;
    if (typeof source === "object") offered.current = source;
    setOpen({ kinds, retry });
    return true;
  }, []);
  return (
    <PaperworkContext.Provider value={offer}>
      {children}
      <LatePaperworkDialog dialog={open && { ...open, onClose: () => setOpen(null) }} />
    </PaperworkContext.Provider>
  );
}

