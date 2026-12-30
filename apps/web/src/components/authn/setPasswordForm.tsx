"use client";

/**
 * The three forms that set a password from an emailed link, as one form (D-174, §5.6).
 *
 * Password reset confirmation, invitation redemption and the first-administrator bootstrap
 * differ in their endpoint, their copy and whether they take a name. Everything else is
 * identical: read a single-use token out of a link, take a new password, refuse it locally
 * against the SAME bounds the API enforces, submit once, and say something useful about
 * every way it can fail. Writing that three times is how two of the three come to be
 * missing the confirmation field or the length rule — CLAUDE.md's one-way-per-problem
 * rule, applied where the temptation to copy is strongest.
 *
 * ## The bounds are the API's, per realm, and that is §5.7 defect 8
 *
 * The reference's client validator accepts 128 characters against a bcrypt that truncates
 * at 72, so it advertises strength it does not store. `lib/authn/password.ts` holds ours
 * and `tests/authnSourceGuards.test.ts` reads them back out of the API — the per-realm
 * floors from `apps/api/authn/policy.py::MIN_CHARS_BY_REALM` and the ceiling from
 * `apps/api/authn/hashing.py` — so the two cannot drift without the build saying so.
 * That is why `realm` is a required prop: the floor is 15 on the client realm and 12 on
 * the admin realm, and a form showing the wrong one is the same defect one level up.
 *
 * ## Length is checked here; the BLOCKLIST is checked only by the server
 *
 * `authn/policy.py` also refuses passwords that are keyboard walks, short repetitions, or
 * the person's own address wearing a suffix. None of that is mirrored into this file, and
 * that is deliberate: a second copy of a blocklist is a second thing to keep in step, and
 * the rules need the account's email address, which this form does not have — it holds a
 * single-use token and nothing else. So the refusal arrives from the submit, carrying the
 * reason NIST SP 800-63B-4 §3.1.1.2 requires it to carry, and `passwordFieldMessage`
 * puts it under the field the person is looking at.
 *
 * ## The confirmation field
 *
 * Present because this is the one place a typo is unrecoverable: the person is holding a
 * single-use token, and a password they cannot reproduce means asking for another link.
 * It is compared locally, on plain strings, which is the one comparison of this shape that
 * is legitimate — §5.7 defect 6 is a `===` comparing a credential against a stored SECRET
 * for authentication, and this compares two values the same person just typed, in their
 * own browser, deciding nothing but whether to send the form. Nothing is authenticated
 * here and there is no attacker to time.
 *
 * ## A person who already has an account
 *
 * An invitation can be for an address that has one. Then the password asked for is the one
 * they already use: one box, marked for a phone to fill the saved one, with no rule for
 * making a new one. Which of the two they are is theirs to say (`existing`), and the server's
 * refusal of a new password for a known address moves them to the right side.
 */

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useMutation } from "@tanstack/react-query";

import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { AuthHeading } from "@/components/authPage";
import {
  AUTH_BUTTON,
  AuthField,
  AuthProblemNotice,
  INLINE_LINK,
  NewPasswordHint,
} from "@/components/authn/fields";
import { Bar } from "@/components/authn/skeletons";
import { useFormValidation } from "@/components/formValidation";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { PRIMARY_BUTTON } from "@/components/controls";
import {
  MAX_PASSWORD_CHARS,
  MIN_PASSWORD_CHARS_BY_REALM,
  type AuthnRealm,
} from "@/lib/authn/password";
import {
  AUTHN_CODES,
  codeOf,
  mayHaveBeenDone,
  passwordFieldMessage,
  signInMessage,
} from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { useLinkToken } from "@/lib/authn/useLinkToken";

export interface SetPasswordSubmission {
  token: string;
  password: string;
  /** Only sent by the invitation form; the other two have no name to take. */
  name?: string;
}

export interface SetPasswordFormProps<T> {
  /**
   * WHICH REALM this password is for, and it is required rather than defaulted.
   *
   * The minimum length is looked up per realm (`@/lib/authn/password`) because the API
   * keeps a per-realm seam (both are 8 today, D-765). A default here would show one
   * realm's floor on the other realm's form the day they differ — a validator looser
   * than the server's accepts a password the submit then refuses.
   */
  realm: AuthnRealm;
  /** The screen's heading while there is something to fill in. */
  title: string;
  /** What the button says, and what it says while it works. */
  submitLabel: string;
  pendingLabel?: string;
  /** What stands above the fields. A function receives the link's token (the invitation page
   * hands it to "Accept with Google"). */
  intro: ReactNode | ((token: string) => ReactNode);
  /** Ask for a display name too. Invitation redemption only. */
  askForName?: boolean;
  /** The link may be for a person who has an account; see the file docstring. */
  existing?: { submitLabel: string; forgotPath: string };
  /** The way out for a person who does not need the form after all, under its button. */
  foot?: ReactNode;
  /** The whole screen once it has worked, its own `AuthHeading arrived` included. */
  renderSuccess: (result: T) => ReactNode;
  /** The whole screen when the link carried no token at all. */
  renderMissingToken: ReactNode;
  /**
   * The way on when the server refuses this link as used or expired. The form is replaced by
   * the refusal and this way out, because re-submitting a dead link can only fail again.
   */
  deadLink: {
    codes: readonly string[];
    href: string;
    label: string;
    /**
     * Said instead when an earlier try here got no answer: that try may have done it and spent
     * the link, and "it has expired" would send the person round for another.
     */
    afterNoAnswer?: { title: string; lead: string; href: string; label: string };
  };
  onSubmit: (submission: SetPasswordSubmission) => Promise<T>;
}

