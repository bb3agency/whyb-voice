"use client";

import { useCallback, useEffect, useRef } from "react";

import { openRazorpayCheckout, type CheckoutRequest } from "@/lib/razorpayCheckout";

/**
 * The payment window, for as long as the person is where they asked for it.
 *
 * The order and the provider's script can take many seconds. Without this, somebody who had
 * closed the drawer or gone to another page got a payment window over it, for money they had
 * just decided not to pay. `drop` gives up a window that has not opened yet; leaving the page
 * does it by itself, and nothing asked for after that opens either.
 */
export function usePaymentWindow() {
  const asked = useRef(new AbortController());
  useEffect(() => {
    asked.current = new AbortController();
    return () => asked.current.abort();
  }, []);
  const open = useCallback(
    (request: Omit<CheckoutRequest, "signal">) =>
      openRazorpayCheckout({ ...request, signal: asked.current.signal }),
    [],
  );
  const drop = useCallback(() => {
    asked.current.abort();
    asked.current = new AbortController();
  }, []);
  return { open, drop };
}
