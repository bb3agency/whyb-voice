"use client";

/**
 * `app.whybvoice.com/auth/sign-in` — where a client's staff sign in (D-174).
 *
 * The client realm is not in `MFA_REQUIRED_REALMS`, so `POST /login` answers
 * `authenticated` here and the form never reaches its second step. It is the SAME form as
 * the admin realm's, and it renders one step or two because the SERVER said so.
 *
 * Duplicated page rather than a shared one parameterised by realm: every realm-dependent
 * value here is a literal, and CLAUDE.md's "never share session logic" is the rule that
 * makes that worth the repetition.
 *
 * Where signing in lands is `signedInDestination`: the console page in `?next=`
 * when a signed-out console page sent the person here, otherwise `/c`, the junction that
 * decides where a signed-in person belongs (`app/c/page.tsx`). A person with no business yet goes
 * to set one up.
 */

import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthFoot, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { INLINE_LINK } from "@/components/authn/fields";
import { GoogleSignIn } from "@/components/authn/googleSignIn";
import { SetupOpening } from "@/components/authn/setupFrame";
import { SignInForm } from "@/components/authn/signInForm";
import { SignedOutToast } from "@/components/authn/signedOutToast";
import {
  CLIENT_CONSOLE_PATH,
  CLIENT_FORGOT_PATH,
  clientAuthn,
} from "@/lib/authn/clientAuthn";
import { AppHostLink } from "@/components/marketing/appHostLink";
import { withCarriedPartnerCode } from "@/lib/api/partners";
import { ClientGuestOnly } from "@/lib/authn/clientSession";
import { lastPlace, type LastPlace } from "@/lib/authn/lastPlace";
import { nextFromLocation } from "@/lib/authn/nextPath";
import { signedInDestination } from "@/lib/authn/wayOnward";

const loadOpening = () => import("@/app/c/ConsoleOpening");
/** Apart from the page's own code, so the form is not held up by the console's frame. */
const ConsoleOpening = dynamic(() => loadOpening().then((module) => module.ConsoleOpening), { ssr: false });

/**
 * What is drawn over the form once a person is in: the shape of the page they are going to, by
 * where this browser last was. Nothing for a browser that has been in neither place; the form
 * then stays, its button saying it is opening, until the server has said which.
 */
function opening(place: LastPlace | null): ReactNode {
  if (place === "setup") return <SetupOpening over />;
  return place === "dashboard" ? <ConsoleOpening over at={nextFromLocation(CLIENT_CONSOLE_PATH)} /> : undefined;
}

export default function ClientSignInPage() {
  // Fetched while the form is being filled in, so it stands the moment they are in.
  useEffect(() => void loadOpening(), []);
  // After mount: the server's render has no browser to ask.
  const [place, setPlace] = useState<LastPlace | null>(null);
  useEffect(() => setPlace(lastPlace()), []);
  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Client dashboard">
        <SignedOutToast realm="client" realmLabel="WHYB Voice" />
        <AuthCard>
          <ClientGuestOnly opening={opening(place)}>
            <SignInForm
              authn={clientAuthn}
              forgotPath={CLIENT_FORGOT_PATH}
              heading={<AuthHeading title="Sign in to WHYB Voice" />}
              openingScreen={opening(place)}
              alternatives={<GoogleSignIn next={nextFromLocation(CLIENT_CONSOLE_PATH)} />}
              onSignedIn={() => {
                // Through `clientConsoleUrl` (inside the destination helper) because this
                // screen is served on three hostnames and the apex refuses `/c/`.
                void signedInDestination().then((url) => window.location.assign(url));
              }}
            />
          </ClientGuestOnly>
        </AuthCard>
        <GetStarted />
      </AuthPageFrame>
    </QueryProvider>
  );
}

/** To an account of their own, with the partner's code somebody sent here from signup came with. */
function GetStarted() {
  // After mount: the server's render has no address to read.
  const [href, setHref] = useState("/signup");
  useEffect(() => setHref(withCarriedPartnerCode("/signup", nextFromLocation(CLIENT_CONSOLE_PATH))), []);
  return (
    <AuthFoot>
      New to WHYB Voice?{" "}
      <AppHostLink href={href} className={INLINE_LINK}>
        Get started
      </AppHostLink>
      <span className="mt-1 block">Invited? Open the link in your email.</span>
    </AuthFoot>
  );
}
