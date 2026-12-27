"use client";

import { MessagesSquare } from "lucide-react";

import { RowCards } from "@/components/callSentence";
import { CallerMessagesPanel } from "@/components/whatsapp/CallerMessages";
import { useCallerMessages, type CallerMessage } from "@/lib/api/callerMessages";
import type { Session } from "@/lib/api/client";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { CALLER_MESSAGES } from "./anchors";

/** Waiting at Meta or paused by it starts again by itself, so it does not ask the owner for anything. */
const BY_ITSELF = new Set<CallerMessage["state"]>(["waiting", "paused"]);

/** Messages sent to callers by themselves (D-1152): how many are on, and whether one that is on cannot go. */
export function CallerMessagesRow({ session }: { session: Session }) {
  const messages = useCallerMessages(session);
  const all = messages.data?.messages;
  const on = all?.filter((message) => message.enabled) ?? [];
  const stuck = on.some((message) => !message.sends && !BY_ITSELF.has(message.state));
  return (
    <FoldSection
      id={CALLER_MESSAGES}
      title="Messages to callers"
      tone="results"
      icon={MessagesSquare}
      value={
        <RowValue chip={stuck ? "Paused" : null}>
          {!all
            ? messages.isError
              ? NOT_LOADED()
              : null
            : all.length > 0 && all.every((message) => message.state === "not_connected")
              ? "Needs your WhatsApp first"
              : on.length === 0
                ? "None on"
                : `${on.length} of ${all.length} on`}
        </RowValue>
      }
      done={on.length > 0 && on.every((message) => message.sends)}
    >
      <RowCards>
        <CallerMessagesPanel session={session} />
      </RowCards>
    </FoldSection>
  );
}
