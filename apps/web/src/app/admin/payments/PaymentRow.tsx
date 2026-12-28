import Link from "next/link";
import { Banknote, CreditCard, Landmark, Smartphone, Wallet, type LucideIcon } from "lucide-react";

import { StatusPill, sentenceCase } from "@/components/admin/kit";
import { CopyButton } from "@/components/interior/copy-button";
import { initialsOf } from "@/components/small";
import { SECONDARY_BUTTON_SM, formatINRExact, formatIST } from "@/components/ui";
import type { RecentPayment } from "@/lib/api/adminPayments";
import { lookup } from "@/lib/lookup";

/** Razorpay's own method codes, as a person writes them. */
const METHODS: Record<string, { words: string; icon: LucideIcon }> = {
  upi: { words: "UPI", icon: Smartphone },
  card: { words: "Card", icon: CreditCard },
  netbanking: { words: "Net banking", icon: Landmark },
  wallet: { words: "Wallet", icon: Wallet },
  emi: { words: "EMI", icon: CreditCard },
  paylater: { words: "Pay later", icon: Banknote },
};

/** Razorpay's payment states (razorpay.com/docs/payments/payments, "Payment life cycle"). */
const STATES: Record<string, { words: string; tone: "ok" | "warn" | "stop" | "neutral" }> = {
  captured: { words: "Paid", tone: "ok" },
  authorized: { words: "Approved, not collected yet", tone: "warn" },
  failed: { words: "Failed", tone: "stop" },
  refunded: { words: "Refunded", tone: "neutral" },
  created: { words: "Started", tone: "neutral" },
};

const NAME =
  "block truncate rounded-sm text-body font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";

/**
 * One payment as Razorpay holds it: who paid, how and when, how it stands, and the amount in a column
 * of its own. `payer` is null for a payment made outside our checkout, which has no client here.
 */
export function PaymentRow({
  payment,
  payer,
}: {
  payment: RecentPayment;
  payer: { name: string; href: string } | null;
}) {
  const method = payment.method ? lookup(METHODS, payment.method) : undefined;
  const state = lookup(STATES, payment.status) ?? { words: sentenceCase(payment.status), tone: "neutral" as const };
  const MethodIcon = method?.icon ?? Banknote;
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3.5 first:pt-1 last:pb-1 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto_5rem] lg:gap-x-5">
      <span aria-hidden className="grid size-10 place-items-center rounded-[34%] rounded-br-none bg-brand-soft text-meta font-semibold text-brand-strong dark:text-brand-bright">
        {payer ? initialsOf(payer.name) : "?"}
      </span>
      <div className="min-w-0">
        {payer ? (
          <Link href={payer.href} className={NAME}>
            {payer.name}
          </Link>
        ) : (
          <p className="truncate text-body font-semibold text-ink">No order record</p>
        )}
        <p className="text-meta text-ink-muted">{formatIST(new Date(payment.created_at * 1000).toISOString())}</p>
      </div>
      <div className="flex flex-col items-end gap-1 lg:order-4 lg:grid lg:grid-cols-[minmax(6.5rem,auto)_8rem] lg:items-center lg:gap-4">
        <p className="text-heading tabular-nums text-ink lg:order-2 lg:text-right">{formatINRExact(payment.amount_inr)}</p>
        <span className="lg:justify-self-start">
          <StatusPill tone={state.tone}>{state.words}</StatusPill>
        </span>
      </div>
      <div className="col-span-2 col-start-2 flex min-w-0 items-end justify-between gap-3 lg:contents">
        <div className="min-w-0 lg:order-3">
          <p className="flex items-center gap-1.5 text-body text-ink">
            <MethodIcon aria-hidden className="size-4 shrink-0 text-ink-muted" />
            <span>
              <span>{method?.words ?? (payment.method ? sentenceCase(payment.method) : "Method not given")}</span>
              {payment.international ? ", international" : ""}
            </span>
          </p>
          <p className="flex min-w-0 items-center gap-0.5 text-meta text-ink-muted">
            <span className="min-w-0 truncate font-mono">{payment.payment_id}</span>
            <CopyButton value={payment.payment_id} label="Copy the payment ID" />
          </p>
        </div>
        <span className="shrink-0 lg:order-5 lg:text-right">
          {payer && payment.status === "captured" ? (
            <Link href={payer.href} className={SECONDARY_BUTTON_SM} aria-label={`Refund ${payer.name}`}>
              Refund
            </Link>
          ) : null}
        </span>
      </div>
    </li>
  );
}
