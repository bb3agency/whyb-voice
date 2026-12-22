"use client";

import { FIELD_HINT, FIELD_INLINE, ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import { useFind } from "@/lib/api/leadNotes";
import { useClientSession } from "@/lib/api/session";
import { asciiDigits } from "@/lib/phoneNumber";

import { CONSENT_COPY as COPY } from "./copy";

/** An Indian number without its country code, which is what a call is found by. */
const FULL_NUMBER = 10;

/**
 * Which call they said it on, picked from that number's latest calls. The record keeps the call's
 * id, which nobody can be asked to find and copy. Someone who may not see calls types it instead.
 */
export function CallPicker({
  id,
  phone,
  value,
  onChange,
}: {
  id: string;
  phone: string;
  value: string;
  onChange: (callId: string) => void;
}) {
  const session = useClientSession();
  const digits = asciiDigits(phone);
  const known = digits.length >= FULL_NUMBER;
  const found = useFind(session, known ? digits.slice(-FULL_NUMBER) : "");
  const answer = found.isPlaceholderData ? undefined : found.data;

  if (!known) return <p className="text-body text-ink-muted">{COPY.callNeedsNumber}</p>;
  if (found.error) {
    return <ProblemNotice what={COPY.callsUnread} error={found.error} onRetry={() => void found.refetch()} />;
  }
  if (!answer) return <Skeleton rows={1} label={COPY.callsLoading} />;
  if (!answer.calls_shown) {
    return (
      <>
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${FIELD_INLINE} w-full`}
        />
        <p className={FIELD_HINT}>{COPY.callTyped}</p>
      </>
    );
  }
  const calls = answer.calls.filter((call) => call.phone_last4 === digits.slice(-4));
  if (calls.length === 0) return <p className="text-body text-ink-muted">{COPY.callsNone}</p>;
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD_INLINE} w-full`}>
      <option value="">{COPY.callChoose}</option>
      {calls.map((call) => (
        <option key={call.call_id} value={call.call_id}>
          {[formatIST(call.at), call.direction === "inbound" ? COPY.theyCalled : COPY.weCalled, call.headline]
            .filter(Boolean)
            .join(" · ")}
        </option>
      ))}
    </select>
  );
}
