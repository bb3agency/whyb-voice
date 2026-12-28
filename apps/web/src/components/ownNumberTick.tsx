"use client";

import { useEffect, useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { PhoneCode, type PhoneToProve } from "@/components/phoneCode";
import { useGetReadyForTestCall } from "@/lib/api/callService";
import { useClientRealm } from "@/lib/api/session";
import { useOwnNumberCheck } from "@/lib/api/trialCalls";
import { say } from "@/lib/words/say";

/**
 * "THIS NUMBER IS MY OWN", REQUIRED WHEREVER A TEST CALL IS PLACED. The dial gate refuses a
 * test call to any other number (`a2p_test_call_own_number_only`, D-855), so the box is shown
 * as what it is: the call button waits for it. A number this account already said was its
 * own starts ticked; the request still sends the tick, so the server's rule is unchanged.
 */
export const OWN_NUMBER_LABEL = () => say("This number is my own");
export const OWN_NUMBER_REASON = () => say("Test calls can only ring a phone that is yours.");
/** The call button's wait while the box is unticked. */
export const OWN_NUMBER_WAIT = () => say("Tick that this number is your own.");
/** And while the phone has not shown it is theirs. */
export const PHONE_CODE_WAIT = "Enter the code from WhatsApp first.";

/** The last ten digits, which is how an Indian number is the same however it was typed. */
function digitsOf(number: string): string {
  return number.replace(/\D/g, "").slice(-10);
}

/** How long typing must pause before the number is asked about. */
const ASK_AFTER_MS = 400;

/**
 * The tick for `number`: the person's own choice for this number, else whether the account
 * already attested it. Changing the number drops the choice, since the word was about the
 * old one.
 */
export function useOwnNumberTick(number: string): {
  /** The call may go: ticked, and the phone has shown it is theirs where it has to. */
  mine: boolean;
  ticked: boolean;
  setMine: (on: boolean) => void;
  /** Ticked, and a code to this phone comes first (D-1304). */
  prove: PhoneToProve | null;
  /** What the call button waits for, or null. */
  wait: string | null;
} {
  const { session } = useClientRealm();
  const check = useOwnNumberCheck(session);
  // A failed check leaves the box unticked for the person to tick, which is the state it had
  // before this check existed; nothing to say about it.
  useActionFeedback(check, { errorDisplay: "inline-only" });
  const digits = digitsOf(number);
  const [choice, setChoice] = useState<{ digits: string; on: boolean } | null>(null);
  const [known, setKnown] = useState<{ digits: string; attested: boolean; needsCode: boolean } | null>(null);
  const { mutate } = check;
  const getReady = useGetReadyForTestCall(session);
  useActionFeedback(getReady, { errorDisplay: "inline-only" });
  const { mutate: startTheService } = getReady;
  useEffect(() => {
    if (digits.length < 10 || known?.digits === digits) return undefined;
    const typed = number.trim();
    const timer = window.setTimeout(() => {
      mutate(typed, { onSuccess: (answer) => setKnown({ digits, attested: answer.attested, needsCode: answer.needs_code }) });
      // A full number is a call about to be made: the service starts while the box is ticked.
      startTheService();
    }, ASK_AFTER_MS);
    return () => window.clearTimeout(timer);
    // Asked again only when the digits change, not on every keystroke that keeps them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits]);
  const ticked =
    choice !== null && choice.digits === digits ? choice.on : known?.digits === digits && known.attested;
  const prove =
    ticked && known?.digits === digits && known.needsCode
      ? { number: number.trim(), onProved: () => setKnown({ digits, attested: true, needsCode: false }) }
      : null;
  return { mine: ticked && prove === null, ticked, setMine: (on) => setChoice({ digits, on }), prove, wait: !ticked ? OWN_NUMBER_WAIT() : prove ? PHONE_CODE_WAIT : null };
}

/** The box itself, with the reason it is required beside it. */
export function OwnNumberTick({
  mine,
  onChange,
  brief = false,
  prove = null,
}: {
  /** Ticked, whether or not the phone still has to show itself. */
  mine: boolean;
  prove?: PhoneToProve | null;
  onChange: (on: boolean) => void;
  /** Under a sentence that has the call's button beside it: the reason goes once it is ticked. */
  brief?: boolean;
}) {
  return (
    <>
    <label className={`flex w-fit items-start gap-2 text-ink touch:min-h-11 touch:py-2.5 ${brief ? "mt-1 text-body leading-snug" : "text-sm"}`}>
      <input
        type="checkbox"
        name="number-is-mine"
        required
        checked={mine}
        onChange={(event) => onChange(event.target.checked)}
        className={brief ? "touch:-mt-0.5" : "mt-0.5"}
      />
      <span>
        <span className="block">{OWN_NUMBER_LABEL()}</span>
        {brief && mine ? null : <span className="block text-meta text-ink-muted">{OWN_NUMBER_REASON()}</span>}
      </span>
    </label>
    {prove && <PhoneCode key={prove.number} phone={prove} />}
    </>
  );
}
