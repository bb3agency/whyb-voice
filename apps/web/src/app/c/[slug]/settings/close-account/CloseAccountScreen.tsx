"use client";

import { useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { SwitchOffForwarding } from "@/components/forwarding/ForwardingCodes";
import { WithContactLink } from "@/components/contactUs";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import {
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatCount,
  formatINRExact,
  formatISTDate,
  formatPhone,
  hasNonZeroDigit,
} from "@/components/ui";
import {
  useAccountClosurePreview,
  useCloseOwnAccount,
  type AccountClosurePreview,
  type OwnAccountClosed,
} from "@/lib/api/accountClosure";
import type { Session } from "@/lib/api/client";
import { useForwarding, type ForwardedLine } from "@/lib/api/forwarding";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

const TITLE = "Close this account";

/**
 * An owner closing their own account.
 *
 * What will happen is said first, with this account's own numbers in it, because it is what the
 * button does. Then the business's name, typed, and a code emailed to them (`withAccountCode`):
 * the server asks for both and refuses anybody else, so nothing here is the guard.
 *
 * One of our people viewing the account is told where they do this instead; the server refuses
 * them too (`realm="client"`).
 */
export function CloseAccountScreen() {
  const { session } = useClientRealm();
  const me = useMe(session);
  const write = useWriteAccess(session, "org:manage", "close this account");
  const viewing = me.data?.impersonating === true;
  const allowed = write.allowed && !viewing;
  const preview = useAccountClosurePreview(session, allowed);
  const close = useCloseOwnAccount(session);
  // Read before closing: once it is closed nothing of the account can be read.
  const forwarding = useForwarding(session);
  const lines = forwarding.data?.lines ?? [];
  const stillForwards = lines.length > 0 ? <StillForwards session={session} lines={lines} /> : null;
  // Not known is not "no number forwards here": the owner would close without the one warning that
  // cannot be given afterwards.
  const unread = forwarding.error != null && !forwarding.data;

  /* No fields and no button for Pip: closing an account is only ever an owner's own act. */
  useCopilotSurface({
    route: "/c/{slug}/settings/close-account",
    title: TITLE,
    realm: "client",
    fields: [],
    facts: [
      { key: "closed", label: "Is this account closed", value: close.data ? "yes, just now" : "no" },
      { key: "who", label: "Who can close it", value: "an owner, on this page, with a code from their email" },
    ],
    apply: noFill,
  });

  if (close.data)
    return (
      <Closed closed={close.data}>
        {/* No retry here: a closed account can read nothing. */}
        {unread ? <NoticeBox tone="warn" title="Does your phone forward calls here?">{SWITCH_IT_OFF}</NoticeBox> : stillForwards}
      </Closed>
    );
  return (
    <PageStack>
      <PageTop title={TITLE} summary="Stop using it for good. You have 30 days to come back." />
      <RestrictionNote
        reason={
          viewing
            ? "Close it for them from the operator console."
            : write.reason
        }
      />
      {!allowed ? null : preview.error && !preview.data ? (
        <Panel>
          <ProblemNotice what="This page did not load." error={preview.error} onRetry={() => void preview.refetch()} />
        </Panel>
      ) : !preview.data || forwarding.isLoading ? (
        <Panel>
          <Skeleton rows={5} label="Reading your account" />
        </Panel>
      ) : (
        <CloseForm preview={preview.data} close={close}>
          {unread ? (
            <ProblemNotice
              what="We could not check whether your phone forwards calls here."
              note={SWITCH_IT_OFF}
              error={forwarding.error}
              onRetry={() => void forwarding.refetch()}
            />
          ) : (
            stillForwards
          )}
        </CloseForm>
      )}
    </PageStack>
  );
}

const SWITCH_IT_OFF = "If it does, switch it off, or your callers reach nobody.";

/**
 * An owner's own shop number that forwards here goes on doing so: it is a setting on their phone,
 * and the number it leads to is soon somebody else's.
 */
function StillForwards({ session, lines }: { session: Session; lines: ForwardedLine[] }) {
  return (
    <NoticeBox tone="warn" title="Switch call forwarding off on your phone">
      <div className="space-y-3">
        <div className="space-y-1 text-body">
          <p>Until you do, your callers reach nobody.</p>
          <p>Later our number may belong to a stranger.</p>
          <p>We cannot switch it off for you.</p>
        </div>
        {lines.map((line) => (
          <div key={line.id} className="space-y-1.5">
            <p className="text-body font-semibold tabular-nums text-ink">{formatPhone(line.e164)}</p>
            <SwitchOffForwarding session={session} carrier={line.carrier} lineKind={line.line_kind} mode={line.mode} />
          </div>
        ))}
      </div>
    </NoticeBox>
  );
}

function CloseForm({
  preview,
  close,
  children,
}: {
  preview: AccountClosurePreview;
  close: ReturnType<typeof useCloseOwnAccount>;
  children: ReactNode;
}) {
  const feedback = useActionFeedback(close, { errorDisplay: "inline" });
  const [typed, setTyped] = useState("");
  const matched = confirmationMatches(typed, preview.business_name);
  const eraseOn = formatISTDate(preview.erase_on) ?? preview.erase_on;
  const credit = hasNonZeroDigit(preview.forfeited_credit_inr);
  return (
    <Section panel title={`Close ${preview.business_name}`}>
      <form
        className="max-w-prose space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (matched) feedback.run(typed);
        }}
      >
        <ul className="list-disc space-y-1.5 pl-5 text-body text-ink">
          <li>
            Your agents stop answering and calling at once.
            {preview.live_agents > 0
              ? ` ${preview.live_agents === 1 ? "One is" : `${formatCount(preview.live_agents)} are`} working now.`
              : null}
          </li>
          <li>Nobody on your team can sign in to this account.</li>
          {preview.rented_numbers > 0 ? (
            <li>
              {preview.rented_numbers === 1
                ? "Your phone number is given up before its next rent."
                : `Your ${formatCount(preview.rented_numbers)} phone numbers are given up before their next rent.`}{" "}
              After that we cannot get {preview.rented_numbers === 1 ? "it" : "them"} back.
            </li>
          ) : null}
          <li>
            Everything is erased on <b className="font-semibold">{eraseOn}</b>: calls, recordings, transcripts and everyone on your list.
          </li>
        </ul>
        <NoticeBox tone={credit ? "warn" : "neutral"}>
          <p className="text-body">
            Unused credit: <strong>{formatINRExact(preview.forfeited_credit_inr)}</strong>
            {credit ? ". You lose it. It is not paid back." : "."}
          </p>
        </NoticeBox>
        {children}
        <p className="text-body text-ink-muted">
          <WithContactLink text={`To come back, or get your data, contact us before ${eraseOn}.`} />
        </p>
        <TypedConfirmation
          phrase={preview.business_name}
          value={typed}
          onChange={(next) => {
            setTyped(next);
            if (close.isError) close.reset();
          }}
          hint="Then we email you a code to enter."
        />
        {close.error != null && <ProblemNotice error={close.error} />}
        <ActionButton
          type="submit"
          variant="danger"
          status={feedback.status}
          pendingLabel="Closing…"
          disabled={!matched}
          className="max-sm:w-full"
        >
          Close this account
        </ActionButton>
      </form>
    </Section>
  );
}

/** Every other read of the account is refused by now, so this says all there is to know. */
function Closed({ closed, children }: { closed: OwnAccountClosed; children: ReactNode }) {
  const [leaving, setLeaving] = useState(false);
  const day = formatISTDate(closed.erase_on) ?? closed.erase_on;
  return (
    <PageStack>
      <PageTop title="Your account is closed" />
      <Panel className="space-y-4">
        <div role="status" className="max-w-prose space-y-2 text-body text-ink">
          <p>Your agents have stopped and nobody can sign in.</p>
          <p>We have emailed every owner.</p>
          <p>
            Everything is erased on <b className="font-semibold">{day}</b>.{" "}
            <WithContactLink text="To open it again before then, contact us." />
          </p>
        </div>
        {children}
        <ActionButton
          variant="secondary"
          status={leaving ? "pending" : "idle"}
          pendingLabel="Signing out…"
          onClick={() => {
            setLeaving(true);
            const leave = () => window.location.assign(CLIENT_SIGN_IN_PATH);
            void clientAuthn.signOut().then(leave, leave);
          }}
        >
          Sign out
        </ActionButton>
      </Panel>
    </PageStack>
  );
}
