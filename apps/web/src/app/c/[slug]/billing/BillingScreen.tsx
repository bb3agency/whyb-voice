"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";

import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { TabCount } from "@/components/console/tabCount";
import { PLACE_TAB_ON, Tabs } from "@/components/interior/tabs";
import {
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatINR,
} from "@/components/ui";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { useCreditPacks, useTopUpCapability } from "@/lib/api/billing";
import { formatINRExact } from "@/lib/numberDisplay";
import type { Session } from "@/lib/api/client";
import { useMyCommitment } from "@/lib/api/commitment";
import { useMe, useUsage } from "@/lib/api/hooks";
import { oldestUnpaid, usePlatformFee } from "@/lib/api/platformFee";
import { currentISTMonth } from "@/lib/api/invoice";
import { useClientRealm } from "@/lib/api/session";
import { clientNavigation } from "@/lib/clientNav";
import { placeLinks } from "@/lib/placeTabs";
import { useWayBack } from "@/lib/useWayBack";
import {
  activeTrial,
  runwaySentence,
  trialEndsAt,
  trialTimeLeft,
  useRefundsInFlight,
  useTopUpAttempts,
  useWallet,
  useWalletLedger,
  walletState,
} from "@/lib/api/wallet";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { GST_STATUS_SENTENCE } from "@/lib/gstStatus";
import { asText } from "@/lib/copilot/types";
import { unanswered, useHold } from "@/lib/useHold";
import { say } from "@/lib/words/say";

import { CampaignTop } from "../campaigns/CampaignTop";
import { AddCreditDrawer, OWNER_ADDS_CREDIT } from "./AddCredit";
import { AutoRechargePanel } from "./AutoRechargePanel";
import { LowBalanceAlertPanel } from "./LowBalanceAlertPanel";
import { PartnerLinkPanel } from "./PartnerLinkPanel";
import {
  VOICE_TIERS,
  formatWhole,
  lotRate,
  tierLabels,
  tierRunway,
  useWalletLots,
} from "./lots";
import { InvoicedAccount } from "./InvoicedAccount";
import { PlatformFeeCard } from "./PlatformFeeCard";
import { StatementsView } from "./StatementsView";
import { TransactionsTab } from "./TransactionsTab";
import { RefundsOnTheWay } from "./RefundsOnTheWay";
import { UnfinishedPayments } from "./UnfinishedPayments";
import { SpendLimit } from "./SpendLimit";
import { CappedNotice } from "./UsageTab";
import { dateFields, fillDates, useDateChoice } from "@/components/console/dateChoice";
import { UsageView } from "./UsageView";
import { useTopUpPayment } from "./useTopUpPayment";
import { WalletHero, WalletNotice } from "./WalletHero";
import { CommitmentAsk } from "./CommitmentAsk";
import { CommitmentTab } from "./CommitmentTab";
import { BILLING_VIEWS, COMMITMENT_VIEW, DEFAULT_BILLING_VIEW, isBillingView, resolveBillingTab, type BillingView } from "./tabs";

/** What "Cost per result" opens on. */
const USUAL_RESULT_DAYS = 30;

