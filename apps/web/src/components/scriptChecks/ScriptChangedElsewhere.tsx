"use client";

import { useState } from "react";

import { NoticeBox, SECONDARY_BUTTON_SM } from "@/components/ui";
import type { ApiProblem } from "@/lib/api/client";

/**
 * A script save refused because the script changed after the editor opened it
 * (`script_changed_elsewhere`): the server's sentence, and Reload, which reads the newer script
 * and closes the editor. The words typed into it go with it, so the notice says to copy them.
 */
export function ScriptChangedElsewhere({ error, onReload }: { error: ApiProblem; onReload: () => Promise<unknown> }) {
  const [reloading, setReloading] = useState(false);
  const reload = async () => {
    setReloading(true);
    try {
      await onReload();
    } finally {
      setReloading(false);
    }
  };
  return (
    <div role="group" aria-label="The script changed">
      <NoticeBox
        tone="stop"
        role="alert"
        title={error.message}
        action={
          <button type="button" className={SECONDARY_BUTTON_SM} disabled={reloading} onClick={() => void reload()}>
            {reloading ? "Reloading…" : "Reload the script"}
          </button>
        }
      >
        {error.remediation && <p>{error.remediation}</p>}
        <p>Copy your words first: reloading clears them.</p>
      </NoticeBox>
    </div>
  );
}
