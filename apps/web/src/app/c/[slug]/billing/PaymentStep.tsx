"use client";

import type { ReactNode } from "react";
import { Clock3, CreditCard, TriangleAlert, Wallet, type LucideIcon } from "lucide-react";

import { CopyButton } from "@/components/interior/copy-button";
import { DoneMark, LightScene, SceneMark } from "@/components/light/lightScene";
import { MonoValue } from "@/components/ui";
import { Why } from "@/components/why";
import { GST_STATUS_SENTENCE } from "@/lib/gstStatus";
import type { LightName } from "@/lib/light/palettes";
import { formatPayableINR } from "@/lib/numberDisplay";
import { say } from "@/lib/words/say";

/** Where a payment stands, as its payer sees it. */
export type PaymentMoment =
  | "opening"
  | "open"
  | "unpaid"
  | "checking"
  | "adding"
  | "added"
  | "late"
  | "trouble";

/** Two short lines for each moment. `trouble` is told by its own notice. */
export const PAYMENT_WORDS = {
  opening: { get title() { return say("Opening the payment window"); }, get line() { return say("One moment."); } },
  open: { get title() { return say("Finish in the payment window"); }, get line() { return say("Your credit is added once you have paid."); } },
  unpaid: { get title() { return say("Not paid yet"); }, get line() { return say("Nothing has been charged."); } },
  checking: { get title() { return say("Confirming your payment"); }, get line() { return say("It takes a few seconds."); } },
  adding: { get title() { return say("Payment approved"); }, get line() { return say("Adding your credit…"); } },
  added: { get title() { return say("Credit added"); }, get line() { return say("It is on your balance now."); } },
  late: {
    get title() { return say("Taking longer than usual"); },
    get line() { return say("It shows under Unfinished payments until it lands."); },
  },
} as const;

const LOOK: Record<PaymentMoment, { light: LightName; icon: LucideIcon; busy?: boolean; warn?: boolean }> = {
  opening: { light: "sea", icon: CreditCard, busy: true },
  open: { light: "sea", icon: CreditCard },
  unpaid: { light: "sea", icon: Wallet },
  checking: { light: "sea", icon: CreditCard, busy: true },
  adding: { light: "sea", icon: Wallet, busy: true },
  added: { light: "garden", icon: Wallet },
  late: { light: "sunrise", icon: Clock3, warn: true },
  trouble: { light: "sunrise", icon: TriangleAlert, warn: true },
};

/**
 * One payment, from the window opening to the credit landing: what is being paid, and in two
 * lines where it stands. The reference and the GST note are a tap away while all is well, and the
 * reference is on the page once somebody may have to quote it.
 */
export function PaymentStep({
  at,
  amountInr,
  reference,
  balanceInr = null,
  children,
}: {
  at: PaymentMoment;
  amountInr: string;
  reference: string;
  /** What the account holds now, as the server says it. Shown once the credit has landed. */
  balanceInr?: string | null;
  /** What went wrong and what to do, or more about a slow payment. */
  children?: ReactNode;
}) {
  const { light, icon, busy, warn } = LOOK[at];
  const words = at === "trouble" ? null : PAYMENT_WORDS[at];
  const quote = at === "trouble" || at === "late";
  return (
    <div className="space-y-4">
      <LightScene light={light} short={at === "trouble"} mark={at === "added" ? <DoneMark /> : <SceneMark icon={icon} busy={busy} warn={warn} />}>
        <p className="mt-4 text-[3rem] font-semibold leading-none tracking-tight tabular-nums text-ink">
          {formatPayableINR(amountInr)}
        </p>
        {words ? (
          <div role="status" className="mt-4 text-balance">
            <p className="text-heading text-ink">{words.title}</p>
            <p className="mt-1 text-body text-ink-muted">
              {at === "added" && balanceInr !== null
                ? say("Your balance is {balance}", { balance: formatPayableINR(balanceInr) })
                : words.line}
            </p>
          </div>
        ) : null}
      </LightScene>
      {children}
      {quote ? (
        <Reference value={reference} />
      ) : (
        <Why label={say("Payment details")}>
          <Reference value={reference} />
          {at === "added" || at === "adding" ? null : <p>{GST_STATUS_SENTENCE}</p>}
        </Why>
      )}
    </div>
  );
}

/** Our reference only: the provider's own order id is ours to look up from it (OB-26). */
function Reference({ value }: { value: string }) {
  return (
    <p className="flex max-w-full items-center gap-1 text-meta text-ink-muted">
      <span className="min-w-0 break-all">
        {say("Reference")} <MonoValue>{value}</MonoValue>
      </span>
      <CopyButton value={value} label={say("Copy the reference")} />
    </p>
  );
}
