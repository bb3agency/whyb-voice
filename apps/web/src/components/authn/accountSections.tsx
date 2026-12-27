"use client";

/**
 * The rows both realms' account pages share: the email address and the sessions block.
 *
 * Presentation plus the realm's own calls, handed in as a `RealmAuthn` exactly as
 * `EmailVerificationPanel` takes one. Nothing here holds or restores a session (D-177:
 * the realms never share session logic); each page passes its realm's instance and its
 * own sign-in path.
 */

import { Fragment, useCallback, useContext, useEffect, useRef, useState } from "react";

import { useMutation } from "@tanstack/react-query";
import { Mail } from "lucide-react";

import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { AccountRow, AccountSentences, ROW_BLOCK } from "@/components/authn/accountRow";
import type { EmailEditor } from "@/components/authn/emailChange";
import { EmailVerificationPanel } from "@/components/authn/emailVerificationPanel";
import { AuthProblemNotice } from "@/components/authn/fields";
import { Bar } from "@/components/authn/skeletons";
import { ListCard, OpenUnder, SentenceList, ThingRow } from "@/components/callSentence";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Section } from "@/components/console/section";
import { TEXT_ACTION } from "@/components/console/textAction";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { StatusPill } from "@/components/console/statusPill";
import { isSessionGone, NOT_SIGNED_OUT } from "@/lib/authn/problems";
import type { RealmAuthn } from "@/lib/authn/realm";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { forgetSession } from "@/lib/authn/signedOutNotice";

/** An address that breaks after its "@" or a "." on a narrow screen, before any letter. */
function EmailAddress({ address }: { address: string }) {
  return (
    <span className="[overflow-wrap:anywhere]">
      {address.split(/(?<=[@.])/).map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

/**
 * Set once the code was right. Reading the session again takes the account page off the screen,
 * so the row that comes back is a new one, and this is how it knows to take the focus.
 */
let justVerified = false;

/**
 * The address on file: verified, or a way to verify it. "Verified" is said of an address that
 * is on the screen, never by itself.
 */
export function EmailRow({
  authn,
  email,
  reading = false,
  verified: onFile,
  onVerified,
  editor,
}: {
  authn: RealmAuthn;
  /** The way to change it (`useEmailChange`). An operator's is changed by another operator. */
  editor?: EmailEditor;
  email?: string | null;
  /** The address is on its way; without this a missing one was not read. */
  reading?: boolean;
  verified: boolean;
  onVerified: () => void;
}) {
  const [verifying, setVerifying] = useState(false);
  // A changed address answered with its code, before the session is read again.
  const verified = onFile || Boolean(editor?.said);
  const inSentences = useContext(AccountSentences);
  const verifiedRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!verified || !justVerified) return;
    justVerified = false;
    verifiedRow.current?.focus();
  }, [verified]);
  const address = email ? <span className="font-semibold"><EmailAddress address={email} /></span> : null;
  const state = <StatusPill tone={verified ? "ok" : "warn"}>{verified ? "Verified" : "Not verified"}</StatusPill>;
  const value = (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {email ? (
        <>
          <EmailAddress address={email} />
          {state}
        </>
      ) : reading ? (
        <Bar className="my-1.5 h-3.5 w-40" />
      ) : (
        <span className="text-ink-muted">Not loaded</span>
      )}
    </span>
  );
  const verify = (
    <button type="button" className={TEXT_ACTION} onClick={() => setVerifying(true)}>
      Verify
    </button>
  );
  const change =
    editor && email && !editor.open ? (
      <button
        ref={editor.button}
        type="button"
        className={TEXT_ACTION}
        aria-label="Change your email address"
        onClick={() => {
          setVerifying(false);
          editor.begin();
        }}
      >
        Change
      </button>
    ) : null;
  const canVerify = !verified && !verifying && !editor?.open;
  const end =
    canVerify && change ? (
      <span className="flex items-center gap-3">
        {verify}
        {change}
      </span>
    ) : canVerify ? (
      verify
    ) : (
      (change ?? undefined)
    );
  return (
    <AccountRow
      focusRef={verifiedRow}
      icon={Mail}
      place="sea"
      label="Email address"
      // What rests on a verified address, which is why losing the mailbox matters:
      // `POST /otp/request` and `POST /password/reset/request` mail only this subject.
      hint={
        editor?.said ??
        (verified ? (inSentences ? undefined : "We send codes here.") : "Verify it so you can reset your password.")
      }
      value={value}
      action={end}
      sentence={
        address === null ? (
          <span className="inline-flex flex-wrap items-center gap-x-2.5">Your email address {value}</span>
        ) : (
          <>
            {verified ? "Sign-in codes go to" : "Your email address is"} {address} {state}
          </>
        )
      }
      sentenceEnd={end}
    >
      {editor?.open ? (
        editor.form
      ) : !verified && verifying ? (
        <div className="max-w-sm">
          <EmailVerificationPanel
            authn={authn}
            arrived
            onVerified={() => {
              justVerified = true;
              onVerified();
            }}
          />
        </div>
      ) : null}
    </AccountRow>
  );
}

