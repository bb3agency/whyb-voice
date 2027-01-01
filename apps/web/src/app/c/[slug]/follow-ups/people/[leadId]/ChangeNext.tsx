"use client";

import { useState } from "react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { useCallbackWhen } from "@/components/calls/followUpActions";
import { PILLS_ON_WHITE, PressPill } from "@/components/console/pressPill";
import { ModalDialog } from "@/components/modalDialog";
import { ProblemNotice } from "@/components/ui";
import { isNextChanged, useChangeNext, type FollowUpNext } from "@/lib/api/followUpPeople";
import { useClientSession } from "@/lib/api/session";
import { whenSentence } from "@/lib/dayWords";
import { useNow } from "@/lib/useNow";

import { windowWords } from "../../../campaigns/callingWindow";

/** Another time for what is next, or a call in place of a message. It names the thing it was opened on
 *  (`token`), so a change is refused once something else is next. */
export function ChangeNext({ leadId, next, onClose }: { leadId: string; next: FollowUpNext; onClose: () => void }) {
  const session = useClientSession();
  const toasts = useToast();
  const now = useNow();
  // The page reads the plan again behind this dialog; the change is of what was pressed on.
  const [began] = useState(next);
  const [call, setCall] = useState(false);
  const change = useChangeNext(session, leadId);
  const when = useCallbackWhen(began.at);
  const feedback = useActionFeedback(change, {
    errorDisplay: "inline",
    successToast: (plan) => (plan.next ? `Next: ${whenSentence(plan.next.at, now)}` : "Changed"),
  });
  const submit = () => {
    if (feedback.status === "pending") return;
    const at = when.check();
    if (!at) return;
    change.mutate(
      { token: began.token, at, callInstead: call },
      {
        onSuccess: onClose,
        onError: (error) => {
          if (!isNextChanged(error)) return;
          // The page now shows what is next, so there is nothing left here to change.
          onClose();
          toasts.toast({ kind: "warning", title: "This changed while you looked", description: "Nothing was moved. This page now shows what is next." });
        },
      },
    );
  };
  return (
    <ModalDialog
      title={began.by === "call" ? "Change the call" : "Change the message"}
      description={`Now ${whenSentence(began.at, now)}. Pick a time, ${windowWords()}.`}
      onClose={() => {
        if (feedback.status !== "pending") onClose();
      }}
      actions={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={feedback.status === "pending"}>
            Keep it
          </ActionButton>
          <ActionButton status={feedback.status} retryable={retryCanCure(change.error)} pendingLabel="Changing…" successLabel="Changed" onClick={submit}>
            {call ? "Set up the call" : "Move it"}
          </ActionButton>
        </>
      }
    >
      <form
        className="mt-4 space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {began.can.call_instead ? (
          <fieldset data-place="evening" className={`flex flex-wrap gap-2 ${PILLS_ON_WHITE}`}>
            <legend className="sr-only">A message or a call</legend>
            <PressPill type="radio" name="next-by" pressed={!call} onPress={() => setCall(false)}>
              Send the message
            </PressPill>
            <PressPill type="radio" name="next-by" pressed={call} onPress={() => setCall(true)}>
              Call them instead
            </PressPill>
          </fieldset>
        ) : null}
        {when.fields}
        <ProblemNotice error={isNextChanged(change.error) ? null : change.error} />
      </form>
    </ModalDialog>
  );
}
