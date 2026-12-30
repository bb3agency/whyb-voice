"use client";

import { useEffect, useState, type ReactNode } from "react";

import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { FIELD_FLUSH, Field } from "@/components/arc/field";
import {
  BUSINESS_LEAD,
  BUSINESS_TITLE,
  FIRST_TWO,
  MORE_QUESTIONS,
  PromisesWait,
  SETUP_COLUMN,
  SetupHeading,
  SetupLegal,
  useSetupPlate,
} from "@/components/authn/setupFrame";
import { TEXT_ACTION } from "@/components/console/textAction";
import { useFormValidation } from "@/components/formValidation";
import { STAGE_FIELD, STAGE_PRIMARY, StageBar } from "@/components/onboarding/stage";
import { FIELD } from "@/components/controls";
import { PlainNotice, ProblemNotice } from "@/components/notice";
import { ApiProblem } from "@/lib/api/client";
import { partnerCodeFromLocation } from "@/lib/api/partners";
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
import { CLIENT_CONSOLE_PATH } from "@/lib/authn/clientAuthn";
import { dropAnswers, keepAnswers, keptAnswers, rememberPlace } from "@/lib/authn/lastPlace";
import { normalizePhone } from "@/lib/phoneNumber";
import type { WaitingInvitation } from "@/lib/authn/waitingInvitations";
import { businessTypeOption, useBusinessTypes } from "@/lib/businessTypes";
import { clientConsoleUrl } from "@/lib/consoleOrigin";
import { lookup } from "@/lib/lookup";

import { SignupClosed } from "../SignupClosed";
import { BusinessReady } from "./BusinessReady";
import { ConfirmYourAddress } from "./ConfirmYourAddress";
import { InvitedHere } from "./InvitedHere";
import { KindOfBusiness } from "./KindOfBusiness";
import { NameOnTheDoor } from "./NameOnTheDoor";
import { AGREEMENTS_TICK, PLEDGE_TICK, SignupTicks } from "./SignupTicks";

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
  mobile: "signup-mobile",
} satisfies Record<string, string>;

type ProblemField = NonNullable<ApiProblem["fields"]>[number];
const NO_FIELDS: ProblemField[] = [];

/** The web address went to somebody else between the check and the press (409). */
const SLUG_TAKEN = "slug_taken";

/** The server's message for one field, or nothing. A `find` rather than a table read —
 * the key here is OUR literal, so there is no dynamic index to make safe. */
function fieldMessage(fields: ProblemField[], name: string): string | undefined {
  return fields.find((f) => f.field === name)?.message;
}

/** Fields shown beside a control of their own rather than only in the summary. */
const OWNED_ELSEWHERE: ReadonlySet<string> = new Set([AGREEMENTS_TICK, PLEDGE_TICK]);

function AlreadyHere({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <PlainNotice
      tone="info"
      title={names.length === 1 ? `You already have ${names[0]} here` : "You already have businesses here"}
      action={
        <a href={clientConsoleUrl(CLIENT_CONSOLE_PATH)} className={TEXT_ACTION}>
          Open {names.length === 1 ? "it" : "one"}
        </a>
      }
    >
      This form makes a new one.
    </PlainNotice>
  );
}

/** "Budget, locality, size" as its parts, each to stand on a line of its own. */
function asked(hint: string): string[] {
  return hint
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1));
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

