"use client";

import { sentenceCase } from "@/components/admin/kit";
import { NoticeBox, formatINRExact } from "@/components/ui";
import { InfoTip } from "@/components/console/infoTip";
import { Metric, MetricRow } from "@/components/console/metric";
import { Panel } from "@/components/console/panel";
import { Why } from "@/components/why";
import { useMargin, type TenantSummary } from "@/lib/api/admin";
import type { Credits } from "@/lib/api/credits";
import { isZeroMoney, marginPctLabel } from "@/lib/api/spend";
import { formatPayableINR } from "@/lib/numberDisplay";

import { FoldedPanel } from "../FoldedPanel";

/**
 * THE WALLET AT A GLANCE: the balance as the SERVER computed it (never re-derived from the
 * deltas), beside it the two lifetime figures the founder's guardrail keeps apart (what this
 * wallet has been PAID for and what it has been GIVEN), and what this month leaves us.
 */
export function WalletFigures({ wallet, tenant }: { wallet: Credits | null; tenant: TenantSummary }) {
  const margin = useMargin(tenant.id);
  const balance = wallet?.balance_inr.trim() ?? "";
  const spent = wallet !== null && (balance.startsWith("-") || isZeroMoney(balance));
  // Null minutes beside a credit: a trial is running, and nothing of it is paid from this wallet.
  const onTrial = tenant.minutes_left === null && tenant.credit_inr !== null;
  const losing = margin.data?.paid_margin_inr?.trim().startsWith("-") === true;
  const amount = (value: string | undefined) => (value === undefined ? "—" : formatPayableINR(value));
  return (
    <section aria-label="Wallet" className="space-y-4">
      <MetricRow className="gap-3! border-b-0 pb-0!">
        <Metric
          place="green"
          label="Credit left"
          value={amount(wallet?.balance_inr)}
          tone={spent ? "danger" : wallet?.is_low ? "warn" : "default"}
          hint={
            onTrial
              ? "No minutes during a trial: the calling is on us."
              : undefined
          }
        />
        <Metric place="festival" label="Paid so far" value={amount(wallet?.paid_inr)} />
        <Metric place="evening" label="Given free" value={amount(wallet?.granted_inr)} />
        <Metric
          place="sea"
          label="Margin this month"
          tone={losing ? "danger" : "default"}
          status={losing ? { tone: "stop", label: "Losing money" } : undefined}
          value={margin.data?.paid_margin_pct == null ? "—" : `${margin.data.paid_margin_pct}%`}
          // Nothing billed yet and nothing made are different facts, so no 0% is written for either.
          hint={
            margin.isError
              ? "Did not load"
              : margin.data && margin.data.paid_margin_pct == null
                ? sentenceCase(marginPctLabel(null, margin.data.trial_in_month))
                : undefined
          }
        />
      </MetricRow>

      {/* `is_low` is the SERVER's verdict (`billing.service.LOW_BALANCE_INR`), displayed and
          never computed here: a console that decided what counts as low would eventually
          disagree with the gate that actually stops the dialling. EVERY client,
          and BOTH directions (D-551, D-577) — guarded by `tests/credit_stop_copy_test.py`. */}
      {wallet?.is_low && !onTrial && (
        <Panel>
        <NoticeBox
          tone="warn"
          title={`Below the low-balance line of ${formatINRExact(wallet.low_balance_threshold_inr)}`}
          info="Callers hear a short apology with no reason."
          infoLabel="the low-balance line"
        >
          At zero or below, outgoing calls are refused and the agents stop answering incoming
          ones. Record the payment and both start again.
        </NoticeBox>
        </Panel>
      )}
    </section>
  );
}

/**
 * THE LEDGER WE COULD NOT READ, said as itself — and every write withheld with it.
 *
 * Not "no entries", not "₹0", and not a form beside an empty table: crediting against a
 * ledger nobody can see removes the one check that catches a payment a colleague recorded
 * ten minutes ago, on a write that cannot be taken back.
 */
export function LedgerUnreadable() {
  return (
    <Panel>
    <NoticeBox
      tone="warn"
      title="This wallet did not load, so nothing can be credited to it here"
    >
      <p>
        The balance is unknown, not zero. Try again above.{" "}
        <InfoTip label="the missing forms">
          Without the history nobody can see whether a payment is already credited, and no entry
          can be removed afterwards.
        </InfoTip>
      </p>
      <p className="mt-2 text-meta">
        Client blocked and this will not load? Use the top-up payments runbook:{" "}
        <span className="break-all font-mono">runbooks/topup-payments.md</span>.
      </p>
    </NoticeBox>
    </Panel>
  );
}

/**
 * WHICH remedy, for which mistake — named where an operator looks for it, which is after
 * the mistake. On every branch (it depends on no read), word for word, with the three cases behind
 * the closed panel; the rule itself is said once, behind the history's ⓘ: the
 * instinct on finding a wrong credit is to look for an edit or a delete, there is none
 * (`scripts/check_ledger_immutability.py`), and it carries the guarded credit-stop
 * sentence. The duplicate case belongs to the reconciliation script, because a duplicate is
 * DETECTED rather than reported — its key is a fingerprint no operator can type.
 */
export function CorrectionCard() {
  return (
    <FoldedPanel title="If a credit was wrong" subtitle="What to do for each mistake.">
      <ul className="max-w-[80ch] space-y-3 text-body text-ink-muted">
        <li>
          <span className="font-semibold text-ink">Too much was credited.</span> Press Fix or adjust, then{" "}
          <span className="font-semibold">Correct a wrong entry</span>. The balance may go below zero: outgoing calls stop and their agents stop answering incoming ones until you add credit
          back.{" "}
          <Why inline about="Too much was credited">
            It cancels at most what that entry put in, sets the direction itself, and clicking twice
            corrects once.
          </Why>
        </li>
        <li>
          <span className="font-semibold text-ink">Too little was credited.</span> Press Fix or adjust,
          then <span className="font-semibold">A payment was for more than we recorded</span>, and type
          the total the bank moved. Never add the difference under a made-up reference like{" "}
          <span className="font-mono">UTR-123-part2</span>: the wallet would show two payments where the
          bank shows one.
        </li>
        <li>
          <span className="font-semibold text-ink">The same payment credited twice.</span> Ask
          engineering to run the reconciliation tool for this client.{" "}
          <Why inline about="The same payment credited twice">
            It finds the duplicate by the exact rows involved, checks before it changes anything, and
            deletes nothing.
          </Why>
        </li>
      </ul>
      <p className="mt-3 text-meta text-ink-muted">
        Full list: &ldquo;What NOT to do&rdquo; in the top-up payments runbook,{" "}
        <span className="break-all font-mono">runbooks/topup-payments.md</span>.
      </p>
    </FoldedPanel>
  );
}
