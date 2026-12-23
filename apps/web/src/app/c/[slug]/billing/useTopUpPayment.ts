"use client";

import { useCallback, useRef, useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { useConfirmTopUp, useTopUpIntent, useTopUpWindowClosed, type TopUpIntent } from "@/lib/api/billing";
import type { ApiProblem, Session } from "@/lib/api/client";
import { CREDIT_WAIT_MS, useCreditLanding, type AwaitedCredit } from "@/lib/api/wallet";
import { usePaymentWindow } from "@/lib/usePaymentWindow";

/** The value of `choice` that means "Other amount", distinct from any pack id. */
export const CUSTOM = "__custom__";

/** Where a payment attempt has got to. `blocked` (Checkout would not load) is not `failed`. */
type Stage =
  | { at: "idle" }
  | { at: "opening" }
  | { at: "open" }
  | { at: "verifying" }
  | { at: "verified"; awaited: AwaitedCredit }
  | { at: "unverified"; awaited: AwaitedCredit }
  | { at: "failed" }
  | { at: "blocked"; problem: ApiProblem };

/** A transition the provider's window may make only while it is still the live attempt. */
function whileOpen(next: Stage): (current: Stage) => Stage {
  return (current) => (current.at === "opening" || current.at === "open" ? next : current);
}

/** The same guard for the load→open step, which a fast dismissal can already have passed. */
function whileOpening(next: Stage): (current: Stage) => Stage {
  return (current) => (current.at === "opening" ? next : current);
}

/**
 * One top-up, from the amount chosen to the credit landing.
 *
 * Held by the billing PAGE, not by the Add credit drawer, whose contents are gone when it
 * closes: "Do not pay again" and the reference have to be there when the drawer is opened
 * again, and the wait for the credit has to go on so the page behind shows the new balance.
 *
 * ## The four outcomes of a payment window
 *
 * - **paid**: the three fields go to `POST /v1/billing/topups/callback`, which verifies the
 *   signature SERVER-SIDE. No new balance is asserted: the webhook is the single writer.
 * - **dismissed**: not an error. The order stays live, so "Pay now" reopens it rather than
 *   minting a second one. The server is told, and asks the provider whether anything was paid.
 * - **failed**: our sentence, never the vendor's string.
 * - **not verified**: money may have moved, so nothing here offers another payment. The wait
 *   goes on, because the webhook still credits a real payment without this page.
 *
 * The state machine is MONOTONIC: Checkout fires `ondismiss` after a successful payment too,
 * so `dismissed` and `failed` may only move a stage that is still `opening`/`open`.
 */
export function useTopUpPayment(session: Session) {
  const intent = useTopUpIntent(session);
  const confirm = useConfirmTopUp(session);
  const windowClosed = useTopUpWindowClosed(session);
  // Sent by the page and not by a press: nobody waits for it, so its failure is told to nobody.
  useActionFeedback(windowClosed, { errorDisplay: "inline-only" });
  /** The order the window last reported paid: it closes after that too, and that is no dismissal. */
  const paidOrder = useRef<string | null>(null);
  // The panel itself says what a payment came to.
  useActionFeedback(confirm, { errorDisplay: "inline" });
  // Both outcomes are said in the drawer, so neither is toasted.
  const intentFeedback = useActionFeedback(intent, { errorDisplay: "inline" });
  const paymentWindow = usePaymentWindow();
  const [stage, setStage] = useState<Stage>({ at: "idle" });
  const landing = useCreditLanding(
    session,
    stage.at === "verified" || stage.at === "unverified" ? stage.awaited : null,
  );
  /** A pack id, `CUSTOM`, or "" before anything is chosen. */
  const [choice, setChoice] = useState("");
  const [amount, setAmount] = useState("");
  /** The minutes a month typed to find a pack, kept for a reader who goes back to the packs. */
  const [monthly, setMonthly] = useState("");

  const pay = (order: TopUpIntent & { provider_order_id: string }) => {
    setStage({ at: "opening" });
    // Every value handed over is the server's, copied and not computed — `amount_paise`
    // above all (hard rule 7). Nothing is prefilled: the intent carries no contact detail.
    void paymentWindow.open({
      keyId: order.key_id,
      orderId: order.provider_order_id,
      amountPaise: order.amount_paise,
      currency: order.currency,
      receipt: order.receipt,
      notes: order.notes,
      onSuccess: (response) => {
        // Unconditional, and above the guards below on purpose: a payment exists.
        paidOrder.current = order.provider_order_id;
        setStage({ at: "verifying" });
        const awaited = (paymentId: string): AwaitedCredit => ({
          receipt: order.receipt,
          paymentId,
          until: Date.now() + CREDIT_WAIT_MS,
        });
        confirm.mutate(response, {
          onSuccess: (confirmed) => setStage({ at: "verified", awaited: awaited(confirmed.payment_id) }),
          onError: () => setStage({ at: "unverified", awaited: awaited(response.razorpay_payment_id) }),
        });
      },
      onDismissed: () => {
        setStage(whileOpen({ at: "idle" }));
        if (paidOrder.current !== order.provider_order_id) windowClosed.mutate(order.receipt);
      },
      onFailed: () => setStage(whileOpen({ at: "failed" })),
    })
      .then(() => setStage(whileOpening({ at: "open" })))
      .catch((error: unknown) => {
        // The script did not load; `openRazorpayCheckout` rejects with an `ApiProblem` so
        // this renders as a sentence with a way forward.
        setStage({ at: "blocked", problem: error as ApiProblem });
      });
  };

  /** Ask the server to price the choice, then open the window on its order. */
  const start = (selected: { packId: string } | { amountInr: string }) => {
    setStage({ at: "idle" });
    intent.mutate(selected, {
      onSuccess: (order) => {
        // No order means no checkout: the bank-transfer reference renders instead.
        if (order.provider_order_id !== null) pay({ ...order, provider_order_id: order.provider_order_id });
      },
    });
  };

  const { reset } = intent;
  /** Drop the order and go back to the packs, with what was chosen still chosen. */
  const back = useCallback(() => {
    reset();
    setStage({ at: "idle" });
  }, [reset]);
  const { drop } = paymentWindow;
  const pricing = intent.isPending;
  /** The drawer was closed. A window that has not opened yet must not open over the page: an
      order still being made is dropped, one already made is kept to be paid later. */
  const leave = useCallback(() => {
    if (pricing) back();
    drop();
    setStage(whileOpening({ at: "idle" }));
  }, [pricing, back, drop]);
  /** A new payment, with nothing chosen. */
  const clear = useCallback(() => {
    back();
    setChoice("");
    setAmount("");
    setMonthly("");
  }, [back]);

  return {
    stage,
    landing,
    order: intent.data ?? null,
    intentError: intent.error,
    intentStatus: intentFeedback.status,
    confirmError: confirm.error,
    choice,
    setChoice,
    amount,
    setAmount,
    monthly,
    setMonthly,
    pay,
    start,
    back,
    leave,
    clear,
  };
}

export type TopUpPayment = ReturnType<typeof useTopUpPayment>;
