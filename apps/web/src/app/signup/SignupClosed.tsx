"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { ActionButton } from "@/components/arc/actionButton";
import { AUTH_BUTTON, INLINE_LINK } from "@/components/authn/fields";
import { useSignInOptions } from "@/components/authn/googleSignIn";
import { SetupFoot, SetupHeading, SetupPanel } from "@/components/authn/setupFrame";
import { EmailLink } from "@/components/emailLink";
import { ProblemNotice } from "@/components/notice";
import { Skeleton } from "@/components/small";
import { partnerCodeFromLocation, withPartnerCode } from "@/lib/api/partners";
import { CLIENT_CONSOLE_PATH, CLIENT_SIGN_IN_PATH } from "@/lib/authn/clientAuthn";
import { withNext } from "@/lib/authn/nextPath";
import { SUPPORT_EMAIL } from "@/lib/companyFacts";

/**
 * Open or closed, as the server says right now; `waiting` until it has said. The kill switch is
 * read before anything else on both steps: a closed deployment mounts no form, and sends nobody
 * off to make an account for a door that is shut.
 */
export function SignupGate({
  children,
  waiting = (
    <SetupPanel>
      <Skeleton rows={4} label="Loading…" />
    </SetupPanel>
  ),
}: {
  children: ReactNode;
  waiting?: ReactNode;
}) {
  const options = useSignInOptions();
  if (options.isPending) return <>{waiting}</>;
  // A failed read is not a "closed" answer: telling a visitor signup is shut because the
  // API blinked turns them away from a door that is open.
  if (options.data === undefined) {
    return (
      <SetupPanel>
        <SetupHeading title="We could not open signup" />
        <ProblemNotice error={options.error} onRetry={() => void options.refetch()} />
      </SetupPanel>
    );
  }
  if (!options.data.self_serve_signup) return <SignupClosed deferred={false} />;
  return <>{children}</>;
}

export function SignInInstead() {
  // After mount, like the form's own code: the server render has no address to read.
  const [href, setHref] = useState(CLIENT_SIGN_IN_PATH);
  useEffect(() => {
    if (partnerCodeFromLocation() !== "") {
      setHref(withNext(CLIENT_SIGN_IN_PATH, withPartnerCode(CLIENT_CONSOLE_PATH)));
    }
  }, []);
  return (
    <SetupFoot>
      Already have an account?{" "}
      <Link href={href} className={INLINE_LINK}>
        Sign in
      </Link>
    </SetupFoot>
  );
}

/**
 * The closed door, said once — reached two ways and identical from both.
 *
 * `deferred` splits the two closures because they have different lifetimes and so
 * different instructions: the kill switch will not clear by waiting (talk to us),
 * load-shedding will (try again shortly). Collapsing them would either tell a business
 * to wait for something that is never going to happen on its own, or send someone to
 * support over a five-minute reduced-mode window.
 *
 * There is deliberately NO form here and no disabled submit button: a control whose only
 * possible outcome is a refusal is not an affordance, it is a trap. What replaces it is
 * the route that does work — a human at WHYB Voice opening the account by hand, which is
 * how every account is opened today anyway.
 *
 * It promises no turnaround time: nothing measures one.
 */
export function SignupClosed({
  deferred,
  arrived = false,
  remediation,
  retrying = false,
  stillRefused = false,
  onRetry,
}: {
  deferred: boolean;
  /** Reached by pressing the form's button, which it replaces. */
  arrived?: boolean;
  remediation?: string;
  retrying?: boolean;
  /** Sent again, and refused again. */
  stillRefused?: boolean;
  /** Sends the same answers again. Only where waiting can clear the refusal. */
  onRetry?: () => void;
}) {
  return (
    <>
      <SetupPanel>
        <SetupHeading
          arrived={arrived}
          title={deferred ? "Not right now" : "Signing up online is closed"}
          lead={deferred ? "New accounts are paused. Nothing you entered was wrong." : undefined}
        />
        {/* The server's sentence wins when there is one; it knows why THIS request was
            refused. The fallback is only for the closure read before any form, where no
            request was made and so no server has spoken. */}
        <p className="text-body text-ink-muted">
          {remediation ??
            (deferred
              ? "Give it a few minutes and try again."
              : "Talk to us and we will set your business up with you.")}
        </p>
        {!deferred && (
          <p className="text-body text-ink-muted">
            Write to{" "}
            <EmailLink address={SUPPORT_EMAIL} className={`${INLINE_LINK} [overflow-wrap:anywhere]`} />
            , or reply to whoever showed you the demo.
          </p>
        )}
        {onRetry && (
          <div>
            <ActionButton
              className={AUTH_BUTTON}
              status={retrying ? "pending" : "idle"}
              pendingLabel="Trying again…"
              onClick={onRetry}
            >
              Try again
            </ActionButton>
            <StillRefused shown={stillRefused && !retrying}>Still paused.</StillRefused>
          </div>
        )}
      </SetupPanel>
      {deferred ? (
        // Not "Sign in": only a signed-in person gets this far, and signing in would bring
        // them straight back here.
        <SetupFoot>
          <Link href="/" className={INLINE_LINK}>
            Go to the homepage
          </Link>
        </SetupFoot>
      ) : (
        <SignInInstead />
      )}
    </>
  );
}

/**
 * What the same answers met when they were sent again and refused again: the panel does not
 * change, so without this line the press seems to have done nothing. Taken away while they are
 * sent, so each refusal is read out.
 */
export function StillRefused({ shown, children }: { shown: boolean; children: string }) {
  return (
    <p role="status" className={shown ? "mt-2 text-body text-ink" : "sr-only"}>
      {shown ? children : null}
    </p>
  );
}
