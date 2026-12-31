"use client";

/** "Stop answering this number" and "Answer again" (D-1288), for the ⋯ menu of a call and of a lead. */

import { useState, type ReactNode } from "react";
import { Phone, PhoneOff } from "lucide-react";

import type { GroupAction } from "@/components/arc/button-group";
import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { formatPhone } from "@/components/ui";
import { useAnswerNumberAgain, useBlockedCallers, useStopAnsweringNumber } from "@/lib/api/blockedCallers";
import type { Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { say } from "@/lib/words/say";

const HIDDEN = "This caller hid their number, so there is no number to stop.";

export function useStopAnswering(
  session: Session,
  { phone, hidden = false }: { phone: string | null | undefined; hidden?: boolean },
): { actions: GroupAction[]; dialog: ReactNode } {
  const list = useBlockedCallers(session);
  const write = useWriteAccess(session, "leads:write", "choose which numbers are answered");
  const stop = useStopAnsweringNumber(session);
  const again = useAnswerNumberAgain(session);
  const stopping = useActionFeedback(stop, { errorDisplay: "inline", successToast: "Stopped. Their calls are no longer answered." });
  const answering = useActionFeedback(again, {
    errorTitle: "This number is still not answered",
    successToast: "Their calls are answered again.",
  });
  const [asking, setAsking] = useState(false);

  // Which of the two to offer is not known until the list is in.
  if (!phone || (!hidden && !list.data)) return { actions: [], dialog: null };
  const held = hidden ? undefined : list.data?.find((one) => one.phone_e164 === phone);
  const refusal = hidden ? HIDDEN : write.allowed ? undefined : (write.reason ?? undefined);
  const action: GroupAction = held
    ? {
        id: "answer-again",
        label: say("Answer again"),
        icon: <Phone aria-hidden className="h-4 w-4" />,
        onSelect: () => answering.run(held.id),
        status: answering.status,
      }
    : {
        id: "stop-answering",
        label: say("Stop answering this number"),
        icon: <PhoneOff aria-hidden className="h-4 w-4" />,
        onSelect: () => setAsking(true),
      };
  return {
    actions: [{ ...action, separated: true, disabled: refusal !== undefined || !write.allowed, hint: refusal }],
    dialog: asking ? (
      <ConfirmDialog
        title={`Stop answering ${formatPhone(phone)}?`}
        confirmLabel="Stop answering"
        pendingLabel="Stopping…"
        successLabel="Stopped"
        status={stopping.status}
        error={stop.error}
        onCancel={() => setAsking(false)}
        onConfirm={() => stop.mutate(phone, { onSuccess: () => setAsking(false) })}
      >
        Their calls get a busy line on all your numbers. You pay nothing, and nobody is saved and there is no missed call. You can
        still call them: your do-not-call list is separate. To answer them again, come back here or open Phone numbers.
      </ConfirmDialog>
    ) : null,
  };
}
