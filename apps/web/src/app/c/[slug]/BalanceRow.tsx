"use client";

import Link from "next/link";
import { Wallet as WalletIcon } from "lucide-react";

import { PlaceIcon } from "@/components/console/placeMark";
import { SIDEBAR_ROW_CLASS } from "@/components/sidebarCollapse";
import { NOTICE_DOT, formatINR } from "@/components/ui";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { minutesLeftPhrase, useWallet, walletState } from "@/lib/api/wallet";
import { placeOf } from "@/lib/places";
import { say } from "@/lib/words/say";

import { trialLabels, trialView } from "./TrialBanner";

/**
 * What is left to call with, at the foot of the menu on every screen, so the bar holds a balance
 * only when it is about to stop calls. A trial stands in the bar with its own panel (`TrialChip`),
 * so its words are here on a phone alone, where the bar has room for a figure only; and "Calls
 * stopped" the same, because from `sm` the bar says it beside Add credit.
 */
export function BalanceRow({ slug, isCollapsed, onOpen }: { slug: string; isCollapsed: boolean; onOpen: () => void }) {
  const { session, href } = useClientRealm();
  const read = useWallet(session);
  const wallet = read.data;
  const billing = useWriteAccess(session, "billing:read", say("see what calls cost")).allowed;
  const asking = useMe(session).isPending;
  // Its place is kept for those who will see it, and while who that is is still being read, or the
  // foot grows under the last link in view.
  if (read.isPending && (billing || asking)) {
    return (
      <span aria-hidden className={`${SIDEBAR_ROW_CLASS} w-full`}>
        <span className="my-1 h-3 w-28 max-w-full animate-pulse rounded bg-ink/[0.06] motion-reduce:animate-none" />
      </span>
    );
  }
  if (!wallet) return null;
  const trial = trialView(wallet);
  const state = walletState(wallet);
  const urgent = state === "low" || state === "stopped";
  let words: string;
  if (trial !== null) {
    words = trial.kind === "ended" ? say("Trial ended") : trialLabels(trial.trial).full;
  } else {
    // A healthy balance is for the people who may see money, as in the bar; a low one is for everyone.
    if (state === "not-prepaid" || (!billing && !urgent)) return null;
    words = state === "stopped" ? say("Calls stopped") : (minutesLeftPhrase(wallet) ?? say("{balance} left", { balance: formatINR(wallet.balance_inr) }));
  }
  return (
    <Link
      href={href(`/c/${slug}/billing?tab=credits`)}
      onClick={onOpen}
      title={words}
      data-place={placeOf(`/c/${slug}/billing`)}
      className={`${SIDEBAR_ROW_CLASS} w-full text-ink-muted transition-colors hover:bg-ink/[0.04] hover:text-ink ${trial || state === "stopped" ? "sm:hidden" : ""}`}
    >
      <span className="relative flex shrink-0">
        <PlaceIcon icon={WalletIcon} />
        {/* The closed rail hides the words, so the icon carries the warning. */}
        {urgent && isCollapsed ? (
          <span
            aria-hidden
            className={`absolute -right-1 -top-1 hidden size-2 rounded-full ring-2 ring-surface lg:block ${NOTICE_DOT[state === "stopped" ? "stop" : "warn"]}`}
          />
        ) : null}
      </span>
      {/* "171 to 240 min left" is what the open menu holds on one line; the sentence is its name. */}
      <span className="sr-only">{words}</span>
      <span aria-hidden className={`min-w-0 flex-1 leading-5 ${isCollapsed ? "lg:hidden" : ""}`}>
        {words.replace(/^About /, "").replace(/ minutes? /, " min ")}
      </span>
      {urgent ? (
        <span aria-hidden className={`ml-auto h-2 w-2 shrink-0 rounded-full ${isCollapsed ? "lg:hidden" : ""} ${NOTICE_DOT[state === "stopped" ? "stop" : "warn"]}`} />
      ) : null}
    </Link>
  );
}
