import type { InputHTMLAttributes } from "react";

import { FIELD_GROUP, FIELD_GROUP_AFFIX, FIELD_GROUP_INPUT } from "@/components/ui";

/**
 * A rupee box for a ledger entry or a rate: the ₹ is drawn, and what is typed is kept exactly
 * as typed. `MoneyInput` rewrites "5000" to "5000.00" and stops at two decimals; a ledger entry
 * sends, and compares by double keying, the string as it was typed, and a rate has four decimals.
 */
export function RupeeInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "type">) {
  return (
    <div className={`mt-1 ${FIELD_GROUP} ${props.disabled ? "bg-surface-muted" : ""}`}>
      <span aria-hidden className={FIELD_GROUP_AFFIX}>
        ₹
      </span>
      <input
        inputMode="decimal"
        autoComplete="off"
        {...props}
        type="text"
        className={`${FIELD_GROUP_INPUT} pl-10 tabular-nums disabled:cursor-not-allowed disabled:text-ink-faint`}
      />
    </div>
  );
}
