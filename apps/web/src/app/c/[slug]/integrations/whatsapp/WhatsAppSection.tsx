"use client";

/**
 * WHATSAPP FROM YOUR OWN NUMBER — connecting the business's WhatsApp through Meta, its
 * state, its templates, and the paste-a-key path for a provider (D-784, D-1148).
 *
 * PRIMARY JOB: get the owner's own WhatsApp connected so their agent can send a booking
 * confirmation or a payment link while the caller is on the line. One primary action:
 * "Connect WhatsApp", which opens Meta's own window. Before it, the screen says in plain
 * words what to have ready, what Meta's window will ask, and who pays Meta (the owner, on
 * their own UPI or card; WHYB Voice adds nothing). Until WHYB Voice's Meta set-up is finished, or this
 * week's Meta onboarding limit is used, the same space shows the provider-key guides instead
 * of a button that cannot work.
 *
 * The choices ask which of three people this is, because each needs a different flow:
 * new to WhatsApp Business; on the WhatsApp Business app (offered only when coexistence is
 * switched on for India); already on a provider such as AiSensy or Interakt (Meta's
 * grant-access first, a pasted key as the fallback). A new number is asked for its business
 * details on our screen first, so Meta's window opens filled in.
 *
 * CONNECTED, it answers three questions an owner has: is it working (`steps.ts`, live), how do
 * customers see me, and what have I given away. Everything that needs them has one button.
 */

import { Check, Clock3, ListChecks, MessageCircle, Smartphone, Store, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import {
  OpenUnder,
  RowCards,
  RowInfo,
  RowOpener,
  SentenceList,
  SentenceRow,
  ThingRow,
} from "@/components/callSentence";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Checklist, type ChecklistItem } from "@/components/console/checklist";
import { Chooser, ChooserItem } from "@/components/console/chooser";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { CopyButton } from "@/components/interior/copy-button";
import { StatusPill } from "@/components/console/statusPill";
import {
  NoticeBox,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatIST,
  formatISTDay,
} from "@/components/ui";
import { PROVIDER_LABELS, useCredentialUsage, type IntegrationCredential } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import {
  TEMPLATE_REVIEW_HOURS,
  WHATSAPP_ANCHOR,
  accountAlertWords,
  limitLabel,
  qualityLabel,
  sendErrorWords,
  useBeginSignup,
  useConnectWhatsApp,
  useDisconnectWhatsApp,
  useFinishWhatsApp,
  useSaveWhatsAppPicture,
  useWhatsApp,
  useWhatsAppProfile,
  type SignupChoice,
  type WhatsAppAccount,
  type WhatsAppConnected,
  type WhatsAppSignup,
} from "@/lib/api/whatsapp";
import { prepareEmbeddedSignup, runEmbeddedSignup } from "@/lib/facebookSignup";
import { wordsFor } from "@/lib/plainWords";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED, openFold } from "../../campaigns/FoldSection";
import { INTEGRATION_KEYS } from "../anchors";
import { WhatStops } from "../UsedBy";
import { YourAccount } from "./AccountControl";
import { BusinessDetails, detailsOf, type BusinessOnWhatsApp } from "./BusinessDetails";
import { ProfilePicture } from "./ChatProfile";
import { KeyGuides } from "./KeyGuides";
import { MetaGuide } from "./MetaGuide";
import { CustomersSee, type PictureSave } from "./ProfileCard";
import { Templates } from "./Templates";
import { connectionSteps, headline, lastSendFailed, rowState, type ConnectionStep, type StepState } from "./steps";

const ROW = {
  id: WHATSAPP_ANCHOR,
  title: "WhatsApp number",
  tone: "agent",
  icon: MessageCircle,
  hint: "Send confirmations and payment links during calls.",
} as const;

type GuideKind = "aisensy" | "interakt" | "meta_cloud";

/** What a refused or abandoned window means, in the owner's words. */
function cancelledWords(step: string | null): string {
  return step
    ? "You closed Meta's window. Nothing was connected."
    : "Meta's window closed early. Nothing was connected.";
}

