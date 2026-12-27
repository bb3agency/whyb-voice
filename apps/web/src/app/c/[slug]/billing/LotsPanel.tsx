"use client";

import { RefreshCw, Users } from "lucide-react";
import Link from "next/link";

import { RowInfo, SentenceCard, SentenceRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { formatINR, formatISTDate } from "@/components/ui";
import type { CreditPacks } from "@/lib/api/billing";
import { voiceNotOffered, voiceNotOfferedNotice } from "@/lib/api/rateCard";
import { formatINRExact } from "@/lib/numberDisplay";
import { say, sayWith } from "@/lib/words/say";

import { isVoiceTier, lotRate, type TierLabels, type WalletLot, type WalletLots } from "./lots";

/**
 * THE LOT QUEUE: what credit is left, at which rates, in the order it will be spent; and where the
 * voice that decides between the two rates is chosen.
 *
 * Under D-547 a balance is no longer one number with one price: each purchase freezes the two
 * per-minute rates it was sold at and credit is spent oldest purchase first, so a wallet can hold
 * several rates at once. A screen showing only the rupee total would be arithmetically right and
 * commercially blind: a client who bought before a price change cannot see which price their next
 * call is charged at. The rows are in spend order (the server sends them that way, and `consume`
 * walks the same queue), so the first row is what the NEXT call is charged at and says so.
 *
 * Each rate is printed beside the SERVER's own name for its quality (`lots.ts`), and picked by that
 * same entry's `voice_tier`, so a rate can never stand beside the other voice's name whatever order
 * the server sends. A quality this browser cannot price is left out: an absent figure renders as
 * absent (D-458). Every figure is an exact decimal string formatted from its digits, a minute's
 * price to the paisa.
 *
 * With no open purchase there are no purchase rows: the calling credit panel already says that the
 * balance is empty, or what is owed and what clears it.
 */
export function LotsPanel({
  lots,
  card,
  labels,
  agentsHref,
}: {
  lots: WalletLots | undefined;
  /** The pack card, for the voice that is not offered; absent where prices may not be read. */
  card: CreditPacks | undefined;
  labels: TierLabels | undefined;
  agentsHref: string;
}) {
  const notOffered = notOfferedSentence(card, labels);
  return (
    <SentenceCard title={say("Your credit and voices")} listId="credit-by-purchase">
      {lots?.lots.map((lot, index) => (
        <SentenceRow key={lot.lot_id} icon={RefreshCw} place="green" plain>
          {sayWith("{credit} left from {day}", {
            credit: <span className="font-semibold tabular-nums">{formatINR(lot.credits_remaining)}</span>,
            day: formatISTDate(lot.opened_at) ?? say("an earlier purchase"),
          })}
          {index === 0 ? (
            <>
              {`, ${say("spent first")}`}
              <RowInfo about={say("your credit, by purchase")}>
                <p>{say("Each purchase keeps its own rates. Your oldest credit is used first.")}</p>
              </RowInfo>
            </>
          ) : null}
          <span className="mt-0.5 block text-meta text-ink-muted">
            {ratesOf(lots, lot)}
            {/* Each purchase keeps the term it was bought on (Terms 6.1): one bought before expiry
                was switched on has none, and says so beside one that does. */}
            {lot.expires_at ? say("Expires {expiresAt}.", { expiresAt: formatISTDate(lot.expires_at) ?? "—" }) : say("No expiry.")}
          </span>
        </SentenceRow>
      ))}
      <SentenceRow
        icon={Users}
        place="sea"
        plain
        end={
          <Link href={agentsHref} className={`${TEXT_ACTION} mx-0 -mr-2`}>
            {say("Open Agents")}
          </Link>
        }
      >
        {say("Each agent has its own voice")}
        <RowInfo about={say("voices and their rates")}>
          {/* The client holds this control themselves (D-586), so the sentence names the screen it is
              on and never an account manager. */}
          <p>
            {labels ? `${say("Two voices, {clear} and {studio}.", { clear: labels.clear, studio: labels.studio })} ` : null}
            {say("Each call is charged at its agent’s rate. You choose it yourself on the agent’s screen, under “Voice”.")}
          </p>
          <p>
            {say("Moving an agent to the other voice costs you nothing: the same purchase is drawn down at its other fixed rate.")}
          </p>
          {notOffered ? <p>{notOffered}</p> : null}
        </RowInfo>
      </SentenceRow>
    </SentenceCard>
  );
}

/** "Clear ₹4.70, Studio ₹6.50 a minute. " */
function ratesOf(lots: WalletLots, lot: WalletLot): string {
  const rates = lots.tiers.flatMap((tier) =>
    isVoiceTier(tier.voice_tier) ? [`${tier.label} ${formatINRExact(lotRate(lot, tier.voice_tier))}`] : [],
  );
  return rates.length > 0 ? `${say("{rates} a minute.", { rates: rates.join(", ") })} ` : "";
}

/** The server's sentence for the voice no agent can be put on, led by that voice's name. */
function notOfferedSentence(card: CreditPacks | undefined, labels: TierLabels | undefined): string | null {
  if (!card) return null;
  const tier = voiceNotOffered(card);
  const notice = voiceNotOfferedNotice(card);
  if (!tier || !notice) return null;
  return labels ? `${labels[tier]} — ${notice}` : notice;
}
