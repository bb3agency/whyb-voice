"use client";

import { Pin } from "lucide-react";

import { PinnedCards } from "@/components/copilot/PinnedCards";
import { ProblemNotice, formatCount } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { usePins } from "@/lib/api/pins";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import type { ChartRealm } from "@/lib/copilot/charts";
import { say } from "@/lib/words/say";

import { FoldSection, NOT_LOADED } from "./campaigns/FoldSection";

const ROW = { id: "your-charts", get title() { return say("Your charts"); }, tone: "test", icon: Pin } as const;

/** The charts people kept from the assistant (D-934), in one row, in either console. No row until one is pinned. */
export function PinnedRow({
  session,
  realm,
  canEdit,
  named = false,
}: {
  session: Session;
  realm: ChartRealm;
  canEdit: boolean;
  /** Says which charts they are, where the row has the room, and not only how many. */
  named?: boolean;
}) {
  const pins = usePins(session, realm);
  if (pins.isPending) return null;
  // Said here and not by the cards: mounting them asks for the list again, which takes this row away
  // while it is asked, and a read that keeps failing would then be asked for without end.
  if (!pins.data) {
    return (
      <FoldSection {...ROW} value={NOT_LOADED()}>
        <ProblemNotice what={say("Your pinned charts did not load.")} error={pins.error} onRetry={() => void pins.refetch()} />
      </FoldSection>
    );
  }
  const count = pins.data.pins.length;
  if (count === 0) return null;
  return (
    <FoldSection
      {...ROW}
      value={named ? pins.data.pins.map((pin) => pin.title).join(", ") : say("{n} pinned", { n: formatCount(count) })}
      hint={say("Kept here from {pip}. Always up to date.", { pip: ASSISTANT_NAME })}
    >
      <PinnedCards session={session} realm={realm} canEdit={canEdit} />
    </FoldSection>
  );
}