/**
 * BILLING — one hub (D-525): the calling credit over three views.
 *
 * The client realm once had four money screens and none answered "what am I paying?".
 * D-525 made them one, and the round-2 redesign made that one a wallet header — balance,
 * runway and the screen's one primary action, Add credit — above three PEER VIEWS of the
 * account's money, a row of tabs since D-1205 (Overview, Payments, Statements), with AI usage
 * beside them as the page of its own it is. The four
 * old routes still redirect here, and `?tab=` still resolves (`tabs.ts`).
 *
 * The view is in the URL: read on mount and written on every change, so a support
 * conversation can link to the exact view, and a refresh keeps it.
 *
 * ## PERMISSION: the screen reads on `wallet:read`, and the OWNER's figures refuse per view
 *
 * This is the change that matters most for staff. `wallet:read` is held by EVERY client
 * role including `staff` — the thing that stops a staff member dialling is an empty
 * wallet, and a refusal whose explanation only the owner can see is a refusal with no
 * words in it. `billing:read` (the month's figures, the per-call breakdown, the statement,
 * the pack prices) is the owner's, and each tab that needs it says so in a sentence.
 *
 * Before the hub, a staff member saw "Usage", "Spend" and "Invoice" in the sidebar and got
 * a whole-screen refusal on each. Now they get the balance, the runway, the reason their
 * dialling stopped, and one honest sentence where the owner's figures would be.
 *
 * The gate is read off `/v1/me` rather than from a role list this build would have to keep
 * in step with `core/rbac.py`. While `/v1/me` is in flight nothing is refused, so the
 * screen never flashes an explanation it is about to withdraw (§52). NOT `useWriteAccess`:
 * that refuses every permission to an impersonating operator (D-22), which is right for a
 * control that writes and wrong for a read an operator legitimately holds.
 *
 * ## It computes nothing
 *
 * Every rupee figure on every tab is the server's, formatted from its digits and never
 * parsed (hard rule 7 reaches the browser), and no verdict is re-derived here.
 *
 * NO `<h1>`: the app shell renders the page title from the nav list it also renders.
 */
