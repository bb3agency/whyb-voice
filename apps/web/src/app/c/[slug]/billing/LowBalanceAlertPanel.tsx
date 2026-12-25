"use client";

import { useEffect, useState } from "react";
import { Mail } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { MoneyInput } from "@/components/arc/money-input";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD_HINT, ProblemNotice, hasNonZeroDigit } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { formatPayableINR } from "@/lib/numberDisplay";
import { rupeeFault, sameRupees } from "@/lib/api/credits";
import { useWriteAccess } from "@/lib/api/hooks";
import { useSetLowBalanceAlert, type Wallet } from "@/lib/api/wallet";

import { FoldSection } from "../campaigns/FoldSection";
import { RowValue } from "@/components/console/rowValue";

/**
 * THE LOW-CREDIT WARNING LINE. The owner is emailed, and the dashboard says so, when the
 * balance falls below it. "0" stops that warning; the one that says credit has RUN OUT is
 * always sent, because that is when calls stop. Money stays a decimal string (hard rule 7).
 *
 * A row beside auto top-up: the line it is set to is on the folded row.
 */
/** Only the warning line's two fields: the panel reads nothing else of the wallet. */
export type AlertLine = Pick<Wallet, "low_balance_threshold_inr" | "low_balance_alert_chosen">;

export function LowBalanceAlertPanel({ session, wallet }: { session: Session; wallet: AlertLine }) {
  const write = useWriteAccess(session, "org:manage", "change the low-credit warning");
  const save = useSetLowBalanceAlert(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [line, setLine] = useState(wallet.low_balance_threshold_inr);
  useEffect(() => setLine(wallet.low_balance_threshold_inr), [wallet.low_balance_threshold_inr]);

  const fault = rupeeFault(line);
  const problem = fault === "missing" || fault === "shape" ? "Enter an amount, or 0 to stop this warning." : null;
  const off = fault === "zero";
  const on = hasNonZeroDigit(wallet.low_balance_threshold_inr);
  const puttingBack = save.variables === null;
  const changed = problem !== null || !sameRupees(line, wallet.low_balance_threshold_inr);

  return (
    <FoldSection
      id="low-credit-email"
      title="Low-credit email"
      tone="details"
      icon={Mail}
      value={<RowValue>{on ? `Below ${formatPayableINR(wallet.low_balance_threshold_inr)}` : "Off"}</RowValue>}
      done={on}
      hint="Emails the owner when credit drops below this"
    >
      <div className="space-y-3 sm:max-w-md">
        <MoneyInput
          label="Warn me below"
          value={line}
          onChange={setLine}
          disabled={!write.allowed}
          error={problem ?? undefined}
          hint={
            off
              ? "Only the warning that credit has run out will be sent."
              : wallet.low_balance_alert_chosen
                ? "Your own choice. Running out is always emailed."
                : `WHYB Voice's usual line, ${formatPayableINR(wallet.low_balance_threshold_inr)}. Running out is always emailed.`
          }
        />
        {write.allowed ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {/* Always here, greyed with nothing to save: if it went when it worked, the link
                beside it would slide under the finger and undo the save. */}
            <ActionButton
              variant="secondary"
              status={puttingBack ? "idle" : feedback.status}
              disabled={!changed || problem !== null}
              successLabel="Saved"
              onClick={() => feedback.run(line)}
            >
              Save
            </ActionButton>
            {wallet.low_balance_alert_chosen && (
              <button
                type="button"
                className={TEXT_ACTION}
                aria-disabled={save.isPending || undefined}
                onClick={() => {
                  if (!save.isPending) feedback.run(null);
                }}
              >
                {save.isPending && puttingBack ? "Saving…" : "Use the usual amount"}
              </button>
            )}
          </div>
        ) : (
          <p className={FIELD_HINT}>{write.reason}</p>
        )}
        {save.error ? <ProblemNotice error={save.error} /> : null}
      </div>
    </FoldSection>
  );
}
