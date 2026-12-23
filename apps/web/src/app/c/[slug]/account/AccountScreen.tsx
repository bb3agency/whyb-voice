"use client";

import Link from "next/link";

import { EmailRow, SessionsSection } from "@/components/authn/accountSections";
import { MobileNumberRow } from "@/components/authn/mobileNumberRow";
import { PasswordRow } from "@/components/authn/passwordRow";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { useClientSession } from "@/lib/authn/clientSession";
import { useMe } from "@/lib/api/hooks";
import { seatLabel } from "@/lib/api/members";
import { useClientRealm } from "@/lib/api/session";
import { clientConsoleUrl } from "@/lib/consoleOrigin";

/**
 * YOUR ACCOUNT: the person's own sign-in, inside the console and opened from their name in the
 * sidebar. The email, mobile number and password on their login, where they are signed in, and
 * beside them which business this is and what they may do in it.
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

  return (
    <>
      <PageTop summary="How you sign in, and where you are signed in." />
      <PageStack>
        <PageColumns side={<YouPanel />}>
          <Section panel title="Sign-in">
            <SettingRows>
              <EmailRow
                authn={clientAuthn}
                email={me.data?.email}
                reading={me.isPending}
                verified={login?.email_verified ?? false}
                onVerified={retry}
              />
              {/* Only once `/v1/me` has answered: before that it would offer "Add" to a person
                  who already has a number. */}
              {me.data ? <MobileNumberRow phone={me.data.phone ?? null} /> : null}
              {/* The bare call: the client realm has no step-up to answer. */}
              <PasswordRow realm="client" changePassword={(input) => clientAuthn.changePassword(input)} />
            </SettingRows>
          </Section>
          <SessionsSection
            authn={clientAuthn}
            signInPath={CLIENT_SIGN_IN_PATH}
            lifetime="Ends after 12 hours idle, or 14 days at most."
            everywhereHint="Your phone, other browsers, and this one."
            everywhereConsequence="Signs you out on every device, this one too. Sign in again with your password."
          />
        </PageColumns>
      </PageStack>
    </>
  );
}

/** Who this is, in which business, and what they may do there. A failed read names nobody. */
function YouPanel() {
  const { session, href } = useClientRealm();
  const me = useMe(session);
  if (me.error != null) {
    return (
      <Section panel title="You">
        <ProblemNotice what="Your account did not load." error={me.error} onRetry={() => void me.refetch()} />
      </Section>
    );
  }
  if (!me.data) {
    return (
      <Section panel title="You">
        <Skeleton rows={3} label="Reading your account" />
      </Section>
    );
  }
  const { name, organization, permissions } = me.data;
  const seat = seatLabel(me.data);
  return (
    <Section
      panel
      title="You"
      action={
        organization ? (
          <Link className={TEXT_ACTION} href={href(`/c/${organization.slug}/settings/team`)}>
            See the team
          </Link>
        ) : undefined
      }
    >
      <SettingRows>
        {name ? <SettingRow label="Name" value={name} /> : null}
        {organization ? <SettingRow label="Business" value={organization.name} /> : null}
        {seat ? (
          <SettingRow
            label="Role"
            // From the permissions the server sent, the same set every gated control reads, so
            // this sentence and those controls cannot disagree.
            hint={
              permissions.includes("org:manage")
                ? "You can change settings and invite colleagues."
                : "The owner manages settings, billing and the team."
            }
            value={seat}
          />
        ) : null}
        {organization ? (
          <SettingRow
            label="Web address"
            value={clientConsoleUrl(`/c/${organization.slug}`).replace(/^https?:\/\//, "")}
          />
        ) : null}
      </SettingRows>
    </Section>
  );
}
