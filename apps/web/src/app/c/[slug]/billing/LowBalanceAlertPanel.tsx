"use client";

import { Mail } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowCards, RowInfo, SentenceCard, SentenceRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, hasNonZeroDigit } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { formatPayableINR } from "@/lib/numberDisplay";
import { rupeeFault } from "@/lib/api/credits";
import { useOwnAccess } from "@/lib/api/hooks";
import { useSetLowBalanceAlert, type Wallet } from "@/lib/api/wallet";

import { FoldSection } from "../campaigns/FoldSection";
import { RowValue } from "@/components/console/rowValue";
import { say, sayWith } from "@/lib/words/say";
import { MoneySetting } from "./MoneySetting";

/** Only the warning line's two fields: the panel reads nothing else of the wallet. */
export type AlertLine = Pick<Wallet, "low_balance_threshold_inr" | "low_balance_alert_chosen">;

/**
 * THE LOW-CREDIT WARNING LINE. The owner is emailed, and the dashboard says so, when the
 * balance falls below it. "0" stops that warning; the one that says credit has RUN OUT is
 * always sent, because that is when calls stop. Money stays a decimal string (hard rule 7).
 */
export function LowBalanceAlertPanel({ session, wallet }: { session: Session; wallet: AlertLine }) {
  const write = useOwnAccess(session, "org:manage", say("change the low-credit warning"));
  const save = useSetLowBalanceAlert(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const on = hasNonZeroDigit(wallet.low_balance_threshold_inr);
  const line = formatPayableINR(wallet.low_balance_threshold_inr);
  const puttingBack = save.variables === null;

  const chip = (said: string) => (
    <MoneySetting
      name={say("Low-credit email")}
      label={say("Warn me below")}
      saved={wallet.low_balance_threshold_inr}
      canChange={write.allowed}
      problem={(draft) => {
        const fault = rupeeFault(draft);
        return fault === "missing" || fault === "shape" ? say("Enter an amount, or 0 to stop this warning.") : null;
      }}
      hint={(draft) =>
        rupeeFault(draft) === "zero"
          ? say("Only the warning that credit has run out will be sent.")
          : wallet.low_balance_alert_chosen
            ? say("Your own choice. 0 stops this email.")
            : say("WHYB Voice's usual line, {line}. 0 stops this email.", { line })
      }
      status={puttingBack ? "idle" : feedback.status}
      error={puttingBack ? null : save.error}
      onSave={(sum, done) => save.mutate(sum, { onSuccess: done })}
    >
      {said}
    </MoneySetting>
  );

  return (
    <FoldSection
      id="low-credit-email"
      title={say("Low-credit email")}
      tone="details"
      icon={Mail}
      value={<RowValue>{on ? say("Below {line}", { line }) : say("Off")}</RowValue>}
      done={on}
    >
      <RowCards>
        <SentenceCard title={say("Low-credit email")}>
          <SentenceRow
            icon={Mail}
            place="festival"
            endBelow
            end={
              write.allowed && wallet.low_balance_alert_chosen ? (
                <button
                  type="button"
                  className={`${TEXT_ACTION} mx-0 max-sm:-ml-2 sm:-mr-2`}
                  aria-disabled={save.isPending || undefined}
                  onClick={() => {
                    if (!save.isPending) feedback.run(null);
                  }}
                >
                  {save.isPending && puttingBack ? say("Saving…") : say("Use the usual amount")}
                </button>
              ) : null
            }
          >
            {on ? (
              <>
                {write.allowed
                  ? sayWith("Email me when credit falls below {line}", { line: chip(line) })
                  : sayWith("Email the billing address when credit falls below {line}", { line: chip(line) })}
              </>
            ) : (
              <>{sayWith("The low-credit email is {off}", { off: chip(say("off")) })}</>
            )}
            <RowInfo about={say("the low-credit email")}>
              <p>{say("It goes to your billing address, and this dashboard says it too.")}</p>
              <p>{say("You are always emailed when credit runs out, because calls stop then.")}</p>
            </RowInfo>
            {!write.allowed && write.reason ? (
              <span className="mt-0.5 block text-meta leading-snug text-ink-muted">{write.reason}</span>
            ) : null}
            <OpenUnder open={puttingBack && save.error != null}>
              <ProblemNotice error={save.error} />
            </OpenUnder>
          </SentenceRow>
        </SentenceCard>
      </RowCards>
    </FoldSection>
  );
}
