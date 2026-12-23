"use client";

import { useEffect, useRef } from "react";

import { FIELD_INLINE } from "@/components/ui";
import { currentISTMonth } from "@/lib/api/invoice";

/**
 * Which billing month a page shows. The box keeps what is being typed and passes on whole months up
 * to this one only: its own Clear button sends "", and a browser that draws it as plain text sends
 * each half-typed month, and either asked the server for a month that does not exist.
 */
export function MonthField({
  month,
  onChange,
  label = "Billing month",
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
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(next) && next <= latest) onChange(next);
      }}
      onBlur={(event) => {
        event.target.value = month;
      }}
      className={FIELD_INLINE}
      aria-label={label}
    />
  );
}
