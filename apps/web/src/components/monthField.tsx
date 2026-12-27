"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { FIELD_INLINE } from "@/components/ui";
import { currentISTMonth } from "@/lib/api/invoice";
import { say } from "@/lib/words/say";

const WHOLE_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `path` with the month a page is showing, so the page it opens shows the same one. */
export function withMonth(path: string, month: string): string {
  return month === currentISTMonth() ? path : `${path}?month=${month}`;
}

/**
 * The billing month of a money page, kept in its address (`?month=`): closing November in December,
 * the board, each client's Spend and their Invoice stay on November, and so do Back and a reload.
 */
export function useBillingMonth(): [string, (month: string) => void] {
  const asked = useSearchParams()?.get("month") ?? "";
  const [month, setMonth] = useState(() =>
    WHOLE_MONTH.test(asked) && asked <= currentISTMonth() ? asked : currentISTMonth(),
  );
  const choose = (next: string) => {
    setMonth(next);
    window.history.replaceState(null, "", withMonth(window.location.pathname, next));
  };
  return [month, choose];
}

/**
 * Which billing month a page shows. The box keeps what is being typed and passes on whole months up
 * to this one only: its own Clear button sends "", and a browser that draws it as plain text sends
 * each half-typed month, and either asked the server for a month that does not exist.
 */
export function MonthField({
  month,
  onChange,
  label = say("Billing month"),
}: {
  month: string;
  onChange: (month: string) => void;
  /** The box's accessible name. */
  label?: string;
}) {
  const box = useRef<HTMLInputElement>(null);
  const latest = currentISTMonth();
  useEffect(() => {
    // It can be changed from elsewhere too.
    if (box.current) box.current.value = month;
  }, [month]);
  return (
    <input
      ref={box}
      type="month"
      max={latest}
      defaultValue={month}
      onChange={(event) => {
        const next = event.target.value;
        if (WHOLE_MONTH.test(next) && next <= latest) onChange(next);
      }}
      onBlur={(event) => {
        event.target.value = month;
      }}
      className={FIELD_INLINE}
      aria-label={label}
    />
  );
}
