"use client";

import { useIsMutating } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import {
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
  formatINRExact,
} from "@/components/ui";
import { ChevronLeft, History, Layers, Plus } from "lucide-react";

import { LeaveDraftDialog } from "@/components/admin/leaveDraft";
import { Chooser, ChooserItem } from "@/components/console/chooser";
import { Drawer } from "@/components/console/drawer";
import { Panel } from "@/components/console/panel";
import { RowBody } from "@/components/console/rowValue";
import { useBillingMonth } from "@/components/monthField";
import { useAdminAccess } from "@/app/admin/access";
import { PanelBoundary } from "@/app/admin/PanelBoundary";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { ActionButton } from "@/components/arc/feedback";
import { adminSession, useTenant } from "@/lib/api/admin";
import { isPrepaid } from "@/lib/api/billing";
import {
  entryLabel,
  useCredits,
  useRecordAdjustment,
  useRecordRestatement,
  useRecordTopUp,
  type Credits,
} from "@/lib/api/credits";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";
import { formatISTDayShort } from "@/lib/istTime";

import { ClientRow, ClientRows, ClientTab, HeaderActions, RowParts } from "../clientRows";
import { PlatformFeeRow } from "../commercials/PlatformFeePanel";
import { TermsRow } from "../commercials/TermsRow";
import { InvoiceRow } from "../invoice/InvoiceScreen";
import { MonthMoneyRow } from "../MonthMoney";
import { SpendCapRow } from "../SpendCapPanel";
import { SpendRow } from "../spend/SpendScreen";
import { ROW } from "../tenantSections";
import { ACT_TITLE, type Act } from "./acts";
import { CommitmentRow } from "./CommitmentPanel";
import { CorrectionForm } from "./CorrectionForm";
import { GrantPanel } from "./GrantPanel";
import { PaidStatusRow } from "./PaidStatusPanel";
import { PriceRow } from "./PricePanel";
import { RecordForm } from "./RecordForm";
import { RefundPanel } from "./RefundPanel";
import { RestatementForm } from "./RestatementForm";
import { TrialRow } from "./TrialPanel";
import { CreditLots, WalletHistory } from "./WalletHistory";
import { CorrectionCard, LedgerUnreadable, WalletFigures } from "./WalletSummary";

/**
 * MONEY: keep this client's wallet right (see what is on it, record money that arrived, and repair a
 * wrong entry by appending one), and beside it what it pays, on what terms, and what it earns us.
 *
 * Every write on the wallet opens in a drawer over the rows, one at
 * a time, so the ledger an operator is about to append to stays in view behind the form.
 * Each form keeps its double keying, its typed confirmation and its blast radius above its
 * button exactly as before — moving a control into a drawer changes where it is, never what
 * it asks of the person pressing it.
 *
 * THE WRITES ARE WITHHELD WHEN THE LEDGER CANNOT BE READ. A failed read must not render as
 * "nothing on this wallet" (also a REAL state, and the one an operator acts on by
 * crediting), and a write form over a ledger nobody can see removes the check that catches
 * a payment a colleague recorded ten minutes ago. So `unreadable` renders no write control.
 *
 * The three money mutations live HERE rather than inside their forms: a successful write
 * invalidates the read, and a mutation held in a form the re-read remounts would lose its
 * own receipt at the moment the write landed.
 */
