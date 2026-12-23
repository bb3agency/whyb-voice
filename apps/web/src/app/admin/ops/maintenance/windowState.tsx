import type { ReactNode, Ref } from "react";

import { StatusPill } from "@/components/admin/kit";
import { InfoTip } from "@/components/console/infoTip";
import type { NoticeTone } from "@/components/ui";
import type { MaintenanceWindow } from "@/lib/api/maintenance";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";

/** The "Current window" heading both board states share, with how a window works behind ⓘ. */
export function CurrentWindowHeading({
  headingRef,
  children,
}: {
  /** Where the reader stands after a change that replaced the button they pressed. */
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1">
        <h2
          id="maintenance-current"
          ref={headingRef}
          tabIndex={-1}
          className="scroll-mt-24 text-heading text-ink outline-none"
        >
          Current window
        </h2>
        <InfoTip label="How a window works">
          <p>
            A window closes the client portals and answers callers with a message. First it waits:
            no new calls or campaign dials start, and what is running may finish. Then the portals
            close.
          </p>
        </InfoTip>
      </div>
      {children}
    </div>
  );
}

export type StateTone = "neutral" | "warn" | "stop" | "done" | "quiet";

/**
 * Pill colours from the status tokens. Not `StatusBadge`, which looks its value up in the
 * lead/call vocabulary and would paint all five maintenance states the same grey.
 */
/** A window's five states on the admin console's one pill (`components/admin/kit`). */
const PILL_TONE: Record<StateTone, NoticeTone> = {
  neutral: "neutral",
  warn: "warn",
  stop: "stop",
  done: "ok",
  quiet: "neutral",
};

export function StatePill({ tone, children }: { tone: StateTone; children: ReactNode }) {
  return <StatusPill tone={PILL_TONE[tone]}>{children}</StatusPill>;
}

type StateCopy = { label: string; tone: StateTone; what: string };

/** Where each state sits in the two-state model, in the operator's words. */
const STATE_COPY: Record<MaintenanceWindow["state"], StateCopy> = {
  scheduled: {
    label: "Scheduled",
    tone: "neutral",
    what: "Not open yet. Clients see a banner; calls and campaigns run normally.",
  },
  draining: {
    label: "Waiting to close",
    tone: "warn",
    what:
      "No new work starts; waiting for running work to finish. Client portals are still open. " +
      "Campaigns paused; callers hear the maintenance message.",
  },
  active: {
    label: "Portals closed",
    tone: "stop",
    what:
      "Client portals are closed. Incoming calls are still answered, with the maintenance message. " +
      "Nothing is deleted.",
  },
  completed: { label: "Finished", tone: "done", what: "Everything is back." },
  cancelled: { label: "Called off", tone: "quiet", what: "The window never opened." },
};

/** The API is released apart from this page, so a state may be newer than the table above. */
export function stateCopy(state: string): StateCopy {
  return (
    lookup(STATE_COPY, state) ?? {
      label: plainWords(state),
      tone: "neutral",
      what: "This page does not know this state yet. Reload it to be sure.",
    }
  );
}
