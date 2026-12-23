"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { ArrowRight, Check } from "lucide-react";

import { Providers } from "@/app/providers";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD_FLUSH, Field } from "@/components/arc/field";
import {
  FIELD,
  NoticeBox,
  PRIMARY_BUTTON,
  ProblemNotice,
  Skeleton,
} from "@/components/ui";
import { AuthCard, AuthFoot, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { AuthShowcase } from "@/components/authn/authShowcase";
import { CreateAccountForm } from "@/components/authn/createAccountForm";
import { EmailVerificationPanel } from "@/components/authn/emailVerificationPanel";
import { EmailLink } from "@/components/emailLink";
import { AUTH_BUTTON, INLINE_LINK } from "@/components/authn/fields";
import { useSignInOptions } from "@/components/authn/googleSignIn";
import { Bar } from "@/components/authn/skeletons";
import { TEXT_ACTION } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { ApiProblem } from "@/lib/api/client";
import { CLIENT_CONSOLE_PATH, CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { ClientSessionProvider, useClientSession } from "@/lib/authn/clientSession";
import { listMyAccounts, MY_ACCOUNTS_KEY } from "@/lib/authn/myAccounts";
import { withNext } from "@/lib/authn/nextPath";
import { isSessionGone, NOT_SIGNED_OUT } from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { hadSession } from "@/lib/authn/signedOutNotice";
import { clientConsoleUrl } from "@/lib/consoleOrigin";
import { lookup } from "@/lib/lookup";
import { SIGNUP_CONTACT_EMAIL } from "@/lib/signupConfig";
import { useBusinessTypes } from "@/lib/businessTypes";
import { partnerCodeFromLocation, withPartnerCode } from "@/lib/api/partners";
import {
  isSignupClosed,
  isSignupDeferred,
  isSignupTermsStale,
  isSignupUnverified,
  previewSlug,
  signupTermsPayload,
  slugIsDerivable,
  useSignup,
  useSignupTerms,
  useSlugAvailability,
} from "@/lib/api/signup";

import { AGREEMENTS_TICK, PLEDGE_TICK, SignupTicks } from "./SignupTicks";

/**
 * Self-serve signup — `app.whybvoice.com/signup` (D-34 motion 2, FLOWS §2; D-703).
 *
 * Two steps, because the identity and the workspace are two things (D-37): a WHYB Voice
 * account first (`CreateAccountForm`: Google, or an email code and a password), then the
 * business (`SignupForm` → `POST /v1/auth/signup`, which starts the free trial).
 *
 * Whether signing up is open is the SERVER's live answer (`GET /v1/auth/client/sign-in-
 * options`, the `self_serve_signup_enabled` console switch), so a closed deployment says
 * so before any form, and an operator can open or close it without a deploy. The refusal
 * paths stay wired under the form, because the server stays the authority.
 *
 * The agreements and the no-cold-calls pledge are asked here, once, as two ticks (D-855), and
 * recorded with the account by the same request: the new owner's first test call then needs
 * neither. A document or pledge that changed while the form was open is refused by the server;
 * the form reads the texts again and asks for the ticks again.
 *
 * What a new account can and cannot do is the server's sentence: `next_steps` comes back
 * on the response and the success panel renders only what arrived.
 *
 * No app shell wraps this route, so it carries its own frame and scroll container.
 */

/**
 * The wire name of every field this form owns, and the DOM id its input carries.
 *
 * Exists so a server-side field error can be put NEXT TO the input it is about and
 * announced as that input's description, rather than only in a list at the top of the
 * page. A validation message a screen-reader user meets while tabbing is the difference
 * between fixing an answer and re-reading the whole form.
 *
 * Read with `lookup` and never `TABLE[name]`: `field` is a string the SERVER chose, and
 * a wire value of `constructor` resolves to the `Object` function on a plain index —
 * which is truthy, so the "we do not own this field" branch would never fire and the
 * message would be dropped from the summary instead (src/lib/lookup.ts).
 */
const FIELD_IDS = {
  business_name: "signup-business-name",
  slug: "signup-slug",
  vertical_template: "signup-vertical",
  billing_email: "signup-billing-email",
  partner_code: "signup-partner-code",
} satisfies Record<string, string>;

type ProblemField = NonNullable<ApiProblem["fields"]>[number];
const NO_FIELDS: ProblemField[] = [];

const BUSINESS_TITLE = "Tell us about your business";
const BUSINESS_LEAD = "You will be its owner.";

/** The web address went to somebody else between the check and the press (409). */
const SLUG_TAKEN = "slug_taken";

/** The server's message for one field, or nothing. A `find` rather than a table read —
 * the key here is OUR literal, so there is no dynamic index to make safe. */
function fieldMessage(fields: ProblemField[], name: string): string | undefined {
  return fields.find((f) => f.field === name)?.message;
}

/** Fields shown beside a control of their own rather than only in the summary. */
const OWNED_ELSEWHERE: ReadonlySet<string> = new Set([AGREEMENTS_TICK, PLEDGE_TICK]);

export default function SignupPage() {
  return (
    // The CLIENT realm's session provider, mounted here because this route is outside
    // the `/c/<slug>` shell that mounts it for the console. The PROVIDER and not the
    // GATE: a stranger with no session belongs on this page, reading the panel that says
    // what they need — `ClientSessionGate` would replace the whole screen with a
    // sign-in prompt, which is the demand-with-no-context this page exists to avoid.
    <ClientSessionProvider>
      <Providers>
        <AuthPageFrame realmLabel="Create your account" aside={<AuthShowcase />} width="wide">
            {/* The kill switch is checked FIRST, above both the form and the account
                gate: on a deployment that opens no workspaces, sending a stranger off to
                create an account would be walking them one screen further into a door
                that is shut. The gate sits above the form component for the same
                shape of reason — a closed deployment does not mount the form at all, so
                no state and no mutation hook exist to reach an endpoint certain to
                refuse them. */}
            <SignupGate />
        </AuthPageFrame>
      </Providers>
    </ClientSessionProvider>
  );
}

/**
 * A tab that already held a session is somebody naming their business, not a stranger. Read after
 * the first paint, which has to match the server's.
 */
function useHadSession(): boolean {
  const [had, setHad] = useState(false);
  useLayoutEffect(() => setHad(hadSession(clientAuthn.realm)), []);
  return had;
}

/** The sign-in page's column: going from "Get started" to "Sign in" and back, the card stays as it is. */
function OneField({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-92">{children}</div>;
}

/** Open or closed, as the server says right now; a skeleton until it has said. */
function SignupGate() {
  const options = useSignInOptions();
  const had = useHadSession();
  if (options.isPending) {
    const wait = (
      <AuthCard>
        <Skeleton rows={4} label="Loading…" />
      </AuthCard>
    );
    return had ? wait : <OneField>{wait}</OneField>;
  }
  // A failed read is not a "closed" answer: telling a visitor signup is shut because the
  // API blinked turns them away from a door that is open.
  if (options.data === undefined) {
    return (
      <AuthCard>
        <AuthHeading title="We could not open signup" />
        <ProblemNotice error={options.error} onRetry={() => void options.refetch()} />
      </AuthCard>
    );
  }
  if (!options.data.self_serve_signup) return <SignupClosed deferred={false} />;
  return <SignupOrAccount />;
}

/**
 * The business form for somebody signed in, account creation for somebody who is not.
 * Read off the RESTORED session row (the server's answer to `GET /v1/auth/client/
 * session`), so a stale cookie renders account creation rather than a form that 401s.
 */
function SignupOrAccount() {
  const { status, session, retry } = useClientSession();
  const had = useHadSession();
  // Their account was made on this page a moment ago, and the new session is being read.
  const [made, setMade] = useState<"no" | "asked" | "reading">("no");
  useEffect(() => {
    if (made === "asked" && status === "restoring") setMade("reading");
    // The account exists but the session could not be read: a fresh page asks again.
    if (made === "reading" && (status === "unreachable" || status === "signed-out")) window.location.reload();
  }, [made, status]);

  if (session !== null) return <SignedInSignup />;
  if (made !== "no" || (status === "restoring" && had)) return <BusinessFormWait />;
  // Signed in a moment ago as far as this tab knows, and the server cannot be asked: a form for a
  // new account would send them round for one they have.
  if (status === "unreachable" && had) {
    return (
      <AuthCard>
        <AuthHeading title="We could not check if you are still signed in" lead="Check your connection." />
        <ActionButton className={AUTH_BUTTON} onClick={retry}>
          Try again
        </ActionButton>
      </AuthCard>
    );
  }
  return (
    <OneField>
      <AuthCard>
        <CreateAccountForm
          onCreated={() => {
            setMade("asked");
            retry();
          }}
        />
      </AuthCard>
      <SignInInstead />
    </OneField>
  );
}

/** The business form's own shape, with its heading already in place, so nothing jumps when it comes. */
function BusinessFormWait() {
  return (
    <AuthCard>
      <AuthHeading title={BUSINESS_TITLE} lead={BUSINESS_LEAD} />
      <div role="status">
        <span className="sr-only">Opening the form…</span>
        <div aria-hidden className="flex flex-col gap-5">
          {["w-28", "w-32", "w-40", "w-44"].map((label) => (
            <div key={label} className="space-y-2">
              <Bar className={`h-3.5 ${label}`} />
              <Bar className="h-10 w-full" />
            </div>
          ))}
        </div>
      </div>
    </AuthCard>
  );
}

function SignInInstead() {
  // After mount, like the form's own code: the server render has no address to read.
  const [href, setHref] = useState(CLIENT_SIGN_IN_PATH);
  useEffect(() => {
    if (partnerCodeFromLocation() !== "") {
      setHref(withNext(CLIENT_SIGN_IN_PATH, withPartnerCode(CLIENT_CONSOLE_PATH)));
    }
  }, []);
  return (
    <AuthFoot>
      Already have an account?{" "}
      <Link href={href} className={INLINE_LINK}>
        Sign in
      </Link>
    </AuthFoot>
  );
}

/**
 * The business form, for whoever is signed in. "Get started" on the public pages leads here
 * for an owner too, so one who has a business is told so before making a second. Read before
 * the form is drawn, so the notice does not push it down under somebody typing; a read that
 * fails only leaves the notice out.
 */
function SignedInSignup() {
  const accounts = useQuery({ queryKey: MY_ACCOUNTS_KEY, queryFn: listMyAccounts, retry: false });
  const [made, setMade] = useState(false);
  const onCreated = useCallback(() => setMade(true), []);
  if (accounts.isPending) return <BusinessFormWait />;
  return (
    <>
      <SignupForm
        already={accounts.isSuccess ? accounts.data.accounts.map((account) => account.name) : []}
        onCreated={onCreated}
      />
      {made ? null : <NotThisLogin />}
    </>
  );
}

function AlreadyHere({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <NoticeBox
      tone="info"
      title={names.length === 1 ? `You already have ${names[0]} here` : "You already have businesses here"}
      action={
        <a href={clientConsoleUrl(CLIENT_CONSOLE_PATH)} className={TEXT_ACTION}>
          Open {names.length === 1 ? "it" : "one"}
        </a>
      }
    >
      This form makes a new one.
    </NoticeBox>
  );
}

/**
 * The way out for a person signed in with the wrong login: an invited colleague whose Google
 * account is not the invited address lands on this form, and would otherwise set up a business
 * nobody wanted. The page is loaded again, so the partner's code in its address stays.
 */
function NotThisLogin() {
  const signOut = useMutation({
    ...SEND_NOW,
    mutationFn: () => clientAuthn.signOut(),
    onSuccess: () => window.location.reload(),
    onError: (error) => {
      if (isSessionGone(error)) window.location.reload();
    },
  });
  const feedback = useActionFeedback(signOut, { errorDisplay: "inline" });
  return (
    <AuthFoot>
      Joining a colleague? Open the link in their email.
      <span className="flex flex-wrap items-center justify-center gap-x-1.5">
        Signed in with the wrong email?
        <ActionButton
          variant="text"
          status={feedback.status === "pending" ? "pending" : "idle"}
          pendingLabel="Signing out…"
          onClick={() => feedback.run()}
        >
          Sign out
        </ActionButton>
      </span>
      {signOut.isError && !isSessionGone(signOut.error) ? (
        <span role="alert" className="block text-ink">
          {NOT_SIGNED_OUT.title}. {NOT_SIGNED_OUT.detail}
        </span>
      ) : null}
    </AuthFoot>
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
function SignupClosed({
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
      <AuthCard>
        <AuthHeading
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
        {!deferred && SIGNUP_CONTACT_EMAIL && (
          <p className="text-body text-ink-muted">
            Write to{" "}
            <EmailLink address={SIGNUP_CONTACT_EMAIL} className={`${INLINE_LINK} [overflow-wrap:anywhere]`} />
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
      </AuthCard>
      {deferred ? (
        // Not "Sign in": only a signed-in person gets this far, and signing in would bring
        // them straight back here.
        <AuthFoot>
          <Link href="/" className={INLINE_LINK}>
            Go to the homepage
          </Link>
        </AuthFoot>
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
function StillRefused({ shown, children }: { shown: boolean; children: string }) {
  return (
    <p role="status" className={shown ? "mt-2 text-body text-ink" : "sr-only"}>
      {shown ? children : null}
    </p>
  );
}

/**
 * "Confirm your email address first" — a step, done here and not on another page: the answers
 * already typed are held by `SignupForm`, which renders this, and they are sent again as soon
 * as the address is confirmed. The second button is for a person who confirmed it in another
 * tab.
 */
function ConfirmYourAddress({
  sending,
  stillRefused,
  onConfirmed,
}: {
  sending: boolean;
  /** Sent again, and the address is still not confirmed. */
  stillRefused: boolean;
  onConfirmed: () => void;
}) {
  return (
    <AuthCard>
      <AuthHeading
        arrived
        title="Confirm your email address first"
        lead="Then we set up your business. Your answers are kept."
      />
      <EmailVerificationPanel authn={clientAuthn} onVerified={onConfirmed} />
      <div className="border-t border-line pt-3">
        <ActionButton
          variant="text"
          status={sending ? "pending" : "idle"}
          pendingLabel="Setting up your business…"
          onClick={onConfirmed}
        >
          I have confirmed it already
        </ActionButton>
        <StillRefused shown={stillRefused && !sending}>Not confirmed yet.</StillRefused>
      </div>
    </AuthCard>
  );
}

/** How long typing pauses before the address is checked. */
const SLUG_CHECK_PAUSE_MS = 400;

/** `value` once it has stopped changing for `ms`. */
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** "Free", beside an address the server says nobody holds. */
function SlugFree({ shown }: { shown: boolean }) {
  if (!shown) return null;
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1 text-meta font-emphasis text-brand-strong dark:text-brand-bright"
    >
      <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={2.5} />
      Free
    </span>
  );
}

function SignupForm({
  already,
  onCreated,
}: {
  already: readonly string[];
  /** The business is made; called with a stable function. */
  onCreated: () => void;
}) {
  const signup = useSignup();
  // Every refusal is drawn on this page (beside its field, or as the panel that replaces
  // the form), so none is toasted.
  const signupFeedback = useActionFeedback(signup, { errorDisplay: "inline" });
  // The refusal a panel below stands for, kept while the same answers are sent again: without
  // it the form would flash back in the panel's place until the next answer.
  const [held, setHeld] = useState<ApiProblem | null>(null);
  // The refusal that came twice, by its code: the second one is said in the panel.
  const [again, setAgain] = useState<string | null>(null);
  const sendAgain = () => {
    if (signup.isPending || signup.variables === undefined) return;
    const before = signup.error instanceof ApiProblem ? signup.error : null;
    setHeld(before);
    signup.mutate(signup.variables, {
      onError: (now) => setAgain(now instanceof ApiProblem && now.code === before?.code ? now.code : null),
      onSettled: () => setHeld(null),
    });
  };
  const stopped = held ?? signup.error;
  const [businessName, setBusinessName] = useState("");
  const valid = useFormValidation();
  const [slug, setSlug] = useState("");
  // No default (founder, REDESIGN-2): the trade shapes every agent, script and lead column
  // this business gets, so it is a choice the person makes, never one we make for them.
  const [vertical, setVertical] = useState<string>("");
  const businessTypes = useBusinessTypes();
  const [email, setEmail] = useState("");
  // A partner's link carries its code as `?partner=` (D-1055, `lib/api/partners.ts`). Read
  // once after mount rather than through `useSearchParams`, which would need a Suspense
  // boundary around the whole form; the field stays editable either way.
  const [partnerCode, setPartnerCode] = useState("");
  useEffect(() => {
    setPartnerCode(partnerCodeFromLocation());
  }, []);

  const derived = slug || previewSlug(businessName);
  // The server REFUSES to invent a URL for a name it cannot fold to ASCII
  // (`slug_not_derivable`), which on a Telugu-first product is the ordinary case rather
  // than an edge one. Asking here, before the POST, rather than letting the refusal come
  // back: a form that cannot succeed is a worse answer than a form that says what it
  // needs.
  const mustChooseSlug = businessName.trim().length > 0 && !slugIsDerivable(derived);
  const [editingSlug, setEditingSlug] = useState(false);
  // The button that opened the box is gone with the line it stood in.
  useEffect(() => {
    if (editingSlug) document.getElementById(FIELD_IDS.slug)?.focus();
  }, [editingSlug]);
  const created = signup.data;
  useEffect(() => {
    if (created) onCreated();
  }, [created, onCreated]);
  const terms = useSignupTerms();
  const [agreed, setAgreed] = useState(false);
  const [pledged, setPledged] = useState(false);
  // What the form showed is no longer current: read it again and ask for both ticks again,
  // so nothing is recorded against words the person did not see.
  const stale = isSignupTermsStale(signup.error);
  const refetchTerms = terms.refetch;
  useEffect(() => {
    if (!stale) return;
    setAgreed(false);
    setPledged(false);
    void refetchTerms();
  }, [stale, refetchTerms]);

  // THE ADDRESS IS CHECKED AS IT IS TYPED (W1.8): a taken one is said before Create, with a
  // free one like it. Asked once the typing pauses, of the address that would be sent.
  const candidate = slug.trim() || derived;
  const settled = useSettled(candidate, SLUG_CHECK_PAUSE_MS);
  const availability = useSlugAvailability(settled, settled === candidate && candidate !== "");
  const answer = availability.data?.slug === candidate ? availability.data : undefined;
  const refused = answer && !answer.available ? answer : null;
  // The address WE derived is taken: the free one like it is filled in, and said. One the
  // person typed is theirs to change, so it is offered with a button instead.
  const [replaced, setReplaced] = useState<string | null>(null);
  useEffect(() => {
    if (refused?.reason === "taken" && refused.suggestion && slug.trim() === "") {
      setReplaced(refused.slug);
      setSlug(refused.suggestion);
    }
  }, [refused, slug]);

  const problem = signup.error instanceof ApiProblem ? signup.error : null;
  const fields = problem?.fields ?? NO_FIELDS;
  // Taken between the check above and the press: said at the field until the address changes.
  const sent = signup.variables;
  const sameAddress =
    sent !== undefined && (sent.slug ?? previewSlug(sent.business_name)) === candidate;
  const justTaken = problem?.code === SLUG_TAKEN && sameAddress;
  // A refusal about one answer moves focus to that answer, once its message is drawn.
  const refusedField = problem?.code === SLUG_TAKEN ? "slug" : fields[0]?.field;
  useEffect(() => {
    const id = problem !== null && refusedField ? lookup(FIELD_IDS, refusedField) : undefined;
    if (id) document.getElementById(id)?.focus();
  }, [problem, refusedField]);

  // THE ONLY SOURCE OF A SUCCESS SCREEN. `signup.data` is set by TanStack Query only
  // after a 2xx that parsed, so there is no state this component can enter where it
  // reports an account without having been handed one.
  if (created) {
    return (
      <AuthCard>
        <AuthHeading
          arrived
          title={`${created.name} is set up`}
          lead={
            <>
              You are its {created.role}. Your web address is{" "}
              {/* A slug runs to 40 monospace characters, wider than a 360px card; without a
                  break point it pushes the page sideways. */}
              <code className="inline-block max-w-full font-mono text-ink [overflow-wrap:anywhere]">/c/{created.slug}</code>
            </>
          }
        />
        <div className="space-y-2">
          {created.next_steps.length > 0 ? (
            <>
              <h2 className="text-heading text-ink">What happens next</h2>
              {/* The server's list, not ours: a second copy of these rules in the frontend
                  would be a second copy to keep in step. */}
              <ol className="list-decimal space-y-2 pl-5 text-body text-ink-muted">
                {created.next_steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </>
          ) : null}
          <p className="text-meta text-ink-muted">Nothing is charged during your free trial.</p>
        </div>
        <Link href={`/c/${created.slug}/agents/first`} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
          Meet your agent
          <ArrowRight aria-hidden className="h-4 w-4" />
        </Link>
      </AuthCard>
    );
  }

  // Not a form problem either, and not a refusal: a STEP the person has not done yet.
  // `assert_email_verified` requires a proved mailbox before a workspace is created, and
  // an account redeemed from an invitation is unverified by design (D-185) — so this is
  // the ordinary path for a brand-new account, not an edge case. It replaces the form
  // for the same reason the two below do: nothing they type here can clear it.
  if (isSignupUnverified(stopped)) {
    return (
      <ConfirmYourAddress
        sending={signup.isPending}
        stillRefused={again === stopped.code}
        onConfirmed={sendAgain}
      />
    );
  }

  // The kill switch and the load-shed refusal are not errors the caller can fix by
  // correcting the form, so they replace it rather than sitting above it.
  if (isSignupClosed(stopped) || isSignupDeferred(stopped)) {
    const deferred = isSignupDeferred(stopped);
    return (
      <SignupClosed
        deferred={deferred}
        arrived
        // The server's own sentence when it gave one — it knows why it refused this
        // request and we do not.
        remediation={stopped.remediation}
        retrying={signup.isPending}
        stillRefused={again === stopped.code}
        onRetry={deferred ? sendAgain : undefined}
      />
    );
  }

  const takenWords = refused
    ? refused.reason === "taken"
      ? refused.suggestion
        ? "That address is taken."
        : "That address is taken. Choose another."
      : (refused.message ?? "Choose another web address.")
    : justTaken
      ? `That address is taken. ${problem.remediation ?? "Choose another."}`
      : undefined;
  const slugError =
    valid.message("slug") ?? takenWords ?? (sameAddress ? fieldMessage(fields, "slug") : undefined);
  const showSlug =
    mustChooseSlug || editingSlug || (slug !== "" && replaced === null) || slugError !== undefined;
  /**
   * Field messages are shown AT their field, so the summary must not repeat them — but a
   * message about a field this form does not render would then vanish entirely, and a
   * dropped refusal is the one outcome worse than a duplicated one. Anything unowned goes
   * into the summary instead.
   */
  const unowned = fields.filter(
    (f) => lookup(FIELD_IDS, f.field) === undefined && !OWNED_ELSEWHERE.has(f.field),
  );

  return (
    <AuthCard>
      <AuthHeading title={BUSINESS_TITLE} lead={BUSINESS_LEAD} />
      <AlreadyHere names={already} />
        <form method="post"
          className="flex flex-col gap-5"
          noValidate
          onSubmit={valid.onSubmit(() => {
            // A taken address is never sent: the field already says so, and what to try.
            if (refused) {
              setEditingSlug(true);
              return;
            }
            // No account without both ticks; the server refuses one without them too.
            if (!terms.data) {
              void terms.refetch();
              return;
            }
            if (!agreed || !pledged) return;
            // Everything a prospect typed travels in the POST body. Nothing is ever put
            // in the path or a query string — hard rule 6: a URL lands in access logs,
            // proxy logs and the Referer header of the next request.
            signup.mutate({
              business_name: businessName,
              // Sent only when typed. Absent means the SERVER derives it — the same
              // `slugify` this form previews with, but with the reserved-word and
              // collision checks that only it can do.
              ...(slug.trim() ? { slug: slug.trim() } : {}),
              vertical_template: vertical,
              plan_tier: "self_serve",
              ...(email.trim() ? { billing_email: email.trim() } : {}),
              ...(partnerCode.trim() ? { partner_code: partnerCode.trim() } : {}),
              ...signupTermsPayload(terms.data),
            }, {
              // The address we made from the name was taken: in the box, ready to be changed.
              onError: (error) => {
                if (error instanceof ApiProblem && error.code === SLUG_TAKEN) setSlug(slug || derived);
              },
            });
          })}
        >
          <Field
            id={FIELD_IDS.business_name}
            label="Business name"
            hint="What your callers know you as."
            /* OURS FIRST, then the server's. They are two answers to one question and
               only one can be shown; the client's is about what is on screen right now,
               while the server's arrived before the last keystroke. */
            error={valid.message("business_name") ?? fieldMessage(fields, "business_name")}
          >
            {(props) => (
              <input
                {...props}
                {...valid.track("business_name", "Enter your business name.")}
                required
                minLength={2}
                maxLength={120}
                autoComplete="organization"
                autoCapitalize="words"
                enterKeyHint="next"
                value={businessName}
                onChange={(e) => {
                  setBusinessName(e.target.value);
                  // The free address filled in was for the old name.
                  if (replaced !== null) {
                    setReplaced(null);
                    setSlug("");
                  }
                }}
                className={FIELD}
              />
            )}
          </Field>

          {/* THE WEB ADDRESS IS OURS TO DERIVE (e2e audit OB-22): a permanent, technical
              field at the first touch was a decision the server already makes. It is asked
              only when the name cannot become one (a name typed in Telugu script), when the
              server refused the one it would make, or when the owner chooses to. */}
          {!showSlug ? (
            derived && (
              /* A preview, never a promise: the server checks reserved names and
                 collisions, and may hand back a different one. */
              <p className="flex flex-wrap items-center gap-x-4 text-meta text-ink-muted">
                <span>
                  Your web address:{" "}
                  <code className="font-mono text-ink [overflow-wrap:anywhere]">/c/{derived}</code>
                </span>
                <SlugFree shown={answer?.available === true} />
                <button
                  type="button"
                  className={TEXT_ACTION}
                  onClick={() => setEditingSlug(true)}
                >
                  Change
                </button>
              </p>
            )
          ) : (
          <Field
            id={FIELD_IDS.slug}
            label="Your web address"
            hint={
              <>
                {mustChooseSlug ? "Use 3 to 40 small letters, numbers or hyphens. " : null}
                It stays the same once your account is made.
              </>
            }
            error={slugError}
          >
            {(props) => (
              <div className="mt-1 flex items-center gap-1">
                <span className="font-mono text-body text-ink-muted">/c/</span>
                <input
                  {...props}
                  {...valid.track("slug", "Choose a web address for your business.")}
                  required={mustChooseSlug}
                  minLength={mustChooseSlug ? 3 : undefined}
                  // A phone keyboard capitalises and "corrects" the first word of a text
                  // field, which turns a lowercase address into one the server refuses.
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder={previewSlug(businessName) || "your-business"}
                  maxLength={40}
                  className={`${FIELD_FLUSH} font-mono`}
                />
              </div>
            )}
          </Field>
          )}
          {!showSlug && replaced !== null ? (
            <p role="status" className="-mt-3 text-meta text-ink-muted [overflow-wrap:anywhere]">
              /c/{replaced} is taken, so yours is this one.
            </p>
          ) : null}
          {showSlug && refused?.suggestion && slug.trim() !== refused.suggestion ? (
            <p className="-mt-3">
              <button
                type="button"
                className={TEXT_ACTION}
                onClick={() => {
                  setSlug(refused.suggestion ?? "");
                  // This button goes with the refusal.
                  document.getElementById(FIELD_IDS.slug)?.focus();
                }}
              >
                Use {refused.suggestion}
              </button>
            </p>
          ) : showSlug && answer?.available === true && !justTaken && slug.trim() !== "" ? (
            <p className="-mt-3">
              <SlugFree shown />
            </p>
          ) : null}

          <Field
            id={FIELD_IDS.vertical_template}
            label="Kind of business"
            hint="Shapes your agent's questions and lead columns."
            error={
              // First: with no list there is nothing to choose, so asking for a choice is no help.
              (businessTypes.isError ? "The list did not load." : undefined) ??
              valid.message("vertical_template") ??
              fieldMessage(fields, "vertical_template")
            }
          >
            {(props) => (
              <select
                {...props}
                {...valid.track("vertical_template", "Choose the kind of business you run.")}
                required
                value={vertical}
                onChange={(e) => setVertical(e.target.value)}
                className={FIELD}
              >
                <option value="" disabled>
                  {businessTypes.data
                    ? "Choose one"
                    : businessTypes.isError
                      ? "Not loaded"
                      : "Loading the kinds of business…"}
                </option>
                {businessTypes.data?.choices.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
          </Field>

          {businessTypes.isError ? (
            <div className="-mt-3">
              <ActionButton
                variant="text"
                status={businessTypes.isFetching ? "pending" : "idle"}
                pendingLabel="Loading…"
                onClick={() => void businessTypes.refetch()}
              >
                Try again
              </ActionButton>
            </div>
          ) : null}

          <Field
            id={FIELD_IDS.billing_email}
            label="Billing email (optional)"
            hint="Where invoices go."
            error={valid.message("billing_email") ?? fieldMessage(fields, "billing_email")}
          >
            {(props) => (
              <input
                {...props}
                {...valid.track("billing_email", "Enter the email address for invoices.")}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={FIELD}
              />
            )}
          </Field>

          <Field
            id={FIELD_IDS.partner_code}
            label="Partner code (optional)"
            hint="Only if a partner sent you here."
            error={fieldMessage(fields, "partner_code")}
          >
            {(props) => (
              <input
                {...props}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="done"
                maxLength={24}
                value={partnerCode}
                onChange={(e) => setPartnerCode(e.target.value)}
                className={FIELD}
              />
            )}
          </Field>

          {terms.data ? (
            <SignupTicks
              terms={terms.data}
              agreed={agreed}
              pledged={pledged}
              onAgreed={setAgreed}
              onPledged={setPledged}
              valid={valid}
              serverMessage={(name) => fieldMessage(fields, name)}
            />
          ) : terms.isError && !terms.isFetching ? (
            <ProblemNotice
              what="The agreements did not load."
              error={terms.error}
              onRetry={() => void terms.refetch()}
            />
          ) : (
            <Skeleton rows={3} label="Loading the agreements…" />
          )}

          {/*
           * Beside the button, where the person is looking when the answer comes back.
           *
           * A problem with no field list is about the request as a whole — `ProblemNotice` is
           * the repo's one way to render that, and it carries `remediation`, `retryable` and
           * the trace ref support will ask for. A problem WITH a field list is about specific
           * answers, and the accessible place for those is beside the inputs, so the notice
           * here only points at them.
           */}
          {stale ? (
            <NoticeBox tone="stop" title="The agreements have just changed">
              <p role="alert" className="mt-1">
                Read them again and tick both boxes.
              </p>
            </NoticeBox>
          ) : (
            problem &&
            fields.length === 0 &&
            problem.code !== SLUG_TAKEN && <ProblemNotice error={signup.error} />
          )}
          {problem && fields.length > 0 && problem.code !== SLUG_TAKEN && (
            <NoticeBox tone="stop" title={problem.message}>
              <div role="alert" className="mt-1 space-y-1">
                <p>Check the answers marked above.</p>
                {problem.remediation && <p>{problem.remediation}</p>}
                {unowned.length > 0 && (
                  <ul className="list-inside list-disc">
                    {unowned.map((f) => (
                      <li key={f.field}>{f.message}</li>
                    ))}
                  </ul>
                )}
                {/* No trace reference here: this is a refusal the person clears themselves,
                    and a 32-character id beside "check the answers" makes a fixable form look
                    like an outage. `ProblemNotice` above still carries it. */}
              </div>
            </NoticeBox>
          )}

          <div className="space-y-2">
            {/* Never disabled for the name rule: the field answers it in a sentence, and a
                button dead at one character said nothing at all. */}
            <ActionButton
              type="submit"
              className={AUTH_BUTTON}
              status={signupFeedback.status}
              pendingLabel="Setting up your business…"
              successLabel="Created"
            >
              Set up my business
            </ActionButton>
            <p className="text-meta text-ink-muted">
              Free trial starts now, with test calls to your phone.
            </p>
            <p className="text-meta text-ink-muted">
              Calling customers opens after credit and verification.
            </p>
          </div>
        </form>
    </AuthCard>
  );
}
