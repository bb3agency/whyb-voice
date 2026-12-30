"use client";

import { MessagesSquare } from "lucide-react";

import { RowValue } from "@/components/console/rowValue";
import { PipSwitchBody } from "@/components/copilot/workspace/PipSwitch";
import { useClientSession } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { pipLocked, usePipConsent } from "@/lib/copilot/conversation";
import { say } from "@/lib/words/say";

import { FoldSection } from "../campaigns/FoldSection";

/**
 * Pip's switch as one row of Settings that opens in place: our Terms say that the owner turns it off
 * in Settings. Nothing is drawn while the answer is not read, or for an operator viewing the account.
 */
export function PipRow() {
  const session = useClientSession();
  const consent = usePipConsent(session).data;
  if (!consent || session.impersonateOrg) return null;
  return (
    <FoldSection
      id="pip"
      title={ASSISTANT_NAME}
      tone="settings"
      icon={MessagesSquare}
      value={<RowValue>{pipLocked(consent) ? say("Off") : say("On")}</RowValue>}
    >
      <PipSwitchBody session={session} />
    </FoldSection>
  );
}
