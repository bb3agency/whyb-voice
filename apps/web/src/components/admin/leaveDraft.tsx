"use client";

import { ConfirmDialog } from "@/components/confirmDialog";

/**
 * The question before typed words are thrown away by a control the drawer does not hold itself:
 * its own footer Cancel, or a way back inside its body. Same words as the drawer's own question.
 */
export function LeaveDraftDialog({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  return (
    <ConfirmDialog
      title="Close without saving?"
      confirmLabel="Discard changes"
      pendingLabel="Discarding…"
      cancelLabel="Keep editing"
      error={null}
      onCancel={onStay}
      onConfirm={onLeave}
    >
      <p>What you typed here will be lost.</p>
    </ConfirmDialog>
  );
}
