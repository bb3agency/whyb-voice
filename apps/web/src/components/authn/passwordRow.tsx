"use client";

/**
 * The Password row of both realms' account pages (`POST /password/change`): a "Change"
 * action that opens the form in place, and closes it on success or Cancel.
 *
 * Presentation plus one mutation, with NO session logic: the realm hands it a
 * `changePassword` function. That keeps D-177's line (the realms never share session
 * logic): the admin realm's function wraps its step-up prompt, the client realm's is the
 * bare call (`service.MFA_REQUIRED_REALMS` is `{"admin"}`), and nothing here knows which.
 *
 * The rules it keeps:
 * - Every OTHER session ends, so the warning is visible before the submit: the cost lands
 *   on a device that is not in the room. It is one line above the button.
 * - A refusal renders at the field it is about (`invalid_current_password` under Current,
 *   `password_unchanged` / `password_unacceptable` under New); only a refusal with no
 *   field (a 429, a dropped connection) goes to the notice. One refusal is never shown
 *   twice.
 * - A mistyped NEW password is unrecoverable without a reset link, hence the repeat. It is
 *   compared locally and only decides whether the form is sent.
 * - The three passwords are cleared as soon as the request no longer needs them.
 */

import { useEffect, useRef, useState } from "react";

import { useMutation } from "@tanstack/react-query";
import { Check } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ROW_BLOCK } from "@/components/authn/accountSections";
import { AuthField, AuthProblemNotice, NewPasswordHint } from "@/components/authn/fields";
import { TEXT_ACTION } from "@/components/console/section";
import { SettingRow } from "@/components/console/settingRow";
import { useFormValidation } from "@/components/formValidation";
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

/** "signed you out of N other devices", said correctly at 0 and at 1. */
export function revokedSentence(revoked: number): string {
  if (revoked === 0) return "There were no other sessions to sign out.";
  if (revoked === 1) return "We signed you out of 1 other device.";
  return `We signed you out of ${revoked} other devices.`;
}

export interface PasswordRowProps {
  /**
   * Which realm's floor to show (`lib/authn/password.ts`). Both are 8 today (D-765), but
   * the API keeps a per-realm seam and a form advertising the wrong one refuses what the
   * server would take, or takes what it will refuse.
   */
  realm: AuthnRealm;
  /** The realm's own call. Answers how many OTHER sessions it ended. */
  changePassword: (input: { currentPassword: string; newPassword: string }) => Promise<number>;
}

/** A refusal that is said under New password. */
function isAboutNewPassword(error: unknown): boolean {
  return codeOf(error) === AUTHN_CODES.passwordUnchanged || passwordFieldMessage(error) !== null;
}