export function BillingScreen({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const me = useMe(session);
  const wallet = useWallet(session);
  const searchParams = useSearchParams();
  const wayBack = useWayBack();

  /*
   * THE HISTORY, read HERE as well as in Payments — and it costs no request:
   * both callers share one query key, so TanStack serves the second from the cache of the
   * first. What the Overview hero needs from it is one bit the wallet read structurally
   * cannot carry: `outbound_stopped` is identically true for an account that has spent
   * everything and for one that has never had anything, and those are different news.
   * `null` while it is in flight, never `false` — an unknown is not an answer (§52).
   */
  const ledger = useWalletLedger(session);
  const funded = ledger.data ? ledger.data.entries.length > 0 : null;

  /* The rate card the explainer and the pack chooser quote. `/v1/billing/topups/packs` is
     `billing:read`, so for a staff session this stays `undefined` and the explainer drops
     the sentences that need a rupee figure rather than inventing one. */
  const packs = useCreditPacks(session);
  /* The tier NAMES a client reads ("Clear", "Studio"), from the same response. Held
     nowhere in this tree: no client-facing surface names a vendor as a product tier
     (founder, 7 Sep 2026), and a copy in TypeScript is how the two definitions drift
     until one client meets both. Absent on a build that does not send them yet, and
     every panel then renders no quality name and no per-minute rate at all. */
  const labels = tierLabels(packs.data);

  /*
   * THE LOT QUEUE — what credit is left, at which two rates, in the order it is spent, and
   * the runway in minutes on each quality (D-547).
   *
   * Its own read rather than a field on the wallet: a balance under lots is several
   * purchases at several frozen rates, and NOTHING on this screen may quote a per-minute
   * price that is not one of them. A read that has not answered renders no lot list, no
   * runway pair and no rate — never `wallet.minutes_left`, which divides one balance by one
   * LIST rate and is the arithmetic lots exist to retire.
   */
  const lots = useWalletLots(session).data;

  /* One month for the two panels that can look backwards — the per-agent breakdown and the
     statement. Held HERE rather than in each tab so a client who picks July on one does not
     find the other still showing August; they are two views of the same month and having
     them disagree is how a support call starts. */
  const [month, setMonth] = useState(currentISTMonth);

  /* `?tab=` names a view, or `credits`, which opens the Add credit drawer over the view
     (`tabs.ts` keeps the retired values resolving). It is FOLLOWED, not read once on
     mount: the header's "Add credit" and Pip link to `?tab=credits` from every screen,
     this one included, and a link to the screen already open is a soft navigation that
     keeps it mounted. Adjusted during render rather than in an effect, React's pattern for
     state that follows a changing input. */
  const tabParam = searchParams.get("tab");
  const [initial] = useState(() => resolveBillingTab(tabParam));
  const [asked, setView] = useState<BillingView>(initial.view);
  const payment = useTopUpPayment(session);
  const fee = usePlatformFee(session);
  // Once owed, its card keeps the place it had: paying moves it nowhere while the page is open.
  const feeOwed = fee.data ? oldestUnpaid(fee.data) !== null : false;
  const [feeLeads, setFeeLeads] = useState(feeOwed);
  if (feeOwed && !feeLeads) setFeeLeads(true);
  const money = wallet.data !== undefined && walletState(wallet.data) !== "not-prepaid" ? wallet.data : undefined;
  /* A balance that did not load hides only itself: what has its own read (the fee, auto top-up,
     unfinished payments, adding credit) still shows, except on an account known to be invoiced. */
  const prepaid = !unanswered(wallet) && (wallet.data === undefined || money !== undefined);
  const attempts = useTopUpAttempts(session, prepaid);
  const refunds = useRefundsInFlight(session, prepaid);
  const billingRefused = me.data !== undefined && !me.data.permissions.includes("billing:read");
  /* What stands above the views is known before the views are drawn, or a payment that did not
     finish pushes them down under the reader's finger. */
  const arriving = useHold(
    unanswered(wallet) ||
      (prepaid && (unanswered(attempts) || unanswered(refunds) || (!billingRefused && unanswered(fee)))),
  );
  // The month's own total, which the Overview reads anyway. Never asked for by staff, nor shown them.
  const maySpending = me.data !== undefined && !billingRefused;
  const usage = useUsage(session, maySpending).data;
  const spent = maySpending ? usage : undefined;
  const commitment = useMyCommitment(session, maySpending && prepaid);
  const committed = commitment.data && commitment.data.state !== "none" ? commitment.data : undefined;
  // A link to an offer that has gone lands on the Overview, not on an empty tab.
  const view = asked === COMMITMENT_VIEW.value && !committed && !commitment.isFetching ? DEFAULT_BILLING_VIEW : asked;
  const [overviewSeen, setOverviewSeen] = useState(view === "usage");
  if (view === "usage" && !overviewSeen) setOverviewSeen(true);
  /* A link to one row (`#spending-limit`) opens it as it mounts, which is before the views are
     shown, so the page is taken to it once they are. */
  useEffect(() => {
    if (!arriving && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView?.({ block: "start" });
  }, [arriving]);
  const [addingCredit, setAddingCredit] = useState(initial.addCredit);
  const [followedTab, setFollowedTab] = useState(tabParam);
  if (tabParam !== followedTab) {
    setFollowedTab(tabParam);
    const wanted = resolveBillingTab(tabParam);
    // The drawer opens over whichever view is showing rather than resetting it.
    if (wanted.addCredit) setAddingCredit(true);
    else setView(wanted.view);
  }
  const selectView = (next: string) => {
    if (!isBillingView(next)) return;
    setView(next);
    /* `replaceState`, not `router.push`: switching a view is not a navigation, and a push
       would make the Back button walk the views instead of leaving the screen. The state
       is `null`, not `window.history.state`: Next's patched `replaceState` treats a state
       carrying its own `__NA` marker as an internal call and skips syncing the router, so
       `useSearchParams` would keep the old `tab` and the follow above would miss the next
       link to `?tab=credits`. Next copies its internal state over a `null` itself. */
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url);
    }
  };
  /* Closing drops `?tab=credits` from the address, so the next link to it is a change this
     screen can follow, and a reload does not reopen a drawer the reader closed. */
  const closeAddCredit = () => {
    setAddingCredit(false);
    if (tabParam === "credits") selectView(view);
  };

  /*
   * THE HUB, DECLARED TO THE ASSISTANT (`lib/copilot/registry.ts`).
   *
   * ONE surface for four tabs, and it says WHICH tab is open — an assistant that knew the
   * client was "on the billing page" but not which panel would answer half of every
   * question wrongly. The tab is a WRITABLE field for the same reason the month picker is
   * on the screens it replaced: "show me my transactions" is what a person opens this
   * screen to say, and moving the tab changes nothing but what is rendered.
   *
   * NOTHING THAT SPENDS MONEY IS REACHABLE FROM IT. There is no field here that starts a
   * payment; an assistant that could would be an assistant that can talk an account into
   * one.
   */
  const resultDates = useDateChoice(`cost-per-result:${session.orgSlug}`, USUAL_RESULT_DAYS);
  useCopilotSurface({
    route: "/c/{slug}/billing",
    title: "Billing",
    realm: "client",
    saves: "view",
    fields: [
      {
        id: "billing-tab",
        label: "Which part of billing is open",
        type: "text",
        value: view,
        help: "One of: usage, transactions, statements, commitment (only while there is an offer or one is running).",
      },
      {
        id: "billing-month",
        label: "Billing month for the breakdown and the statement",
        type: "text",
        value: month,
        help: "YYYY-MM, in Indian Standard Time.",
      },
      ...dateFields("cost-per-result", resultDates),
    ],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value:
          me.data !== undefined && !me.data.permissions.includes("wallet:read")
            ? "a refusal — this session may not see the account's billing"
            : wallet.data
              ? "the figures below have loaded"
              : wallet.error
                ? "the figures failed to load"
                : "still loading",
      },
      { key: "tab", label: "The open view", value: view },
      { key: "result_dates", label: "Dates \"Cost per result\" covers (IST)", value: resultDates.words },
      {
        key: "owner_figures",
        label: "May this session see the month's figures and the statement?",
        value:
          me.data === undefined
            ? "we have not read this session's access yet"
            : me.data.permissions.includes("billing:read")
              ? "yes"
              : "no — those are limited to the account owner",
      },
      ...(wallet.data
        ? [
            {
              key: "prepaid",
              label: "Does this account have a wallet?",
              value: wallet.data.prepaid
                ? "yes, it is prepaid"
                : "no — it is invoiced against a retainer",
            },
            { key: "balance_inr", label: "Calling credit balance (INR)", value: wallet.data.balance_inr },
            { key: "runway", label: "How long the credit lasts", value: runwaySentence(wallet.data.runway) },
            {
              /* PER VOICE QUALITY, because one balance no longer buys one number of
                 minutes: each purchase freezes its own two rates and the answer depends
                 on which voice the agent that takes the call speaks with. Named with the
                 API's own words for the qualities, never the vendors'. */
              key: "minutes_left",
              label: "Minutes of calling the credit buys, per voice quality",
              value:
                lots === undefined
                  ? "we cannot say — this deployment does not publish the per-purchase rates yet"
                  : lots.tiers
                      .map(
                        (tier) =>
                          `${tier.label}: ${
                            /* `formatWhole`, not the raw string: the wire sends
                               `"1080.0000"` and every screen on this hub renders it as
                               "1,080". A copilot fact is read ALOUD, and "one thousand
                               and eighty point zero zero zero zero minutes" is the
                               assistant quoting a database column at a client. */
                            tier.minutes_left === null
                              ? "not priced"
                              : `${formatWhole(tier.minutes_left)} minutes`
                          }`,
                      )
                      .join("; "),
            },
            {
              key: "credit_lots",
              label: "The credit on the account, oldest purchase first, with its rates",
              value:
                lots === undefined
                  ? "we have not read the purchases behind this balance"
                  : lots.lots.length === 0
                    ? "no credit is left on the account"
                    : lots.lots
                        .map((lot) => {
                          // The NAME comes from the server's runway row and the RATE from
                          // the lot, joined on the quality — never a vendor string typed
                          // here, and no name at all for a quality the server did not send.
                          const priced = VOICE_TIERS.flatMap((tier) => {
                            const runway = tierRunway(lots, tier);
                            return runway
                              ? [`${formatINRExact(lotRate(lot, tier))} a minute on ${runway.label}`]
                              : [];
                          });
                          return `${formatINR(lot.credits_remaining)} of credit at ${priced.join(" or ")}`;
                        })
                        .join(", then "),
            },
            {
              key: "outbound_stopped",
              label: "Are calls stopped for lack of credit?",
              /* THE LABEL SAYS "calls", NOT "outgoing calls", AND THE FIELD KEEPS ITS
                 WIRE NAME. An empty wallet now stops both directions (D-551), so an
                 assistant told only about outgoing would answer "your phone is still
                 being answered" to the one client for whom that is false. */
              value: wallet.data.outbound_stopped
                ? "yes — outgoing calls have stopped and the agents are no longer answering incoming ones; adding credit starts both again straight away"
                : "no",
            },
            {
              /* WHY A ₹0.00 WALLET IS STILL CALLING, when it is. Without it an assistant
                 reading a zero balance would tell a client on a trial to top up before
                 their calls stop, which is false until the trial ends (D-536). */
              key: "trial",
              label: "Is the account on a free trial?",
              value: (() => {
                const trial = activeTrial(wallet.data);
                return trial === null
                  ? "no"
                  : `yes, until ${trialEndsAt(trial)} (${trialTimeLeft(trial).text}) — calls are on us, nothing is taken from the credit, and an empty balance stops no calls until then`;
              })(),
            },
            {
              /* THE SAME BIT THE HERO NEEDS, declared for the same reason: the assistant
                 must not tell a client on their first afternoon that their credit ran
                 out, and `outbound_stopped` alone cannot tell it that it did not. */
              key: "funded",
              label: "Has anything ever been added to this wallet?",
              value:
                funded === null
                  ? "we have not read the history yet"
                  : funded
                    ? "yes"
                    : "no — nothing has ever moved on it",
            },
            {
              key: "spent_inr",
              label: `Spent in the last ${wallet.data.runway.window_days} days (INR)`,
              value: wallet.data.drawdown.spent_inr,
            },
            { key: "calls_inr", label: "Of that, calls (INR)", value: wallet.data.drawdown.calls_inr },
            {
              key: "number_rental_inr",
              label: "Of that, phone number rental (INR)",
              value: wallet.data.drawdown.number_rental_inr,
            },
            {
              key: "ai_assist_inr",
              label: "Of that, extra AI help (INR)",
              value: wallet.data.drawdown.ai_assist_inr,
            },
          ]
        : []),
      ...(wallet.data?.payment_disputed
        ? [
            {
              key: "payment_disputed",
              label: "Is a payment disputed?",
              value: "yes: the bank is deciding it, and no outgoing call is placed until then, even after adding credit",
            },
          ]
        : []),
      {
        key: "gst",
        label: "Is GST added, and can a tax invoice be issued?",
        value: GST_STATUS_SENTENCE,
      },
    ],
    apply: (items) => {
      for (const item of items) {
        const wanted = asText(item.value);
        if (item.field_id === "billing-tab" && isBillingView(wanted)) selectView(wanted);
        if (item.field_id === "billing-month" && /^\d{4}-(0[1-9]|1[0-2])$/.test(wanted)) {
          setMonth(wanted);
        }
      }
      fillDates("cost-per-result", resultDates, items);
    },
  });

  /* THE PERMISSION GATE, in the two-step shape every gated client screen uses — and the
     `!== undefined` is the load-bearing half. While `/v1/me` is in flight nothing is
     refused, so the screen never flashes an explanation it is about to withdraw; and if
     `/v1/me` itself FAILED we do not know what this session may see, so the requests go
     out and the API's own answers are what render. */
  const refused = me.data !== undefined && !me.data.permissions.includes("wallet:read");
  if (refused) {
    return (
      <Panel>
        <RestrictionNote reason={say("Only an account owner can open billing.")} />
      </Panel>
    );
  }
  /* For the owner-only reads this screen GATES (the statement list and the daily series):
     `null` while `/v1/me` is in flight, so nothing is sent or refused yet; and when `/v1/me`
     itself failed we do not know, so the read goes out and the API's answer renders. */
  const billingAllowed: boolean | null =
    me.data !== undefined ? !billingRefused : me.isError ? true : null;

  /*
   * The credit, over the views — §52, all three arms. A skeleton while it is in flight, the server's
   * own refusal when it failed, and a refusal rather than a blank for the case neither arm
   * catches: TanStack PARKS a query while the browser is offline, reporting no error and no
   * data. It is scoped to this part, not the screen: a failed balance read must not take
   * the statements and the month's figures down with it.
   */
  const credit = () => {
    if (!wallet.data) {
      return (
        <Panel>
          {wallet.isLoading ? (
            <Skeleton rows={3} label={say("Loading your balance")} />
          ) : (
            <ProblemNotice
              what={say("Your calling credit did not load.")}
              error={wallet.error ?? new Error("Your balance did not load.")}
              onRetry={() => void wallet.refetch()}
            />
          )}
        </Panel>
      );
    }
    // A re-read that failed keeps the balance that was read, and says so.
    return (
      <>
        <ReadAgainFailed className="mb-(--panel-gap)" what={say("Your calling credit did not load again.")} read={wallet} />
        {money ? <WalletHero wallet={money} lots={lots} spentThisMonth={spent?.month_charges_inr} /> : <InvoicedAccount />}
      </>
    );
  };

  /* The credit lots are the detail behind the balance (which purchase is spent next, at what
     rate), so they stand in "Your rates" rather than between the balance and the
     history. Only for a prepaid wallet that loaded, as when they were in the header. */
  const shownLots = money ? lots : undefined;

  const view_ = (tab: string) => {
    switch (tab) {
      case "transactions":
        return <TransactionsTab session={session} labels={labels} />;
      case "statements":
        return <StatementsView session={session} allowed={billingAllowed} />;
      case COMMITMENT_VIEW.value:
        return committed ? (
          <CommitmentTab session={session} commitment={committed} onAddCredit={() => setAddingCredit(true)} />
        ) : (
          <Panel>
            <Skeleton rows={6} />
          </Panel>
        );
      default:
        return (
          <UsageView
            session={session}
            slug={slug}
            month={month}
            onMonthChange={setMonth}
            billingAllowed={billingAllowed}
            resultDates={resultDates}
            wallet={wallet.data}
            lots={shownLots}
            card={packs.data}
            labels={labels}
          >
            {prepaid && !billingRefused ? <AutoTopUp session={session} /> : null}
            {money && !billingRefused ? <LowBalanceAlertPanel session={session} wallet={money} /> : null}
            {/* Its own read, so a failed month's figures never hide the control that caps them. */}
            {billingRefused ? null : <SpendLimit session={session} />}
            {prepaid && !billingRefused && !feeLeads ? <PlatformFeeCard session={session} row /> : null}
            {prepaid ? <RefundsOnTheWay session={session} row /> : null}
            {/* D-1055: this account's partner link, owner-only like the rows above. */}
            {prepaid && !billingRefused ? <PartnerLinkPanel session={session} /> : null}
          </UsageView>
        );
    }
  };
  const tabs = [
    ...BILLING_VIEWS,
    ...(committed || view === COMMITMENT_VIEW.value
      ? [{ ...COMMITMENT_VIEW, after: committed?.state === "offered" ? <OneToAnswer /> : undefined }]
      : []),
  ].map((item) => ({ ...item, accent: PLACE_TAB_ON }));
  const neighbours = placeLinks(clientNavigation(slug), `/c/${slug}/billing`).map((link) => ({ ...link, href: href(link.href) }));

  return (
    <PageStack>
      {/* On a phone Add credit stands beside the name; not where a way back has to stand over it. */}
      {wayBack ? null : <CampaignTop list />}
      <PageTop
        back={wayBack}
        actions={
          // Paying is the owner's: staff are told so below, not after a press.
          prepaid && !billingRefused ? (
            <button type="button" onClick={() => setAddingCredit(true)} className={PRIMARY_BUTTON}>
              <Plus aria-hidden className="h-4 w-4" />
              {say("Add credit")}
            </button>
          ) : undefined
        }
      />
      {prepaid && billingRefused ? <RestrictionNote reason={OWNER_ADDS_CREDIT()} /> : null}
      {/* What stops calls leads the page. */}
      {money ? <WalletNotice wallet={money} funded={funded} /> : null}
      <div>{credit()}</div>
      {/* What is unfinished or owed stands over the views, never behind a folded row. */}
      <div className="grid grid-cols-1 items-start gap-(--panel-gap) empty:hidden lg:grid-cols-2 lg:*:only:col-span-full">
        {prepaid ? (
          <UnfinishedPayments
            session={session}
            held={arriving}
            onAddCredit={
              billingRefused
                ? undefined
                : () => {
                    // A new payment, whatever the drawer was left on: this row has had its answer.
                    payment.clear();
                    setAddingCredit(true);
                  }
            }
          />
        ) : null}
        {/* A row of the Overview; the other views have no rows. */}
        {prepaid && view !== "usage" ? <RefundsOnTheWay session={session} held={arriving} /> : null}
        {/* D-707: the monthly platform fee, a separate payment from calling credit. */}
        {prepaid && !billingRefused && feeLeads ? <PlatformFeeCard session={session} /> : null}
      </div>
      {view === "usage" && billingAllowed === true ? <CappedNotice session={session} /> : null}
      {/* A block of its own, so it goes rather than moves when what stands above arrives. */}
      {arriving ? (
        <Panel>
          <Skeleton rows={6} label={say("Loading your spending")} />
        </Panel>
      ) : null}
      {/* D-525 + D-655: three peer views of the account's money. Hidden, not held back, while it
          waits: its own reads start with the page's. */}
      <div hidden={arriving} data-place="green">
        <Tabs
          label={say("Billing")}
          variant="pills"
          value={view}
          onValueChange={selectView}
          items={tabs}
          links={{ at: tabs.length, items: neighbours }}
          // A payment being approved and an amount half typed stay as they are behind another view.
          keepMounted={overviewSeen ? ["usage"] : []}
          panelClassName="pt-3.5"
          // Open all stands at the end of the tabs, inside the Overview (`FoldGroup rows`).
          listClassName={view === "usage" ? "sm:mr-32" : ""}
          renderPanel={(tab) => view_(tab)}
        />
      </div>
      {view === "usage" && !arriving && commitment.data?.state === "none" ? (
        <CommitmentAsk session={session} fromInr={commitment.data.from_inr} />
      ) : null}
      <AddCreditDrawer
        session={session}
        payment={payment}
        open={addingCredit}
        onClose={closeAddCredit}
        billingRefused={billingRefused}
      />
    </PageStack>
  );
}

/** Beside the tab's name while its offer waits for an answer. */
function OneToAnswer() {
  return (
    <>
      <TabCount value={1} />
      <span className="sr-only"> offer to answer</span>
    </>
  );
}

/**
 * Auto top-up, offered only where its payment route exists. It reads the capability the
 * Add credit drawer reads (same query key, one request): a mandate is a provider order, so
 * an account that can pay only by bank transfer is not asked to approve UPI Autopay beside
 * a drawer saying UPI is not on. A capability that failed to load counts as unavailable
 * rather than guessed; an approval already on the account still shows either way.
 */
function AutoTopUp({ session }: { session: Session }) {
  const capability = useTopUpCapability(session);
  const available =
    capability.data !== undefined &&
    capability.data.online_payments_available &&
    capability.data.provider_orders_available;
  return <AutoRechargePanel session={session} available={available} waiting={capability.isLoading} />;
}