export function MoneyTab({ tenantId, at }: { tenantId: string; at: string }) {
  // The tenant layout has already resolved this read; a cache hit.
  const tenant = useTenant(tenantId).data;
  const ledger = useCredits(adminSession(), tenantId);
  const save = useRecordTopUp(adminSession(), tenantId);
  const correct = useRecordAdjustment(adminSession(), tenantId);
  const restate = useRecordRestatement(adminSession(), tenantId);
  // Each form shows the refusal under its own button, and its receipt beside it.
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const correctFeedback = useActionFeedback(correct, { errorDisplay: "inline" });
  const restateFeedback = useActionFeedback(restate, { errorDisplay: "inline" });
  // All `admin:tenants`, each with its own sentence: a restriction note has to name the
  // control it sits under, or an operator cannot tell which button it is about.
  const write = useAdminAccess("admin:tenants", "record a payment on this client's wallet");
  const amend = useAdminAccess("admin:tenants", "correct an entry on this client's wallet");
  const uprate = useAdminAccess("admin:tenants", "restate a payment on this client's wallet");
  const asked = useSearchParams()?.get("act") ?? null;
  const [act, setAct] = useState<Act | null>(asked === "record" ? { kind: "record" } : null);
  // Out of the address once opened, or a reload would open the form again over a finished payment.
  // The header's menu asks for it from this tab too.
  useEffect(() => {
    if (asked === null) return;
    if (asked === "record") setAct((now) => now ?? { kind: "record" });
    window.history.replaceState(null, "", window.location.pathname);
  }, [asked]);
  /** Opens a write. What the last one answered belongs to it, and would sit above an empty form. */
  const open = (next: Act) => {
    resetIfSettled(save);
    resetIfSettled(correct);
    resetIfSettled(restate);
    setAct(next);
  };

  const state = ledgerState(ledger, act !== null);

  // One month for the spend and the invoice: a month chosen in one is the month of the other.
  const [month, setMonth] = useBillingMonth();

  // Tests render this page without the tenant layout; the layout owns the real guards.
  if (!tenant)
    return (
      <Panel>
        <Skeleton rows={6} />
      </Panel>
    );
  const clientName = tenant.name;

  // A reason means the answer is in and it is no; while it is awaited nothing is greyed.
  const refused = write.reason !== null;
  const wallet = state.status === "read" ? state.wallet : null;
  const withheld = state.status === "unreadable";
  return (
    <ClientTab
      tenantId={tenantId}
      tab="Money"
      at={at}
      // A client the limit has stopped is why somebody opens this address.
      opens={at === "/spend" && tenant.capped ? [ROW.limit, ROW.spend] : undefined}
    >
      {/* First, so that a row opened on arrival is what the assistant is told about. */}
      <WalletSurface clientName={clientName} state={state} />
      {wallet && (
        <HeaderActions>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            disabled={refused}
            onClick={() => open({ kind: "choose" })}
          >
            Fix or adjust
          </button>
          <button
            type="button"
            className={PRIMARY_BUTTON}
            disabled={refused}
            onClick={() => open({ kind: "record" })}
          >
            <Plus aria-hidden className="h-4 w-4" />
            Record a payment
          </button>
        </HeaderActions>
      )}

      {wallet && refused && (
        <Panel>
          <RestrictionNote reason={write.reason} />
        </Panel>
      )}

      {ledger.error && (
        <Panel>
          <ProblemNotice what="The credit history did not load." error={ledger.error} onRetry={() => ledger.refetch()} />
        </Panel>
      )}
      {withheld && <LedgerUnreadable />}

      <PanelBoundary title="The figures">
        <WalletFigures wallet={wallet} tenant={tenant} />
      </PanelBoundary>

      <ClientRows>
        <ClientRow
          id={ROW.history}
          title="Wallet history"
          tone="settings"
          icon={History}
          failed={withheld}
          value={wallet ? lastEntry(wallet) : null}
          hint="Every line is permanent. Fix a mistake by adding an entry."
        >
          <RowParts>
            {wallet ? (
              <WalletHistory wallet={wallet} onAct={refused ? null : open} />
            ) : withheld ? null : (
              <Skeleton rows={6} />
            )}
            {/* On every branch: it depends on no read, and the operator most likely to need it is
                the one who has just credited the wrong account and come back to a screen that
                will not load. */}
            <CorrectionCard />
          </RowParts>
        </ClientRow>
        <ClientRow
          id="credit-by-purchase"
          title="Credit by purchase"
          tone="add"
          icon={Layers}
          failed={withheld}
          value={wallet ? (wallet.lots.length === 0 ? "None open" : `${wallet.lots.length} open, oldest first`) : null}
          hint="What the balance is made of."
        >
          <RowBody>{wallet ? <CreditLots wallet={wallet} /> : withheld ? null : <Skeleton rows={3} />}</RowBody>
        </ClientRow>
        {/* What is given or sold to a client is not decided over a wallet nobody can see. */}
        {!withheld && (
          <>
            <PriceRow
              tenantId={tenantId}
              clientName={clientName}
              heldInr={wallet && wallet.lots.length > 0 ? wallet.balance_inr : null}
              ready={wallet !== null}
            />
            <CommitmentRow tenantId={tenantId} clientName={clientName} />
            <PaidStatusRow tenantId={tenantId} clientName={clientName} />
          </>
        )}
        <PlatformFeeRow tenantId={tenantId} />
        <TermsRow tenantId={tenantId} clientName={clientName} prepaid={isPrepaid(tenant.plan_tier)} />
        <SpendCapRow tenantId={tenantId} slug={tenant.slug} directoryCapped={tenant.capped} />
        <SpendRow tenantId={tenantId} month={month} onMonth={setMonth} />
        <MonthMoneyRow tenantId={tenantId} />
        <InvoiceRow tenantId={tenantId} month={month} onMonth={setMonth} />
        {!withheld && <TrialRow tenantId={tenantId} clientName={clientName} />}
      </ClientRows>

      {wallet && (
        <Drawer
          open={act !== null}
          onClose={() => setAct(null)}
          title={act ? ACT_TITLE[act.kind] : ""}
          description={clientName}
          width="lg"
        >
          {act && act.kind !== "choose" && act.kind !== "record" && (
            <BackToChoices onBack={() => open({ kind: "choose" })} />
          )}
          {act && (
            <ActBody
              act={act}
              onClose={() => setAct(null)}
              wallet={wallet}
              tenantId={tenantId}
              clientName={clientName}
              onAct={open}
              mutations={{ save, correct, restate }}
              statuses={{
                save: saveFeedback.status,
                correct: correctFeedback.status,
                restate: restateFeedback.status,
              }}
              access={{ write, amend, uprate }}
            />
          )}
        </Drawer>
      )}
    </ClientTab>
  );
}

