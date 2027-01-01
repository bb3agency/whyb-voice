"use client";

import { Mic, PieChart } from "lucide-react";
import { useState, type ReactNode } from "react";

import { RowCards } from "@/components/callSentence";
import { Panel, PanelSections } from "@/components/console/panel";
import { RestrictionNote, formatINR } from "@/components/ui";
import type { CreditPacks } from "@/lib/api/billing";
import { useSpendSeries, type SpendWindowDays } from "@/lib/api/billingHistory";
import type { Session } from "@/lib/api/client";
import { useUsage } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useCreditUsage, useVoiceTierComparison } from "@/lib/api/voiceTiers";
import type { Wallet } from "@/lib/api/wallet";
import { formatINRExact } from "@/lib/numberDisplay";

import { FoldGroup, FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import type { DateChoice } from "@/components/console/dateChoice";
import { CostPerResult } from "./CostPerResult";
import { EVEN_ROWS, RowBody, RowValue } from "@/components/console/rowValue";
import { say } from "@/lib/words/say";
import { SpendOverTime } from "./SpendChart";
import { ByAgentAndCall, MonthCharges, MonthSoFar, OWNER_ONLY_SPENDING, planMinutesState } from "./UsageTab";
import { VoiceTiers } from "./VoiceTiers";
import { WhatCallsCost } from "./WhatCallsCost";
import { WhereItWent, whereItWentSoFar } from "./WhereItWent";
import { LotsPanel } from "./LotsPanel";
import { VOICE_TIERS, lotRate, tierRunway, type TierLabels, type WalletLots } from "./lots";

export const RATES_TITLE = () => say("Your rates");

/**
 * The Overview (`?tab=usage`), as rows that say what each part holds now and open in place (D-1205):
 * where the money went, what a result costs, the rates it is charged at, and then the account's own
 * settings and payments, which `BillingScreen` hands in as `children`.
 *
 * The wallet's own figures render only for a PREPAID account: an invoiced one has no credit to
 * draw down and no packs to price, and a rate card on its screen would be a price for
 * something it cannot buy.
 */
export function UsageView({
  session,
  slug,
  month,
  onMonthChange,
  billingAllowed,
  resultDates,
  wallet,
  lots,
  card,
  labels,
  children,
}: {
  session: Session;
  slug: string;
  month: string;
  onMonthChange: (month: string) => void;
  /** `billing:read`, or `null` while `/v1/me` is in flight. */
  billingAllowed: boolean | null;
  /** The dates of "Cost per result". */
  resultDates: DateChoice;
  wallet: Wallet | undefined;
  /** The credit, purchase by purchase; absent for an account with no wallet. */
  lots: WalletLots | undefined;
  card: CreditPacks | undefined;
  labels: TierLabels | undefined;
  /** The rows after these. */
  children?: ReactNode;
}) {
  const { href } = useClientRealm();
  return (
    <FoldGroup rows className={EVEN_ROWS}>
      {billingAllowed === false ? (
        <Panel>
          <RestrictionNote reason={OWNER_ONLY_SPENDING()} />
        </Panel>
      ) : (
        <WhereItWentRow
          session={session}
          slug={slug}
          month={month}
          onMonthChange={onMonthChange}
          allowed={billingAllowed}
          prepaid={wallet?.prepaid ?? false}
        />
      )}
      <CostPerResult
        session={session}
        allowed={billingAllowed}
        dates={resultDates}
        goalsHref={href(`/c/${slug}/settings/lead-details#how-calls-end`)}
      />
      {wallet?.prepaid && (
        <FoldSection
          id="rates"
          title={RATES_TITLE()}
          tone="script"
          icon={Mic}
          value={<RatesNow session={session} lots={lots} allowed={billingAllowed === true} />}
        >
          <RowCards>
            {billingAllowed === true && <VoiceTiers session={session} />}
            <LotsPanel lots={lots} card={card} labels={labels} agentsHref={href(`/c/${slug}/agents`)} />
            <WhatCallsCost card={card} labels={labels} />
          </RowCards>
        </FoldSection>
      )}
      {children}
    </FoldGroup>
  );
}

function WhereItWentRow({
  session,
  slug,
  month,
  onMonthChange,
  allowed,
  prepaid,
}: {
  session: Session;
  slug: string;
  month: string;
  onMonthChange: (month: string) => void;
  allowed: boolean | null;
  /** Only a wallet has credit that went somewhere; an invoiced month has its total. */
  prepaid: boolean;
}) {
  const [days, setDays] = useState<SpendWindowDays>(30);
  const series = useSpendSeries(session, { days }, { enabled: allowed === true });
  const usage = useUsage(session);
  const failed = (series.isError && !series.data) || (usage.isError && !usage.data);
  return (
    <FoldSection
      id="where-it-went"
      title={say("Where it went")}
      tone="materials"
      icon={PieChart}
      value={
        <RowValue chip={failed ? NOT_LOADED() : planMinutesState(usage.data)}>
          {allowed && prepaid ? (
            <CreditSoFar session={session} />
          ) : usage.data ? (
            say("{monthCharges} so far this month", { monthCharges: formatINR(usage.data.month_charges_inr) })
          ) : null}
        </RowValue>
      }
    >
      <RowBody>
        <PanelSections>
          {allowed && prepaid ? <WhereItWent session={session} /> : null}
          <SpendOverTime series={series} days={days} onDays={setDays} />
          <MonthSoFar session={session} />
          <div className="py-0!">
            <MonthCharges session={session} slug={slug} />
            <ByAgentAndCall session={session} slug={slug} month={month} onMonthChange={onMonthChange} />
          </div>
        </PanelSections>
      </RowBody>
    </FoldSection>
  );
}

function CreditSoFar({ session }: { session: Session }) {
  const credit = useCreditUsage(session);
  return credit.data ? whereItWentSoFar(credit.data.this_month) : credit.isError ? NOT_LOADED() : null;
}

/** What the next minute costs on each voice: the oldest purchase's rates, or today's with no credit. */
function RatesNow({ session, lots, allowed }: { session: Session; lots: WalletLots | undefined; allowed: boolean }) {
  const next = lots?.lots[0];
  const rates =
    lots && next
      ? VOICE_TIERS.flatMap((tier) => {
          const named = tierRunway(lots, tier);
          return named ? [`${named.label} ${formatINRExact(lotRate(next, tier))}`] : [];
        })
      : [];
  return (
    <RowValue>
      {rates.length > 0 ? say("{join} a minute", { join: rates.join(", ") }) : allowed ? <TodaysRates session={session} /> : null}
    </RowValue>
  );
}

function TodaysRates({ session }: { session: Session }) {
  const comparison = useVoiceTierComparison(session);
  if (comparison.isError) return NOT_LOADED();
  if (!comparison.data) return null;
  const offered = comparison.data.tiers.filter((tier) => tier.offered);
  if (offered.length === 0) return null;
  return say("{join} a minute", { join: offered.map((tier) => `${tier.label} ${formatINRExact(tier.your_inr_per_min ?? tier.from_inr_per_min)}`).join(", ") });
}
