"use client";

import { Panel } from "@/components/console/panel";
import { NoticeBox } from "@/components/ui";

/**
 * THE STATE WE COULD NOT READ, said as itself.
 *
 * This panel is the whole point of the `boolean | null` above. The screen it replaces
 * rendered the halt form over a `?? false`, so the most dangerous render this console can
 * produce — "outbound is running" when we have no idea — was also its default one. There
 * is no control here on purpose: an operator who needs the switch during an outage needs
 * the runbook's curl, not a button that posts a transition computed from nothing.
 */
export function UnknownStatePanel({ reason, alone }: { reason: string | null; /** No row below holds the other two. */ alone: boolean }) {
  return (
    // Links land here for all three panels this one stands in for.
    <div id="outbound" className="scroll-mt-4">
      {alone ? (
        <>
          <span id="slowdown" />
          <span id="registration" />
        </>
      ) : null}
      <Panel>
        <NoticeBox tone="warn" title="We do not know whether outgoing calls are halted">
          {/* The load-shed mode lives on the same row and failed with it. Its control is
              absent for the same reason the halt's is: a mode selected against a current mode
              nobody read is a change whose direction is a guess. */}
          <p className="mt-1">
            The slowdown setting and our registration are read with it, so they are unknown too.
          </p>
          {reason && <p className="mt-2">{reason}</p>}
          <p className="mt-2 text-meta">Need the switch now? The “calls stopped” runbook sends it by hand.</p>
        </NoticeBox>
      </Panel>
    </div>
  );
}