const NEW_HERE = "new";
const HAS_ACCOUNT = "existing";

/** The form in grey: its heading, two lines and its boxes. */
function FormWait() {
  return (
    <div role="status" className="absolute inset-0 overflow-hidden">
      <span className="sr-only">Opening your link…</span>
      <Bar className="h-6 w-3/5" />
      <Bar className="mt-6 h-3.5 w-full" />
      <Bar className="mt-2 h-3.5 w-2/3" />
      <Bar className="mt-6 h-10 w-full" />
      <Bar className="mt-6 h-10 w-full" />
      <Bar className="mt-6 h-11 w-full" />
    </div>
  );
}

export function SetPasswordForm<T>({
  realm,
  title,
  submitLabel,
  pendingLabel = "Saving…",
  intro,
  askForName = false,
  existing,
  foot,
  renderSuccess,
  renderMissingToken,
  deadLink,
  onSubmit,
}: SetPasswordFormProps<T>) {
  const { token, ready } = useLinkToken();
  const valid = useFormValidation();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [name, setName] = useState("");
  const [known, setKnown] = useState(false);
  /** The server, not the person, said there is an account: its sentence says why the form changed. */
  const [moved, setMoved] = useState(false);
  /** A try whose outcome never reached this page. */
  const [unanswered, setUnanswered] = useState(false);
  const passwordField = useRef<HTMLInputElement>(null);
  const confirmationField = useRef<HTMLInputElement>(null);

  const submit = useMutation({
    ...SEND_NOW,
    mutationFn: () =>
      onSubmit({
        token,
        password,
        name: askForName && !known ? name.trim() || undefined : undefined,
      }),
    onSuccess: () => {
      // The credential's last use has happened. Held no longer than the request needed it.
      setPassword("");
      setConfirmation("");
    },
    onError: (error) => {
      if (mayHaveBeenDone(error)) setUnanswered(true);
      if (passwordFieldMessage(error) !== null) passwordField.current?.focus();
      if (!existing || codeOf(error) !== AUTHN_CODES.invitationExistingAccountPassword) return;
      setMoved(!known);
      setKnown(true);
      setPassword("");
      setConfirmation("");
    },
  });
  // After the form is drawn for the other kind of password: its field is a new one.
  const asksOwnPassword =
    codeOf(submit.error) === AUTHN_CODES.invitationExistingAccountPassword;
  useEffect(() => {
    if (asksOwnPassword) passwordField.current?.focus();
  }, [asksOwnPassword]);
  // The refusal is drawn at the field or in the notice; the success replaces the form.
  const feedback = useActionFeedback(submit, { errorDisplay: "inline" });

  /**
   * A refusal about the password itself is shown AT THE FIELD rather than in the notice below:
   * that is where a person looking at a red input reads, and only the server can name the
   * reason a new one is too easy to guess. `AuthProblemNotice` is then left out: two sentences
   * about one refusal, in two places, is how a person comes to believe two things went wrong.
   */
  const passwordRefusal =
    asksOwnPassword
      ? moved
        ? signInMessage(submit.error)
        : "That is not this account's password."
      : passwordFieldMessage(submit.error);
  const mismatch = confirmation !== "" && confirmation !== password;

  if (submit.isSuccess) return <>{renderSuccess(submit.data)}</>;
  // `ready` gates this so a server render and the first client paint do not both claim the
  // link is broken before anything has looked at it.
  if (ready && token === "") return <>{renderMissingToken}</>;
  if (submit.isError && deadLink.codes.includes(codeOf(submit.error))) {
    const done = unanswered ? deadLink.afterNoAnswer : undefined;
    if (done) {
      return (
        <>
          <AuthHeading arrived title={done.title} lead={done.lead} />
          <Link href={done.href} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
            {done.label}
          </Link>
          <p className="text-center text-body">
            <Link href={deadLink.href} className={`inline-flex items-center touch:min-h-11 ${INLINE_LINK}`}>
              {deadLink.label}
            </Link>
          </p>
        </>
      );
    }
    return (
      <>
        <AuthHeading
          arrived
          title="This link cannot be used"
          lead={signInMessage(submit.error) ?? "It was used or has expired."}
        />
        <Link href={deadLink.href} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
          {deadLink.label}
        </Link>
      </>
    );
  }

  return (
    // Until the link has been read there may be no form at all, so it only keeps its room,
    // under grey: a link without its code never shows a form that is then taken away.
    <div className="relative">
      {ready ? null : <FormWait />}
      <div className={`flex flex-col gap-5 ${ready ? "" : "invisible"}`}>
        <AuthHeading title={title} />
        <form
          className="flex flex-col gap-4"
          method="post"
          noValidate
          onSubmit={valid.onSubmit(() => {
            if (submit.isPending || token === "") return;
            if (!known && confirmation !== password) {
              confirmationField.current?.focus();
              return;
            }
            feedback.run();
          })}
        >
          <div className="space-y-2 text-body text-ink-muted">
            {typeof intro === "function" ? intro(token) : intro}
          </div>

          {existing && (
            <SegmentedControl
              label="Do you have an account already?"
              fill
              options={[
                { value: NEW_HERE, label: "I am new here" },
                { value: HAS_ACCOUNT, label: "I have an account" },
              ]}
              value={known ? HAS_ACCOUNT : NEW_HERE}
              onValueChange={(value) => {
                setKnown(value === HAS_ACCOUNT);
                // What was typed or refused was for the other kind of password.
                setPassword("");
                setConfirmation("");
                submit.reset();
                valid.reset();
              }}
            />
          )}

          {askForName && !known && (
            <AuthField
              label="Your name (optional)"
              autoComplete="name"
              autoCapitalize="words"
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
              hint="Shown to colleagues. You can change it later."
            />
          )}

          <AuthField
            // Its own box in each case, so a phone's password manager reads it afresh.
            key={known ? HAS_ACCOUNT : NEW_HERE}
            label={known ? "Password" : "New password"}
            name="password"
            type="password"
            reveals={known ? "password" : "new password"}
            autoComplete={known ? "current-password" : "new-password"}
            minLength={known ? undefined : MIN_PASSWORD_CHARS_BY_REALM[realm]}
            maxLength={MAX_PASSWORD_CHARS}
            valid={valid}
            ask={known ? "Enter your password." : "Choose a password."}
            inputRef={passwordField}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              // The refusal described the string that WAS submitted. The moment it is
              // edited it describes nothing on screen, and leaving it up is a red field a
              // person cannot clear by fixing it. `reset()` rather than a remembered copy
              // of the refused password: nothing here should hold a credential longer than
              // the request needed it (see `onSuccess`).
              if (submit.isError) submit.reset();
            }}
            hint={known ? undefined : <NewPasswordHint password={password} realm={realm} />}
            error={passwordRefusal}
          />

          {!known && (
            <AuthField
              label="Type it again"
              name="password-again"
              type="password"
              // Distinct from the field above's, because two controls named "Show password"
              // on one form are two controls a screen-reader user cannot tell apart.
              reveals="the repeated password"
              autoComplete="new-password"
              maxLength={MAX_PASSWORD_CHARS}
              valid={valid}
              ask="Type the same password again."
              inputRef={confirmationField}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              error={mismatch ? "These two do not match." : null}
            />
          )}

          {existing && known && (
            // In a new tab: this page holds the invitation, which has left the address bar.
            <Link
              href={existing.forgotPath}
              target="_blank"
              className={`-mt-2 inline-flex items-center self-start text-body touch:min-h-11 ${INLINE_LINK}`}
            >
              <span>
                Forgot your password?<span className="sr-only"> (opens in a new tab)</span>
              </span>
            </Link>
          )}

          {passwordRefusal === null && <AuthProblemNotice error={submit.error} />}

          <ActionButton
            type="submit"
            className={AUTH_BUTTON}
            status={feedback.status}
            pendingLabel={pendingLabel}
          >
            {existing && known ? existing.submitLabel : submitLabel}
          </ActionButton>
          {foot ? <p className="text-center text-body">{foot}</p> : null}
        </form>
      </div>
    </div>
  );
}

/**
 * What every one of the three shows when its page has no code: the end of the link was cut
 * off on the way, or the page was reloaded after the code had left the address bar (a phone
 * reloads a page by itself when it was left to copy a password). Opening the link again from
 * the message is the way out of both, so the words blame neither.
 */
export function MissingLinkCode({ remedy }: { remedy: ReactNode }) {
  return (
    <>
      <AuthHeading
        title="Open the link in your email again"
        lead="It still works if you have not used it."
      />
      <p className="text-balance text-body text-ink-muted group-data-door/door:text-center">{remedy}</p>
    </>
  );
}
