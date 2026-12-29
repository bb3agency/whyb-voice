"use client";

import { FootedDrawer } from "@/components/formFoot";
import { RestrictionNote } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { say } from "@/lib/words/say";

import { TopUp } from "./TopUp";
import type { TopUpPayment } from "./useTopUpPayment";

/** Said to staff, who may see the balance and not spend the account's money. */
export const OWNER_ADDS_CREDIT = () => say("Only an account owner can add credit.");

/**
 * Adding credit, in a drawer over the summary card: the amount and the payment outcome
 * (`TopUp`). A drawer rather than a view because it is a short job done from the balance,
 * and the balance should still be there, updated, when it closes.
 */
export function AddCreditDrawer({
  session,
  payment,
  open,
  onClose,
  billingRefused,
}: {
  session: Session;
  payment: TopUpPayment;
  open: boolean;
  onClose: () => void;
  billingRefused: boolean;
}) {
  const close = () => {
    onClose();
    payment.leave();
    // A finished payment is not shown again; anything still open is, with its reference.
    if (payment.landing === "landed") payment.clear();
  };
  return (
    <FootedDrawer
      open={open}
      onClose={close}
      title={say("Add credit")}
      description={payment.order ? say("1 credit = ₹1.") : undefined}
      width="lg"
      fit
      // The amount is the first control: focused on opening, it would bring a phone's keyboard up
      // over the amounts to tap.
      initialFocus="container"
    >
      {billingRefused ? (
        <RestrictionNote reason={OWNER_ADDS_CREDIT()} />
      ) : (
        <TopUp session={session} payment={payment} onClose={close} />
      )}
    </FootedDrawer>
  );
}