/** "Last: call, ₹96.50, 14 Dec": the newest line of the wallet. */
function lastEntry(wallet: Credits): string {
  const newest = wallet.entries[0];
  if (!newest) return "No entries yet";
  const charge = newest.reason === "usage";
  const words = entryLabel(newest);
  const amount = formatINRExact(charge ? newest.delta_inr.replace(/^-/, "") : newest.delta_inr);
  return `Last: ${words.charAt(0).toLowerCase()}${words.slice(1)}, ${amount}, ${formatISTDayShort(newest.occurred_at)}`;
}

/**
 * THE WALLET, DECLARED TO THE ASSISTANT: who and what is on it. An open row declares itself over this
 * one, and the top-up form pushes its own surface (with its money fields read-only) while its drawer
 * is open.
 */
function WalletSurface({ clientName, state }: { clientName: string; state: LedgerState }) {
  useCopilotSurface({
    route: "/admin/tenants/{id}/credits",
    title: "Credits",
    realm: "admin",
    fields: [],
    facts:
      state.status === "read"
        ? [
            { key: "client", label: "Client", value: clientName },
            { key: "balance_inr", label: "Calling credit on the ledger now (₹)", value: state.wallet.balance_inr },
            { key: "paid_inr", label: "Paid for, lifetime (₹)", value: state.wallet.paid_inr },
            { key: "granted_inr", label: "Given, lifetime (₹)", value: state.wallet.granted_inr },
            { key: "is_low", label: "Below the low-balance line", value: state.wallet.is_low ? "yes" : "no" },
          ]
        : [
            { key: "client", label: "Client", value: clientName },
            {
              key: "wallet",
              label: "The wallet",
              value: state.status === "unreadable" ? "could not be read" : "still loading",
            },
          ],
    apply: noFill,
  });
  return null;
}

/**
 * The wallet as this screen may know it — three states, never a fourth. A balance of ₹0 and
 * a balance we could not read are OPPOSITE facts, and `Credits | undefined` collapses them.
 * Error FIRST: a refetch that fails leaves the previous `data` in place, and a stale balance
 * rendered as the current one is the same lie as an invented one. The exception is while a write
 * is open: taking it away would drop what was typed, and the receipt of a refund or a gift that
 * has just gone through, and the next thing done would be to send it again. The error shows above.
 */
type LedgerState =
  | { status: "loading" }
  | { status: "unreadable" }
  | { status: "read"; wallet: Credits };