/**
 * "This browser: Sign out" and "Every device: Sign out everywhere", the second behind a
 * confirmation. Ending every session is the one irreversible act on the page, so its filled
 * red button lives only inside the dialog, and a refusal stays in the dialog where the
 * decision is being made.
 */
export function SessionsSection({
  authn,
  signInPath,
  lifetime,
  everywhereHint,
  everywhereConsequence,
}: {
  authn: RealmAuthn;
  /** Where the page goes once this browser's session has ended. */
  signInPath: string;
  /** The realm's session lifetime, as one line under the heading. */
  lifetime: string;
  /** One line under "Every device". */
  everywhereHint: string;
  /** The confirmation's body: what ending every session costs. */
  everywhereConsequence: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const inSentences = useContext(AccountSentences);

  const leave = useCallback(() => {
    forgetSession(authn.realm);
    window.location.assign(signInPath);
  }, [authn.realm, signInPath]);

  const signOut = useMutation({
    ...SEND_NOW,
    mutationFn: () => authn.signOut(),
    onSuccess: leave,
    // No session to end is the sign-out already done.
    onError: (error) => {
      if (isSessionGone(error)) leave();
    },
  });
  const signOutAll = useMutation({
    ...SEND_NOW,
    mutationFn: () => authn.signOutEverywhere(),
    onSuccess: leave,
  });
  // Both refusals are drawn here (`AuthProblemNotice`, the dialog's own notice) in the
  // generic sign-in words, so neither is toasted; a success leaves the page.
  const signOutFeedback = useActionFeedback(signOut, { errorDisplay: "inline" });
  const signOutAllFeedback = useActionFeedback(signOutAll, { errorDisplay: "inline" });
  const busy = signOutFeedback.status === "pending" || signOutAllFeedback.status === "pending";

  const refusal =
    signOut.error != null && !isSessionGone(signOut.error) ? (
      <AuthProblemNotice title={NOT_SIGNED_OUT.title} error={signOut.error} />
    ) : null;
  const signOutHere = (
    <ActionButton
      variant="text"
      status={signOutFeedback.status}
      pendingLabel="Signing out…"
      disabled={signOutAllFeedback.status === "pending"}
      onClick={() => signOutFeedback.run()}
    >
      Sign out
    </ActionButton>
  );
  const signOutOfAll = (
    // Held, not spinning, while either sign-out runs: it only opens the dialog, and
    // the dialog's own button carries the work.
    <ActionButton
      variant="text"
      disabled={busy}
      onClick={() => setConfirming(true)}
      className={`text-danger! dark:text-rose-400! [&:not(:disabled)]:hover:bg-danger/10! [&:not(:disabled)]:active:bg-danger/15! focus-visible:ring-danger!`}
    >
      Sign out everywhere
    </ActionButton>
  );
  const dialog = confirming ? (
    <ConfirmDialog
      title="Sign out everywhere?"
      confirmLabel="Sign out everywhere"
      pendingLabel="Signing out…"
      status={signOutAllFeedback.status}
      error={signOutAll.error}
      onCancel={() => {
        signOutAll.reset();
        setConfirming(false);
      }}
      onConfirm={() => {
        if (!signOutAll.isPending) signOutAllFeedback.run();
      }}
    >
      <p>{everywhereConsequence}</p>
    </ConfirmDialog>
  ) : null;

  if (inSentences)
    return (
      <>
        <ListCard heading="h2" title="Where you are signed in" info={<p>{lifetime}</p>}>
          <SentenceList bare label="Where you are signed in">
            <ThingRow end={signOutHere}>
              <span className="font-semibold">This browser</span>
              <OpenUnder open={refusal !== null}>{refusal}</OpenUnder>
            </ThingRow>
            <ThingRow end={signOutOfAll}>
              <span className="font-semibold">Every device</span>
              <span className="mt-0.5 block text-meta text-ink-muted">{everywhereHint}</span>
            </ThingRow>
          </SentenceList>
        </ListCard>
        {dialog}
      </>
    );
  return (
    <Section panel title="Where you are signed in" description={lifetime}>
      <SettingRows>
        <div className={ROW_BLOCK}>
          <SettingRow label="This browser" action={signOutHere} />
          {refusal ? <div className="pb-3.5">{refusal}</div> : null}
        </div>
        <SettingRow label="Every device" hint={everywhereHint} action={signOutOfAll} />
      </SettingRows>
      {dialog}
    </Section>
  );
}

/** The quiet way back to a console, above an account page's heading. */
export const BACK_LINK =
  "press inline-flex items-center gap-1.5 rounded-sm text-meta text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";
