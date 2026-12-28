"use client";

import { useId, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD, FIELD_LABEL } from "@/components/controls";
import { ProblemNotice } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { useConfirmOwnNumberCode, useSendOwnNumberCode } from "@/lib/api/trialCalls";

/** What a phone still has to show before a test call may ring it. */
export type PhoneToProve = { number: string; onProved: () => void };

/**
 * The code that shows a phone is the caller's own (D-1304), under the "This number is my own" tick:
 * we send it to that phone on WhatsApp, and it is asked for once per phone. Never a form of its own,
 * because every tick already stands in one; Enter confirms the code and does not place the call.
 */
export function PhoneCode({ phone }: { phone: PhoneToProve }) {
  const { session } = useClientRealm();
  const send = useSendOwnNumberCode(session);
  const confirm = useConfirmOwnNumberCode(session);
  const sending = useActionFeedback(send, { errorDisplay: "inline" });
  const confirming = useActionFeedback(confirm, { errorDisplay: "inline" });
  const [code, setCode] = useState("");
  const field = useId();
  const asked = send.isSuccess || send.isPending || send.submittedAt > 0;
  const enter = () => {
    if (code.trim().length < 4 || confirm.isPending) return;
    send.reset();
    confirm.mutate({ number: phone.number, code: code.trim() }, { onSuccess: phone.onProved });
  };
  return (
    <div className="mt-2 w-full max-w-md rounded-lg border border-line p-3">
      <p className="text-body text-ink">Show us this phone is yours, once. We send a code to its WhatsApp.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {asked && (
          <>
            <div>
              <label htmlFor={field} className={FIELD_LABEL}>
                Code from WhatsApp
              </label>
              <input
                id={field}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  enter();
                }}
                className={`${FIELD} w-32!`}
              />
            </div>
            <ActionButton variant="primary-sm" status={confirming.status} successLabel="Confirmed" disabled={code.trim().length < 4} onClick={enter}>
              Confirm
            </ActionButton>
          </>
        )}
        <ActionButton
          variant={asked ? "secondary-sm" : "primary-sm"}
          status={sending.status}
          pendingLabel="Sending…"
          successLabel="Sent"
          onClick={() => {
            confirm.reset();
            send.mutate(phone.number);
          }}
        >
          {asked ? "Send a new code" : "Send the code"}
        </ActionButton>
      </div>
      {(confirm.error ?? send.error) != null && <ProblemNotice error={confirm.error ?? send.error} />}
    </div>
  );
}