function ledgerState(
  query: { data: Credits | undefined; isError: boolean },
  writing: boolean,
): LedgerState {
  if (query.isError && !(writing && query.data)) return { status: "unreadable" };
  if (!query.data) return { status: "loading" };
  return { status: "read", wallet: query.data };
}

/** The way back to the list of fixes, asking first when this one already holds typed words. */
function BackToChoices({ onBack }: { onBack: () => void }) {
  const [asking, setAsking] = useState(false);
  // A refund or a gift on its way answers to its own form: left now, the receipt is lost, and the
  // same gift given again from a new form is a second one.
  const sending = useIsMutating() > 0;
  return (
    <div className="mb-3">
      <ActionButton
        variant="text"
        disabled={sending}
        onClick={() => (hasOpenDrafts() ? setAsking(true) : onBack())}
      >
        <ChevronLeft aria-hidden className="h-3.5 w-3.5" />
        All fixes
      </ActionButton>
      {asking && !sending && <LeaveDraftDialog onStay={() => setAsking(false)} onLeave={onBack} />}
    </div>
  );
}

type Access = ReturnType<typeof useAdminAccess>;

function ActBody({
  act,
  wallet,
  tenantId,
  clientName,
  onAct,
  onClose,
  mutations,
  statuses,
  access,
}: {
  act: Act;
  onClose: () => void;
  wallet: Credits;
  tenantId: string;
  clientName: string;
  onAct: (act: Act) => void;
  mutations: {
    save: ReturnType<typeof useRecordTopUp>;
    correct: ReturnType<typeof useRecordAdjustment>;
    restate: ReturnType<typeof useRecordRestatement>;
  };
  statuses: { save: FeedbackStatus; correct: FeedbackStatus; restate: FeedbackStatus };
  access: { write: Access; amend: Access; uprate: Access };
}) {
  switch (act.kind) {
    case "choose":
      return <FixChooser onAct={onAct} />;
    case "record":
      return (
        <RecordForm
          clientName={clientName}
          wallet={wallet}
          save={mutations.save}
          status={statuses.save}
          write={access.write}
          onClose={onClose}
        />
      );
    case "correct":
      return (
        <CorrectionForm
          clientName={clientName}
          wallet={wallet}
          correct={mutations.correct}
          status={statuses.correct}
          write={access.amend}
          initialEntryId={act.entryId}
          onClose={onClose}
        />
      );
    case "restate":
      return (
        <RestatementForm
          clientName={clientName}
          wallet={wallet}
          restate={mutations.restate}
          status={statuses.restate}
          write={access.uprate}
          initialPaymentRef={act.paymentRef}
          onClose={onClose}
        />
      );
    case "refund":
      return (
        <RefundPanel
          clientName={clientName}
          wallet={wallet}
          tenantId={tenantId}
          session={adminSession()}
          initialPaymentRef={act.paymentRef}
          onClose={onClose}
        />
      );
    case "grant":
      return (
        <GrantPanel
          clientName={clientName}
          wallet={wallet}
          tenantId={tenantId}
          session={adminSession()}
          onClose={onClose}
        />
      );
  }
}

/**
 * WHICH WRITE, by the mistake or the decision in front of the operator. Each opens the same
 * form a row's menu opens, without a row chosen. An act with nothing to act on still opens:
 * its form says why in its own words rather than leaving a dead button to guess at.
 */
function FixChooser({ onAct }: { onAct: (act: Act) => void }) {
  const choices: { act: Act; line: string }[] = [
    { act: { kind: "correct" }, line: "Too much was credited: the wrong client, or more than arrived." },
    { act: { kind: "restate" }, line: "Too little was credited against a bank transfer." },
    { act: { kind: "refund" }, line: "Send a captured payment back through the payment provider." },
    { act: { kind: "grant" }, line: "Credit with no payment behind it." },
  ];
  return (
    <Chooser label="What needs fixing">
      {choices.map(({ act, line }) => (
        <ChooserItem
          key={act.kind}
          title={ACT_TITLE[act.kind]}
          description={line}
          onSelect={() => onAct(act)}
        />
      ))}
    </Chooser>
  );
}