/** The form that makes a business. `who` is the person signed in, whose answers are kept as they type. */
export function BusinessForm({
  who,
  already,
  invitations = [],
  foot,
  onCreated,
}: {
  who: string;
  already: readonly string[];
  /** The businesses waiting for them to join, said before they make one of their own. */
  invitations?: readonly WaitingInvitation[];
  /** The way out for somebody who should not be here, under the form's own words. */
  foot: ReactNode;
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
  // What they had typed before the tab was closed or their session ended. The form is drawn only
  // once the session is known, so the browser is always there to read.
  const [kept] = useState(() => keptAnswers(who));
  const [businessName, setBusinessName] = useState(kept?.businessName ?? "");
  const valid = useFormValidation();
  const [slug, setSlug] = useState(kept?.slug ?? "");
  // No default (founder, REDESIGN-2): the trade shapes every agent, script and lead column
  // this business gets, so it is a choice the person makes, never one we make for them.
  const [vertical, setVertical] = useState<string>(kept?.vertical ?? "");
  const [email, setEmail] = useState(kept?.billingEmail ?? "");
  const [mobile, setMobile] = useState(kept?.mobile ?? "");
  // Half a number is not called wrong while it is being typed.
  const [mobileLeft, setMobileLeft] = useState(false);
  const mobileWrong = mobile.trim() !== "" && normalizePhone(mobile) === null;
  // A partner's link carries its code as `?partner=` (D-1055, `lib/api/partners.ts`), and wins
  // over one typed earlier; the field stays editable either way.
  const [partnerCode, setPartnerCode] = useState(() => partnerCodeFromLocation() || (kept?.partnerCode ?? ""));
  // The two answers most businesses leave out stand behind one button, unless one is already given.
  const [more, setMore] = useState(email !== "" || partnerCode !== "");
  // The button that opened them is gone with the line it stood in.
  const [moreOpened, setMoreOpened] = useState(false);
  useEffect(() => {
    if (moreOpened) document.getElementById(FIELD_IDS.billing_email)?.focus();
  }, [moreOpened]);

  const derived = slug || previewSlug(businessName);
  // The server REFUSES to invent a URL for a name it cannot fold to ASCII
  // (`slug_not_derivable`), which on a Telugu-first product is the ordinary case rather
  // than an edge one. Asking here, before the POST, rather than letting the refusal come
  // back: a form that cannot succeed is a worse answer than a form that says what it
  // needs.
  //
  // A name in letters no address can hold is asked for one at once. A short one ("Sr") may only be
  // half typed, so it is asked for once its box is left: the question came and went under every
  // name as its first letters were typed.
  const [nameLeft, setNameLeft] = useState(businessName !== "");
  const cannotMake = businessName.trim().length > 0 && !slugIsDerivable(derived);
  const mustChooseSlug = cannotMake && (nameLeft || derived === "");
  const [editingSlug, setEditingSlug] = useState(false);
  // The button that opened the box is gone with the line it stood in.
  useEffect(() => {
    if (editingSlug) document.getElementById(FIELD_IDS.slug)?.focus();
  }, [editingSlug]);
  const created = signup.data;
  const none = already.length === 0;
  useEffect(() => {
    if (created) dropAnswers();
    else if (none) rememberPlace("setup");
  }, [created, none]);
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
  // Once the business is sent for, its own address is the one that reads as taken.
  const asking = !signup.isPending && created === undefined;
  const availability = useSlugAvailability(settled, asking && settled === candidate && candidate !== "");
  const answer = availability.data?.slug === candidate ? availability.data : undefined;
  const refused = asking && answer && !answer.available ? answer : null;
  // The address WE derived is taken: the free one like it is filled in, and said. One the
  // person typed is theirs to change, so it is offered with a button instead.
  const [replaced, setReplaced] = useState<string | null>(null);
  useEffect(() => {
    if (refused?.reason === "taken" && refused.suggestion && slug.trim() === "") {
      setReplaced(refused.slug);
      setSlug(refused.suggestion);
    }
  }, [refused, slug]);

  // An address we filled in ourselves is worked out again from the name, not kept as theirs.
  const ownSlug = replaced === null ? slug : "";
  const making = created !== undefined;
  useEffect(() => {
    if (making) return;
    keepAnswers(who, { businessName, slug: ownSlug, vertical, billingEmail: email, partnerCode, mobile });
  }, [making, who, businessName, ownSlug, vertical, email, partnerCode, mobile]);

  const problem = signup.error instanceof ApiProblem ? signup.error : null;
  const fields = problem?.fields ?? NO_FIELDS;
  // Taken between the check above and the press: said at the field until the address changes.
  const sent = signup.variables;
  const sameAddress =
    sent !== undefined && (sent.slug ?? previewSlug(sent.business_name)) === candidate;
  const justTaken = problem?.code === SLUG_TAKEN && sameAddress;
  // A refusal about one answer moves focus to that answer, once its message is drawn.
  const refusedField = problem?.code === SLUG_TAKEN ? "slug" : fields[0]?.field;
  const refusedMore = refusedField === "billing_email" || refusedField === "partner_code";
  useEffect(() => {
    if (refusedMore) setMore(true);
  }, [refusedMore]);
  useEffect(() => {
    const id = problem !== null && refusedField ? lookup(FIELD_IDS, refusedField) : undefined;
    if (id) document.getElementById(id)?.focus();
  }, [problem, refusedField, more]);

  const types = useBusinessTypes().data;
  const kind = vertical === "" || vertical === types?.custom ? undefined : businessTypeOption(types, vertical);
  useSetupPlate(
    created
      ? { name: created.name, address: created.slug, leads: [], madeBy: created.role }
      : { name: businessName, address: cannotMake ? "" : candidate, leads: kind ? asked(kind.hint) : [], madeBy: null },
  );

  // THE ONLY SOURCE OF A SUCCESS SCREEN. `signup.data` is set by TanStack Query only
  // after a 2xx that parsed, so there is no state this component can enter where it
  // reports an account without having been handed one.
  if (created) return <BusinessReady created={created} />;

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
    <form
      method="post"
      className="flex min-w-0 grow flex-col"
      noValidate
      onSubmit={valid.onSubmit(() => {
        // A taken address is never sent: the field already says so, and what to try.
        if (refused) {
          setEditingSlug(true);
          return;
        }
        // Sent from the name's own box, before it was left: an address is still to be chosen.
        if (cannotMake && !mustChooseSlug) {
          setNameLeft(true);
          setEditingSlug(true);
          return;
        }
        if (mobileWrong) {
          setMobileLeft(true);
          document.getElementById(FIELD_IDS.mobile)?.focus();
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
          ...(mobile.trim() ? { mobile: mobile.trim() } : {}),
          ...signupTermsPayload(terms.data),
        }, {
          // The address we made from the name was taken: in the box, ready to be changed.
          onError: (error) => {
            if (error instanceof ApiProblem && error.code === SLUG_TAKEN) setSlug(slug || derived);
          },
        });
      })}
    >
      <div className={SETUP_COLUMN}>
        <SetupHeading title={BUSINESS_TITLE} lead={BUSINESS_LEAD} />
        <InvitedHere invitations={invitations} />
        <AlreadyHere names={already} />
        <div className={FIRST_TWO}>
          {/* The web address is ours to derive (e2e audit OB-22): a permanent, technical field at
              the first touch was a decision the server already makes. It has a box of its own only
              when the name cannot become one (a name typed in Telugu script), when the server
              refused the one it would make, or when the owner chooses to. */}
          <NameOnTheDoor
            id={FIELD_IDS.business_name}
            name={businessName}
            onName={(name) => {
              setBusinessName(name);
              // The free address filled in was for the old name.
              if (replaced !== null) {
                setReplaced(null);
                setSlug("");
              }
              if (slugIsDerivable(name)) setNameLeft(false);
            }}
            onLeave={() => setNameLeft(true)}
            tracked={valid.track("business_name", "Enter your business name.")}
            /* OURS FIRST, then the server's. They are two answers to one question and only one can
               be shown; the client's is about what is on screen right now, while the server's
               arrived before the last keystroke. */
            error={valid.message("business_name") ?? fieldMessage(fields, "business_name")}
            taken={showSlug ? null : replaced}
            address={cannotMake ? "" : candidate}
            asksAddress={mustChooseSlug}
            free={answer?.available === true && !justTaken}
            onChangeAddress={showSlug || cannotMake || candidate === "" ? undefined : () => setEditingSlug(true)}
          />

          <KindOfBusiness
            id={FIELD_IDS.vertical_template}
            value={vertical}
            onChange={setVertical}
            valid={valid}
            serverError={fieldMessage(fields, "vertical_template")}
          />
        </div>

        {showSlug ? (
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
              <div className="mt-1 flex items-center gap-1.5">
                <span className="text-body text-ink-muted">/c/</span>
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
                  className={`${FIELD_FLUSH} ${STAGE_FIELD}`}
                />
              </div>
            )}
          </Field>
        ) : null}
        {showSlug && refused?.suggestion && slug.trim() !== refused.suggestion ? (
          <p className="-mt-4">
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
        ) : null}

        <Field
          id={FIELD_IDS.mobile}
          label="Your WhatsApp number (optional)"
          hint={
            <>
              We send your payments, daily report and account news here.{" "}
              <span>You can stop them in Settings.</span>
            </>
          }
          error={mobileWrong && mobileLeft ? "Enter a 10-digit mobile number." : fieldMessage(fields, "mobile")}
        >
          {(props) => (
            <input
              {...props}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              enterKeyHint="next"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              onBlur={() => setMobileLeft(true)}
              placeholder="98765 43210"
              maxLength={20}
              className={`${FIELD} ${STAGE_FIELD}`}
            />
          )}
        </Field>

        {more ? (
          <>
            <Field
              id={FIELD_IDS.billing_email}
              label="Billing email (optional)"
              hint="For invoices and notices. If empty, your sign-in email."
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
                  className={`${FIELD} ${STAGE_FIELD}`}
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
                  className={`${FIELD} ${STAGE_FIELD}`}
                />
              )}
            </Field>
          </>
        ) : (
          <div className="-my-3">
            <button
              type="button"
              className={`${TEXT_ACTION} text-base`}
              onClick={() => {
                setMore(true);
                setMoreOpened(true);
              }}
            >
              {MORE_QUESTIONS}
            </button>
          </div>
        )}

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
          <div role="status">
            <span className="sr-only">Loading the agreements…</span>
            <PromisesWait />
          </div>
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
          <PlainNotice tone="stop" title="The agreements have just changed">
            <p role="alert" className="mt-1">
              Read them again and tick both boxes.
            </p>
          </PlainNotice>
        ) : (
          problem &&
          fields.length === 0 &&
          problem.code !== SLUG_TAKEN && <ProblemNotice error={signup.error} />
        )}
        {problem && fields.length > 0 && problem.code !== SLUG_TAKEN && (
          <PlainNotice tone="stop" title={problem.message}>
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
          </PlainNotice>
        )}

        <div className="space-y-3 text-sm leading-5 text-ink-muted">
          <p>Calling customers opens after credit and verification.</p>
          {foot}
          <SetupLegal />
        </div>
      </div>
      <StageBar
        primary={
          // Never disabled for the name rule: the field answers it in a sentence, and a button dead
          // at one character said nothing at all.
          <ActionButton
            type="submit"
            variant="primary-lg"
            className={STAGE_PRIMARY}
            status={signupFeedback.status}
            pendingLabel="Setting it up…"
            successLabel="Created"
          >
            Set up my business
          </ActionButton>
        }
      >
        <p className="min-w-0 text-sm leading-5 text-pretty text-ink-muted max-sm:w-full max-sm:text-center sm:flex-1">
          {availability.data?.free_trial === false
            ? "Your other business used the free trial. Start with credit."
            : already.length > 0 && availability.data === undefined
              ? null // One trial for a person, and whether theirs is used is not known yet.
              : "Free trial starts now, with test calls to your phone."}
        </p>
      </StageBar>
    </form>
  );
}