export function PasswordRow({ realm, changePassword }: PasswordRowProps) {
  const valid = useFormValidation();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const changeButton = useRef<HTMLButtonElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const newField = useRef<HTMLInputElement>(null);
  const repeatField = useRef<HTMLInputElement>(null);

  // Opening the form moves focus into it, and closing it moves focus back: in both cases the
  // control that had focus is gone. Once the row is drawn, never on arrival.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) firstField.current?.focus();
    else if (wasOpen.current) changeButton.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const clear = (): void => {
    setCurrent("");
    setNext("");
    setConfirmation("");
    valid.reset();
  };

  /** A try whose outcome never reached this page: it may have changed the password. */
  const [unanswered, setUnanswered] = useState(false);
  const submit = useMutation({
    ...SEND_NOW,
    mutationFn: () => changePassword({ currentPassword: current, newPassword: next }),
    onSuccess: () => {
      clear();
      setUnanswered(false);
      setOpen(false);
    },
    onError: (refused) => {
      if (mayHaveBeenDone(refused)) setUnanswered(true);
      if (codeOf(refused) === AUTHN_CODES.invalidCurrentPassword) firstField.current?.focus();
      else if (isAboutNewPassword(refused)) newField.current?.focus();
    },
  });
  // The refusal is drawn on the field it concerns or in the notice; the success is the
  // "Password changed" line the row shows once the form closes.
  const feedback = useActionFeedback(submit, { errorDisplay: "inline" });

  const mismatch = confirmation !== "" && confirmation !== next;

  const refusalCode = codeOf(submit.error);
  const currentProblem =
    refusalCode === AUTHN_CODES.invalidCurrentPassword
      ? unanswered
        ? "That did not match. Your password may be changed already."
        : signInMessage(submit.error)
      : null;
  const unchangedProblem =
    refusalCode === AUTHN_CODES.passwordUnchanged ? signInMessage(submit.error) : null;
  const newProblem = unchangedProblem ?? passwordFieldMessage(submit.error);
  const noticeError = currentProblem === null && newProblem === null ? submit.error : null;

  /** Editing any field makes the last refusal describe a string that is no longer here. */
  const clearRefusal = (): void => {
    if (submit.isError) submit.reset();
  };

  return (
    <div className={ROW_BLOCK}>
      <SettingRow
        label="Password"
        hint={
          submit.isSuccess && !open ? (
            // Persistent rather than a fading tick: how many devices were signed out is
            // the one thing the person may need to act on (sign back in on their phone).
            <span role="status" className="inline-flex items-start gap-1 text-brand-strong dark:text-brand-bright">
              <Check aria-hidden className="mt-1 h-3.5 w-3.5 shrink-0" />
              <span>Password changed. {revokedSentence(submit.data)}</span>
            </span>
          ) : undefined
        }
        action={
          open ? undefined : (
            <button
              ref={changeButton}
              type="button"
              className={TEXT_ACTION}
              aria-label="Change your password"
              onClick={() => {
                submit.reset();
                setOpen(true);
              }}
            >
              Change
            </button>
          )
        }
      />

      {open && (
        <form method="post"
          aria-label="Change your password"
          className="flex max-w-sm flex-col gap-4 pb-5"
          noValidate
          onSubmit={valid.onSubmit(() => {
            if (submit.isPending) return;
            if (next !== confirmation) {
              repeatField.current?.focus();
              return;
            }
            feedback.run();
          })}
        >
          {/* The room of one refusal, kept under the box, so a wrong password moves nothing below. */}
          <div className={currentProblem || valid.message("Current password") ? undefined : "pb-6"}>
            <AuthField
              label="Current password"
              type="password"
              reveals="current password"
              autoComplete="current-password"
              maxLength={MAX_PASSWORD_CHARS}
              valid={valid}
              ask="Enter your current password."
              value={current}
              inputRef={firstField}
              onChange={(event) => {
                setCurrent(event.target.value);
                clearRefusal();
              }}
              error={currentProblem}
            />
          </div>

          <AuthField
            label="New password"
            type="password"
            reveals="new password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_CHARS_BY_REALM[realm]}
            maxLength={MAX_PASSWORD_CHARS}
            valid={valid}
            ask="Choose a new password."
            inputRef={newField}
            value={next}
            onChange={(event) => {
              setNext(event.target.value);
              clearRefusal();
            }}
            hint={<NewPasswordHint password={next} realm={realm} />}
            error={newProblem}
          />

          <AuthField
            label="Type it again"
            type="password"
            reveals="the repeated password"
            autoComplete="new-password"
            maxLength={MAX_PASSWORD_CHARS}
            valid={valid}
            ask="Type the new password again."
            inputRef={repeatField}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            error={mismatch ? "These two do not match." : null}
          />

          {/* Before the button, not after the click: the cost lands on other devices. */}
          <p className="text-meta text-ink-muted">
            Signs out your other devices. This one stays signed in.
          </p>

          <AuthProblemNotice error={noticeError} />

          <div className="flex flex-wrap items-center gap-3">
            <ActionButton
              type="submit"
              status={feedback.status}
              pendingLabel="Saving…"
            >
              Save new password
            </ActionButton>
            <ActionButton
              variant="text"
              disabled={submit.isPending}
              onClick={() => {
                clear();
                submit.reset();
                setOpen(false);
              }}
            >
              Cancel
            </ActionButton>
          </div>
        </form>
      )}
    </div>
  );
}
