"use client";

import Link from "next/link";

import { UserRound } from "lucide-react";

import { AccountSentences } from "@/components/authn/accountRow";
import { EmailRow, SessionsSection } from "@/components/authn/accountSections";
import { useEmailChange } from "@/components/authn/emailChange";
import { MobileNumberRow } from "@/components/authn/mobileNumberRow";
import { OwnNameRow } from "@/components/authn/ownNameRow";
import { PasswordRow } from "@/components/authn/passwordRow";
import { RowInfo, SentenceCard, SentenceRow } from "@/components/callSentence";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { INLINE_LINK } from "@/components/contactUs";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { useClientSession } from "@/lib/authn/clientSession";
import { BILLING_ADDRESS_ANCHOR, useBillingAddress, useOwnsBillingAddress } from "@/lib/api/billingAddress";
import { useMe } from "@/lib/api/hooks";
import { seatLabel } from "@/lib/api/members";
import { useClientRealm } from "@/lib/api/session";
import { clientConsoleUrl } from "@/lib/consoleOrigin";

/**
 * YOUR ACCOUNT: the person's own sign-in, inside the console and opened from their name in the
 * sidebar. Who they are and in which business, then the email, mobile number and password on their
 * login, and where they are signed in.
 *
 * `/auth/account` is the same login for a person with no business yet; anyone else it sends here.
 */
export function AccountScreen() {
  const { viewAsRequested } = useClientRealm();
  // An operator viewing the account holds no login of it, so there is nothing here to change and
  // no client session to read (`useClientSession` has no provider in view-as).
  if (viewAsRequested) {
    return (
      <PageStack>
        <Panel>
          <RestrictionNote reason="This page belongs to the person signed in. Only they can see or change it." />
        </Panel>
      </PageStack>
    );
  }
  return <OwnAccount />;
}

function OwnAccount() {
  const { session: realm } = useClientRealm();
  const { session: login, retry } = useClientSession();
  const me = useMe(realm);
  const editor = useEmailChange({ email: me.data?.email, after: (old) => <BillsStayWith old={old} /> });

  return (
    <AccountSentences.Provider value={true}>
      <PageStack>
        <You />
        <SentenceCard heading="h2" title="Sign-in">
          <EmailRow
            authn={clientAuthn}
            email={me.data?.email}
            reading={me.isPending}
            verified={login?.email_verified ?? false}
            onVerified={retry}
            editor={editor}
          />
          {/* These two only once `/v1/me` has answered: before that they would offer "Add" to a
              person who already has a name and a number. */}
          {me.data ? <OwnNameRow name={me.data.name ?? null} /> : null}
          {me.data ? <MobileNumberRow phone={me.data.phone ?? null} /> : null}
          {/* The bare call: the client realm has no step-up to answer. */}
          <PasswordRow realm="client" changePassword={(input) => clientAuthn.changePassword(input)} />
        </SentenceCard>
        <SessionsSection
          authn={clientAuthn}
          signInPath={CLIENT_SIGN_IN_PATH}
          lifetime="Ends after 12 hours idle, 3 days on a phone, or 14 days at most."
          everywhereHint="Your phone, other browsers, and this one."
          everywhereConsequence="Signs you out on every device, this one too. Sign in again with your password."
        />
      </PageStack>
    </AccountSentences.Provider>
  );
}

/** The account's bills go to an address of their own, so they stay with the one just left. */
function BillsStayWith({ old }: { old: string }) {
  const { session, href } = useClientRealm();
  const billing = useBillingAddress(session, useOwnsBillingAddress(session));
  if (billing.data?.address?.trim().toLowerCase() !== old.trim().toLowerCase()) return null;
  return (
    <span className="mt-1 block text-ink">
      Bills and account emails still go to <span className="[overflow-wrap:anywhere]">{old}</span>. From tomorrow you
      can change that in{" "}
      <Link href={`${href(`/c/${session.orgSlug}/settings`)}#${BILLING_ADDRESS_ANCHOR}`} className={INLINE_LINK}>
        Settings
      </Link>
      .
    </span>
  );
}

/** Who this is, in which business, and what they may do there. A failed read names nobody. */
function You() {
  const { session, href } = useClientRealm();
  const me = useMe(session);
  if (!me.data) {
    return (
      <Panel>
        {me.error != null ? (
          <ProblemNotice what="Your account did not load." error={me.error} onRetry={() => void me.refetch()} />
        ) : (
          <Skeleton rows={1} label="Reading your account" />
        )}
      </Panel>
    );
  }
  const { name, organization, permissions } = me.data;
  const seat = seatLabel(me.data);
  return (
    <SentenceCard heading="h2" title="You">
      <SentenceRow
        icon={UserRound}
        place="green"
        plain
        endBelow
        end={
          organization ? (
            <Link className={`${TEXT_ACTION} mx-0 max-sm:-ml-2 sm:-mr-2`} href={href(`/c/${organization.slug}/settings/team`)}>
              See the team
            </Link>
          ) : null
        }
      >
        <span className="font-semibold">{name ?? "You"}</span>
        {seat ? `, ${name ? seat.toLowerCase() : seat}` : null}
        {organization ? (
          <>
            {seat ? " of " : ", "}
            <span className="font-semibold">{organization.name}</span>
          </>
        ) : null}
        {seat ? (
          <RowInfo about="your role">
            {/* From the permissions the server sent, the same set every gated control reads, so
                this sentence and those controls cannot disagree. */}
            <p>
              {permissions.includes("org:manage")
                ? "You can change settings and invite colleagues."
                : "The owner manages settings, billing and the team."}
            </p>
          </RowInfo>
        ) : null}
        {organization ? (
          <span className="mt-0.5 block text-meta text-ink-muted">
            Your web address is {clientConsoleUrl(`/c/${organization.slug}`).replace(/^https?:\/\//, "")}
          </span>
        ) : null}
      </SentenceRow>
    </SentenceCard>
  );
}