export function WhatsAppSection({
  session,
  canWrite,
  providerKeys = [],
  usedBy,
  onPasteKey,
}: {
  session: Session;
  canWrite: boolean;
  /** Keys already pasted for WhatsApp: agents send with these, so this is not a first set-up. */
  providerKeys?: readonly IntegrationCredential[];
  /** Who uses the number or the key it sends with (`UsedBy`). */
  usedBy?: ReactNode;
  onPasteKey: (kind: GuideKind) => void;
}) {
  const overview = useWhatsApp(session);
  const [choice, setChoice] = useState<SignupChoice | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  // Asked to move from a provider's key to the business's own number.
  const [moving, setMoving] = useState(false);
  const [pin, setPin] = useState<string | null>(null);
  // Shown once: a link or a reload asks before it goes.
  useUnsavedGuard(pin !== null);
  // Typed before Meta's window opens. `ready` says the owner has gone on to the window.
  const [business, setBusiness] = useState<BusinessOnWhatsApp | null>(null);
  const [ready, setReady] = useState(false);
  // The chosen picture waits for a number that is ready: Meta takes one only for a number.
  const [firstPicture, setFirstPicture] = useState<Blob | null>(null);
  const savePicture = useSaveWhatsAppPicture(session);
  const pictureFeedback = useActionFeedback(savePicture, { errorDisplay: "inline" });
  // Connecting registers the number, and so does the set-up step after it when Meta refused
  // the first try: whichever did it carries the PIN once. An answer without one keeps the last.
  // Asked for from a button far below, the PIN shows up here.
  const pinNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pin) return;
    openFold(WHATSAPP_ANCHOR);
    pinNotice.current?.scrollIntoView?.({ block: "center" });
    pinNotice.current?.focus({ preventScroll: true });
  }, [pin]);
  const settled = (result: WhatsAppConnected, picture: Blob | null) => {
    if (result.pin) setPin(result.pin);
    if (picture && result.account.status === "connected") {
      setFirstPicture(null);
      pictureFeedback.run({ accountId: result.account.id, picture });
    } else {
      setFirstPicture(picture);
    }
  };

  // Each step replaces the one before in the same place, so its heading comes back into view.
  const top = useRef<HTMLDivElement>(null);
  const step = `${choice ?? "start"}${ready ? "-ready" : ""}`;
  const seen = useRef(step);
  useEffect(() => {
    if (seen.current === step) return;
    seen.current = step;
    // After a connection the PIN is what to look at, and it is scrolled to above.
    if (!pin) top.current?.scrollIntoView?.({ block: "start" });
  }, [step, pin]);

  if (overview.isPending) {
    return (
      <FoldSection {...ROW}>
        <Skeleton rows={3} />
      </FoldSection>
    );
  }
  // Only with nothing to show: a repeat that fails must not take away what the owner is typing.
  if (!overview.data) {
    return (
      <FoldSection {...ROW} value={<RowValue>{NOT_LOADED()}</RowValue>}>
        <ProblemNotice what="Your WhatsApp did not load." error={overview.error} onRetry={() => void overview.refetch()} />
      </FoldSection>
    );
  }

  const { setup, accounts } = overview.data;
  const live = accounts.filter((a) => a.status !== "disconnected");
  // The first number with something to act on speaks for them all.
  const waits = live.map(rowState).find((state) => state !== null) ?? null;
  const sendsByKey = providerKeys.length > 0 && !moving && !showKeys && choice === null;

  return (
    <FoldSection
      {...ROW}
      value={
        <RowValue chip={waits?.text} tone={waits?.tone}>
          {live.length > 0
            ? live.map((account) => account.display_phone_number ?? "Number being set up").join(", ")
            : providerKeys.length > 0
              ? providerKeys.map((key) => key.label).join(", ")
              : "Not connected"}
        </RowValue>
      }
      done={waits === null && (live.length > 0 || providerKeys.length > 0)}
    >
      <RowCards>
      <div ref={top} className="scroll-mt-20 space-y-3">
        {overview.isError && <ProblemNotice what="Your WhatsApp did not load." error={overview.error} onRetry={() => void overview.refetch()} />}
        {pin && (
          <div ref={pinNotice} tabIndex={-1}>
          <NoticeBox
            tone="ok"
            title="Save your WhatsApp PIN now"
            role="status"
            action={
              <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setPin(null)}>
                I saved it
              </button>
            }
          >
            <span className="block">
              Your number&rsquo;s two-step PIN is{" "}
              <strong className="font-mono text-ink tabular-nums tracking-[0.2em]">{pin}</strong>{" "}
              <CopyButton value={pin} label="Copy the PIN" />
            </span>
            <span className="block">
              Keep it safe. We cannot show it again.
            </span>
          </NoticeBox>
          </div>
        )}

        {live.map((account) => (
          <ConnectedAccount
            key={account.id}
            session={session}
            account={account}
            canWrite={canWrite}
            paymentUrl={setup.payment_method_url}
            picture={{ mutation: savePicture, feedback: pictureFeedback }}
            onFinished={(result) => settled(result, firstPicture)}
            usedBy={live.length === 1 ? usedBy : null}
            onPin={setPin}
          />
        ))}

        {live.length > 1 && usedBy ? <div className="px-1 empty:hidden">{usedBy}</div> : null}

        {live.length === 0 && sendsByKey && (
          <SentenceList label="Sending with a key">
            <SentenceRow
              icon={MessageCircle}
              place="green"
              plain
              endBelow
              end={
                <button type="button" className={SECONDARY_BUTTON_SM} disabled={!canWrite} onClick={() => setMoving(true)}>
                  Connect your own number
                </button>
              }
            >
              <b className="font-semibold">{providerKeys.map((c) => c.label).join(", ")}</b> <StatusPill tone="ok">Connected</StatusPill>
              <span className="mt-0.5 block text-meta text-ink-muted">
                Your agents send through {[...new Set(providerKeys.map((c) => wordsFor(PROVIDER_LABELS, c.kind)))].join(" and ")}.{" "}
                <a href={`#${INTEGRATION_KEYS}`} className="underline underline-offset-2">
                  Change the key
                </a>
              </span>
              {usedBy}
            </SentenceRow>
          </SentenceList>
        )}
        {live.length === 0 && !sendsByKey && (
          <Panel className="space-y-6">
            {moving && choice === null && (
              <button type="button" className={TEXT_ACTION} onClick={() => setMoving(false)}>
                ← Keep the key
              </button>
            )}
            {!setup.available ? (
              <NoticeBox
                tone="neutral"
                title={
                  setup.reason === "weekly_limit"
                    ? "This week's Meta connections are used up."
                    : "Connecting through Meta is not switched on yet."
                }
              >
                Use a key from your provider below.
              </NoticeBox>
            ) : choice === null ? (
              <div className="space-y-3">
              <h3 className="text-body font-semibold text-ink">How do you use WhatsApp today?</h3>
              <Chooser label="How do you use WhatsApp today?">
                <ChooserItem
                  icon={<MessageCircle className="h-5 w-5" />}
                  title="I'm new to WhatsApp Business"
                  description="Use a mobile number that is not on WhatsApp yet."
                  disabled={!canWrite}
                  onSelect={() => setChoice("new")}
                />
                {setup.coexistence && (
                  <ChooserItem
                    icon={<Smartphone className="h-5 w-5" />}
                    title="I use the WhatsApp Business app and want to keep it"
                    description="Keep chatting on your phone. Your agent only sends."
                    disabled={!canWrite}
                    onSelect={() => setChoice("business_app")}
                  />
                )}
                <ChooserItem
                  icon={<Store className="h-5 w-5" />}
                  title="I already send WhatsApp through another company"
                  description="Like AiSensy or Interakt. Sign in, or paste its key."
                  disabled={!canWrite}
                  onSelect={() => setChoice("grant_access")}
                />
              </Chooser>
              </div>
            ) : choice === "new" && !ready ? (
              <BusinessDetails
                session={session}
                value={business}
                onBack={(typed) => {
                  setBusiness(typed);
                  setChoice(null);
                }}
                onDone={(value) => {
                  setBusiness(value);
                  setReady(true);
                }}
              />
            ) : (
              <ConnectFlow
                session={session}
                choice={choice}
                pricingUrl={setup.pricing_url}
                details={choice === "new" ? business : null}
                onBack={() => (choice === "new" ? setReady(false) : setChoice(null))}
                onConnected={(result) => {
                  settled(result, choice === "new" ? (business?.picture ?? null) : null);
                  setBusiness(null);
                  setReady(false);
                  setChoice(null);
                }}
                onShowKeys={() => setShowKeys(true)}
              />
            )}

            {(!setup.available || choice === "grant_access" || showKeys) && (
              <Section
                headingLevel={3}
                title="Connect with a key from your provider"
                description="Paste it once. We never show it again."
              >
                <KeyGuides canWrite={canWrite} onPasteKey={onPasteKey} />
              </Section>
            )}
          </Panel>
        )}
      </div>
      </RowCards>
    </FoldSection>
  );
}

