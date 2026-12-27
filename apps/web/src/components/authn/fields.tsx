"use client";

/**
 * The controls every authentication form is built from (D-174).
 *
 * Presentation only — no realm, no session, no fetch. They exist so the six forms cannot
 * each invent their own label wiring, their own error placement or their own password
 * hint, which is how one of six comes to be the unlabelled one.
 */

import Link from "next/link";
import { useCallback, useLayoutEffect, useRef, type ChangeEvent, type ReactNode } from "react";

import { Check, CircleAlert } from "lucide-react";

import { Field } from "@/components/arc/field";
import type { FormValidation } from "@/components/formValidation";
import { INLINE_LINK } from "@/components/contactUs";
import { PasswordInput } from "@/components/passwordInput";
import { FIELD, NoticeBox, ProblemNotice } from "@/components/ui";
import {
  MIN_PASSWORD_CHARS_BY_REALM,
  passwordLength,
  passwordProblem,
  passwordRule,
  type AuthnRealm,
} from "@/lib/authn/password";
import { AUTHN_CODES, codeOf, signInMessage } from "@/lib/authn/problems";

/** The full-width button a form ends with, and the Google button above it. Round and a size up on a public door. */
export const AUTH_BUTTON =
  "w-full min-h-11 group-data-door/door:min-h-12 group-data-door/door:rounded-full! group-data-door/door:text-base";

/** A text box, round on a public door. */
const DOOR_FIELD = `${FIELD} group-data-door/door:min-h-12! group-data-door/door:rounded-full! group-data-door/door:pl-5! group-data-door/door:text-base!`;

export { INLINE_LINK };

/**
 * The kit's `Field` round a text input or a `PasswordInput`.
 *
 * With `valid` and `ask`, the field is one the form cannot be sent without: `ask` is the
 * sentence said under it when it is empty, and `useFormValidation` says the rest (a shape, a
 * length) and moves focus here. `error` is for what only the server knows.
 */
export function AuthField({
  label,
  hint,
  error,
  valid,
  ask,
  inputRef,
  reveals,
  ...input
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  valid?: FormValidation;
  ask?: string;
  /**
   * The noun the show/hide control names, on a `type="password"` field only. A prop rather
   * than a derivation from `label` because the labels do not read as nouns in that sentence:
   * "Show type it again" is what the set-password form's second field would produce.
   */
  reveals?: string;
  /**
   * For DELIBERATE focus management across a view change, where the control that had focus has
   * just unmounted. Not `autoFocus`, which `jsx-a11y/no-autofocus` refuses in this repo and
   * which would also steal focus on first paint, where nothing changed.
   */
  inputRef?: React.RefObject<HTMLInputElement | null>;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  // `type` is pulled out rather than read off the rest: `PasswordInput` owns the type
  // attribute (it is what the toggle changes) and must not be handed one.
  const { type, ...rest } = input;
  const name = input.name ?? label;
  const tracked = valid && ask !== undefined ? valid.track(name, ask) : null;
  const trackRef = tracked?.ref;
  const attach = useCallback(
    (el: HTMLInputElement | null) => {
      trackRef?.(el);
      box.current = el;
      if (inputRef) inputRef.current = el;
    },
    [trackRef, inputRef],
  );
  // The form is on the page before the page can answer, so a quick person has typed by the time
  // it can, and a box that is still "empty" to the form would wipe that at its next draw.
  const box = useRef<HTMLInputElement | null>(null);
  const { value, onChange } = rest;
  useLayoutEffect(() => {
    const typed = box.current;
    if (typed && typed.value !== "" && value === "") {
      onChange?.({ target: typed, currentTarget: typed } as ChangeEvent<HTMLInputElement>);
    }
    // Once, for what was typed before now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const own = {
    ...rest,
    required: ask !== undefined || undefined,
    onInput: tracked?.onInput ?? rest.onInput,
  };

  return (
    <Field label={label} hint={hint} error={valid?.message(name) ?? error}>
      {(control) =>
        type === "password" ? (
          <PasswordInput {...own} {...control} className={DOOR_FIELD} inputRef={attach} reveals={reveals} />
        ) : (
          <input {...own} {...control} ref={attach} type={type} className={DOOR_FIELD} />
        )
      }
    </Field>
  );
}

/** The rule for a new password, turning into "Long enough" as it is typed. */
export function NewPasswordHint({ password, realm }: { password: string; realm: AuthnRealm }) {
  if (password === "") return passwordRule(realm);
  if (passwordProblem(password, realm) !== null) {
    return `At least ${MIN_PASSWORD_CHARS_BY_REALM[realm]} characters · ${passwordLength(password)} so far`;
  }
  return (
    <span className="inline-flex items-center gap-1 text-brand-strong dark:text-brand-bright">
      <Check aria-hidden className="h-3 w-3" />
      Long enough
    </span>
  );
}

/**
 * A refusal from an authentication route, rendered the one way it is allowed to be.
 *
 * `signInMessage` returns FIXED copy keyed on the problem code — see
 * `lib/authn/problems.ts` for why the sign-in path must not pass the server's own
 * sentence through, and why `invalid_credentials` has exactly one entry covering an
 * unknown address, a wrong password and a deactivated account.
 *
 * Anything unrecognised falls through to `ProblemNotice`, which is the app's single
 * renderer for a failure nobody anticipated. Inventing a generic sentence here instead
 * would turn every unexpected failure into a confident claim about the credential.
 */
export function AuthProblemNotice({
  error,
  title,
  says,
}: {
  error: unknown;
  /** The sentence for this error, where the usual one would tell a stranger something. */
  says?: string;
  /** What did not work, where the person did not just press a button that says it. */
  title?: string;
}) {
  if (!error) return null;
  const message = says ?? signInMessage(error);
  if (message === null) return <ProblemNotice error={error} what={title} />;
  return (
    <NoticeBox
      tone="stop"
      icon={<CircleAlert aria-hidden className="h-4 w-4" />}
      title={title ?? "That did not work"}
    >
      {/* `role="alert"` on the sentence, not on the box: the box's title is decoration
          that repeats on every failure, and announcing it adds noise before the part a
          person needs. */}
      <p role="alert" className="mt-1">
        {message}
      </p>
      {codeOf(error) === AUTHN_CODES.passwordNotSet ? (
        <p className="mt-1">
          {/* The client realm's page: only its logins can be made with Google. */}
          <Link href="/auth/forgot-password" className={INLINE_LINK}>
            Choose one
          </Link>{" "}
          with a link we email you, then come back.
        </p>
      ) : null}
    </NoticeBox>
  );
}