function ConnectFlow({
  session,
  choice,
  pricingUrl,
  details,
  onBack,
  onConnected,
  onShowKeys,
}: {
  session: Session;
  choice: SignupChoice;
  pricingUrl: string;
  /** What fills Meta's window in and goes on the new number's profile. */
  details: BusinessOnWhatsApp | null;
  onBack: () => void;
  onConnected: (result: WhatsAppConnected) => void;
  onShowKeys: () => void;
}) {
  const begin = useBeginSignup(session);
  const connect = useConnectWhatsApp(session);
  // Both failures render as ProblemNotice above the button.
  const beginFeedback = useActionFeedback(begin, { errorDisplay: "inline" });
  const connectFeedback = useActionFeedback(connect, { errorDisplay: "inline" });
  const [phase, setPhase] = useState<"ready" | "meta" | "saving">("ready");
  const [notice, setNotice] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (phase !== "meta") return undefined;
    const timer = window.setTimeout(() => setSlow(true), 8_000);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Ask for the state and load Meta's SDK as soon as the owner picks how they connect, so the
  // click on Connect opens Meta's window at once: a browser blocks a pop-up opened after a
  // network round trip. A state is spent by a connect attempt, so one is fetched again after.
  const { mutateAsync: beginSignup } = begin;
  const [prepared, setPrepared] = useState<WhatsAppSignup | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    beginSignup(details ? { choice, details: detailsOf(details.draft) } : { choice })
      .then((signup) => {
        if (!live) return;
        setPrepared(signup);
        void prepareEmbeddedSignup(signup.app_id, signup.graph_version).catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [beginSignup, choice, details, round]);

  const start = async () => {
    if (!prepared) return;
    setNotice(null);
    setPhase("meta");
    const outcome = await runEmbeddedSignup({
      appId: prepared.app_id,
      configId: prepared.config_id,
      graphVersion: prepared.graph_version,
      extras: prepared.extras,
    });
    if (outcome.kind === "cancelled") {
      setPhase("ready");
      setNotice(cancelledWords(outcome.step));
      return;
    }
    if (outcome.kind === "failed") {
      setPhase("ready");
      setNotice(`Meta stopped the connection: ${outcome.message} Nothing was connected.`);
      return;
    }
    setPhase("saving");
    try {
      // Awaited, not a `mutate` callback: the account's own live update can put the connected
      // screen in this one's place before the answer is handled, a callback of a screen that is
      // gone never runs, and the PIN in the answer is shown only once.
      onConnected(
        await connect.mutateAsync({
          state: prepared.state,
          ...outcome.result,
          ...(details ? { details: detailsOf(details.draft) } : {}),
        }),
      );
    } catch {
      // Shown above the button from `connect.error`.
    }
    setPhase("ready");
    setPrepared(null);
    setRound((r) => r + 1);
  };

  const isExisting = choice === "grant_access";
  const isReconnect = choice === "reconnect";
  return (
    <div className="max-w-2xl space-y-5">
      <button type="button" className={TEXT_ACTION} onClick={onBack}>
        {isReconnect ? "Not now" : details ? "← Change your details" : "← Other ways to connect"}
      </button>

      {isReconnect ? (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-body text-ink">
            <li>In Meta&rsquo;s window, sign in with your Facebook login.</li>
            <li>Pick the same business and the same number.</li>
            <li>Back here, your number sends again.</li>
          </ol>
          <p className="text-meta text-ink-muted">Your templates and actions stay.</p>
        </>
      ) : (
        <ConnectSteps choice={choice} pricingUrl={pricingUrl} details={details} />
      )}

      {notice && (
        <NoticeBox tone="warn" title={notice} role="status">
          {isExisting ? (
            <button type="button" className={TEXT_ACTION} onClick={onShowKeys}>
              Paste a key instead
            </button>
          ) : null}
        </NoticeBox>
      )}
      {/* Retrying asks for a fresh state; without it the Connect button stayed disabled for
          good after one failed preparation. */}
      {begin.isError && <ProblemNotice error={begin.error} onRetry={() => setRound((r) => r + 1)} />}
      {connect.isError && <ProblemNotice error={connect.error} />}
      {phase === "meta" && (
        <p className="flex flex-wrap items-center gap-x-4 text-body text-ink-muted" role="status">
          Waiting for Meta&rsquo;s window…
          {/* A blocked pop-up never answers: the owner can always start over. */}
          {slow ? (
            <button type="button" className={TEXT_ACTION} onClick={() => setPhase("ready")}>
              Window not open? Start again
            </button>
          ) : null}
        </p>
      )}
      {phase === "saving" && <p className="text-body text-ink-muted" role="status">Getting your number ready…</p>}

      <div>
        <ActionButton
          // Getting ready, Meta's window and the save after it are one action to the owner.
          status={
            phase !== "ready" || (!prepared && beginFeedback.status === "pending")
              ? "pending"
              : connectFeedback.status
          }
          disabled={!prepared && beginFeedback.status !== "pending"}
          pendingLabel={phase === "saving" ? "Getting your number ready…" : beginFeedback.status === "pending" ? "Getting ready…" : undefined}
          successLabel={isReconnect ? "Reconnected" : "Connected"}
          onClick={() => void start()}
        >
          {isReconnect ? "Reconnect WhatsApp" : isExisting ? "Give WHYB Voice access through Meta" : "Connect WhatsApp"}
        </ActionButton>
      </div>
    </div>
  );
}

/** What to have ready and what happens, for a first connection. */
function ConnectSteps({
  choice,
  pricingUrl,
  details,
}: {
  choice: SignupChoice;
  pricingUrl: string;
  details: BusinessOnWhatsApp | null;
}) {
  const isExisting = choice === "grant_access";
  return (
    <>
      <div>
        <h3 className="text-body font-semibold text-ink">Have these ready</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-body text-ink">
          <li>Your Facebook login.</li>
          {choice === "new" && (
            <>
              <li>A SIM number in your hand, not on WhatsApp yet.</li>
              {/* Send-only (D-784): said before the SIM is given up to it, not after a customer wrote back. */}
              <li>This number only sends. We do not show you what people write back to it.</li>
            </>
          )}
          {choice === "business_app" && <li>The WhatsApp Business app, updated.</li>}
          {isExisting && <li>Admin access to your provider&rsquo;s WhatsApp account.</li>}
          <li>UPI or a card, to pay Meta per message. We add nothing.</li>
        </ul>
      </div>

      {choice === "new" ? (
        <MetaGuide
          business={{
            name: details?.draft.business_name.trim() ?? "",
            email: details?.draft.email.trim() ?? "",
            website: details?.draft.website.trim() ?? "",
          }}
        />
      ) : (
        <div>
          <h3 className="text-body font-semibold text-ink">What happens</h3>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-ink">
            <li>In Meta&rsquo;s window, sign in and pick your business.</li>
            {isExisting && <li>Pick your WhatsApp account, if Meta offers it.</li>}
            <li>Back here, we set up your number and messages.</li>
            <li>
              In WhatsApp Manager, add UPI or a card.
              <span className="block text-ink-muted">Meta reviews messages in up to {TEMPLATE_REVIEW_HOURS} hours.</span>
            </li>
          </ol>
        </div>
      )}

      <p className="text-meta text-ink-muted">
        You pay Meta for WhatsApp. Your credit pays for calls.{" "}
        <a href={pricingUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          See Meta&rsquo;s prices
        </a>
        .
      </p>
    </>
  );
}

/** One fault of the number: what it is, what it means, and its one button. */
function Trouble({
  title,
  tail,
  stop = false,
  action,
  why,
  children,
}: {
  title: string;
  /** The rest of the title's sentence. */
  tail?: string;
  /** Nothing is sent until it is fixed. */
  stop?: boolean;
  action?: ReactNode;
  why?: string;
  children?: ReactNode;
}) {
  return (
    <SentenceRow icon={TriangleAlert} place={stop ? "sunrise" : "festival"} plain endBelow end={action}>
      <span role={stop ? "alert" : "status"}>
        <b className="font-semibold">{title}</b>
        {tail}
      </span>
      {why ? (
        <RowInfo about={title}>
          <p>{why}</p>
        </RowInfo>
      ) : null}
      {children ? <span className="mt-0.5 block text-meta text-ink-muted">{children}</span> : null}
    </SentenceRow>
  );
}

/** What the owner has to do now, each a row with its one button. Nothing is drawn when all is well. */
function Problems({
  account,
  canWrite,
  managerUrl,
  finish,
  onReconnect,
}: {
  account: WhatsAppAccount;
  canWrite: boolean;
  managerUrl: string;
  finish: ReactNode;
  onReconnect: () => void;
}) {
  const alert = accountAlertWords(account.account_alert);
  const expired = account.token_state === "invalid";
  // A failure is news only until a later message arrives, and one over payment is the payment
  // row's to say.
  const sendFailedLast = account.payment !== "problem" && lastSendFailed(account);
  const manager = (
    <a href={managerUrl} target="_blank" rel="noreferrer" className={SECONDARY_BUTTON_SM}>
      Open WhatsApp Manager
    </a>
  );

  // Worst first: only the first is open, so four notices never read as four equal faults.
  const [more, setMore] = useState(false);
  const notices: ReactNode[] = [];
  if (account.token_state !== "ok") {
    notices.push(
      <Trouble
        key="link"
        stop={expired}
        tail={expired || account.removed_in_meta ? undefined : ", or messages stop"}
        title={
          account.removed_in_meta
            ? "You removed WHYB Voice in Meta"
            : expired
              ? "Reconnect WhatsApp to keep sending"
              : `Reconnect WhatsApp before ${formatISTDay(account.token_expires_at) ?? "it expires"}`
        }
        why={
          account.removed_in_meta
            ? undefined
            : "Meta can end its link to your number, and it ends if the app is removed in Meta Business settings. Reconnecting signs in again. Your templates and actions stay."
        }
        action={
          <button
            type="button"
            // Nothing is sent until this is pressed, so it is the page's filled button.
            className={expired ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM}
            disabled={!canWrite}
            onClick={onReconnect}
          >
            Reconnect WhatsApp
          </button>
        }
      >
        {account.removed_in_meta ? "Nothing is sent now. Your number is still yours." : null}
      </Trouble>,
    );
  }
  if (alert) {
    const notice = (
      <Trouble
        key="alert"
        title={alert}
        action={manager}
        why={`Meta told us${account.account_alert_at ? ` on ${formatIST(account.account_alert_at)}` : ""}. You fix it in WhatsApp Manager, and this updates when Meta does.`}
      />
    );
    // A restriction stops messages today; a link that only expires soon does not.
    if (expired) notices.push(notice);
    else notices.unshift(notice);
  }
  if (account.setup_error && !expired) {
    notices.push(
      <Trouble key="setup" title="One step did not finish" action={finish}>
        Nothing was charged.
      </Trouble>,
    );
  }
  if (account.send_block_code && account.payment !== "problem" && !alert && !expired && !account.setup_error) {
    notices.push(
      <Trouble key="block" title="Meta says this number cannot send yet" action={manager}>
        {sendErrorWords(account.send_block_code) === sendErrorWords(null)
          ? "WhatsApp Manager shows what Meta needs."
          : sendErrorWords(account.send_block_code)}
      </Trouble>,
    );
  }
  if (sendFailedLast) {
    notices.push(
      <Trouble
        key="failed"
        title="Last message not delivered"
        why={`Meta reported it${account.last_send_error_at ? ` on ${formatIST(account.last_send_error_at)}` : ""}. The caller's lead shows which message it was.`}
      >
        {sendErrorWords(account.last_send_error)}
      </Trouble>,
    );
  }
  if (notices.length === 0) return null;
  const [worst, ...rest] = notices;
  return (
    <>
      {worst}
      {rest.length > 0 && (
        <SentenceRow
          icon={ListChecks}
          place="festival"
          plain
          end={<RowOpener label="Show" about="what else to look at" open={more} onPress={() => setMore(!more)} />}
        >
          {rest.length} more to look at
        </SentenceRow>
      )}
      {more ? rest : null}
    </>
  );
}

const CHECKLIST_STATE: Record<StepState, ChecklistItem["state"]> = {
  done: "done",
  waiting: "waiting",
  unknown: "waiting",
  problem: "problem",
};

/** The steps as the checklist draws them, with a time only where the server holds one. */
function stepItems(steps: ConnectionStep[], managerUrl: string, templatesId: string): ChecklistItem[] {
  return steps.map((step) => ({
    id: step.id,
    label: step.label,
    state: CHECKLIST_STATE[step.state],
    detail: (
      <>
        {step.line}
        {step.at && <span className="block tabular-nums">{formatIST(step.at)}</span>}
      </>
    ),
    action:
      step.state !== "problem" ? undefined : step.id === "name" ? (
        <a href={managerUrl} target="_blank" rel="noreferrer" className={SECONDARY_BUTTON_SM}>
          Change the name in Meta
        </a>
      ) : step.id === "messages" ? (
        <a href={`#${templatesId}`} className={SECONDARY_BUTTON_SM}>
          See messages
        </a>
      ) : undefined,
  }));
}

/** How far the connection is, in one sentence, with every step under it. */
function StepsRow({
  steps,
  managerUrl,
  templatesId,
  check,
}: {
  steps: ConnectionStep[];
  managerUrl: string;
  templatesId: string;
  /** Asks Meta now; not offered while a step has its own "Finish set-up". */
  check: ReactNode;
}) {
  const left = steps.filter((step) => step.state !== "done");
  const wrong = left.some((step) => step.state === "problem");
  const [choice, setChoice] = useState<boolean | null>(null);
  // A step that needs the owner is in sight without a press.
  const open = choice ?? wrong;
  return (
    <SentenceRow
      icon={wrong ? TriangleAlert : left.length === 0 ? Check : Clock3}
      place={wrong ? "festival" : left.length === 0 ? "green" : "sea"}
      plain
      end={check}
    >
      {left.length === 0 ? (
        `All ${steps.length} set-up steps are done`
      ) : (
        <>
          {left.length === 1 ? "One step" : `${left.length} steps`} left:{" "}
          <b className="font-semibold">{left.map((step) => step.label).join(", ")}</b>
        </>
      )}
      <span className="mt-0.5 block text-meta text-ink-muted">
        {left.length === 0 ? "" : `${steps.length - left.length} of ${steps.length} done. `}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setChoice(!open)}
          className="relative rounded-sm font-semibold text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
        >
          {open ? "Hide the steps" : "See the steps"}
        </button>
      </span>
      <OpenUnder open={open}>
        <div className="space-y-3">
          <Checklist label="Connection" foldDone={left.length > 0} items={stepItems(steps, managerUrl, templatesId)} />
          <p className="text-meta text-ink-muted">This updates by itself when Meta tells us.</p>
        </div>
      </OpenUnder>
    </SentenceRow>
  );
}

function ConnectedAccount({
  session,
  account,
  canWrite,
  paymentUrl,
  picture,
  usedBy,
  onFinished,
  onPin,
}: {
  session: Session;
  account: WhatsAppAccount;
  canWrite: boolean;
  paymentUrl: string;
  picture: PictureSave;
  /** Who sends with it, where it is the only number. */
  usedBy: ReactNode;
  /** The set-up step answered: it may carry the number's PIN, which is shown once. */
  onFinished: (result: WhatsAppConnected) => void;
  onPin: (pin: string) => void;
}) {
  const finish = useFinishWhatsApp(session);
  const disconnect = useDisconnectWhatsApp(session);
  const usage = useCredentialUsage(session);
  const finishFeedback = useActionFeedback(finish, { errorDisplay: "inline" });
  const disconnectFeedback = useActionFeedback(disconnect, { errorDisplay: "inline" });
  const [confirming, setConfirming] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const templatesId = useId();
  // Once Meta refuses our key, what it last said about the number is history, not its state.
  const reachable = account.token_state !== "invalid";
  const profile = useWhatsAppProfile(session, account.id, reachable && account.registered);
  const steps = connectionSteps(account);
  const state = headline(account, steps);
  const quality = qualityLabel(account.quality_rating);
  const limit = limitLabel(account.messaging_limit);
  const name = account.verified_name ?? "Your WhatsApp";
  const finishButton = (label: string, done: string, variant: "secondary-sm" | "text") => (
    <ActionButton
      variant={variant}
      // Answered, with a step still refused by Meta: not a finished set-up.
      status={finish.data?.failed_step ? "idle" : finishFeedback.status}
      disabled={!canWrite}
      onClick={() => finish.mutate(account.id, { onSuccess: onFinished })}
      pendingLabel="Checking…"
      successLabel={done}
    >
      {label}
    </ActionButton>
  );
  return (
    <>
      <SentenceList label={name}>
        <ThingRow
          mark={
            <ProfilePicture
              name={name}
              url={reachable ? (profile.data?.picture_url ?? null) : null}
              className="h-12 w-12"
              initialsClassName="text-base"
            />
          }
          end={
            <RowMenu
              label={account.display_phone_number ?? name}
              items={[
                { id: "disconnect", label: "Disconnect", tone: "danger", disabled: !canWrite, onSelect: () => setConfirming(true) },
              ]}
            />
          }
        >
          <b className="font-semibold text-ink">{name}</b>{" "}
          {/* Spoken when it changes, because it changes by itself. While it is being set up the row
              under this one says how far it is. */}
          <span role="status" className={state.tone === "neutral" ? "sr-only" : ""}>
            <StatusPill tone={state.tone}>{state.text}</StatusPill>
          </span>{" "}
          {reachable && quality ? <StatusPill tone={quality.tone}>{quality.text}</StatusPill> : null}
          <span className="mt-0.5 block text-meta text-ink-muted">
            <span className="whitespace-nowrap tabular-nums">{account.display_phone_number ?? "Number being set up"}</span>
            {reachable && limit ? `. ${limit}` : ""}
            {reachable && (quality || limit) ? (
              <RowInfo about="quality and limits">
                <p>
                  Meta rates your number by how customers react to your messages, and limits how many people it can start a chat
                  with in 24 hours.
                </p>
              </RowInfo>
            ) : null}
          </span>
          {usedBy}
        </ThingRow>
        {reconnecting ? (
          <li className="py-4">
            <ConnectFlow
              session={session}
              choice="reconnect"
              pricingUrl=""
              details={null}
              onBack={() => setReconnecting(false)}
              onConnected={(result) => {
                setReconnecting(false);
                onFinished(result);
              }}
              onShowKeys={() => undefined}
            />
          </li>
        ) : (
          <Problems
            account={account}
            canWrite={canWrite}
            managerUrl={paymentUrl}
            finish={finishButton("Finish set-up", "Finished", "secondary-sm")}
            onReconnect={() => setReconnecting(true)}
          />
        )}
        {/* While Meta refuses our key it tells us none of this: the row above is all there is to do. */}
        {reachable ? (
          <StepsRow
            steps={steps}
            managerUrl={paymentUrl}
            templatesId={templatesId}
            check={account.setup_error ? null : finishButton("Check now", "Checked", "text")}
          />
        ) : null}
        {finish.data?.failed_step || finish.isError ? (
          <li className="space-y-2 py-3">
            {finish.data?.failed_step && (
              <p role="status" className="text-body text-warn">
                Meta still refused one step. Try again in a few minutes.
              </p>
            )}
            {finish.isError && <ProblemNotice error={finish.error} />}
          </li>
        ) : null}
      </SentenceList>

      <SentenceList label="Your account">
        {reachable ? (
          <CustomersSee
            session={session}
            account={account}
            profile={profile}
            canWrite={canWrite}
            managerUrl={paymentUrl}
            picture={picture}
          />
        ) : null}
        <YourAccount session={session} account={account} canWrite={canWrite} managerUrl={paymentUrl} onPin={onPin} />
      </SentenceList>

      {account.status === "connected" && (
        <div id={templatesId} className="scroll-mt-20">
          <Templates session={session} account={account} canWrite={canWrite} />
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title="Disconnect this WhatsApp number?"
          confirmLabel="Disconnect"
          pendingLabel="Disconnecting…"
          successLabel="Disconnected"
          status={disconnectFeedback.status}
          error={disconnect.error}
          onCancel={() => {
            disconnect.reset();
            setConfirming(false);
          }}
          onConfirm={() => disconnect.mutate(account.id, { onSuccess: () => setConfirming(false) })}
        >
          <p>{reachable ? "Nothing more is sent from this number." : "Nothing is being sent from this number now."}</p>
          <WhatStops usage={usage.data} id={account.credential_id} />
          <p>We delete our key to it.</p>
          <p>Your number, account and messages stay yours in Meta.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
